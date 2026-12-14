import { createHash } from 'node:crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { dbQuery, login, t, SESSION_COOKIE } from './support/helpers';
import { APP_URL, DISCORD_URL, SESSION_ENCRYPTION_KEY, UNREACHABLE_TOKEN_PREFIX } from './support/env.mjs';

// „Überall abmelden“ (auth/logout-all.ts): alle Sessions des Discord-Nutzers weg, Tokens bei Discord widerrufen.
// Jeder Test nimmt eigene Nutzer-IDs — die gemeinsame Test-Session (USER_ID) darf hier nicht mit verschwinden.

test.use({ extraHTTPHeaders: { 'Accept-Language': 'de' } });

const hashed = (sessionId: string) => createHash('sha256').update(sessionId).digest('hex');
const FORM = { 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/x-www-form-urlencoded' };

/** Session wie nach einem Login; das Refresh-Token heißt wie die Session, damit sich Widerrufe zuordnen lassen */
async function session(sessionId: string, userId: string, refreshToken = `e2e-refresh-${sessionId}`) {
  process.env.NEXUS_SESSION_ENCRYPTION_KEY = SESSION_ENCRYPTION_KEY;   // crypto.ts liest den Schlüssel beim Import
  const { encrypt } = await import('../../src/lib/crypto');
  await dbQuery(
    `INSERT INTO dashboard_sessions (id, discord_user_id, username, global_name, access_token, refresh_token, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [hashed(sessionId), userId, 'testuser', 'Test User', encrypt(`e2e-access-${sessionId}`), encrypt(refreshToken),
      new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)],   // > 1 Tag → kein Token-Refresh
  );
  return refreshToken;
}

async function sessionExists(sessionId: string): Promise<boolean> {
  return (await dbQuery('SELECT id FROM dashboard_sessions WHERE id = ?', [hashed(sessionId)])).length > 0;
}

type RevokeCall = { path: string; token: string; hint: string | null; clientId: string | null };
async function revokeCalls(...tokens: string[]): Promise<RevokeCall[]> {
  const calls: RevokeCall[] = await (await fetch(`${DISCORD_URL}/__test/calls`)).json();
  return calls.filter((c) => c.path === '/api/oauth2/token/revoke' && tokens.includes(c.token));
}

function logoutAll(request: APIRequestContext, sessionId?: string, headers: Record<string, string> = FORM) {
  return request.post('/auth/logout-all/', {
    headers: sessionId ? { ...headers, Cookie: `${SESSION_COOKIE}=${sessionId}` } : headers,
    maxRedirects: 0,
  });
}

test.describe('Überall abmelden', () => {
  test('Button im Menü: alle Sessions des Nutzers weg, Tokens widerrufen, fremde Session bleibt', async ({ page, context }) => {
    const user = '500000000000000901';
    const tokenA = await session('e2e-all-a', user);
    const tokenB = await session('e2e-all-b', user);
    await session('e2e-all-other', '500000000000000902');

    await login(context, 'e2e-all-a');
    await page.goto('/server/');
    await page.locator('#user-menu-btn').click();
    await page.getByRole('button', { name: t('common.logout_all'), exact: true }).click();
    await page.waitForURL(`${APP_URL}/`);

    expect((await context.cookies()).map((c) => c.name)).not.toContain(SESSION_COOKIE);
    expect(await sessionExists('e2e-all-a')).toBe(false);
    expect(await sessionExists('e2e-all-b')).toBe(false);
    expect(await sessionExists('e2e-all-other')).toBe(true);

    const calls = await revokeCalls(tokenA, tokenB);
    expect(calls.map((c) => c.token).sort()).toEqual([tokenA, tokenB].sort());
    for (const call of calls) {
      expect(call.hint).toBe('refresh_token');
      expect(call.clientId).toBe('400000000000000001');
    }
  });

  test('Discord antwortet nicht: Sessions sind trotzdem gelöscht', async ({ request }) => {
    const user = '500000000000000903';
    const token = await session('e2e-all-down-a', user, `${UNREACHABLE_TOKEN_PREFIX}all-down-a`);
    await session('e2e-all-down-b', user, `${UNREACHABLE_TOKEN_PREFIX}all-down-b`);

    const res = await logoutAll(request, 'e2e-all-down-a');
    expect(res.status()).toBe(302);
    expect(res.headers()['location']).toBe('/');
    expect(await sessionExists('e2e-all-down-a')).toBe(false);
    expect(await sessionExists('e2e-all-down-b')).toBe(false);
    expect(await revokeCalls(token)).toHaveLength(1);   // versucht, aber ohne Antwort
  });

  test('normales Abmelden: nur diese Session, kein Widerruf bei Discord', async ({ request }) => {
    const user = '500000000000000904';
    const token = await session('e2e-single-a', user);
    await session('e2e-single-b', user);

    const res = await request.post('/auth/logout/', {
      headers: { ...FORM, Cookie: `${SESSION_COOKIE}=e2e-single-a` },
      maxRedirects: 0,
    });
    expect(res.status()).toBe(302);
    expect(await sessionExists('e2e-single-a')).toBe(false);
    expect(await sessionExists('e2e-single-b')).toBe(true);
    expect(await revokeCalls(token)).toHaveLength(0);
  });

  test('ohne oder mit unbekannter Session: nur Weiterleitung, nichts gelöscht', async ({ request }) => {
    await session('e2e-all-bystander', '500000000000000905');
    for (const sessionId of [undefined, 'e2e-all-unknown']) {
      const res = await logoutAll(request, sessionId);
      expect(res.status()).toBe(302);
      expect(res.headers()['location']).toBe('/');
    }
    expect(await sessionExists('e2e-all-bystander')).toBe(true);
  });

  test('von fremder Seite abgewiesen: Sessions bleiben, kein Widerruf', async ({ request }) => {
    const token = await session('e2e-all-foreign', '500000000000000906');
    const res = await logoutAll(request, 'e2e-all-foreign', { ...FORM, 'Sec-Fetch-Site': 'cross-site' });
    expect(res.status()).toBe(403);
    expect(await sessionExists('e2e-all-foreign')).toBe(true);
    expect(await revokeCalls(token)).toHaveLength(0);
  });
});
