import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, dbQuery, t } from './support/helpers';
import { APP_URL, GUILD_ID, SECOND_GUILD_ID } from './support/env.mjs';
import { GOTO_TARGETS } from '../../src/lib/goto';

// Direktlinks ins Dashboard (src/lib/goto.ts): dashboard.trynexus.de/?goto=shield bzw. /server/?goto=shield.
// Nach Login und Serverauswahl geht es direkt zur passenden Seite; mit nur einem Server ohne Auswahl.

const GOTO_COOKIE = '__Host-nexus_goto';
const gotoCookie = async (page: Page) => (await page.context().cookies()).find((c) => c.name === GOTO_COOKIE);

test.beforeEach(async ({ context }) => {
  await resetBot();
  await dbQuery('DELETE FROM guild_settings WHERE guild_id = ?', [SECOND_GUILD_ID]);
  await login(context);
});

test.afterAll(async () => {
  await dbQuery('DELETE FROM guild_settings WHERE guild_id = ?', [SECOND_GUILD_ID]);
});

test('ein Server mit Nexus: /server/?goto=shield führt direkt zum Shield-Tab', async ({ page }) => {
  await page.goto('/server/?goto=shield');
  await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/automod/#shield$`));
  await expect(page.locator('#tab-shield')).toHaveAttribute('aria-selected', 'true');
  expect(await gotoCookie(page)).toBeUndefined();   // einmal benutzt, dann weg
});

test('auch über die Startseite: /?goto=stream-schedule', async ({ page }) => {
  await page.goto('/?goto=stream-schedule');
  await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/stream-alerts/#schedule$`));
  await expect(page.locator('#tab-schedule')).toHaveAttribute('aria-selected', 'true');
});

test('/server/?goto=warnings führt direkt zum Verwarnungen-Tab der Moderation', async ({ page }) => {
  await page.goto('/server/?goto=warnings');
  await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/moderation/#warnings$`));
  await expect(page.locator('#tab-warnings')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#tab-panel-warnings')).toBeVisible();
  await expect(page.locator('#tab-panel-bans')).toBeHidden();
});

test('mehrere Server mit Nexus: Auswahl mit Hinweis, Links führen zum Ziel', async ({ page }) => {
  await dbQuery('INSERT INTO guild_settings (guild_id, setup_complete) VALUES (?, 1)', [SECOND_GUILD_ID]);
  await page.goto('/server/?goto=tickets');
  await expect(page).toHaveURL(/\/server\/\?goto=tickets$/);
  await expect(page.locator('[data-goto-hint]')).toHaveText(t('server_picker.goto_hint'));
  await expect(page.locator(`a[href="/server/${GUILD_ID}/tickets/"]`)).toBeVisible();
  await expect(page.locator(`a[href="/server/${SECOND_GUILD_ID}/tickets/"]`)).toBeVisible();

  await page.locator(`a[href="/server/${SECOND_GUILD_ID}/tickets/"]`).click();
  await expect(page).toHaveURL(new RegExp(`/server/${SECOND_GUILD_ID}/tickets/$`));
});

test('Server ohne Nexus behalten den Einladungs-Link', async ({ page }) => {
  await page.goto('/server/');   // ohne goto: zweiter Server ist hier ohne Nexus
  const invite = page.locator(`a[href*="guild_id=${SECOND_GUILD_ID}"]`);
  await expect(invite).toBeVisible();
  await page.goto(`/server/?goto=shield&refresh=1`);
  await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/automod/#shield$`));   // nur einer hat Nexus
});

test('kein Server mit Nexus: Auswahl bleibt, Einladungs-Links bleiben Einladungs-Links', async ({ page }) => {
  await dbQuery('UPDATE guild_settings SET left_at = NOW() WHERE guild_id = ?', [GUILD_ID]);
  try {
    await page.goto('/server/?goto=shield&refresh=1');
    await expect(page).toHaveURL(/\/server\/\?goto=shield/);
    for (const id of [GUILD_ID, SECOND_GUILD_ID]) {
      await expect(page.locator(`a[href*="guild_id=${id}"]`)).toBeVisible();
      await expect(page.locator(`a[href="/server/${id}/automod/#shield"]`)).toHaveCount(0);
    }
  } finally {
    await dbQuery('UPDATE guild_settings SET left_at = NULL WHERE guild_id = ?', [GUILD_ID]);
  }
});

test('nicht eingeloggt: Ziel übersteht den Login', async ({ page, request }) => {
  // 1. Ohne Session: Weiterleitung zum Login, Ziel wird im Cookie gemerkt
  const res = await request.get('/server/?goto=tickets', { maxRedirects: 0, headers: { Cookie: '' } });
  expect(res.status()).toBe(302);
  expect(res.headers()['location']).toMatch(/\/auth\/login/);
  const setCookie = res.headers()['set-cookie'] ?? '';
  expect(setCookie).toContain(`${GOTO_COOKIE}=tickets`);
  expect(setCookie).toMatch(/HttpOnly/i);
  expect(setCookie).toMatch(/Max-Age=600/i);

  // 2. Nach dem Login leitet der Callback auf „/“ – mit dem gemerkten Ziel geht es direkt weiter
  await page.context().addCookies([{ name: GOTO_COOKIE, value: 'tickets', domain: new URL(APP_URL).hostname, path: '/', secure: true }]);
  await page.goto('/');
  await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/tickets/$`));
  expect(await gotoCookie(page)).toBeUndefined();

  // 3. Danach ist die Serverauswahl wieder normal
  await page.goto('/server/');
  await expect(page).toHaveURL(/\/server\/$/);
  await expect(page.locator('[data-goto-hint]')).toHaveCount(0);
});

for (const bad of ['https://evil.example', '//evil.example', '../settings', 'automod/../x', '__proto__', 'constructor', 'toString', 'SHIELD', '']) {
  test(`unbekanntes Ziel ${JSON.stringify(bad)}: normale Serverauswahl, nichts gemerkt`, async ({ page }) => {
    await page.goto(`/server/?goto=${encodeURIComponent(bad)}`);
    await expect(page.locator('[data-goto-hint]')).toHaveCount(0);
    await expect(page.locator(`a[href="/server/${GUILD_ID}/"]`)).toBeVisible();
    expect(await gotoCookie(page)).toBeUndefined();
  });
}

test('alle Ziele zeigen auf existierende Seiten und Tabs', async ({ page }) => {
  for (const [key, path] of Object.entries(GOTO_TARGETS)) {
    const [pagePath, tab] = path.split('#');
    const response = await page.goto(`/server/${GUILD_ID}/${pagePath}`);
    expect(response?.status(), key).toBe(200);
    if (tab) await expect(page.locator(`#tab-panel-${tab}`), key).toBeAttached();
  }
});
