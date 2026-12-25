import { expect, test, type Page } from '@playwright/test';
import { dbQuery, guildPath, login, resetBot, t } from './support/helpers';
import { GUILD_ID, TEST_GUILD_MODULES } from './support/env.mjs';

// Punkte in der Sidebar (src/components/Sidebar.astro): welche Module an sind — auch gleich nach dem Umschalten

const setModules = (changes: Record<string, boolean>) =>
  dbQuery('UPDATE guild_settings SET modules = ? WHERE guild_id = ?', [JSON.stringify({ ...TEST_GUILD_MODULES, ...changes }), GUILD_ID]);
const link = (page: Page, sub: string) => page.locator(`#sidebar a[href="/server/${GUILD_ID}/${sub}"]`);
const dot = (page: Page, sub: string) => link(page, sub).locator('[data-nav-modules]');

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});
test.afterEach(() => setModules({}));

test('Punkt an bei aktiven Modulen, grau bei ausgeschalteten, keiner bei immer aktiven Seiten', async ({ page }) => {
  await setModules({ boosts: true });   // Welcome & Boosts: an, sobald eines der drei Module an ist
  await page.goto(guildPath(''));
  for (const [sub, on] of Object.entries({
    'levels/': false, 'stream-alerts/': true, 'welcome/': true, 'reaction-roles/': false, 'automod/': false, 'tickets/': true,
  })) {
    await expect(dot(page, sub), sub).toHaveAttribute('data-on', String(on));
    await expect(link(page, sub), sub).toHaveAccessibleName(new RegExp(`\\(${t(on ? 'modules.state_on' : 'modules.state_off')}\\)$`));
  }
  for (const sub of ['', 'moderation/', 'embeds/', 'giveaways/', 'settings/']) await expect(dot(page, sub), sub || 'Übersicht').toHaveCount(0);
});

test('Umschalten zieht den Punkt sofort nach, ein Fehler nicht', async ({ page }) => {
  await page.goto(guildPath('levels/'));
  await page.locator('[data-module-switch="levels"]').click();
  await expect(dot(page, 'levels/')).toHaveAttribute('data-on', 'true');

  await resetBot({ 'modules/toggle': { status: 400, error: 'Geht nicht' } });
  await page.locator('[data-module-switch="levels"]').click();
  await expect(page.locator('[data-toast]')).toContainText('Geht nicht');
  await expect(dot(page, 'levels/')).toHaveAttribute('data-on', 'true');
});

test('Welcome & Boosts: aus erst, wenn alle Module der Seite aus sind', async ({ page }) => {
  await setModules({ welcome: true, boosts: true });
  await page.goto(guildPath('welcome/'));
  await page.locator('[data-module-switch="welcome"]').click();
  await expect(page.locator('[data-module-switch="welcome"]')).toHaveAttribute('aria-checked', 'false');
  await expect(dot(page, 'welcome/')).toHaveAttribute('data-on', 'true');   // Boosts läuft noch
  await page.locator('#tab-boosts').click();
  await page.locator('[data-module-switch="boosts"]').click();
  await expect(dot(page, 'welcome/')).toHaveAttribute('data-on', 'false');
});
