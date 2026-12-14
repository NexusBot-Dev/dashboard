import type { AstroCookies } from 'astro';
import { randomBytes, createHash } from 'node:crypto';
import pool from './db';
import { encrypt, decrypt } from './crypto';
import { DiscordPausedError, DiscordUnreachableError, refreshAccessToken, revokeRefreshToken } from './oauth';

// __Host-: nur von dashboard.trynexus.de selbst setzbar (Secure, Path=/, ohne Domain) — eine andere
// Subdomain kann uns so kein Session-Cookie unterschieben.
export const SESSION_COOKIE = '__Host-nexus_session_id';
// Alter Name vor dem __Host--Präfix; wird nicht mehr gelesen, nur noch beim Login/Logout entfernt
const LEGACY_SESSION_COOKIE = 'nexus_session_id';
// Höchstdauer einer Session ab Login — für das Cookie im Browser und die Session in der DB. Der Token-Refresh
// verlängert nur das Discord-Token (expires_at), nicht die Session: Ein abgegriffener Cookie-Wert taugt so
// höchstens bis 7 Tage nach dem Login, auch wenn ihn jemand regelmäßig benutzt.
const MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

const REFRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 1 Tag

function hashSessionId(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex');
}

export interface SessionData {
  discordUserId: string;
  username: string;
  globalName?: string;
  avatarUrl?: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

interface RefreshedTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export async function createSession(cookies: AstroCookies, data: Omit<SessionData, 'expiresAt'> & { expiresIn: number }) {
  const sessionId = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + data.expiresIn * 1000);

