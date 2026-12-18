import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, waitForBotCall, botCalls, collectDialogs, guildPath, t, dbQuery } from './support/helpers';
import { CHANNELS, ROLES, defaultBotData } from './support/fixtures.mjs';
import { GUILD_ID } from './support/env.mjs';

// Embeds: speichern, bearbeiten, löschen, sofort posten und (Premium) zeitgesteuert posten.
// Die Zeitzone liest die Seite direkt aus der DB.

const PAGE = guildPath('embeds/');
const XSS = '<img src=x onerror="window.__xss=1">';
const list = defaultBotData['embeds/list'];
const withPremium = { 'embeds/list': { data: { ...list, premium_active: true } } };

const row = (page: Page, id: number) => page.locator(`[data-embed-row="${id}"]`);
const form = (page: Page) => page.locator('#embed-form');
const expectNoXss = async (page: Page) => expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();

async function setGuild(values: Record<string, unknown> = {}) {
  const fields = { timezone: 'Europe/Berlin', ...values };
  await dbQuery(
    `UPDATE guild_settings SET ${Object.keys(fields).map((c) => `${c} = ?`).join(', ')} WHERE guild_id = ?`,
    [...Object.values(fields), GUILD_ID]
  );
}

async function fillForm(page: Page, { name, channel, title, description }: { name?: string; channel?: string; title?: string; description?: string }) {
  if (name !== undefined) await page.locator('#embed-name-input').fill(name);
  if (channel !== undefined) await page.locator('#embed-channel-select').selectOption(channel);
  if (title !== undefined) await page.locator('#embed-title-input').fill(title);
  if (description !== undefined) await page.locator('#embed-description-input').fill(description);
}

test.beforeEach(async ({ context }) => {
  await resetBot();
  await setGuild();
  await login(context);
});

test.afterAll(async () => {
  await setGuild({ timezone: 'UTC' });
});

test.describe('Übersicht', () => {
  test('zeigt die gespeicherten Embeds', async ({ page }) => {
    await page.goto(PAGE);
    await expect(page.getByText(t('embeds.embeds_count', { count: 2, limit: 3 }))).toBeVisible();

    await expect(row(page, 1)).toContainText('Regeln');
    await expect(row(page, 1)).toContainText(`#${CHANNELS[0].name}`);
    await expect(row(page, 1)).toContainText('Sei nett zu {user}'); // kurze Vorschau ohne Markdown-Zeichen
    await expect(row(page, 1)).not.toContainText('**');
    await expect(row(page, 2)).toContainText(`#${CHANNELS[1].name}`);
  });

  test('geplante Embeds zeigen den Zeitpunkt in der Zeitzone des Servers', async ({ page }) => {
    await page.goto(PAGE);
    // 12:45 UTC = 13:45 in Berlin (Winterzeit)
    await expect(row(page, 2)).toContainText(t('embeds.scheduled_for', { date: '02.01.2030, 13:45' }));
    await expect(row(page, 1).locator('[data-unschedule]')).toHaveCount(0);
  });

  test('keine Karte mehr zum Regel-Channel (/post_rules gibt es nicht mehr)', async ({ page }) => {
    await page.goto(PAGE);
    await expect(page.getByText(t('embeds.embeds_count', { count: 2, limit: 3 }))).toBeVisible();
    await expect(page.getByText('/post_rules')).toHaveCount(0);
    await expect(page.getByText('Regel-Channel')).toHaveCount(0);
  });

  test('ohne Bot-Daten erscheint der Offline-Hinweis und Erstellen ist gesperrt', async ({ page }) => {
    await resetBot({ 'embeds/list': { status: 500, error: 'internal_error' } });
    await page.goto(PAGE);
    await expect(page.getByText(t('common.bot_offline'))).toBeVisible();
    await expect(page.locator('#add-embed-btn')).toBeDisabled();
  });
});

