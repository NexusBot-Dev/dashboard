import { test, expect, type Page } from '@playwright/test';
import { login, browserPost, resetBot, waitForBotCall, botCalls, collectDialogs, guildPath, t } from './support/helpers';
import { CHANNELS, ROLES, defaultBotData } from './support/fixtures.mjs';
import { FOREIGN_GUILD_ID, GUILD_ID, USER_ID } from './support/env.mjs';

// Diese Tests prüfen nur, was der Nutzer sieht und was beim Bot ankommt — nicht, wie der
// Seiten-Code intern aufgebaut ist. So bleiben sie beim Umbau der Skripte unverändert gültig.

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

const openTab = (page: Page, key: string) => page.getByRole('tab', { name: t(`tickets.tab_${key}`) }).click();

test.describe('Übersicht & Navigation', () => {
  test('zeigt offene Tickets mit Status', async ({ page }) => {
    await page.goto(guildPath('tickets/'));
    const overview = page.locator('#tab-panel-overview');
    await expect(overview.getByText('Max Mustermann')).toBeVisible();
    await expect(overview.getByText('Erika')).toBeVisible();
    await expect(overview.getByText(t('tickets.status_pending_closure'))).toBeVisible();
  });

  test('Tabs wechseln und sind per Hash direkt ansteuerbar', async ({ page }) => {
    await page.goto(guildPath('tickets/'));
    await openTab(page, 'categories');
    await expect(page).toHaveURL(/#categories$/);
    await expect(page.locator('#tab-panel-categories')).toBeVisible();
    await expect(page.locator('#tab-panel-overview')).toBeHidden();

    // Von einer anderen Seite kommend (wie ein Link aus der Übersicht). Ein reiner Hash-Wechsel auf
    // derselben Seite schaltet den Tab nicht um — dafür gibt es aktuell aber auch keine Links.
    await page.goto(guildPath(''));
    await page.goto(guildPath('tickets/#settings'));
    await expect(page.locator('#tab-panel-settings')).toBeVisible();
  });

  test('alte Modul-URL leitet auf die neue Seite um', async ({ page }) => {
    await page.goto(guildPath('modules/tickets/'));
    await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/tickets/$`));
  });

  test('fremder Server ohne Rechte ist nicht erreichbar', async ({ page }) => {
    await page.goto(`/server/${FOREIGN_GUILD_ID}/tickets/`);
    await expect(page).not.toHaveURL(new RegExp(FOREIGN_GUILD_ID));
  });

  test('ohne Bot-Daten erscheint der Offline-Hinweis', async ({ page }) => {
    await resetBot({ 'tickets/get-settings': { status: 500, error: 'internal_error' } });
    await page.goto(guildPath('tickets/'));
    await expect(page.getByText(t('common.bot_offline'))).toBeVisible();
    await expect(page.locator('#add-panel-btn')).toBeDisabled();
    await expect(page.locator('[data-edit-panel]')).toHaveCount(1);
    await expect(page.locator('[data-edit-panel]')).toBeDisabled();
  });
});

test.describe('Navigation ohne Neuladen (ClientRouter)', () => {
  // Nutzer kommen meist über die Sidebar, nicht per Direktaufruf. Der ClientRouter tauscht die
  // Seite dann aus, ohne neu zu laden — die Seitenlogik muss trotzdem korrekt verdrahtet werden.
  const ticketsLink = (page: Page) => page.locator(`aside a[href="/server/${GUILD_ID}/tickets/"]`).first();

  async function navigateToTickets(page: Page) {
    await page.evaluate(() => ((window as any).__noReload = true));
    await ticketsLink(page).click();
    await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/tickets/`));
    await expect(page.locator('#tickets-tabs')).toBeVisible();
    // Marker überlebt nur, wenn wirklich nicht neu geladen wurde — sonst testet der Test das Falsche
    expect(await page.evaluate(() => (window as any).__noReload)).toBe(true);
  }

  test('über die Sidebar geöffnet funktionieren Tabs und Aktionen', async ({ page }) => {
    await page.goto(guildPath(''));
    await navigateToTickets(page);

    await openTab(page, 'settings');
    await expect(page.locator('#tab-panel-settings')).toBeVisible();
    await page.locator('#closure-select').selectOption('12');
    await page.locator('#save-timeouts-btn').click();
    expect(await waitForBotCall('tickets/set-timeouts')).toMatchObject({ closure_timeout_hours: 12 });
  });

  test('mehrfach hin und zurück: jede Aktion wird genau einmal gesendet', async ({ page }) => {
    collectDialogs(page);
    await page.goto(guildPath(''));
    for (let i = 0; i < 3; i++) {
      await navigateToTickets(page);
      await page.locator(`aside a[href="/server/${GUILD_ID}/"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/$`));
    }
    await navigateToTickets(page);
    await openTab(page, 'categories');
    await page.locator('[data-remove-category="1"]').click();

    await waitForBotCall('tickets/delete-category');
    await page.waitForTimeout(500); // etwaige doppelte Aufrufe abwarten
    expect(await botCalls('tickets/delete-category')).toHaveLength(1);
  });
});

