import { createHash } from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { botCalls, dbQuery, login, resetBot, t } from './support/helpers';
import { APP_URL, OWNER_ID, SESSION_ENCRYPTION_KEY } from './support/env.mjs';

// Admin-Bereich (/admin/, src/pages/admin/index.astro): Kontingente und Kennzahlen, nur für OWNER_DISCORD_ID.
// Alle anderen bekommen ein 404 wie für eine Seite, die es nicht gibt — und der Bot wird gar nicht erst gefragt.

const OWNER_SESSION_ID = 'e2e-owner-session';

test.use({ extraHTTPHeaders: { 'Accept-Language': 'de' } });

test.beforeAll(async () => {
  process.env.NEXUS_SESSION_ENCRYPTION_KEY = SESSION_ENCRYPTION_KEY;   // crypto.ts liest den Schlüssel beim Import
  const { encrypt } = await import('../../src/lib/crypto');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await dbQuery(
    `REPLACE INTO dashboard_sessions (id, discord_user_id, username, global_name, access_token, refresh_token, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [createHash('sha256').update(OWNER_SESSION_ID).digest('hex'), OWNER_ID, 'owner', 'Owner',
      encrypt('e2e-owner-access-token'), encrypt('e2e-owner-refresh-token'), expiresAt],
  );
});

test.beforeEach(async () => {
  await resetBot();
});

async function ownerPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ locale: 'de-DE' });
  await login(context, OWNER_SESSION_ID);
  return context.newPage();
}

const section = (page: Page, name: string) => page.locator(`[data-admin-section="${name}"]`);

test('für alle anderen gibt es den Bereich nicht', async ({ page, context, request }) => {
  await login(context);
  const res = await page.goto('/admin/');
  expect(res!.status()).toBe(404);
  expect(await page.content()).not.toContain(t('admin.title'));

  // Kein Link im Benutzermenü
  await page.goto('/server/');
  await page.locator('#user-menu-btn').click();
  await expect(page.locator('#user-dropdown')).toBeVisible();
  await expect(page.locator('#admin-link')).toHaveCount(0);

  // Ohne Login wie jede geschützte Seite: zum Login (API-Pfade unter /api/admin/: Test unten)
  const anonymous = await request.get(`${APP_URL}/admin/`, { headers: { Cookie: '' }, maxRedirects: 0 });
  expect(anonymous.status()).toBe(302);

  expect(await botCalls('admin/overview')).toHaveLength(0);
});

test('der Owner sieht Kontingente und Kennzahlen', async ({ browser }) => {
  const page = await ownerPage(browser);
  await page.goto('/server/');
  await page.locator('#user-menu-btn').click();
  await page.locator('#admin-link').click();
  await page.waitForURL('**/admin/');

  await expect(page.locator('h1')).toHaveText(t('admin.title'));
  await expect(section(page, 'twitch')).toContainText(t('admin.twitch_cost', { cost: '6', max: '10.000' }));
  // Lesbare Namen, der technische Name dahinter; kleiner Verbrauch als „< 1 %“ statt „0 %“
  await expect(section(page, 'twitch')).toContainText(`${t('admin.twitch_statuses.webhook_callback_verification_failed')} (webhook_callback_verification_failed): 1`);
  await expect(section(page, 'twitch')).toContainText(`${t('admin.twitch_statuses.enabled')} (enabled): 5`);
  await expect(section(page, 'twitch')).toContainText('· < 1 %');
  await expect(section(page, 'kick')).toContainText(`${t('admin.kick_events.livestream_status_updated')} (livestream.status.updated): 2 · < 1 %`);
  await expect(section(page, 'youtube')).toContainText(t('admin.youtube_units', { units: '7.500', quota: '10.000' }) + ' · 75 %');
  await expect(page.locator('[data-admin-value="guilds"]')).toHaveText('42');
  await expect(page.locator('[data-admin-value="streamers"]')).toHaveText('twitch: 2 · kick: 2');
  await expect(section(page, 'discord')).toContainText(t('admin.discord_invalid', { count: '0', limit: '2.500' }));

  // Zurück in die Serververwaltung, ohne die Adresse von Hand zu ändern
  await page.locator('#admin-back').click();
  await page.waitForURL('**/server/');

  const [call] = await botCalls('admin/overview');
  expect(call.body).toEqual({ acting_user_id: OWNER_ID });   // kein Server, nur die eigene ID
  await page.context().close();
});

test('fällt der Bot oder eine Plattform aus, bleibt der Rest sichtbar', async ({ browser }) => {
  const page = await ownerPage(browser);
  await resetBot({ 'admin/overview': { data: {
    twitch: { ok: false }, kick: { ok: true, by_event: {}, limit_per_event: 10000 },
    youtube: { ok: true, units: 0, daily_quota: 10000, last_quota_exceeded: '2026-12-16T08:00:00+00:00' },
    bot: { guilds: 1, latency_ms: null, streamers: {} }, cached_seconds: 60,
  } } });
  await page.goto('/admin/');
  await expect(section(page, 'twitch')).toContainText(t('admin.unavailable'));
  await expect(section(page, 'kick')).toContainText(t('admin.kick_none'));
  await expect(section(page, 'youtube')).toContainText(t('admin.youtube_exceeded', { date: '' }).trim());

  await resetBot({ 'admin/overview': { status: 500, error: 'internal_error' } });
  await page.goto('/admin/');
  await expect(page.locator('[data-admin-error]')).toHaveText(t('admin.bot_unavailable'));
  await expect(section(page, 'discord')).toBeVisible();   // kommt vom Dashboard selbst
  await page.context().close();
});

test('unbekannte Namen von Twitch und Kick erscheinen so, wie sie kommen', async ({ browser }) => {
  const page = await ownerPage(browser);
  await resetBot({ 'admin/overview': { data: {
    twitch: { ok: true, total: 1, total_cost: 0, max_total_cost: 10000, statuses: { brand_new_status: 1 } },
    kick: { ok: true, by_event: { 'chat.message.sent': 3 }, limit_per_event: 10000 },
    youtube: { ok: true, units: 0, daily_quota: 10000, last_quota_exceeded: null },
    bot: { guilds: 1, latency_ms: 10, streamers: {} }, cached_seconds: 60,
  } } });
  await page.goto('/admin/');
  await expect(page.locator('[data-admin-value="twitch-statuses"]')).toHaveText('(brand_new_status): 1');
  await expect(page.locator('[data-admin-value="kick-events"]')).toContainText('(chat.message.sent): 3 · < 1 %');
  await expect(section(page, 'twitch')).toContainText('· 0 %');   // wirklich nichts verbraucht: 0 %
  await page.context().close();
});

test('ohne Owner-Recht sieht /admin/ genauso aus wie eine Seite, die es nicht gibt', async ({ page, context }) => {
  await login(context);
  const fetchPage = (path: string) => page.evaluate(async (url) => {
    const res = await fetch(url, { headers: { Accept: 'text/html' } });
    return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
  }, path);
  const postApi = (path: string) => page.evaluate(async (url) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
  }, path);

  await page.goto('/server/');
  const missing = await fetchPage('/gibt-es-nicht/');
  expect(missing.status).toBe(404);
  for (const path of ['/admin/', '/admin/irgendwas/']) {
    expect(await fetchPage(path), path).toEqual(missing);   // gleicher Status, gleicher Typ, gleiche Seite
  }
  const missingApi = await postApi('/api/gibt-es-nicht/');
  expect(await postApi('/api/admin/overview')).toEqual(missingApi);
  expect(await botCalls('admin/overview')).toHaveLength(0);
});
