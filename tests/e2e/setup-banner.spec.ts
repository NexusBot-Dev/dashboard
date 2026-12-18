import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, guildPath, dbQuery, t } from './support/helpers';
import { GUILD_ID } from './support/env.mjs';

// Hinweis auf der Server-Übersicht, solange Nexus nicht eingerichtet ist (guild_settings.setup_complete).
// Eingerichtet ist Nexus nach /setup — oder sobald jemand hier Module oder Einstellungen speichert (setzt der Bot).

const banner = (page: Page) => page.locator('[data-setup-banner]');
const setComplete = (done: boolean) =>
  dbQuery('UPDATE guild_settings SET setup_complete = ? WHERE guild_id = ?', [done ? 1 : 0, GUILD_ID]);

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

test.afterAll(async () => {
  await setComplete(true);
});

test('nicht eingerichtet: nennt /setup und die Module hier im Dashboard', async ({ page }) => {
  await setComplete(false);
  await page.goto(guildPath(''));
  await expect(banner(page)).toBeVisible();
  await expect(banner(page)).toContainText(t('overview.setup_incomplete_title'));
  await expect(banner(page).locator('code')).toHaveText('/setup');
  await expect(banner(page)).toContainText(t('overview.setup_incomplete_suffix'));
});

test('eingerichtet: kein Hinweis', async ({ page }) => {
  await setComplete(true);
  await page.goto(guildPath(''));
  await expect(page.locator('[data-module-status]').first()).toBeVisible();   // Seite ist geladen
  await expect(banner(page)).toHaveCount(0);
});