const PANELS = defaultBotData['tickets/list-panels'];
const SUPPORT = PANELS.panels[0];
const panelsWith = (changes: Record<string, unknown>) => ({ 'tickets/list-panels': { data: { ...PANELS, ...changes } } });
const secondPanel = {
  id: 9, name: 'Bewerbungen', title: 'Bewirb dich', description: 'Text', mode: 'dropdown',
  channel_id: CHANNELS[1].id, message_id: '900000000000000009', category_ids: [],
};
const editPanel = (page: Page, id = SUPPORT.id) => page.locator(`[data-edit-panel="${id}"]`).click();

test.describe('Panels', () => {
  test('Server-Emojis in Namen erscheinen als Bild, in Auswahllisten als :name:', async ({ page }) => {
    const emoji = '<:nexus_ticket:1558920153163370596>';
    await resetBot({
      ...panelsWith({ panels: [{ ...SUPPORT, name: `${emoji} Support Center` }, secondPanel], premium_active: true }),
      'tickets/list-categories': { data: { ...defaultBotData['tickets/list-categories'], categories: [
        { ...defaultBotData['tickets/list-categories'].categories[0], name: '<a:party_wrench:1558920153163370597> Technik' },
      ] } },
    });
    await page.goto(guildPath('tickets/#panel'));
    const row = page.locator(`[data-panel-row="${SUPPORT.id}"]`);
    await expect(row.locator('img[alt=":nexus_ticket:"]'))
      .toHaveAttribute('src', 'https://cdn.discordapp.com/emojis/1558920153163370596.png');
    await expect(row.locator('img[alt=":party_wrench:"]'))   // animiert: gif
      .toHaveAttribute('src', 'https://cdn.discordapp.com/emojis/1558920153163370597.gif');
    await expect(row).toContainText('Support Center');
    await expect(row).not.toContainText('<:nexus_ticket:');

    await openTab(page, 'categories');
    const category = page.locator('[data-category-row="1"]');
    await expect(category.locator('img[alt=":party_wrench:"]')).toBeVisible();
    await expect(page.locator(`#category-panel-1 option[value="${SUPPORT.id}"]`)).toHaveText(':nexus_ticket: Support Center');
  });

  test('Vorschau der Panel-Beschreibung zeigt Server-Emojis als Bild', async ({ page }) => {
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    await page.locator('#tickets-textarea').fill('Hilfe <:nexus_ticket:1558920153163370596> **hier**');
    const preview = page.locator('#tickets-preview');
    await expect(preview.locator('img[alt=":nexus_ticket:"]')).toBeVisible();
    await expect(preview.locator('strong')).toHaveText('hier');
  });

  test('Liste zeigt Kanal, Link, Kategorien und das Limit', async ({ page }) => {
    await page.goto(guildPath('tickets/#panel'));
    await expect(page.getByRole('tab', { name: t('tickets.tab_panel') })).toBeVisible();
    const row = page.locator(`[data-panel-row="${SUPPORT.id}"]`);
    await expect(row).toContainText('Support');
    await expect(row).toContainText(`#${CHANNELS[0].name}`);
    await expect(row.getByRole('link', { name: t('tickets.panel_status_open_link') }))
      .toHaveAttribute('href', `https://discord.com/channels/${GUILD_ID}/${CHANNELS[0].id}/${SUPPORT.message_id}`);
    await expect(row).toContainText(t('tickets.panel_categories', { names: 'Allgemein' }));
    await expect(page.getByText(t('tickets.panels_count', { count: 1, limit: 1 }))).toBeVisible();
    await expect(page.getByText(t('tickets.panels_premium_hint', { max: 5 }))).toBeVisible();
    await expect(page.locator('#add-panel-btn')).toBeDisabled();     // Free: 1 Panel
  });

  test('gelöschte Nachricht und Panel ohne Kategorien werden markiert', async ({ page }) => {
    await resetBot(panelsWith({
      panels: [{ ...SUPPORT, message_id: null }, { ...secondPanel, channel_id: null, message_id: null }],
      premium_active: true,
    }));
    await page.goto(guildPath('tickets/#panel'));
    await expect(page.locator(`[data-panel-row="${SUPPORT.id}"]`)).toContainText(t('tickets.panel_status_missing'));
    const second = page.locator(`[data-panel-row="${secondPanel.id}"]`);
    await expect(second).toContainText(t('tickets.panel_status_none'));
    await expect(second).toContainText(t('tickets.panel_no_categories'));
    await expect(page.locator('#add-panel-btn')).toBeEnabled();      // Premium: 2 von 5
  });

  test('Markdown-Vorschau rendert Formatierung und escaped HTML', async ({ page }) => {
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    const preview = page.locator('#tickets-preview');
    await expect(preview.locator('strong')).toHaveText('Welt');      // gespeicherter Text sofort sichtbar
    await page.locator('#tickets-textarea').fill('**fett** <img src=x onerror="window.__xss=1">');
    await expect(preview.locator('strong')).toHaveText('fett');
    await expect(preview.locator('img')).toHaveCount(0);
    await expect(preview).toContainText('<img src=x');
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  });

  test('Markdown-Leiste formatiert die Auswahl, Vorschau zieht mit', async ({ page }) => {
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    await page.locator('#tickets-textarea').fill('Schreib uns');
    await page.locator('#tickets-textarea').evaluate((ta: HTMLTextAreaElement) => ta.setSelectionRange(8, 11));   // „uns“
    await page.locator('[data-md-toolbar="tickets-textarea"] [data-md="bold"]').click();
    await expect(page.locator('#tickets-textarea')).toHaveValue('Schreib **uns**');
    await expect(page.locator('#tickets-preview strong')).toHaveText('uns');
  });

  test('Bearbeiten: Editor ist vorbefüllt, Speichern im selben Kanal postet nicht neu', async ({ page }) => {
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    await expect(page.locator('#panel-editor-title')).toHaveText(t('tickets.panel_editor_edit_title'));
    await expect(page.locator('#panel-name-input')).toHaveValue('Support');
    await expect(page.locator('#panel-title-input')).toHaveValue('🎫 Support');
    await expect(page.locator('#tickets-textarea')).toHaveValue('Hallo **Welt**');
    await expect(page.locator('#panel-mode-select')).toHaveValue('buttons');
    await expect(page.locator('#panel-channel-select')).toHaveValue(CHANNELS[0].id);

    await page.locator('#panel-title-input').fill('Hilfe');
    await page.locator('#panel-mode-select').selectOption('dropdown');
    await page.locator('#save-panel-btn').click();

    expect(await waitForBotCall('tickets/save-panel')).toMatchObject({
      panel_id: SUPPORT.id, name: 'Support', title: 'Hilfe', description: 'Hallo **Welt**', mode: 'dropdown',
    });
    await page.waitForTimeout(300);
    expect(await botCalls('tickets/post-panel')).toHaveLength(0);
  });

  test('Panel mit Dropdown: Darstellung ist vorausgewählt und bleibt beim Speichern', async ({ page }) => {
    await resetBot(panelsWith({ panels: [SUPPORT, secondPanel], premium_active: true }));
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page, secondPanel.id);
    await expect(page.locator('#panel-mode-select')).toHaveValue('dropdown');
    await expect(page.locator('#panel-channel-select')).toHaveValue(CHANNELS[1].id);
    await page.locator('#save-panel-btn').click();
    expect(await waitForBotCall('tickets/save-panel')).toMatchObject({ panel_id: secondPanel.id, mode: 'dropdown' });
  });

  test('anderer Kanal fragt nach; abgelehnt wird nichts gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page, { accept: false });
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    await page.locator('#panel-channel-select').selectOption(CHANNELS[1].id);
    await page.locator('#save-panel-btn').click();

    await expect.poll(() => dialogs).toEqual([t('tickets.confirm_move_panel', { channel: CHANNELS[1].name })]);
    expect(await botCalls('tickets/save-panel')).toHaveLength(0);
  });

  test('anderer Kanal bestätigt: speichern, dann dort posten', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    await page.locator('#panel-channel-select').selectOption(CHANNELS[1].id);
    await page.locator('#save-panel-btn').click();

    await waitForBotCall('tickets/save-panel');
    expect(await waitForBotCall('tickets/post-panel')).toMatchObject({ panel_id: SUPPORT.id, channel_id: CHANNELS[1].id });
    await expect.poll(() => dialogs).toContain(t('tickets.alert_panel_posted'));
  });

  test('neues Panel mit Premium: anlegen und posten', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await resetBot(panelsWith({ premium_active: true }));
    await page.goto(guildPath('tickets/#panel'));
    await page.locator('#add-panel-btn').click();
    await expect(page.locator('#panel-editor-title')).toHaveText(t('tickets.panel_editor_add_title'));
    await expect(page.locator('#panel-title-input')).toHaveValue('🎫 Support');
    await expect(page.locator('#panel-channel-select')).toHaveValue('');

    await page.locator('#panel-name-input').fill('  Bewerbungen ');
    await page.locator('#tickets-textarea').fill('Hier bewerben');
    await page.locator('#panel-channel-select').selectOption(CHANNELS[1].id);
    await page.locator('#save-panel-btn').click();

    const body = await waitForBotCall('tickets/save-panel');
    expect(body).toMatchObject({ name: 'Bewerbungen', title: '🎫 Support', description: 'Hier bewerben', mode: 'buttons' });
    expect(body).not.toHaveProperty('panel_id');
    expect(await waitForBotCall('tickets/post-panel')).toMatchObject({ panel_id: 4, channel_id: CHANNELS[1].id });
    expect(dialogs[0]).toBe(t('tickets.confirm_post_panel', { channel: CHANNELS[1].name }));
  });

  test('„Nur speichern“ legt an, ohne zu posten', async ({ page }) => {
    await resetBot(panelsWith({ panels: [] }));
    await page.goto(guildPath('tickets/#panel'));
    await expect(page.getByText(t('tickets.panels_none'))).toBeVisible();
    await page.locator('#add-panel-btn').click();
    await page.locator('#panel-name-input').fill('Support');
    await page.locator('#tickets-textarea').fill('Text');
    await page.locator('#save-panel-btn').click();

    await waitForBotCall('tickets/save-panel');
    await page.waitForTimeout(300);
    expect(await botCalls('tickets/post-panel')).toHaveLength(0);
  });

  test('Pflichtfelder werden vor dem Senden geprüft', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    await page.locator('#panel-name-input').fill(' ');
    await page.locator('#save-panel-btn').click();
    await expect.poll(() => dialogs).toEqual([t('tickets.alert_panel_name_required')]);

    await page.locator('#panel-name-input').fill('Support');
    await page.locator('#tickets-textarea').fill('');
    await page.locator('#save-panel-btn').click();
    await expect.poll(() => dialogs.length).toBe(2);
    expect(dialogs[1]).toBe(t('tickets.alert_title_desc_required'));
    expect(await botCalls('tickets/save-panel')).toHaveLength(0);
  });

  test('Fehlermeldung des Bots beim Posten wird angezeigt', async ({ page }) => {
    await resetBot({ 'tickets/post-panel': { status: 400, error: 'Dem Bot fehlen Rechte im Channel' } });
    const dialogs = collectDialogs(page);
    await page.goto(guildPath('tickets/#panel'));
    await editPanel(page);
    await page.locator('#panel-channel-select').selectOption(CHANNELS[1].id);
    await page.locator('#save-panel-btn').click();

    await expect.poll(() => dialogs.join('\n')).toContain('Dem Bot fehlen Rechte im Channel');
    expect(dialogs.join('\n')).not.toContain('bot_unreachable');
  });

  test('Löschen fragt mit Namen nach', async ({ page }) => {
    const declined = collectDialogs(page, { accept: false });
    await page.goto(guildPath('tickets/#panel'));
    await page.locator(`[data-remove-panel="${SUPPORT.id}"]`).click();
    await expect.poll(() => declined).toEqual([t('tickets.confirm_delete_panel', { name: 'Support' })]);
    expect(await botCalls('tickets/delete-panel')).toHaveLength(0);

    page.removeAllListeners('dialog');
    collectDialogs(page);
    await page.locator(`[data-remove-panel="${SUPPORT.id}"]`).click();
    expect(await waitForBotCall('tickets/delete-panel')).toMatchObject({ panel_id: SUPPORT.id });
  });

  test('älterer Bot ohne Panels: Bereich gesperrt, Rest nutzbar', async ({ page }) => {
    await resetBot({ 'tickets/list-panels': { status: 500, error: 'internal_error' } });
    await page.goto(guildPath('tickets/#panel'));
    await expect(page.locator('#add-panel-btn')).toBeDisabled();
    await expect(page.locator('#import-panel-btn')).toBeDisabled();
    await openTab(page, 'categories');
    await expect(page.locator('#add-category-btn')).toBeEnabled();
  });
});

