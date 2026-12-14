import { CLIENT_ID, CLIENT_SECRET } from './secrets';
import { discordBudget, RetryAfterBlock } from './discordBudget';

// __Host-: andere Subdomains können den State nicht vorgeben (sonst Login in ein fremdes Konto möglich)
export const OAUTH_STATE_COOKIE = '__Host-nexus_oauth_state';

// Endung am State für den einen automatischen Neuversuch (siehe auth/callback.ts)
export const OAUTH_RETRY_SUFFIX = '.retry';

// Fehlercodes, die der Callback per ?login_error= an die Startseite gibt (Texte: landing.login_error.*)
export const LOGIN_ERRORS = ['state', 'denied', 'failed'] as const;
export type LoginError = (typeof LOGIN_ERRORS)[number];

export function isLoginError(value: string | null): value is LoginError {
  return (LOGIN_ERRORS as readonly string[]).includes(value ?? '');
}

// Basis-URL der Discord-API für Server-Aufrufe. Nur die Tests setzen DISCORD_API_BASE
// (Fake-Discord); die Login-Weiterleitung unten zeigt immer auf das echte Discord.
const DISCORD_API = process.env.DISCORD_API_BASE ?? 'https://discord.com/api';

// Zeitlimit für jeden Aufruf an Discord — ohne hängt ein Request bei einem Discord-Ausfall unbegrenzt
const DISCORD_TIMEOUT_MS = 10_000;

export class DiscordApiError extends Error {
  status: number;
  retryAfter?: number;
  constructor(message: string, status: number, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** Anfrage gar nicht erst gestellt: zu viele abgelehnte Antworten oder Endpunkt gedrosselt (src/lib/discordBudget.ts) */
export class DiscordPausedError extends DiscordApiError {
  constructor(message = 'Anfragen an Discord pausiert (zu viele abgelehnte Antworten)') {
    super(message, 503);
  }
}

/**
 * Discord hat gar nicht geantwortet: Zeitlimit überschritten oder Verbindung gescheitert (DNS, Abbruch, Netz).
 * Ob die Anfrage bei Discord ankam, ist offen — anders als bei DiscordPausedError, wo nichts rausging.
 */
export class DiscordUnreachableError extends DiscordApiError {
  constructor(cause: unknown, timeoutMs = DISCORD_TIMEOUT_MS) {
    const reason = cause instanceof Error && cause.name === 'TimeoutError'
      ? `keine Antwort nach ${timeoutMs / 1000} s`
      : cause instanceof Error ? cause.message : String(cause);
    super(`Discord nicht erreichbar (${reason})`, 503);
  }
}

/** Jeder Aufruf an Discord läuft hier durch: Zeitlimit, Zähler für abgelehnte Antworten, Pause bei zu vielen */
async function discordFetch(url: string, init: RequestInit, timeoutMs = DISCORD_TIMEOUT_MS): Promise<Response> {
  if (discordBudget.exhausted()) throw new DiscordPausedError();
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new DiscordUnreachableError(err, timeoutMs);
  }
  discordBudget.record(res);
  return res;
}

// Token-Tausch (Login) und Token-Refresh: Discord drosselt /oauth2/token pro IP, nicht pro Nutzer
const tokenEndpointBlock = new RetryAfterBlock();

async function tokenRequest(body: URLSearchParams): Promise<Response> {
  if (tokenEndpointBlock.blocked()) throw new DiscordPausedError('Token-Endpunkt von Discord gedrosselt (429), Anfrage nicht gestellt');
  const res = await discordFetch(`${DISCORD_API}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  tokenEndpointBlock.record(res);
  return res;
}

// Widerruf beim „Überall abmelden“: eigener Endpunkt bei Discord, also eigene Drosselung
const revokeEndpointBlock = new RetryAfterBlock();
// Kurzes Zeitlimit: Der Nutzer wartet beim Abmelden darauf, die Sessions sind da schon gelöscht
const REVOKE_TIMEOUT_MS = 3_000;

/**
 * Refresh-Token bei Discord widerrufen. Discord beendet damit die ganze Autorisierung des Dashboards für diesen
 * Nutzer (alle Tokens aus diesem Grant); beim nächsten Login fragt Discord die Zustimmung neu ab.
 */
export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  if (revokeEndpointBlock.blocked()) throw new DiscordPausedError('Widerruf-Endpunkt von Discord gedrosselt (429), Anfrage nicht gestellt');
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    token: refreshToken,
    token_type_hint: 'refresh_token',
  });
  const res = await discordFetch(`${DISCORD_API}/oauth2/token/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  }, REVOKE_TIMEOUT_MS);
  revokeEndpointBlock.record(res);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new DiscordApiError(`Fehler beim Token-Widerruf (${res.status}): ${errText}`, res.status);
  }
}

export async function getDiscordUserGuilds(accessToken: string) {
  const res = await discordFetch(`${DISCORD_API}/users/@me/guilds`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    const retryAfter = res.status === 429 ? Number(res.headers.get('retry-after')) || 5 : undefined;
    throw new DiscordApiError('Fehler beim Abrufen der Serverliste', res.status, retryAfter);
  }

  // Das Zeitlimit gilt auch beim Lesen der Antwort: bricht es dort ab, ist das ebenfalls „nicht erreichbar“
  try {
    return await res.json();
  } catch (err) {
    throw new DiscordUnreachableError(err);
  }
}

export const REDIRECT_URI = 'https://dashboard.trynexus.de/auth/callback';

export function getDiscordAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'identify guilds',
    state,
  });

  return `https://discord.com/api/oauth2/authorize?${params.toString()}`;
}

export interface DiscordTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  scope: string;
}

export async function exchangeCodeForToken(code: string): Promise<DiscordTokenResponse> {
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
  });

  const res = await tokenRequest(body);

  if (!res.ok) {
    const errText = await res.text();
    throw new DiscordApiError(`Fehler beim Token-Austausch (${res.status}): ${errText}`, res.status);
  }

  return await res.json();
}

export async function refreshAccessToken(refreshToken: string): Promise<DiscordTokenResponse> {
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  const res = await tokenRequest(body);

  if (!res.ok) {
    const errText = await res.text();
    throw new DiscordApiError(`Fehler beim Token-Refresh (${res.status}): ${errText}`, res.status);
  }

  return await res.json();
}

export async function getDiscordUser(accessToken: string) {
  const res = await discordFetch(`${DISCORD_API}/users/@me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new DiscordApiError('Fehler beim Abrufen des Nutzerprofils', res.status);
  }

  return await res.json();
}