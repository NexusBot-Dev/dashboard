import { expect, test, type Page } from '@playwright/test';
import { guildPath, login, resetBot, t } from './support/helpers';
import { defaultBotData } from './support/fixtures.mjs';
import { PREMIUM_STORE_URL } from '../../src/config';

// „Premium“ neben gesperrten Funktionen führt zum Abo (src/components/PremiumLink.astro)

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

const links = (page: Page) => page.locator('main [data-premium-link]');

test('ohne Premium: kein Label ohne Link, alle führen zum Abo', async ({ page }) => {
  for (const sub of ['embeds/', 'welcome/', 'tickets/', 'stream-alerts/', 'reaction-roles/', 'settings/', 'automod/']) {
    await page.goto(guildPath(sub));
    const labels = await page.locator('main span.rounded-full').evaluateAll((all) => all
      .filter((el) => el.textContent!.trim() === 'Premium').map((el) => Boolean(el.closest('a'))));
    expect(labels.every(Boolean), sub).toBe(true);
    for (const link of await links(page).all()) {
      await expect(link).toHaveText('Premium');
      await expect(link).toHaveAttribute('href', PREMIUM_STORE_URL);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    }
    if (sub !== 'automod/') expect(await links(page).count(), sub).toBeGreaterThan(0);
  }
});

test('gesperrter Zeitplan bei Embeds: Hinweis mit Link', async ({ page }) => {
  await page.goto(guildPath('embeds/'));
  await page.locator('[data-schedule-btn]').first().click();
  const form = page.locator('#schedule-form');
  await expect(form).toContainText(t('embeds.premium_scheduling_desc'));
  await expect(form.locator('[data-premium-link]')).toBeVisible();
});

test('Texthinweise bleiben vollständig, nur „Premium“ ist der Link', async ({ page }) => {
  await page.goto(guildPath('reaction-roles/'));
  await page.locator('#new-message-btn').click();
  const label = page.locator('label[for="new-msg-display-mode"]');
  await expect(label).toContainText(t('reaction_roles.premium_dropdown_hint'));
  await expect(label.locator('[data-premium-link]')).toHaveText('Premium');
});

test('mit Premium: keine Kauf-Links auf der Seite', async ({ page }) => {
  await resetBot({ 'embeds/list': { data: { ...defaultBotData['embeds/list'], premium_active: true } } });
  await page.goto(guildPath('embeds/'));
  await expect(links(page)).toHaveCount(0);
});