test.describe('Panel übernehmen', () => {
  const linkTo = (messageId: string) => `https://discord.com/channels/${GUILD_ID}/${CHANNELS[0].id}/${messageId}`;

  test('ein Panel am Limit: Ziel ist das Panel, Rückfrage vor dem Löschen der alten Nachricht', async ({ page }) => {
    const dialogs = collectDialogs(page);
    const link = linkTo('900000000000000003');
    await page.goto(guildPath('tickets/#panel'));
    const target = page.locator('#import-panel-target');
    await expect(target.locator('option')).toHaveText([`Support (#${CHANNELS[0].name})`]);   // kein „Neues Panel“
    await page.locator('#import-panel-input').fill(link);
    await page.locator('#import-panel-btn').click();

    expect(await waitForBotCall('tickets/import-panel')).toEqual(expect.objectContaining({ link, panel_id: SUPPORT.id }));
    expect(dialogs[0]).toBe(t('tickets.confirm_import_replace', { channel: CHANNELS[0].name }));
    await expect.poll(() => dialogs).toContain(t('tickets.alert_panel_imported'));
  });

  test('abgelehnte Rückfrage sendet nichts', async ({ page }) => {
    collectDialogs(page, { accept: false });
    await page.goto(guildPath('tickets/#panel'));
    await page.locator('#import-panel-input').fill(linkTo('900000000000000003'));
    await page.locator('#import-panel-btn').click();
    await page.waitForTimeout(300);
    expect(await botCalls('tickets/import-panel')).toHaveLength(0);
  });

  test('dieselbe Nachricht wird ohne Rückfrage übernommen', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(guildPath('tickets/#panel'));
    await page.locator('#import-panel-input').fill(linkTo(SUPPORT.message_id));
    await page.locator('#import-panel-btn').click();
    await waitForBotCall('tickets/import-panel');
    await expect.poll(() => dialogs).toEqual([t('tickets.alert_panel_imported')]);
  });

  test('ohne Panel: keine Auswahl, es entsteht das erste Panel', async ({ page }) => {
    collectDialogs(page);
    await resetBot(panelsWith({ panels: [] }));
    const link = linkTo('900000000000000003');
    await page.goto(guildPath('tickets/#panel'));
    await expect(page.locator('#import-panel-target')).toHaveCount(0);
    await page.locator('#import-panel-input').fill(link);
    await page.locator('#import-panel-btn').click();
    const body = await waitForBotCall('tickets/import-panel');
    expect(body.link).toBe(link);
    expect(body).not.toHaveProperty('panel_id');
  });

  test('mit Premium: „Neues Panel“ wählbar, ohne Rückfrage', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await resetBot(panelsWith({ panels: [SUPPORT, secondPanel], premium_active: true }));
    await page.goto(guildPath('tickets/#panel'));
    const target = page.locator('#import-panel-target');
    await expect(target.locator('option')).toHaveText([
      `Support (#${CHANNELS[0].name})`, `Bewerbungen (#${CHANNELS[1].name})`, t('tickets.import_target_new'),
    ]);
    await target.selectOption({ label: t('tickets.import_target_new') });
    await page.locator('#import-panel-input').fill(linkTo('900000000000000003'));
    await page.locator('#import-panel-btn').click();

    expect(await waitForBotCall('tickets/import-panel')).not.toHaveProperty('panel_id');
    await expect.poll(() => dialogs).toEqual([t('tickets.alert_panel_imported')]);
  });

  test('anderes Ziel-Panel: Rückfrage nennt dessen Kanal', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await resetBot(panelsWith({ panels: [SUPPORT, secondPanel], premium_active: true }));
    await page.goto(guildPath('tickets/#panel'));
    await page.locator('#import-panel-target').selectOption(String(secondPanel.id));
    await page.locator('#import-panel-input').fill(linkTo('900000000000000003'));
    await page.locator('#import-panel-btn').click();

    expect(await waitForBotCall('tickets/import-panel')).toMatchObject({ panel_id: secondPanel.id });
    expect(dialogs[0]).toBe(t('tickets.confirm_import_replace', { channel: CHANNELS[1].name }));
  });
});

