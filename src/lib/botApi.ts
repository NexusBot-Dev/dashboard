import { DASHBOARD_TOKEN, BOT_INTERNAL_URL } from './secrets';
import type { ServerEmoji } from './emoji';

export class BotApiError extends Error {
  code: string;
  status: number;
  retryAfter?: number; // Sekunden, falls der Bot einen Wert mitschickt

  constructor(code: string, status: number, retryAfter?: number) {
    super(code);
    this.name = 'BotApiError';
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }

  get isRateLimited(): boolean {
    return this.code === 'rate_limited' || this.status === 429;
  }
}

const CACHE_TTL_MS = 30 * 1000;
const STALE_MAX_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 500;
const RETRY_MAX_WAIT_MS = 2000;
const RETRY_GIVE_UP_AFTER_S = 3;

const CACHEABLE = new Set(['guild/info', 'guild/channels', 'guild/roles', 'guild/emojis']);
// Antwort hängt vom eingeloggten User ab: Kanäle, die er nicht sehen darf, kommen ohne Namen (Platzhalter in seiner
// Sprache). Pro User und Sprache zwischenspeichern, sonst bekäme ein Moderator die Liste eines Admins.
const PER_USER = new Set(['guild/channels']);

const cache = new Map<string, { data: unknown; at: number }>();
const inflight = new Map<string, Promise<unknown>>();

function isReadAction(module: string, action: string): boolean {
  return (
    CACHEABLE.has(`${module}/${action}`) ||
    action === 'list' ||
    action.startsWith('list-') ||
    action === 'status' ||
    action === 'overview' ||
    action === 'health-issues'
  );
}

// Modul und Aktion landen im Pfad der Bot-URL. Nur Kleinbuchstaben, Ziffern, _ und -: Schon ein „\“ (aus %5C)
// würde fetch wie „/“ behandeln, und mit „..“ ginge die Anfrage an einen anderen Endpunkt des Bots.
const NAME_PATTERN = /^[a-z0-9_-]+$/;

export function isValidActionName(module: string, action: string): boolean {
  return NAME_PATTERN.test(module) && NAME_PATTERN.test(action);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Zeitlimits für Anfragen an den Bot. Lesen geht meist an Cache und DB, kann aber Mitgliederlisten nachladen
// (moderation/list-timeouts: guild.chunk() bis 10 s) und vorher in der Auth-Middleware des Bots fetch_member
// aufrufen. Schreiben kann über Discord laufen (Kategorie anlegen, Nachricht senden) und dort auf ein
// Rate-Limit warten — bleibt aber unter nginx' proxy_read_timeout (Standard 60 s), damit der Browser
// eine Antwort von uns bekommt und kein 504 von nginx.
export const BOT_READ_TIMEOUT_MS = 20_000;
export const BOT_WRITE_TIMEOUT_MS = 45_000;

/** fetch wurde von AbortSignal.timeout abgebrochen (beim Verbinden oder beim Lesen der Antwort) */
export function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && err.name === 'TimeoutError';
}

