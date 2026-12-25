import { devices, expect, test } from '@playwright/test';
import { guildPath, login, resetBot } from './support/helpers';

// „Bearbeiten“, „Löschen“ & Co. an Listeneinträgen (.row-action in src/styles/global.css): groß genug zum Treffen

const PAGES = ['embeds/', 'welcome/', 'giveaways/', 'levels/', 'reaction-roles/', 'tickets/', 'stream-alerts/', 'moderation/'];
const { defaultBrowserType: _, ...pixel } = devices['Pixel 5'];

for (const [name, options, minHeight] of [['Maus', {}, 32], ['Touch', pixel, 40]] as const) {
  test(`${name}: mindestens ${minHeight} px hoch, nichts läuft aus der Karte`, async ({ browser }) => {
    const context = await browser.newContext({ locale: 'de-DE', ...options });
    await resetBot();
    await login(context);
    const page = await context.newPage();
    for (const sub of PAGES) {
      await page.goto(guildPath(sub));
      const actions = await page.locator('main .row-action:visible').evaluateAll((all) => all.map((el) => {
        const box = el.getBoundingClientRect();
        const card = el.closest('.rounded-lg.border, .glass-panel')!.getBoundingClientRect();
        return { text: el.textContent!.trim(), height: box.height, inside: box.left >= card.left && box.right <= card.right };
      }));
      expect(actions.length, sub).toBeGreaterThan(0);
      for (const action of actions) {
        expect(action.height, `${sub} ${action.text}`).toBeGreaterThanOrEqual(minHeight);
        expect(action.inside, `${sub} ${action.text}`).toBe(true);
      }
    }
    await context.close();
  });
}

test('Handy: Name bleibt neben ID und Knopf lesbar', async ({ browser }) => {
  const context = await browser.newContext({ ...pixel, locale: 'de-DE' });
  await resetBot();
  await login(context);
  const page = await context.newPage();
  await page.goto(guildPath('moderation/'));
  const name = page.locator('[data-list="bans"] [data-search-value] span.font-medium').first();
  expect(await name.evaluate((el) => el.clientWidth >= Math.min(el.scrollWidth, 60) && el.clientWidth > 0)).toBe(true);
  await context.close();
});