test.describe('Kategorien', () => {
  test('neue Kategorie mit Rolle anlegen', async ({ page }) => {
    await page.goto(guildPath('tickets/#categories'));
    await page.locator('#add-category-btn').click();
    await page.locator('#category-name-input').fill('Bewerbungen');
    await page.locator(`[data-role-checkbox][value="${ROLES[1].id}"]`).check();
    await page.locator('#confirm-category-btn').click();

    expect(await waitForBotCall('tickets/create-category')).toMatchObject({ name: 'Bewerbungen', role_ids: [ROLES[1].id] });
  });

  test('Kategorie bearbeiten: Formular ist vorbefüllt, Umbenennen und Rollen werden gespeichert', async ({ page }) => {
    await page.goto(guildPath('tickets/#categories'));
    await page.locator('[data-edit-category="1"]').click();
    await expect(page.locator('#category-name-input')).toHaveValue('Allgemein');
    await expect(page.locator(`[data-role-checkbox][value="${ROLES[0].id}"]`)).toBeChecked();

    await page.locator('#category-name-input').fill('Support');
    await page.locator('#confirm-category-btn').click();

    expect(await waitForBotCall('tickets/rename-category')).toMatchObject({ category_id: 1, name: 'Support' });
    expect(await waitForBotCall('tickets/set-category-roles')).toMatchObject({ category_id: 1, role_ids: [ROLES[0].id] });
  });

  test('nur Rollen ändern benennt nicht um', async ({ page }) => {
    await page.goto(guildPath('tickets/#categories'));
    await page.locator('[data-edit-category="1"]').click();
    await page.locator(`[data-role-checkbox][value="${ROLES[1].id}"]`).check();
    await page.locator('#confirm-category-btn').click();

    expect(await waitForBotCall('tickets/set-category-roles')).toMatchObject({ role_ids: [ROLES[0].id, ROLES[1].id] });
    expect(await botCalls('tickets/rename-category')).toHaveLength(0);
  });

  test('Kategorie löschen nach Bestätigung', async ({ page }) => {
    collectDialogs(page);
    await page.goto(guildPath('tickets/#categories'));
    await page.locator('[data-remove-category="1"]').click();

    expect(await waitForBotCall('tickets/delete-category')).toMatchObject({ category_id: 1 });
  });
});

