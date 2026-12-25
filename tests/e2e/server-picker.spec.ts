import { expect, test } from '@playwright/test';
import { login, resetBot, t } from './support/helpers';

// Serverauswahl (src/pages/server/index.astro): ein Server mit Nexus, einer ohne

test('„Konfigurieren“ und „Bot einladen“ sind gleich groß und füllen die Karte', async ({ page, context }) => {
  await resetBot();
  await login(context);
  await page.goto('/server/');
  const size = async (text: string) => {
    const button = page.locator('main a div', { hasText: new RegExp(`^\\s*${text}\\s*$`) }).last();
    const box = (await button.boundingBox())!;
    const card = (await button.locator('xpath=ancestor::a').boundingBox())!;
    return { width: Math.round(box.width), height: Math.round(box.height), share: Math.round((box.width / card.width) * 10) };
  };
  const configure = await size(t('server_picker.configure_btn'));
  expect(configure).toEqual(await size(t('server_picker.invite_bot_btn')));
  expect(configure.share).toBeGreaterThanOrEqual(8);
});