  await pool.query(
    `INSERT INTO dashboard_sessions
     (id, discord_user_id, username, global_name, avatar_url, access_token, refresh_token, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      hashSessionId(sessionId),
      data.discordUserId,
      data.username,
      data.globalName ?? null,
      data.avatarUrl ?? null,
      encrypt(data.accessToken),
      encrypt(data.refreshToken),
      expiresAt,
    ]
  );

  cookies.delete(LEGACY_SESSION_COOKIE, { path: '/' });
  cookies.set(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: MAX_AGE_SECONDS,
    path: '/',
  });
}

async function refreshAndPersist(sessionIdHash: string, currentRefreshToken: string): Promise<RefreshedTokens> {
  const tokenData = await refreshAccessToken(currentRefreshToken);
  const expiresAt = new Date(Date.now() + tokenData.expires_in * 1000);

  await pool.query(
    `UPDATE dashboard_sessions
     SET access_token = ?, refresh_token = ?, expires_at = ?
     WHERE id = ?`,
    [encrypt(tokenData.access_token), encrypt(tokenData.refresh_token), expiresAt, sessionIdHash]
  );

  return {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresAt,
  };
}

// Aktuelle Tokens frisch aus der DB lesen (null, wenn die Session nicht mehr existiert).
async function readStoredTokens(sessionIdHash: string): Promise<RefreshedTokens | null> {
  const [rows] = await pool.query(
    'SELECT access_token, refresh_token, expires_at FROM dashboard_sessions WHERE id = ?',
    [sessionIdHash]
  );
  const row = (rows as any[])[0];
  if (!row) return null;
  return {
    accessToken: decrypt(row.access_token),
    refreshToken: decrypt(row.refresh_token),
    expiresAt: new Date(row.expires_at),
  };
}

// Pro Session läuft höchstens ein Refresh gleichzeitig; parallele Requests teilen sich dasselbe Promise.
const inflightRefreshes = new Map<string, Promise<RefreshedTokens>>();

function refreshOnce(sessionIdHash: string, refreshToken: string): Promise<RefreshedTokens> {
  const existing = inflightRefreshes.get(sessionIdHash);
  if (existing) return existing;

  const promise = (async () => {
    try {
      return await refreshAndPersist(sessionIdHash, refreshToken);
    } catch (err) {
      // Ein anderer Request (oder eine andere Instanz) kann den Refresh-Token schon getauscht haben.
      // Dann steht in der DB bereits ein neuer Stand, und wir nutzen den, statt die Session zu löschen.
      const stored = await readStoredTokens(sessionIdHash).catch(() => null);
      if (stored && stored.refreshToken !== refreshToken) return stored;
      throw err;
    }
  })().finally(() => {
    inflightRefreshes.delete(sessionIdHash);
  });

  inflightRefreshes.set(sessionIdHash, promise);
  return promise;
}

export async function getSession(cookies: AstroCookies): Promise<SessionData | null> {
  const sessionId = cookies.get(SESSION_COOKIE)?.value;
  if (!sessionId) return null;
  const sessionIdHash = hashSessionId(sessionId);

  // Alter in SQL vergleichen: created_at setzt die DB (DEFAULT current_timestamp) in ihrer eigenen Zeitzone
  const [rows] = await pool.query(
    'SELECT *, created_at < NOW() - INTERVAL ? SECOND AS too_old FROM dashboard_sessions WHERE id = ?',
    [MAX_AGE_SECONDS, sessionIdHash]
  );
  const row = (rows as any[])[0];
  if (!row) return null;

  if (Number(row.too_old) === 1 || new Date(row.expires_at).getTime() < Date.now()) {
    await pool.query('DELETE FROM dashboard_sessions WHERE id = ?', [sessionIdHash]);
    return null;
  }

  let accessToken: string;
  let refreshToken: string;
  let expiresAt: Date;
  try {
    accessToken = decrypt(row.access_token);
    refreshToken = decrypt(row.refresh_token);
    expiresAt = new Date(row.expires_at);
  } catch (err) {
    console.error('Session-Token-Entschlüsselung fehlgeschlagen, verwerfe Session:', err);
    await pool.query('DELETE FROM dashboard_sessions WHERE id = ?', [sessionIdHash]);
    return null;
  }

  if (expiresAt.getTime() - Date.now() < REFRESH_THRESHOLD_MS) {
    try {
      const refreshed = await refreshOnce(sessionIdHash, refreshToken);
      accessToken = refreshed.accessToken;
      refreshToken = refreshed.refreshToken;
      expiresAt = refreshed.expiresAt;
    } catch (err) {
      // Anfragen an Discord gerade pausiert (src/lib/discordBudget.ts) oder Discord nicht erreichbar: Das bisherige
      // Token gilt noch bis expiresAt — die Session bleibt, der Refresh kommt beim nächsten Request wieder dran.
      // Hat Discord den Refresh-Token trotz fehlender Antwort schon getauscht, lehnt es den nächsten Versuch ab,
      // und die Session endet dann (wie bisher sofort).
      const transient = err instanceof DiscordPausedError || err instanceof DiscordUnreachableError;
      if (transient && expiresAt.getTime() > Date.now()) {
        console.warn(`Token-Refresh verschoben: ${(err as Error).message}`);
      } else {
        console.error('Token-Refresh fehlgeschlagen, beende Session:', err);
        await pool.query('DELETE FROM dashboard_sessions WHERE id = ?', [sessionIdHash]);
        return null;
      }
    }
  }

  return {
    discordUserId: row.discord_user_id,
    username: row.username,
    globalName: row.global_name ?? undefined,
    avatarUrl: row.avatar_url ?? undefined,
    accessToken,
    refreshToken,
    expiresAt,
  };
}

/**
 * Session höchstens einmal pro Request laden. Auf geschützten Pfaden hat die Middleware sie schon in
 * locals abgelegt; öffentliche Seiten (Startseite) laden sie hier beim ersten Bedarf. Layout und Seite
 * teilen sich das Ergebnis — sonst gäbe es pro Seitenaufruf mehrere DB-Abfragen (und ggf. Token-Refreshes).
 */
export async function loadSession(locals: App.Locals, cookies: AstroCookies): Promise<SessionData | null> {
  if (locals.session === undefined) locals.session = await getSession(cookies);
  return locals.session;
}

export async function clearSession(cookies: AstroCookies) {
  const sessionId = cookies.get(SESSION_COOKIE)?.value;
  if (sessionId) {
    await pool.query('DELETE FROM dashboard_sessions WHERE id = ?', [hashSessionId(sessionId)]);
  }
  cookies.delete(SESSION_COOKIE, { path: '/', secure: true });
  cookies.delete(LEGACY_SESSION_COOKIE, { path: '/' });
}

// Obergrenze für Widerrufe pro „Überall abmelden“ — jede Session hat ein eigenes Token, aber eines reicht Discord meist
const MAX_REVOKES = 25;

/**
 * „Überall abmelden“: alle Sessions des eingeloggten Discord-Nutzers löschen (alle Geräte) und danach ihre
 * Refresh-Tokens bei Discord widerrufen. Die Sessions sind schon weg, bevor Discord gefragt wird — antwortet
 * Discord nicht oder lehnt ab, wird das nur protokolliert, der Nutzer ist trotzdem überall abgemeldet.
 */
export async function clearAllSessions(cookies: AstroCookies) {
  const sessionId = cookies.get(SESSION_COOKIE)?.value;
  if (!sessionId) return clearSession(cookies);

  const [own] = await pool.query('SELECT discord_user_id FROM dashboard_sessions WHERE id = ?', [hashSessionId(sessionId)]);
  const userId = (own as any[])[0]?.discord_user_id;
  if (!userId) return clearSession(cookies);

  const [rows] = await pool.query('SELECT refresh_token FROM dashboard_sessions WHERE discord_user_id = ?', [userId]);
  await pool.query('DELETE FROM dashboard_sessions WHERE discord_user_id = ?', [userId]);
  await clearSession(cookies);

  const tokens = new Set<string>();
  for (const row of rows as any[]) {
    try {
      tokens.add(decrypt(row.refresh_token));
    } catch {
      // nicht entschlüsselbar (z. B. alter Schlüssel): kann ohnehin nicht mehr benutzt werden
    }
  }
  const results = await Promise.allSettled([...tokens].slice(0, MAX_REVOKES).map((token) => revokeRefreshToken(token)));
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed.length > 0) {
    console.warn(`Überall abmelden: ${failed.length} von ${results.length} Token-Widerrufen fehlgeschlagen (Sessions sind gelöscht): ${failed[0].reason?.message ?? failed[0].reason}`);
  }
}