// ─── Vorschau in der Liste: Emojis als Bild, Erwähnungen mit Namen, ohne Markdown ──────────────────────────

const EMOJI = '<:nexus_rules:155892015176273529>';
const UNKNOWN_ROLE = '999999999999999999';
const RICH = {
  id: 5, name: 'Server Rules', title: `${EMOJI} Server Rules & Guidelines`, channel_id: CHANNELS[0].id, scheduled_at: null,
  description: `### Regeln\n**Sei nett** zu <@&${ROLES[0].id}> in <#${CHANNELS[1].id}>, sagt <@123456789012345678>.\n`
    + `- Mehr im [Wiki](https://trynexus.de/wiki) · <@&${UNKNOWN_ROLE}> · <#200000000000000999>`,
};
const withEmbeds = (...embeds: object[]) => ({ 'embeds/list': { data: { ...list, embeds } } });
const description = (page: Page, id: number) => row(page, id).locator('[data-field="description"]');
const title = (page: Page, id: number) => row(page, id).locator('[data-field="title"]');
const RICH_PREVIEW = `Regeln Sei nett zu @${ROLES[0].name} in #${CHANNELS[1].name}, sagt @${t('embeds.mention_user')}. `
  + `• Mehr im Wiki · @${t('embeds.mention_unknown_role')} · #${t('embeds.mention_unknown_channel')}`;

test.describe('Vorschau in der Liste', () => {
  test('Emojis als Bild, Rollen und Channels mit Namen, Markdown und Links ohne Zeichen', async ({ page }) => {
    await resetBot(withEmbeds(RICH));
    await page.goto(PAGE);
    await expect(title(page, 5)).toHaveText('Server Rules & Guidelines');
    await expect(title(page, 5).locator('img')).toHaveAttribute('alt', ':nexus_rules:');
    await expect(description(page, 5)).toHaveText(RICH_PREVIEW);
  });

  // Rollen und Channels hält das Dashboard 30 s zwischengespeichert (src/lib/botApi.ts) — die Tests nutzen
  // deshalb die Standard-Rollen; HTML im Namen prüft der Channel aus den Fixtures (CHANNELS[2])
  test('Namen mit HTML bleiben Text', async ({ page }) => {
    await resetBot(withEmbeds({ ...RICH, description: `<#${CHANNELS[2].id}> ${XSS}` }));
    await page.goto(PAGE);
    await expect(description(page, 5)).toHaveText(`#${CHANNELS[2].name} ${XSS}`);
    await expect(description(page, 5).locator('img')).toHaveCount(0);
    await row(page, 5).locator('[data-edit-embed]').click();
    await expect(page.locator('#embed-preview .mention')).toHaveText(`#${CHANNELS[2].name}`);
    await expect(page.locator('#embed-preview img')).toHaveCount(0);
    await expectNoXss(page);
  });

  test('Formatierung nur paarweise: „__“ mitten im Wort und Emoji-Namen bleiben', async ({ page }) => {
    await resetBot(withEmbeds({ ...RICH, title: '<:a__b:155892015176273529> __init__ **fett', description: 'snake_case __a__ ~~weg~~ ||Spoiler||' }));
    await page.goto(PAGE);
    await expect(title(page, 5)).toHaveText('init **fett');
    await expect(title(page, 5).locator('img')).toHaveAttribute('alt', ':a__b:');
    await expect(description(page, 5)).toHaveText('snake_case a weg Spoiler');
  });

  test('nach dem Bearbeiten sieht die Zeile aus wie nach dem Neuladen', async ({ page }) => {
    await page.goto(PAGE);
    await row(page, 1).locator('[data-edit-embed]').click();
    await fillForm(page, { title: RICH.title, description: RICH.description });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/edit');
    await expect(title(page, 1)).toHaveText('Server Rules & Guidelines');
    await expect(title(page, 1).locator('img')).toHaveAttribute('alt', ':nexus_rules:');
    await expect(description(page, 1)).toHaveText(RICH_PREVIEW);
    // Text und Emojis jedes Felds, wie sie zu sehen sind
    const shown = () => row(page, 1).locator('[data-field]').evaluateAll((els) => els.map((el) => [
      el.textContent, ...Array.from(el.querySelectorAll('img'), (img) => `${img.alt} ${img.getAttribute('src')} ${img.className}`),
    ]));
    const edited = await shown();

    await resetBot(withEmbeds({ ...list.embeds[0], title: RICH.title, description: RICH.description }));
    await page.reload();
    expect(await shown()).toEqual(edited);
  });

  test('Vorschau im Formular zeigt Rollen und Channels mit Namen, Formatierung bleibt', async ({ page }) => {
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await fillForm(page, { description: `**fett** <@&${ROLES[0].id}> <#${CHANNELS[0].id}> <@&${UNKNOWN_ROLE}> <@123456789012345678>` });
    const preview = page.locator('#embed-preview');
    await expect(preview.locator('strong')).toHaveText('fett');
    await expect(preview.locator('.mention')).toHaveText([
      `@${ROLES[0].name}`, `#${CHANNELS[0].name}`, `@${t('embeds.mention_unknown_role')}`, `@${t('embeds.mention_user')}`,
    ]);
    await expect(preview).not.toContainText('<@');
  });
});

