import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, waitForBotCall, botCalls, guildPath, dbQuery, delayPageWiring, expectNotWiredYet, t } from './support/helpers';
import { AUTOMOD_STATUS, CHANNELS, defaultBotData, ROLES, SCHEDULE } from './support/fixtures.mjs';
import { GUILD_ID, TEST_GUILD_MODULES } from './support/env.mjs';

// Rückfrage beim Verlassen einer Seite mit ungespeicherten Änderungen (src/scripts/unsaved-changes.ts)

const HONEYPOT = { ...AUTOMOD_STATUS, honeypot_channel_id: CHANNELS[0].id };

/** Beantwortet alle Dialoge und merkt sie sich; answer lässt sich im Test umstellen */
function dialogs(page: Page) {
  const seen = { answer: false, list: [] as string[] };
  page.on('dialog', async (dialog) => {
    seen.list.push(dialog.type() === 'beforeunload' ? 'beforeunload' : dialog.message());
    await (seen.answer ? dialog.accept() : dialog.dismiss()).catch(() => {});
  });
  return seen;
}

const leave = (page: Page) => page.locator('#sidebar a[href$="/moderation/"]').click();
const UNSAVED = t('common.unsaved_confirm');

test.beforeEach(async ({ context }) => {
  await resetBot({ 'automod/status': { data: HONEYPOT } });
  await login(context);
});

interface Area {
  name: string;
  path: string;
  open?: string;                       // Knopf, der das Formular öffnet
  field: string;
  value?: string;                      // sonst: Schalter/Kästchen anklicken
  bot?: Parameters<typeof resetBot>[0];
}

const PREMIUM_SCHEDULE = { 'stream_alerts/schedule': { data: { ...SCHEDULE, limit: 5, premium_active: true } } };
const AREAS: Area[] = [
  { name: 'Einstellungen', path: 'settings/', field: '#setting-locale', value: 'en' },
  { name: 'Einstellungen: Schalter', path: 'settings/', field: '#announcements-toggle' },
  { name: 'Level: XP', path: 'levels/', field: '#xp-min-input', value: '3' },
  { name: 'Level: Voice-XP', path: 'levels/', field: '#voice-xp-min-input', value: '6' },
  { name: 'Level: Channel', path: 'levels/', field: '#levelup-channel-select', value: CHANNELS[0].id },
  { name: 'Level: Rolle', path: 'levels/', open: '#add-level-role-btn', field: '#new-level-input', value: '7' },
  { name: 'Embeds: neues Embed', path: 'embeds/', open: '#add-embed-btn', field: '#embed-description-input', value: 'Entwurf' },
  { name: 'Embeds: bearbeiten', path: 'embeds/', open: '[data-edit-embed]', field: '#embed-description-input', value: 'Entwurf' },
  { name: 'Embeds: Zeitplan', path: 'embeds/', open: '[data-schedule-btn]', field: '#schedule-date-input', value: '2030-01-01',
    bot: { 'embeds/list': { data: { ...defaultBotData['embeds/list'], premium_active: true } } } },
  { name: 'Reaction Roles: Gruppe', path: 'reaction-roles/', open: '#add-group-btn', field: '#new-group-name-input', value: 'Farben' },
  { name: 'Reaction Roles: neue Nachricht', path: 'reaction-roles/', open: '#new-message-btn', field: '#new-msg-desc', value: 'Entwurf' },
  { name: 'Reaction Roles: bearbeiten', path: 'reaction-roles/', open: '[data-edit-message]', field: '#new-msg-desc', value: 'Entwurf' },
  { name: 'Reaction Roles: Rolle', path: 'reaction-roles/', open: '[data-add-entry-to]', field: '#entry-emoji-input', value: '🎮' },
  { name: 'Stream Alerts: Ping-Rolle', path: 'stream-alerts/', field: '#ping-role-all', value: ROLES[0].id },
  { name: 'Stream Alerts: neuer Kanal', path: 'stream-alerts/', open: '#add-sub-btn', field: '#new-sub-username', value: 'streamer' },
  { name: 'Stream Alerts: Kanal bearbeiten', path: 'stream-alerts/#twitch', open: '[data-tab-group="twitch"] [data-edit-sub]', field: '#edit-twitch-message', value: 'Entwurf' },
  { name: 'Stream Alerts: Verknüpfung', path: 'stream-alerts/', open: '#add-link-btn', field: '#link-sub-a', value: 'last' },
  { name: 'Streamplan: eigener Text', path: 'stream-alerts/#schedule', open: '[data-schedule-custom]', field: '#schedule-custom-text', value: 'Entwurf', bot: PREMIUM_SCHEDULE },
  { name: 'Tickets: Panel', path: 'tickets/#panel', open: '[data-edit-panel]', field: '#tickets-textarea', value: 'Entwurf' },
  { name: 'Tickets: Kategorie', path: 'tickets/#categories', open: '#add-category-btn', field: '#category-name-input', value: 'Entwurf' },
  { name: 'Tickets: Formular', path: 'tickets/#forms', open: '[data-edit-form]', field: '#form-editor [data-field-required]' },
  { name: 'Tickets: Fristen', path: 'tickets/#settings', field: '#closure-select', value: '48' },
  { name: 'Tickets: Log-Channel', path: 'tickets/#settings', field: '#log-channel-select', value: CHANNELS[0].id },
  { name: 'Welcome: Channel', path: 'welcome/', field: '#welcome-channel-select', value: CHANNELS[1].id },
  { name: 'Welcome: Nachricht', path: 'welcome/', open: '#tab-panel-welcome [data-role="add"]', field: '#welcome-message-textarea', value: 'Entwurf' },
  { name: 'Welcome: Aussehen', path: 'welcome/', field: '[data-greeting-style] [data-field="title"]', value: 'Hallo!' },
  { name: 'Welcome: Abschied', path: 'welcome/#goodbye', field: '#goodbye-toggle' },
  { name: 'AutoMod: Regel', path: 'automod/', open: '[data-rule-card="keywords"] [data-rule-expand]', field: '#custom-message-keywords', value: 'neu' },
  { name: 'AutoMod: Eskalation', path: 'automod/', field: '#escalation-card [data-step-field="strikes"]', value: '9' },
  { name: 'AutoMod: Honeypot-Text', path: 'automod/#honeypot', field: '#honeypot-text-input', value: 'Entwurf' },
  { name: 'AutoMod: Honeypot-Strafe', path: 'automod/#honeypot', field: '#honeypot-punish-members', value: 'ban' },
  { name: 'Giveaway', path: 'giveaways/', field: '#gw-prize', value: 'Entwurf' },
];

