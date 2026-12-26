import { expect, test, type Page } from '@playwright/test';
import { collectDialogs, guildPath, login, resetBot, t } from './support/helpers';
import { AUTOMOD_STATUS } from './support/fixtures.mjs';

// Markdown-Leiste (src/components/MarkdownToolbar.astro): über jedem Textfeld dieselbe, immer mit Emoji-Auswahl.
// Einfügen an der Cursor-Stelle, Zähler und Speichern: stream-alerts.spec.ts

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

/** Alle Leisten der Seite: Ziel, Knöpfe und ob direkt darunter das Textfeld steht */
const toolbars = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-md-toolbar]')].map((bar) => ({
  target: bar.dataset.mdToolbar!,
  buttons: [...bar.querySelectorAll('button')].map((b) => b.dataset.md ?? (b.hasAttribute('data-emoji-picker-toggle') ? 'emoji' : '?')).join(' '),
  aboveField: bar.nextElementSibling?.id === bar.dataset.mdToolbar && bar.nextElementSibling?.tagName === 'TEXTAREA',
})));

const search = (page: Page) => page.getByRole('combobox', { name: 'Suchen' });

async function pick(page: Page, target: string, name: string) {
  await page.locator(`[data-emoji-picker="${target}"] [data-emoji-picker-toggle]`).click();
  await search(page).fill(name);
  await page.getByRole('option', { name: new RegExp(`(^|, )${name}(,|$)`) }).click();
}

test('auf jeder Seite dieselbe Leiste, direkt über dem Textfeld', async ({ page }) => {
  const found: string[] = [];
  for (const sub of ['embeds/', 'giveaways/', 'welcome/', 'reaction-roles/', 'tickets/', 'automod/', 'stream-alerts/']) {
    await page.goto(guildPath(sub));
    for (const bar of await toolbars(page)) {
      expect(bar, bar.target).toEqual({
        target: bar.target, aboveField: true, buttons: 'bold italic underline strike h1 h2 h3 list code codeblock emoji',
      });
      found.push(bar.target);
    }
  }
  expect(found).toEqual(expect.arrayContaining([
    'embed-description-input', 'gw-description', 'welcome-message-textarea', 'boosts-message-textarea', 'new-msg-desc',
    'tickets-textarea', 'schedule-custom-text', 'edit-twitch-message', 'edit-youtube-uploads-message',
  ]));
  expect(found.some((target) => target.startsWith('honeypot-'))).toBe(true);
});

test('Embed: Server-Emoji landet im Text und als Bild in der Vorschau', async ({ page }) => {
  await page.goto(guildPath('embeds/'));
  await page.locator('#add-embed-btn').click();
  await page.locator('#embed-description-input').fill('Hallo ');
  await pick(page, 'embed-description-input', 'party');
  await expect(page.locator('#embed-description-input')).toHaveValue('Hallo <a:party:400000000000000002>');
  await expect(page.locator('main img[alt=":party:"]').first()).toBeVisible();
});

test('passt das Emoji nicht mehr hinein: Meldung, Text bleibt', async ({ page }) => {
  await page.goto(guildPath('welcome/'));
  await page.locator('[data-message-editor="welcome"] [data-role="add"]').click();
  const dialogs = collectDialogs(page);
  const text = 'x'.repeat(990);
  await page.locator('#welcome-message-textarea').fill(text);
  await pick(page, 'welcome-message-textarea', 'party');
  await expect(page.locator('#welcome-message-textarea')).toHaveValue(text);
  await expect.poll(() => dialogs).toEqual([t('emoji_picker.too_long', { max: 1000 })]);
});

test('Hinweistext in Ticket-Formularen: dieselbe Leiste, auch nach dem Umbauen der Felder', async ({ page }) => {
  await page.goto(guildPath('tickets/'));
  await page.locator('#tab-forms').click();
  await page.locator('[data-edit-form]').first().click();
  await page.locator('[data-field-type="0"]').selectOption('text');
  const area = page.locator('[data-form-field="0"] textarea');
  const id = async () => (await area.getAttribute('id'))!;
  expect((await toolbars(page)).find((bar) => bar.target !== 'tickets-textarea')).toEqual({
    target: await id(), aboveField: true, buttons: 'bold italic underline strike h1 h2 h3 list code codeblock emoji',
  });

  await area.fill('Wichtig');
  await area.selectText();
  await page.locator('[data-form-field="0"] [data-md="bold"]').click();
  await expect(area).toHaveValue('**Wichtig**');
  await expect(page.locator('#form-preview strong')).toHaveText('Wichtig');

  await page.locator('#add-field-btn').click();   // baut alle Felder neu
  await expect(area).toHaveValue('**Wichtig**');
  await area.press('End');
  await pick(page, await id(), 'party');
  await expect(area).toHaveValue('**Wichtig**<a:party:400000000000000002>');
  await expect(page.locator('#form-preview img[alt=":party:"]')).toBeVisible();
});

test('gesperrtes Textfeld: auch die Leiste ist gesperrt', async ({ page }) => {
  await resetBot({ 'automod/status': { data: {
    ...AUTOMOD_STATUS, honeypot_channel_id: '200000000000000001', honeypot_can_edit: false,
    honeypot_title: 'Falle', honeypot_text: 'Nicht schreiben',
  } } });
  await page.goto(guildPath('automod/'));
  const buttons = page.locator('[data-md-toolbar="honeypot-text-input"] button');
  await expect(page.locator('#honeypot-text-input')).toBeDisabled();
  expect(await buttons.evaluateAll((all) => all.map((b) => (b as HTMLButtonElement).disabled))).toEqual(Array(11).fill(true));
});