test.describe('Kategorien und Panels', () => {
  const twoPanels = () => resetBot(panelsWith({ panels: [SUPPORT, secondPanel], premium_active: true }));

  test('bei einem Panel gibt es keine Panel-Auswahl', async ({ page }) => {
    await page.goto(guildPath('tickets/#categories'));
    await expect(page.locator('[data-category-panel]')).toHaveCount(0);
    await page.locator('#add-category-btn').click();
    await expect(page.locator('#category-panel-select')).toHaveCount(0);
    await page.locator('#category-name-input').fill('Neu');
    await page.locator('#confirm-category-btn').click();
    expect(await waitForBotCall('tickets/create-category')).not.toHaveProperty('panel_id');
  });

  test('mehrere Panels: Kategorie wechselt das Panel, ohne Panel gibt es einen Hinweis', async ({ page }) => {
    await twoPanels();
    await page.goto(guildPath('tickets/#categories'));
    const select = page.locator('[data-category-panel="1"]');
    await expect(select).toHaveValue(String(SUPPORT.id));
    const hint = page.getByText(t('tickets.category_no_panel_hint'));
    await expect(hint).toBeHidden();

    await select.selectOption(String(secondPanel.id));
    expect(await waitForBotCall('tickets/set-category-panel')).toEqual(
      expect.objectContaining({ category_id: 1, panel_id: secondPanel.id }));
    await select.selectOption('');
    expect(await waitForBotCall('tickets/set-category-panel', 1)).toEqual(
      expect.objectContaining({ category_id: 1, panel_id: null }));
    await expect(hint).toBeVisible();
  });

  test('Fehler beim Wechsel setzt die Auswahl zurück', async ({ page }) => {
    await resetBot({
      ...panelsWith({ panels: [SUPPORT, secondPanel], premium_active: true }),
      'tickets/set-category-panel': { status: 400, error: 'Panel nicht gefunden' },
    });
    const dialogs = collectDialogs(page);
    await page.goto(guildPath('tickets/#categories'));
    const select = page.locator('[data-category-panel="1"]');
    await select.selectOption(String(secondPanel.id));
    await expect.poll(() => dialogs.join('\n')).toContain('Panel nicht gefunden');
    await expect(select).toHaveValue(String(SUPPORT.id));
  });

  test('neue Kategorie: erstes Panel vorausgewählt, Auswahl wird mitgeschickt', async ({ page }) => {
    await twoPanels();
    await page.goto(guildPath('tickets/#categories'));
    await page.locator('#add-category-btn').click();
    const select = page.locator('#category-panel-select');
    await expect(select).toHaveValue(String(SUPPORT.id));
    await select.selectOption(String(secondPanel.id));
    await page.locator('#category-name-input').fill('Bewerbung');
    await page.locator('#confirm-category-btn').click();
    expect(await waitForBotCall('tickets/create-category')).toMatchObject({ name: 'Bewerbung', panel_id: secondPanel.id });
  });

  test('neue Kategorie ohne Panel und Bearbeiten ohne Panel-Feld', async ({ page }) => {
    await twoPanels();
    await page.goto(guildPath('tickets/#categories'));
    await page.locator('[data-edit-category="1"]').click();
    await expect(page.locator('#category-panel-field')).toBeHidden();
    await page.locator('#cancel-category-btn').click();

    await page.locator('#add-category-btn').click();
    await expect(page.locator('#category-panel-field')).toBeVisible();
    await page.locator('#category-panel-select').selectOption('');
    await page.locator('#category-name-input').fill('Lose');
    await page.locator('#confirm-category-btn').click();
    expect(await waitForBotCall('tickets/create-category')).not.toHaveProperty('panel_id');
  });
});

