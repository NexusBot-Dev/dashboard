import { createHash } from 'node:crypto';
import { getDiscordUserGuilds as fetchGuildsFromDiscord, DiscordApiError } from './oauth';

// Schlüssel der Maps ist ein Hash des Tokens, nicht das Token selbst: so steht es nicht zusätzlich im Speicher
const tokenKey = (accessToken: string) => createHash('sha256').update(accessToken).digest('hex');

interface CacheEntry {
  guilds: any[];
  fetchedAt: number;
}

const cache = new Map<string, CacheEntry>();
const pendingRequests = new Map<string, Promise<any[]>>();
const blockedUntil = new Map<string, number>();
// Tokens, die Discord mit 401 abgelehnt hat (z. B. Nexus unter „Autorisierte Apps“ entfernt): nicht noch einmal
// fragen, gültig wird so ein Token nie wieder (die Stunde begrenzt nur, wie lange wir es uns merken).
// Jede 401 zählt Discord gegen unsere IP (src/lib/discordBudget.ts) — die Session endet in der Middleware.
const rejectedTokens = new Map<string, number>();
const REJECTED_TTL_MS = 60 * 60 * 1000;

const TTL_MS = 5 * 60 * 1000;             // so lange gelten die Daten als frisch
const MAX_STALE_MS = 10 * 60 * 1000;      // so lange darf bei Discord-Problemen der alte Stand dienen
const MIN_FORCE_INTERVAL_MS = 30 * 1000;  // ?refresh=1 wirkt höchstens alle 30 s
const MAX_ENTRIES = 500;

export async function getCachedUserGuilds(
  accessToken: string,
  forceRefresh = false,
  allowStale = true
): Promise<any[]> {
  const now = Date.now();
  const key = tokenKey(accessToken);

  const rejectedUntil = rejectedTokens.get(key);
  if (rejectedUntil !== undefined) {
    if (rejectedUntil > now) throw new DiscordApiError('Token von Discord abgelehnt', 401);
    rejectedTokens.delete(key);
  }

  const cached = cache.get(key);
  const age = cached ? now - cached.fetchedAt : Infinity;

  if (forceRefresh && age < MIN_FORCE_INTERVAL_MS) forceRefresh = false;

  // 1. Frischer Cache-Hit
  if (!forceRefresh && age < TTL_MS) return cached!.guilds;

  // 2. Discord drosselt dieses Token: nicht nachfragen, alten Stand nutzen
  if ((blockedUntil.get(key) ?? 0) > now) {
    if (cached && age < MAX_STALE_MS) return cached.guilds;
    throw new DiscordApiError('Discord Rate-Limit', 429);
  }

  // 3. Stale-While-Revalidate (nur für unkritische Aufrufe)
  if (!forceRefresh && allowStale && cached && age < MAX_STALE_MS) {
    _fetchAndCacheGuilds(accessToken).catch((err) => {
      console.warn('Hintergrund-Refresh der Guild-Liste fehlgeschlagen:', err.message);
    });
    return cached.guilds;
  }

  // 4. Blockierend holen, bei Discord-Fehlern notfalls alter Stand
  try {
    return await _fetchAndCacheGuilds(accessToken);
  } catch (err) {
    const tokenInvalid = err instanceof DiscordApiError && err.status === 401;
    if (cached && age < MAX_STALE_MS && !tokenInvalid) return cached.guilds;
    throw err;
  }
}

async function _fetchAndCacheGuilds(accessToken: string): Promise<any[]> {
  const key = tokenKey(accessToken);
  const existing = pendingRequests.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const guilds = await fetchGuildsFromDiscord(accessToken);
      cache.delete(key); // ans Ende der Einfüge-Reihenfolge
      cache.set(key, { guilds, fetchedAt: Date.now() });
      blockedUntil.delete(key);
      while (cache.size > MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
      return guilds;
    } catch (err) {
      if (err instanceof DiscordApiError) {
        if (err.status === 429) {
          const seconds = Math.min(Math.max(err.retryAfter ?? 5, 1), 900);
          blockedUntil.set(key, Date.now() + seconds * 1000);
          console.warn(`Discord 429 auf /users/@me/guilds, Abrufe für dieses Token pausiert (${seconds}s)`);
        } else if (err.status === 401) {
          cache.delete(key);
          rejectedTokens.set(key, Date.now() + REJECTED_TTL_MS);
          while (rejectedTokens.size > MAX_ENTRIES) {
            const oldest = rejectedTokens.keys().next().value;
            if (oldest === undefined) break;
            rejectedTokens.delete(oldest);
          }
        }
      }
      throw err;
    } finally {
      pendingRequests.delete(key);
    }
  })();

  pendingRequests.set(key, promise);
  return promise;
}