// ─── Suche: wie bei Bans und Timeouts, die Liste scrollt in sich ────────────────────────────────────────

test.describe('Suche', () => {
  const visibleRows = (page: Page) => page.locator('[data-embed-row]:visible');
  const search = (page: Page) => page.locator('#embeds-search');

  test('filtert nach Name, Titel, Text (mit Namen statt IDs) und Channel', async ({ page }) => {
    await resetBot(withEmbeds(...list.embeds, RICH));
    await page.goto(PAGE);
    await expect(visibleRows(page)).toHaveCount(3);
    for (const [query, ids] of [
      ['EVENT', [2]],                               // Name, ohne Groß/Klein
      ['guidelines', [5]],                          // Titel
      ['freitag', [2]],                             // Text
      [`@${ROLES[0].name}`, [5]],                   // Rolle mit Namen
      [`#${CHANNELS[0].name}`, [1, 5]],             // Channel der Zeile
    ] as const) {
      await search(page).fill(query);
      await expect(visibleRows(page)).toHaveCount(ids.length);
      for (const id of ids) await expect(row(page, id)).toBeVisible();
    }
    await search(page).fill(ROLES[0].id);            // IDs stehen nicht mehr im Text
    await expect(visibleRows(page)).toHaveCount(0);
    await expect(page.getByText(t('embeds.no_search_results'))).toBeVisible();
    await search(page).fill('');
    await expect(visibleRows(page)).toHaveCount(3);
    await expect(page.getByText(t('embeds.no_search_results'))).toBeHidden();
  });

  test('neue und bearbeitete Embeds gehorchen der Suche', async ({ page }) => {
    await page.goto(PAGE);
    await search(page).fill('regeln');
    await expect(visibleRows(page)).toHaveCount(1);

    await page.locator('#add-embed-btn').click();
    await fillForm(page, { name: 'Neu', channel: CHANNELS[0].id, description: 'Text' });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/add');
    await expect(row(page, 9)).toBeHidden();         // passt nicht zur Suche
    await expect(visibleRows(page)).toHaveCount(1);

    await row(page, 1).locator('[data-edit-embed]').click();
    await fillForm(page, { title: 'Ankündigung', description: 'Neu' });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/edit');
    await expect(row(page, 1)).toBeVisible();        // der Name „Regeln“ passt weiter

    await search(page).fill('ankündigung');
    await expect(visibleRows(page)).toHaveCount(1);
    await search(page).fill('neu');
    await expect(visibleRows(page)).toHaveCount(2);

    // Passt erst nach dem Bearbeiten zur Suche: taucht sofort auf
    await search(page).fill('');
    await row(page, 1).locator('[data-edit-embed]').click();
    await search(page).fill('samstag');
    await expect(visibleRows(page)).toHaveCount(0);
    await fillForm(page, { description: 'Treffen am Samstag' });
    await page.locator('#confirm-embed-btn').click();
    await expect.poll(async () => (await botCalls('embeds/edit')).length).toBe(2);
    await expect(row(page, 1)).toBeVisible();
    await expect(page.getByText(t('embeds.no_search_results'))).toBeHidden();
  });

  test('ohne Embeds kein „nichts gefunden“, nur der Leer-Hinweis', async ({ page }) => {
    await resetBot(withEmbeds());
    await page.goto(PAGE);
    await search(page).fill('x');
    await expect(page.getByText(t('embeds.no_embeds'))).toBeVisible();
    await expect(page.getByText(t('embeds.no_search_results'))).toBeHidden();
  });

  test('viele Embeds: die Liste scrollt in sich, die Seite bleibt kurz', async ({ page }) => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...list.embeds[0], id: 100 + i, name: `Embed ${i}` }));
    await resetBot({ 'embeds/list': { data: { ...list, embeds: many, premium_active: true } } });
    await page.goto(PAGE);
    const box = await page.locator('#embeds-list').boundingBox();
    expect(box!.height).toBeLessThanOrEqual(560);
    await expect(page.locator('#embeds-list')).toHaveClass(/scroll-fade/);
    await search(page).fill('Embed 29');
    await expect(visibleRows(page)).toHaveCount(1);
  });
});