test.describe('Einstellungen', () => {
  test('Fristen: nur der geänderte Wert wird geschickt', async ({ page }) => {
    await page.goto(guildPath('tickets/#settings'));
    const save = page.locator('#save-timeouts-btn');
    await expect(save).toBeDisabled();

    await page.locator('#closure-select').selectOption('48');
    await expect(save).toBeEnabled();
    await save.click();

    const body = await waitForBotCall('tickets/set-timeouts');
    expect(body.closure_timeout_hours).toBe(48);
    expect(body).not.toHaveProperty('deletion_delay_hours');
  });

  test('Ticket-Log-Channel wird über die Settings-API gespeichert', async ({ page }) => {
    await page.goto(guildPath('tickets/#settings'));
    await page.locator('#log-channel-select').selectOption(CHANNELS[1].id);
    await page.locator('#save-log-channel-btn').click();

    expect((await waitForBotCall('settings')).fields).toEqual({ ticket_log_channel_id: CHANNELS[1].id });
  });
});

test.describe('API-Proxy', () => {
  test('Browser kann acting_user_id und guild_id nicht überschreiben', async ({ page }) => {
    await page.goto(guildPath('tickets/'));
    const res = await browserPost(page, `/api/server/${GUILD_ID}/module/tickets/set-timeouts/`, {
      acting_user_id: '666', guild_id: FOREIGN_GUILD_ID, closure_timeout_hours: 12,
    });
    expect(res.status).toBe(200);

    const body = (await botCalls('tickets/set-timeouts'))[0].body;
    expect(body.acting_user_id).toBe(USER_ID);
    expect(body.guild_id).toBe(GUILD_ID);
  });
});
