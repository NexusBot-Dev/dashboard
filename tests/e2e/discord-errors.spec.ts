import { createHash } from 'node:crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { dbQuery, guildPath, t, SESSION_COOKIE } from './support/helpers';
import { DISCORD_URL, GUILD_ID, REVOKED_TOKEN_PREFIX, SESSION_ENCRYPTION_KEY, USER_ID } from './support/env.mjs';
import { InvalidResponseBudget, isInvalidResponse } from '../../src/lib/discordBudget';

// Discord zählt abgelehnte Anfragen (401/403/429) gegen die IP; ab 10.000 in 10 Minuten ist sie gesperrt — auch für
// den Bot, der über dieselbe IP rausgeht. Das Dashboard darf solche Anfragen nicht in Schleife auslösen lassen.

test.use({ extraHTTPHeaders: { 'Accept-Language': 'de' } });

const hashed = (sessionId: string) => createHash('sha256').update(sessionId).digest('hex');
const revokedToken = (sessionId: string) => `${REVOKED_TOKEN_PREFIX}${sessionId}`;

/** Session wie nach einem Login, deren Discord-Token aber inzwischen widerrufen ist (je Test ein eigenes Token) */
async function revokedSession(sessionId: string) {
  process.env.NEXUS_SESSION_ENCRYPTION_KEY = SESSION_ENCRYPTION_KEY;   // crypto.ts liest den Schlüssel beim Import
  const { encrypt } = await import('../../src/lib/crypto');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);   // > 1 Tag → kein Token-Refresh
  await dbQuery(
    `INSERT INTO dashboard_sessions (id, discord_user_id, username, global_name, access_token, refresh_token, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [hashed(sessionId), USER_ID, 'testuser', 'Test User', encrypt(revokedToken(sessionId)), encrypt('e2e-refresh-token'), expiresAt],
  );
  return { Cookie: `${SESSION_COOKIE}=${sessionId}` };
}

async function sessionExists(sessionId: string): Promise<boolean> {
  return (await dbQuery('SELECT id FROM dashboard_sessions WHERE id = ?', [hashed(sessionId)])).length > 0;
}

/** Wie oft Discord nach der Serverliste dieser Session gefragt wurde */
async function discordGuildCalls(sessionId: string): Promise<number> {
  const calls: { path: string; token: string }[] = await (await fetch(`${DISCORD_URL}/__test/calls`)).json();
  return calls.filter((c) => c.path === '/api/users/@me/guilds' && c.token === revokedToken(sessionId)).length;
}

async function getRepeatedly(request: APIRequestContext, path: string, headers: Record<string, string>, times: number) {
  for (let i = 0; i < times; i++) {
    const res = await request.get(path, { headers, maxRedirects: 0 });
    expect(res.status()).toBe(302);
    expect(res.headers()['location']).toBe('/auth/login');
  }
}

test.describe('Token von Discord abgelehnt (Nexus unter „Autorisierte Apps“ entfernt)', () => {
  test('Serverseite: Session endet, Discord wird nur einmal gefragt', async ({ request }) => {
    const headers = await revokedSession('guild-page');

    await getRepeatedly(request, guildPath(''), headers, 5);

    expect(await sessionExists('guild-page')).toBe(false);
    expect(await discordGuildCalls('guild-page')).toBe(1);
  });

  test('Serverauswahl: Session endet, Discord wird nur einmal gefragt', async ({ request }) => {
    const headers = await revokedSession('picker');

    await getRepeatedly(request, '/server/', headers, 5);

    expect(await sessionExists('picker')).toBe(false);
    expect(await discordGuildCalls('picker')).toBe(1);
  });

  test('API: 401 statt 500, die Session endet', async ({ request }) => {
    const headers = await revokedSession('api');
    const res = await request.post(`/api/server/${GUILD_ID}/module/guild/health-issues/`, {
      headers: { ...headers, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      data: {},
    });
    expect(res.status()).toBe(401);
    expect((await res.json()).error).toBe(t('api_errors.unauthorized'));
    expect(await sessionExists('api')).toBe(false);
    expect(await discordGuildCalls('api')).toBe(1);
  });
});

test.describe('Zähler für abgelehnte Antworten von Discord', () => {
  const response = (status: number, scope?: string) =>
    ({ status, headers: new Headers(scope ? { 'x-ratelimit-scope': scope } : {}) });

  test('zählt 401, 403 und 429 — kein geteiltes 429 und keine anderen Fehler', () => {
    expect([401, 403, 429].map((s) => isInvalidResponse(response(s)))).toEqual([true, true, true]);
    expect(isInvalidResponse(response(429, 'user'))).toBe(true);
    expect(isInvalidResponse(response(429, 'shared'))).toBe(false);
    expect([200, 400, 404, 500].map((s) => isInvalidResponse(response(s)))).toEqual([false, false, false, false]);
  });

  test('pausiert ab der Grenze, nach 10 Minuten geht es weiter', () => {
    const budget = new InvalidResponseBudget(3);
    const start = 1_800_000_000_000;
    budget.record(response(401), start);
    budget.record(response(200), start);
    budget.record(response(403), start + 1_000);
    expect(budget.exhausted(start + 2_000)).toBe(false);

    budget.record(response(429), start + 3_000);
    expect(budget.count(start + 3_000)).toBe(3);
    expect(budget.exhausted(start + 3_000)).toBe(true);
    expect(budget.exhausted(start + 9 * 60 * 1000)).toBe(true);
    expect(budget.exhausted(start + 10 * 60 * 1000 + 3_000)).toBe(false);
  });
});