for (const area of AREAS) {
  test(`${area.name}: fragt nur nach einer Änderung, und „Abbrechen“ behält die Eingabe`, async ({ page }) => {
    if (area.bot) await resetBot(area.bot);
    const seen = dialogs(page);
    const open = async () => {
      await page.goto(guildPath(area.path));
      if (area.open) await page.locator(area.open).first().click();
      await expect(page.locator(area.field).first()).toBeVisible();
    };
    // Nur geöffnet, nichts geändert: keine Rückfrage
    await open();
    await leave(page);
    await expect(page).toHaveURL(/\/moderation\/$/);
    expect(seen.list).toEqual([]);

    await open();
    const field = page.locator(area.field).first();
    const read = () => field.evaluate((el: any) => el.getAttribute('aria-checked') ?? (el.type === 'checkbox' ? String(el.checked) : el.value));
    const before = await read();
    if (area.value === undefined) await field.click();
    else if ((await field.evaluate((el) => el.tagName)) === 'SELECT') await field.selectOption(area.value === 'last' ? { index: (await field.locator('option').count()) - 1 } : area.value);
    else await field.fill(area.value);
    const changed = await read();
    expect(changed).not.toBe(before);

    const url = page.url();
    await leave(page);
    await expect.poll(() => seen.list).toEqual([UNSAVED]);
    await page.waitForTimeout(150);   // Zeit für eine (falsche) Navigation
    expect(page.url()).toBe(url);
    expect(await read()).toBe(changed);

    seen.answer = true;
    await leave(page);
    await expect(page).toHaveURL(/\/moderation\/$/);
    expect(seen.list).toEqual([UNSAVED, UNSAVED]);   // einmal je Klick, nicht zusätzlich vom Browser
  });
}

test('gespeichert oder geschlossen: keine Rückfrage mehr', async ({ page }) => {
  const seen = dialogs(page);
  await page.goto(guildPath('levels/'));
  await page.fill('#xp-min-input', '3');
  await page.click('#save-xp-btn');
  await expect(page.locator('#save-xp-btn')).toBeDisabled();
  await page.click('#add-level-role-btn');
  await page.fill('#new-level-input', '7');
  await page.click('#cancel-level-role-btn');
  await leave(page);
  await expect(page).toHaveURL(/\/moderation\/$/);
  expect(seen.list).toEqual([]);
});