/** POST an die interne Bot-API (Docker-Netz) mit Dashboard-Token und Zeitlimit */
export function postToBot(path: string, body: unknown, timeoutMs: number): Promise<Response> {
  return fetch(`${BOT_INTERNAL_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${DASHBOARD_TOKEN}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function rawCall(
  module: string,
  action: string,
  guildId: string,
  extra: Record<string, unknown>,
  actingUserId?: string,
  lang?: string
) {
  const res = await postToBot(
    `/api/dashboard/module/${encodeURIComponent(module)}/${encodeURIComponent(action)}`,
    // lang: Sprache des Dashboards — der Bot antwortet mit Fehlern und Texten in dieser Sprache
    { ...extra, guild_id: guildId, acting_user_id: actingUserId, lang },
    isReadAction(module, action) ? BOT_READ_TIMEOUT_MS : BOT_WRITE_TIMEOUT_MS,
  );

  let data: any = null;
  try {
    data = await res.json();
  } catch (err) {
    if (isTimeoutError(err)) throw err;   // Zeitlimit beim Lesen der Antwort: kein Fehler des Bots
    // keine JSON-Antwort (z. B. Proxy-Fehlerseite) — unten als Fehler behandelt
  }

  if (!data || !data.ok) {
    const code: string = data?.error ?? (res.status === 429 ? 'rate_limited' : `bot_http_${res.status}`);
    const headerValue = Number(res.headers.get('retry-after'));
    const retryAfter = Number(data?.retry_after) || (headerValue > 0 ? headerValue : undefined);
    throw new BotApiError(code, res.status, retryAfter);
  }
  return data.data;
}

async function callWithRetry(
  module: string,
  action: string,
  guildId: string,
  extra: Record<string, unknown>,
  actingUserId?: string,
  lang?: string
) {
  try {
    return await rawCall(module, action, guildId, extra, actingUserId, lang);
  } catch (err) {
    if (
      err instanceof BotApiError &&
      err.isRateLimited &&
      isReadAction(module, action) &&
      !(err.retryAfter && err.retryAfter > RETRY_GIVE_UP_AFTER_S)
    ) {
      const wait = Math.min(Math.max((err.retryAfter ?? 1) * 1000, 300), RETRY_MAX_WAIT_MS);
      await sleep(wait);
      return rawCall(module, action, guildId, extra, actingUserId, lang);
    }
    throw err;
  }
}

export async function callBotModuleAction(
  module: string,
  action: string,
  guildId: string,
  extra: Record<string, unknown> = {},
  actingUserId?: string,
  lang?: string
) {
  if (!isValidActionName(module, action)) throw new BotApiError('invalid_request', 400);
  const cacheable = CACHEABLE.has(`${module}/${action}`) && Object.keys(extra).length === 0;
  if (!cacheable) {
    return callWithRetry(module, action, guildId, extra, actingUserId, lang);
  }

  const key = PER_USER.has(`${module}/${action}`)
    ? `${guildId}:${actingUserId ?? '-'}:${lang ?? '-'}:${module}/${action}`
    : `${guildId}:${module}/${action}`;

  // 1. Frischer Cache-Hit
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;

  // 2. Läuft derselbe Call schon (z. B. Promise.all auf mehreren Seiten gleichzeitig)? Dranhängen.
  const pending = inflight.get(key);
  if (pending) return pending;

  // 3. Frisch holen; bei vorübergehenden Fehlern notfalls alter Stand
  const promise = (async () => {
    try {
      const data = await callWithRetry(module, action, guildId, extra, actingUserId, lang);
      cache.delete(key); // ans Ende der Einfüge-Reihenfolge
      cache.set(key, { data, at: Date.now() });
      while (cache.size > MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
      return data;
    } catch (err) {
      const transient = !(err instanceof BotApiError) || err.isRateLimited || err.status >= 500;
      const stale = cache.get(key);
      if (transient && stale && Date.now() - stale.at < STALE_MAX_MS) return stale.data;
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}

export async function callGuildAction(
  Astro: { locals: { session?: { discordUserId: string } | null; lang?: string } },
  module: string,
  action: string,
  guildId: string,
  extra: Record<string, unknown> = {}
) {
  const session = Astro.locals.session;
  return callBotModuleAction(module, action, guildId, extra, session?.discordUserId, Astro.locals.lang);
}

/** Admin-Bereich (/admin/): Kontingente und Kennzahlen vom Bot. Der Bot antwortet nur für seinen Owner (OWNER_ID). */
export async function fetchAdminOverview(actingUserId: string): Promise<AdminOverview> {
  const res = await postToBot('/api/dashboard/admin/overview', { acting_user_id: actingUserId }, BOT_READ_TIMEOUT_MS);
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // keine JSON-Antwort — unten als Fehler
  }
  if (!data?.ok) throw new BotApiError(data?.error ?? `bot_http_${res.status}`, res.status);
  return data.data as AdminOverview;
}

export interface AdminOverview {
  twitch: { ok: boolean; total?: number; total_cost?: number; max_total_cost?: number; statuses?: Record<string, number> };
  kick: { ok: boolean; by_event?: Record<string, number>; limit_per_event?: number };
  youtube: { ok: boolean; day?: string; units?: number; daily_quota?: number; last_quota_exceeded?: string | null };
  bot: { guilds: number; latency_ms: number | null; streamers: Record<string, number> };
  cached_seconds: number;
}

/** Server-Emojis für die Emoji-Auswahl. Klappt das nicht (Bot offline), gibt es dort nur die Standard-Emojis. */
export async function getServerEmojis(Astro: Parameters<typeof callGuildAction>[0], guildId: string): Promise<ServerEmoji[]> {
  try {
    return (await callGuildAction(Astro, 'guild', 'emojis', guildId)).emojis;
  } catch {
    return [];
  }
}
