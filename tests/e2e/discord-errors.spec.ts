import { createHash } from 'node:crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { dbQuery, guildPath, t, SESSION_COOKIE } from './support/helpers';
import { DISCORD_URL, GUILD_ID, REVOKED_TOKEN_PREFIX, SESSION_ENCRYPTION_KEY, UNREACHABLE_TOKEN_PREFIX, USER_ID } from './support/env.mjs';
import { InvalidResponseBudget, isInvalidResponse, RetryAfterBlock } from '../../src/lib/discordBudget';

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

test.describe('Discord antwortet gar nicht (Verbindung abgebrochen oder Zeitlimit)', () => {
  /** Session mit eigenen Tokens; läuft das Access-Token in weniger als einem Tag ab, versucht das Dashboard einen Refresh */
  async function sessionWith(sessionId: string, accessToken: string, refreshToken: string, expiresInMs: number) {
    process.env.NEXUS_SESSION_ENCRYPTION_KEY = SESSION_ENCRYPTION_KEY;
    const { encrypt } = await import('../../src/lib/crypto');
    await dbQuery(
      `INSERT INTO dashboard_sessions (id, discord_user_id, username, global_name, access_token, refresh_token, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [hashed(sessionId), USER_ID, 'testuser', 'Test User', encrypt(accessToken), encrypt(refreshToken), new Date(Date.now() + expiresInMs)],
    );
    return { Cookie: `${SESSION_COOKIE}=${sessionId}` };
  }
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const cleanup = (...ids: string[]) => dbQuery('DELETE FROM dashboard_sessions WHERE id IN (?)', [ids.map(hashed)]);

  test('Seite: 503 mit lesbarer Seite und „Erneut versuchen“, die Session bleibt', async ({ request }) => {
    const headers = await sessionWith('unreachable-page', `${UNREACHABLE_TOKEN_PREFIX}page`, 'e2e-refresh-token', WEEK);
    const res = await request.get(guildPath(''), { headers, maxRedirects: 0 });
    expect(res.status()).toBe(503);
    expect(res.headers()['content-type']).toContain('text/html');
    expect(res.headers()['retry-after']).toBe('60');
    const html = await res.text();
    expect(html).toContain('<html lang="de">');
    expect(html).toContain(t('api_errors.discord_unavailable'));
    expect(html).toContain(`<a href="">${t('common.try_again')}</a>`);
    expect(await sessionExists('unreachable-page')).toBe(true);
    await cleanup('unreachable-page');
  });

  test('API: 503 mit Fehlermeldung statt 500', async ({ request }) => {
    const headers = await sessionWith('unreachable-api', `${UNREACHABLE_TOKEN_PREFIX}api`, 'e2e-refresh-token', WEEK);
    const res = await request.post(`/api/server/${GUILD_ID}/module/guild/health-issues/`, {
      headers: { ...headers, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      data: {},
    });
    expect(res.status()).toBe(503);
    expect((await res.json()).error).toBe(t('api_errors.discord_unavailable'));
    expect(await sessionExists('unreachable-api')).toBe(true);
    await cleanup('unreachable-api');
  });

  test('Token-Refresh ohne Antwort: Session bleibt mit dem alten Token, die Seite lädt', async ({ request }) => {
    const refreshToken = `${UNREACHABLE_TOKEN_PREFIX}refresh`;
    const headers = await sessionWith('unreachable-refresh', 'e2e-refresh-pending-access', refreshToken, 60 * 60 * 1000);
    const tokenCalls = async () => ((await (await fetch(`${DISCORD_URL}/__test/calls`)).json()) as { path: string }[])
      .filter((c) => c.path === '/api/oauth2/token').length;
    const before = await tokenCalls();
    const res = await request.get(guildPath(''), { headers, maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(await tokenCalls()).toBeGreaterThan(before);   // Refresh wurde wirklich versucht
    expect(await sessionExists('unreachable-refresh')).toBe(true);
    await cleanup('unreachable-refresh');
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

test.describe('Token-Endpunkt gedrosselt (429)', () => {
  const STATE_COOKIE = '__Host-nexus_oauth_state';
  const STATE = 'c'.repeat(64);

  async function tokenCalls(): Promise<number> {
    const calls: { path: string }[] = await (await fetch(`${DISCORD_URL}/__test/calls`)).json();
    return calls.filter((c) => c.path === '/api/oauth2/token').length;
  }

  const callback = (request: APIRequestContext, code: string) =>
    request.get(`/auth/callback/?code=${code}&state=${STATE}`, {
      headers: { Cookie: `${STATE_COOKIE}=${STATE}` },
      maxRedirects: 0,
    });

  test('Login: nach einer 429 fragt das Dashboard Discord erst nach Retry-After wieder', async ({ request }) => {
    const before = await tokenCalls();
    expect((await callback(request, 'throttled-code')).headers()['location']).toBe('/?login_error=failed');
    expect(await tokenCalls()).toBe(before + 1);

    // Weitere Callbacks (auch mit gültigem Code) gehen nicht mehr an Discord
    for (let i = 0; i < 5; i++) {
      expect((await callback(request, 'good-code')).headers()['location']).toBe('/?login_error=failed');
    }
    expect(await tokenCalls()).toBe(before + 1);

    // Nach Retry-After (1 s im Fake) klappt der Login wieder
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const res = await callback(request, 'good-code');
    expect(res.headers()['location']).toBe('/');
    expect(await tokenCalls()).toBe(before + 2);
    const sessionId = (res.headers()['set-cookie'] ?? '').match(new RegExp(`${SESSION_COOKIE}=([0-9a-f]{64})`))?.[1];
    expect(sessionId).toBeTruthy();
    await dbQuery('DELETE FROM dashboard_sessions WHERE id = ?', [hashed(sessionId!)]);
  });

  test('Sperre: Dauer aus Retry-After, ohne Angabe 60 s, höchstens 1 h', () => {
    const response = (status: number, retryAfter?: string) =>
      ({ status, headers: new Headers(retryAfter ? { 'retry-after': retryAfter } : {}) });
    const start = 1_800_000_000_000;

    const block = new RetryAfterBlock();
    block.record(response(400), start);
    block.record(response(401), start);
    expect(block.blocked(start)).toBe(false);   // nur 429 sperrt

    block.record(response(429, '2.5'), start);
    expect(block.blocked(start + 2_499)).toBe(true);
    expect(block.blocked(start + 2_500)).toBe(false);

    const noHeader = new RetryAfterBlock();
    noHeader.record(response(429), start);
    expect(noHeader.blocked(start + 59_999)).toBe(true);
    expect(noHeader.blocked(start + 60_000)).toBe(false);

    const huge = new RetryAfterBlock();
    huge.record(response(429, '999999'), start);
    expect(huge.blocked(start + 60 * 60 * 1000)).toBe(false);

    // Eine spätere, kürzere 429 verkürzt die Sperre nicht
    const longer = new RetryAfterBlock();
    longer.record(response(429, '30'), start);
    longer.record(response(429, '1'), start + 1_000);
    expect(longer.blocked(start + 20_000)).toBe(true);
  });
});