test('Streamplan: gewähltes Bild zählt als Änderung, obwohl kein Feld es enthält', async ({ page }) => {
  await resetBot(PREMIUM_SCHEDULE);
  const seen = dialogs(page);
  await page.goto(guildPath('stream-alerts/#schedule'));
  await page.locator('[data-schedule-custom]').first().click();
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await page.setInputFiles('#schedule-custom-file', { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.locator('#schedule-custom-canvas')).toBeVisible();
  await leave(page);
  await expect.poll(() => seen.list).toEqual([UNSAVED]);
});

test('Eingabe vor dem Verdrahten (langsamer Rechner) zählt auch', async ({ page }) => {
  const seen = dialogs(page);
  await delayPageWiring(page);
  await page.goto(guildPath('levels/'));
  await page.fill('#xp-min-input', '3');
  await expectNotWiredYet(page);
  await expect(page.locator('#save-xp-btn')).toBeEnabled();
  await leave(page);
  await expect.poll(() => seen.list).toEqual([UNSAVED]);
});

test('Zurück-Knopf: „Abbrechen“ bleibt auf der Seite, danach geht Zurück und Vorwärts normal weiter', async ({ page }) => {
  const seen = dialogs(page);
  await page.goto(guildPath('moderation/'));
  await page.locator('#sidebar a[href$="/embeds/"]').click();
  await expect(page).toHaveURL(/\/embeds\/$/);
  await page.locator('#sidebar a[href$="/levels/"]').click();
  await expect(page.locator('#xp-min-input')).toBeVisible();
  await page.fill('#xp-min-input', '3');

  for (const steps of [-1, -2]) {   // -2: im Verlauf zwei Seiten auf einmal
    await page.evaluate((n) => history.go(n), steps);
    await expect.poll(() => seen.list.length).toBe(-steps);
    await expect(page).toHaveURL(/\/levels\/$/);
    await expect(page.locator('#xp-min-input')).toHaveValue('3');
  }
  seen.answer = true;
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/embeds\/$/);
  await expect(page.locator('#add-embed-btn')).toBeVisible();
  expect(seen.list).toEqual([UNSAVED, UNSAVED, UNSAVED]);
  await page.evaluate(() => history.forward());
  await expect(page.locator('#xp-min-input')).toBeVisible();
  await expect(page.locator('#xp-min-input')).not.toHaveValue('3');
  await page.evaluate(() => history.go(-2));
  await expect(page).toHaveURL(/\/moderation\/$/);
  expect(seen.list).toHaveLength(3);
});

test('Neuladen fragt der Browser, Tabs und Sprungmarken fragen nicht', async ({ page }) => {
  const seen = dialogs(page);
  await page.goto(guildPath('welcome/#goodbye'));
  await page.locator('#goodbye-toggle').click();
  await page.locator('#tab-boosts').click();
  await page.keyboard.press('Tab');
  await page.locator('a[href="#main"]').focus();
  await page.keyboard.press('Enter');
  expect(seen.list).toEqual([]);
  seen.answer = true;
  await page.reload();
  expect(seen.list).toEqual(['beforeunload']);
  await page.reload();
  expect(seen.list).toHaveLength(1);
});

test('Abmelden fragt ebenfalls', async ({ page }) => {
  const seen = dialogs(page);
  await page.goto(guildPath('levels/'));
  await page.fill('#xp-min-input', '3');
  await page.evaluate(() => document.querySelector<HTMLFormElement>('form[action="/auth/logout/"]')!.requestSubmit());
  await expect.poll(() => seen.list).toEqual([UNSAVED]);
  await page.waitForTimeout(200);
  await expect(page.locator('#xp-min-input')).toHaveValue('3');
});

test('Nexus vom Server entfernen: danach keine Rückfrage zu den Einstellungen', async ({ page }) => {
  await resetBot({ 'guild/leave': { data: { left: true, deleted: false } } });
  const seen = dialogs(page);
  await page.goto(guildPath('settings/'));
  await page.selectOption('#setting-locale', 'en');
  await page.locator('[data-danger-action="leave"]').click();
  await page.fill('#danger-confirm-input', t('settings.danger_confirm_word'));
  await page.click('#danger-confirm-btn');
  await expect(page).toHaveURL(/\/server\/$/);
  expect(seen.list).toEqual([]);
});