test.describe('Erstellen', () => {
  test('neues Embed: Payload, neue Zeile, Texte bleiben Text', async ({ page }) => {
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await expect(form(page)).toBeVisible();
    await fillForm(page, { name: `Name ${XSS}`, channel: CHANNELS[1].id, title: `Titel ${XSS}`, description: `**Inhalt** ${XSS}` });
    await page.locator('#confirm-embed-btn').click();

    expect(await waitForBotCall('embeds/add')).toMatchObject({
      name: `Name ${XSS}`, title: `Titel ${XSS}`, description: `**Inhalt** ${XSS}`, channel_id: CHANNELS[1].id,
    });
    await expect(row(page, 9)).toContainText(`Name ${XSS}`);
    await expect(row(page, 9)).toContainText(`Titel ${XSS}`);
    await expect(row(page, 9)).toContainText(`#${CHANNELS[1].name}`);
    await expect(row(page, 9).locator('img')).toHaveCount(0);
    await expect(form(page)).toBeHidden();
    await expectNoXss(page);
  });

  test('neu angelegtes Embed ist sofort bedienbar und sieht aus wie die anderen', async ({ page }) => {
    collectDialogs(page);
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await fillForm(page, { name: 'Neu', channel: CHANNELS[0].id, description: 'Text' });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/add');

    await expect(row(page, 9).locator('[data-schedule-btn]')).toContainText('🔒'); // ohne Premium wie bei den übrigen
    await row(page, 9).locator('[data-edit-embed]').click();
    await expect(page.locator('#embed-name-input')).toHaveValue('Neu');
    await page.locator('#cancel-embed-btn').click();
    await row(page, 9).locator('[data-remove-embed]').click();
    expect(String((await waitForBotCall('embeds/delete')).embed_id)).toBe('9');
    await expect(row(page, 9)).toHaveCount(0);
  });

  test('Vorschau rendert Markdown und escaped HTML', async ({ page }) => {
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await fillForm(page, { description: `**fett** ${XSS}` });
    const preview = page.locator('#embed-preview');
    await expect(preview.locator('strong')).toHaveText('fett');
    await expect(preview.locator('img')).toHaveCount(0);
    await expectNoXss(page);
  });

  test('Vorschau zeigt Platzhalter so, wie der Bot sie postet', async ({ page }) => {
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await fillForm(page, { description: 'Hallo {user} auf {server}' });
    await expect(page.locator('#embed-preview')).toHaveText('Hallo {user} auf {server}');
  });

  test('ohne Name/Inhalt oder ohne Channel wird nichts gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await fillForm(page, { name: 'Nur Name' });
    await page.locator('#confirm-embed-btn').click();
    await expect.poll(() => dialogs).toContain(t('embeds.alert_name_content_required'));

    await fillForm(page, { description: 'Inhalt' });
    await page.locator('#confirm-embed-btn').click();
    await expect.poll(() => dialogs).toContain(t('embeds.alert_channel_required'));
    expect(await botCalls('embeds/add')).toHaveLength(0);
  });

  test('Löschen gibt das Limit frei, ohne Embeds erscheint der Leer-Hinweis', async ({ page }) => {
    const full = { ...list, embeds: [...list.embeds, { ...list.embeds[0], id: 3, name: 'Drei' }] };
    await resetBot({ 'embeds/list': { data: full } });
    collectDialogs(page);
    await page.goto(PAGE);
    await expect(page.locator('#add-embed-btn')).toBeDisabled();
    for (const id of [3, 2, 1]) {
      await row(page, id).locator('[data-remove-embed]').click();
      await expect(row(page, id)).toHaveCount(0);
    }
    await expect(page.locator('#add-embed-btn')).toBeEnabled();
    await expect(page.getByText(t('embeds.embeds_count', { count: 0, limit: 3 }))).toBeVisible();
    await expect(page.getByText(t('embeds.no_embeds'))).toBeVisible();
  });

  test('Fehler des Bots wird angezeigt, Formular bleibt offen', async ({ page }) => {
    await resetBot({ 'embeds/add': { status: 400, error: 'Limit erreicht (3 Embeds)' } });
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await fillForm(page, { name: 'X', channel: CHANNELS[0].id, description: 'Y' });
    await page.locator('#confirm-embed-btn').click();
    await expect.poll(() => dialogs.join('\n')).toContain('Limit erreicht (3 Embeds)');
    await expect(form(page)).toBeVisible();
  });

  test('Limit: nach Erreichen ist Erstellen gesperrt und der Zähler stimmt', async ({ page }) => {
    await page.goto(PAGE);
    await page.locator('#add-embed-btn').click();
    await fillForm(page, { name: 'Drittes', channel: CHANNELS[0].id, description: 'Text' });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/add');
    await expect(page.getByText(t('embeds.embeds_count', { count: 3, limit: 3 }))).toBeVisible();
    await expect(page.locator('#add-embed-btn')).toBeDisabled();
  });
});

