import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, guildPath } from './support/helpers';
import { GUILD_ID } from './support/env.mjs';
import { defaultBotData } from './support/fixtures.mjs';

// Serverwechsel oben links (src/components/TopHeader.astro, Verhalten: src/scripts/top-header.ts):
// öffnet per Klick, schließt bei Klick daneben und mit Escape — auch nach Seitenwechseln ohne Neuladen.

const button = (page: Page) => page.locator('#server-switcher-btn');
const menu = (page: Page) => page.locator('#server-switcher-dropdown');

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

async function opensAndCloses(page: Page) {
  await expect(menu(page)).toBeHidden();
  await button(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toContainText('Zweiter Server');   // der andere Server des Test-Users
  await page.locator('main h1').first().click();   // Klick daneben (Überschrift: fängt nichts ab)
  await expect(menu(page)).toBeHidden();

  await button(page).click();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
}

test('öffnen, Klick daneben und Escape schließen', async ({ page }) => {
  await page.goto(guildPath(''));
  await opensAndCloses(page);
});

test('nach Seitenwechseln ohne Neuladen genauso (kein doppelter Klick-Handler)', async ({ page }) => {
  await page.goto(guildPath(''));
  for (const sub of ['levels/', 'settings/']) {
    await page.locator(`aside a[href="/server/${GUILD_ID}/${sub}"]`).first().click();
    await page.waitForURL(`**/server/${GUILD_ID}/${sub}`);
    await opensAndCloses(page);
  }
});

test('Bot offline: Name und Icon des Servers kommen von Discord statt „Server 1000…“', async ({ page }) => {
  await resetBot(Object.fromEntries(Object.keys(defaultBotData).map((key) => [key, { status: 503, error: 'offline' }])));
  for (const sub of ['levels/', 'welcome/', 'reaction-roles/', 'automod/', 'tickets/', 'stream-alerts/', 'giveaways/', 'embeds/', 'moderation/', 'settings/']) {
    await page.goto(guildPath(sub), { waitUntil: 'domcontentloaded' });
    // Name ohne das Icon davor: Dafür steht der erste Buchstabe da, solange noch Infos vom Bot im Zwischenspeicher sind
    await expect(button(page).locator('span'), sub).toHaveText('Testserver');
  }
  await page.goto(guildPath(''));   // die Übersicht wird nicht zwischengespeichert
  await expect(page.locator('main h1')).toHaveText('Testserver');
  await expect(button(page).locator('img')).toHaveAttribute('src', `https://cdn.discordapp.com/icons/${GUILD_ID}/e2eicon.png`);
});