test('Speichern mit Neuladen fragt nicht nach dem eigenen Formular, aber nach einem anderen offenen', async ({ page }) => {
  const seen = dialogs(page);
  await page.goto(guildPath('tickets/#categories'));
  await page.click('#add-category-btn');
  await page.fill('#category-name-input', 'Neu');
  const loaded = page.waitForEvent('load');
  await page.click('#confirm-category-btn');
  await loaded;
  expect(seen.list).toEqual([]);

  await page.locator('#tab-settings').click();
  await page.selectOption('#closure-select', '48');
  await page.locator('#tab-categories').click();
  await page.click('#add-category-btn');
  await page.fill('#category-name-input', 'Noch eine');
  await page.click('#confirm-category-btn');
  await expect.poll(() => seen.list).toEqual(['beforeunload']);
  await expect(page.locator('#closure-select')).toHaveValue('48');
});

test('gespeicherter Channel gibt es nicht mehr: ohne eigene Änderung keine Rückfrage', async ({ page }) => {
  const seen = dialogs(page);
  await dbQuery('UPDATE guild_settings SET welcome_channel_id = ? WHERE guild_id = ?', ['299999999999999999', GUILD_ID]);
  try {
    for (const path of ['welcome/', 'settings/']) {
      await page.goto(guildPath(path));
      await leave(page);
      await expect(page).toHaveURL(/\/moderation\/$/);
    }
    expect(seen.list).toEqual([]);
  } finally {
    await dbQuery('UPDATE guild_settings SET welcome_channel_id = NULL WHERE guild_id = ?', [GUILD_ID]);
  }
});

test.describe('AutoMod ausschalten mit Honeypot', () => {
  const toggle = (page: Page) => page.locator('[data-module-switch="automod"]');
  const question = t('automod.confirm_module_off_honeypot', { channel: `#${CHANNELS[0].name}` });

  test.beforeEach(async () => {
    await dbQuery('UPDATE guild_settings SET modules = ? WHERE guild_id = ?', [
      JSON.stringify({ ...TEST_GUILD_MODULES, automod: true }), GUILD_ID]);
  });
  test.afterAll(async () => {
    await dbQuery('UPDATE guild_settings SET modules = ? WHERE guild_id = ?', [JSON.stringify(TEST_GUILD_MODULES), GUILD_ID]);
  });

  test('fragt vorher und nennt den Channel; „Abbrechen“ lässt alles an', async ({ page }) => {
    const seen = dialogs(page);
    await page.goto(guildPath('automod/#honeypot'));
    await toggle(page).click();
    expect(seen.list).toEqual([question]);
    await expect(toggle(page)).toHaveAttribute('aria-checked', 'true');
    expect(await botCalls('modules/toggle')).toEqual([]);

    seen.answer = true;
    await toggle(page).click();
    expect((await waitForBotCall('modules/toggle')).changes).toEqual({ automod: false });
    await expect(page.locator('#honeypot-inactive')).toBeVisible();   // der Bot hat ihn mit entfernt
    await expect(page.locator('#honeypot-active')).toBeHidden();
    await toggle(page).click();   // Einschalten fragt nicht …
    await waitForBotCall('modules/toggle', 1);
    await toggle(page).click();   // … und ohne Honeypot auch das Ausschalten nicht mehr
    await waitForBotCall('modules/toggle', 2);
    expect(seen.list).toHaveLength(2);
  });

  test('ohne Honeypot keine Frage, nach dem Anlegen schon', async ({ page }) => {
    await resetBot({ 'automod/status': { data: AUTOMOD_STATUS } });
    const seen = dialogs(page);
    seen.answer = true;
    await page.goto(guildPath('automod/#honeypot'));
    await toggle(page).click();
    await waitForBotCall('modules/toggle');
    expect(seen.list).toEqual([]);
    await toggle(page).click();
    await waitForBotCall('modules/toggle', 1);
    await page.click('#create-honeypot-btn');
    await page.fill('#honeypot-name-input', 'falle');
    await page.fill('#honeypot-warntext-input', 'Nicht schreiben');
    await page.click('#confirm-honeypot-btn');
    await expect(page.locator('#honeypot-active')).toBeVisible();
    await toggle(page).click();
    await waitForBotCall('modules/toggle', 2);
    expect(seen.list).toEqual([t('automod.confirm_module_off_honeypot', { channel: '#honeypot-falle' })]);
  });
});