test.describe('Bearbeiten', () => {
  test('Formular ist vorbefüllt, Speichern schickt Titel, Inhalt und Channel', async ({ page }) => {
    await page.goto(PAGE);
    await row(page, 1).locator('[data-edit-embed]').click();
    await expect(page.locator('#embed-form-title')).toHaveText(t('embeds.embed_form_edit_title'));
    await expect(page.locator('#embed-name-input')).toHaveValue('Regeln');
    await expect(page.locator('#embed-title-input')).toHaveValue('📋 Regeln');
    await expect(page.locator('#embed-description-input')).toHaveValue('**Sei nett** zu {user}');
    await expect(page.locator('#embed-channel-select')).toHaveValue(CHANNELS[0].id);

    await fillForm(page, { channel: CHANNELS[1].id, title: 'Neue Regeln', description: 'Neu' });
    await page.locator('#confirm-embed-btn').click();

    const body = await waitForBotCall('embeds/edit');
    expect(String(body.embed_id)).toBe('1');
    expect(body).toMatchObject({ title: 'Neue Regeln', description: 'Neu', channel_id: CHANNELS[1].id });
    await expect(row(page, 1)).toContainText('Neue Regeln');
    await expect(row(page, 1)).toContainText(`#${CHANNELS[1].name}`);
    expect(await botCalls('embeds/add')).toHaveLength(0);
  });

  test('der interne Name lässt sich beim Bearbeiten nicht scheinbar ändern', async ({ page }) => {
    await page.goto(PAGE);
    await row(page, 1).locator('[data-edit-embed]').click();
    await expect(page.locator('#embed-name-input')).not.toBeEditable();
  });

  test('ohne Channel wird beim Bearbeiten nichts gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, 1).locator('[data-edit-embed]').click();
    await fillForm(page, { channel: '' });
    await page.locator('#confirm-embed-btn').click();
    await expect.poll(() => dialogs).toContain(t('embeds.alert_channel_required'));
    expect(await botCalls('embeds/edit')).toHaveLength(0);
  });

  test('alle geposteten Nachrichten aktualisiert: keine Meldung', async ({ page }) => {
    await resetBot({ 'embeds/edit': { data: { id: 1, posts_updated: 2, posts_removed: 1, posts_failed: 0 } } });
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, 1).locator('[data-edit-embed]').click();
    await fillForm(page, { description: 'Neu' });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/edit');
    await expect(form(page)).toBeHidden();
    await page.waitForTimeout(300);
    expect(dialogs).toEqual([]);
  });

  test('nicht aktualisierte Nachrichten in Discord werden gemeldet, gespeichert ist trotzdem', async ({ page }) => {
    // Bot konnte zwei gepostete Nachrichten nicht bearbeiten (z.B. fehlende Rechte im Channel)
    await resetBot({ 'embeds/edit': { data: { id: 1, posts_updated: 1, posts_removed: 0, posts_failed: 2 } } });
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, 1).locator('[data-edit-embed]').click();
    await fillForm(page, { description: 'Neu' });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/edit');
    await expect.poll(() => dialogs.length, { timeout: 2000 }).toBe(1);
    expect(dialogs[0]).toBe(t('embeds.alert_posts_failed', { count: 2 }));
    await expect(form(page)).toBeHidden();
    await expect(row(page, 1)).toContainText('Neu');
  });

  test('eine nicht aktualisierte Nachricht: Meldung in Einzahl', async ({ page }) => {
    await resetBot({ 'embeds/edit': { data: { id: 1, posts_updated: 0, posts_removed: 0, posts_failed: 1 } } });
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, 1).locator('[data-edit-embed]').click();
    await fillForm(page, { description: 'Neu' });
    await page.locator('#confirm-embed-btn').click();
    await waitForBotCall('embeds/edit');
    await expect.poll(() => dialogs.length, { timeout: 2000 }).toBe(1);
    expect(dialogs[0]).toBe(t('embeds.alert_posts_failed_one'));
    expect(dialogs[0]).not.toMatch(/\(/);
  });
});

