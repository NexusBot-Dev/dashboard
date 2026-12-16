import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, guildPath } from './support/helpers';
import { GUILD_ID } from './support/env.mjs';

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