test.describe('Löschen, Posten, Zeitplan', () => {
  test('Löschen: abgelehnt passiert nichts, bestätigt wird die Zeile entfernt', async ({ page }) => {
    const dialogs = collectDialogs(page, { accept: false });
    await page.goto(PAGE);
    await row(page, 1).locator('[data-remove-embed]').click();
    await expect.poll(() => dialogs).toContain(t('embeds.confirm_delete_embed'));
    expect(await botCalls('embeds/delete')).toHaveLength(0);

    page.removeAllListeners('dialog');
    collectDialogs(page);
    await row(page, 1).locator('[data-remove-embed]').click();
    expect(String((await waitForBotCall('embeds/delete')).embed_id)).toBe('1');
    await expect(row(page, 1)).toHaveCount(0);
  });

  test('Jetzt posten: nach Bestätigung gepostet, Erfolg wird gemeldet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, 2).locator('[data-post-now]').click();
    expect(String((await waitForBotCall('embeds/post-now')).embed_id)).toBe('2');
    await expect.poll(() => dialogs).toEqual([t('embeds.confirm_post_now'), t('embeds.alert_posted')]);
  });

  test('Jetzt posten: Fehler des Bots wird angezeigt', async ({ page }) => {
    await resetBot({ 'embeds/post-now': { status: 400, error: 'Fehlende Berechtigung zum Posten in diesem Channel' } });
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, 1).locator('[data-post-now]').click();
    await expect.poll(() => dialogs.join('\n')).toContain('Fehlende Berechtigung zum Posten');
    expect(dialogs).not.toContain(t('embeds.alert_posted'));
  });

  test('ohne Premium: Zeitplan zeigt nur den Premium-Hinweis', async ({ page }) => {
    await page.goto(PAGE);
    await row(page, 1).locator('[data-schedule-btn]').click();
    await expect(page.locator('#schedule-form')).toBeVisible();
    await expect(page.locator('#schedule-form')).toContainText(t('embeds.premium_scheduling_desc'));
    await expect(page.locator('#schedule-date-input')).toHaveCount(0);
  });

  test('mit Premium: Zeitplan schickt Datum und Uhrzeit (Ortszeit des Servers) und lädt neu', async ({ page }) => {
    await resetBot(withPremium);
    await page.goto(PAGE);
    await row(page, 1).locator('[data-schedule-btn]').click();
    await expect(page.locator('#schedule-form')).toContainText(t('embeds.timezone_label', { tz: 'Europe/Berlin' }));
    await page.locator('#schedule-date-input').fill('2030-03-04');
    await page.locator('#schedule-time-input').fill('10:30');
    await page.locator('#confirm-schedule-btn').click();

    const body = await waitForBotCall('embeds/schedule');
    expect(String(body.embed_id)).toBe('1');
    expect(body.scheduled_at).toBe('2030-03-04T10:30');
    await expect.poll(async () => (await botCalls('embeds/list')).length).toBeGreaterThan(1); // Liste neu geladen
  });

  test('mit Premium: ohne Datum/Uhrzeit wird nichts gesendet', async ({ page }) => {
    await resetBot(withPremium);
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, 1).locator('[data-schedule-btn]').click();
    await page.locator('#confirm-schedule-btn').click();
    await expect.poll(() => dialogs).toContain(t('embeds.alert_date_time_required'));
    expect(await botCalls('embeds/schedule')).toHaveLength(0);
  });

  test('Zeitplan entfernen', async ({ page }) => {
    await page.goto(PAGE);
    await row(page, 2).locator('[data-unschedule]').click();
    expect(String((await waitForBotCall('embeds/unschedule')).embed_id)).toBe('2');
  });
});

test.describe('Navigation ohne Neuladen (ClientRouter)', () => {
  const sidebarLink = (page: Page, sub: string) => page.locator(`aside a[href="/server/${GUILD_ID}/${sub}"]`).first();

  test('mehrfach hin und zurück: Löschen wird genau einmal gesendet', async ({ page }) => {
    collectDialogs(page);
    await page.goto(guildPath(''));
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => ((window as any).__noReload = true));
      await sidebarLink(page, 'embeds/').click();
      await expect(page.locator('#embeds-list')).toBeVisible();
      await sidebarLink(page, '').click();
      await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/$`));
    }
    await sidebarLink(page, 'embeds/').click();
    await expect(page.locator('#embeds-list')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__noReload)).toBe(true);

    await page.locator('#add-embed-btn').click();
    await fillForm(page, { description: '**fett**' });
    await expect(page.locator('#embed-preview strong')).toHaveText('fett');

    await row(page, 1).locator('[data-remove-embed]').click();
    await waitForBotCall('embeds/delete');
    await page.waitForTimeout(500); // etwaige doppelte Aufrufe abwarten
    expect(await botCalls('embeds/delete')).toHaveLength(1);
  });
});
