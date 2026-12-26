import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, waitForBotCall, collectDialogs, expectSaved, guildPath, dbQuery, t } from './support/helpers';
import { AUTOMOD_STATUS, CHANNELS, ROLES } from './support/fixtures.mjs';
import { GUILD_ID } from './support/env.mjs';

// Kurze Meldungen unten rechts (src/scripts/toast.ts): „Gespeichert“, Fehler und Hinweise statt alert()

const toast = (page: Page, kind: string) => page.locator(`#toasts [data-toast="${kind}"]`);
const HONEYPOT = { ...AUTOMOD_STATUS, honeypot_channel_id: CHANNELS[0].id };

test.beforeEach(async ({ context }) => {
  await resetBot({ 'automod/status': { data: HONEYPOT } });
  await login(context);
});

interface Save {
  name: string;
  path: string;
  open?: string;                                 // Knopf, der das Formular öffnet
  fill: Record<string, string | null>;           // Feld → Wert; null: anklicken
  save?: string;                                 // ohne: Auswahl speichert sofort
  call: string;
}

const SAVES: Save[] = [
  { name: 'Level: XP', path: 'levels/', fill: { '#xp-min-input': '3' }, save: '#save-xp-btn', call: 'leveling/set-xp-settings' },
  { name: 'Level: Voice-XP', path: 'levels/', fill: { '#voice-xp-min-input': '6' }, save: '#save-voice-xp-btn', call: 'leveling/set-voice-xp' },
  { name: 'Level: Voice-XP an/aus', path: 'levels/', fill: { '#voice-xp-toggle': null }, call: 'leveling/set-voice-xp' },
  { name: 'Level: Channel', path: 'levels/', fill: { '#levelup-channel-select': CHANNELS[0].id }, save: '#save-levelup-btn', call: 'leveling/set-levelup-channel' },
  { name: 'Level: Rolle', path: 'levels/', open: '#add-level-role-btn', fill: { '#new-level-input': '7', '#new-role-select': ROLES[0].id }, save: '#confirm-level-role-btn', call: 'leveling/set-role' },
  { name: 'Embeds: bearbeiten', path: 'embeds/', open: '[data-edit-embed]', fill: { '#embed-description-input': 'Neu' }, save: '#confirm-embed-btn', call: 'embeds/edit' },
  { name: 'Embeds: neu', path: 'embeds/', open: '#add-embed-btn', fill: { '#embed-name-input': 'Neu', '#embed-description-input': 'Text', '#embed-channel-select': CHANNELS[0].id }, save: '#confirm-embed-btn', call: 'embeds/add' },
  { name: 'Reaction Roles: Gruppe', path: 'reaction-roles/', open: '#add-group-btn', fill: { '#new-group-name-input': 'Region' }, save: '#confirm-group-btn', call: 'reaction_roles/create-group' },
  { name: 'Reaction Roles: bearbeiten', path: 'reaction-roles/', open: '[data-edit-message]', fill: { '#new-msg-desc': 'Neu' }, save: '#confirm-new-message-btn', call: 'reaction_roles/update-message' },
  { name: 'Stream Alerts: Ping-Rolle', path: 'stream-alerts/', fill: { '#ping-role-all': ROLES[0].id }, save: '#save-ping-roles-btn', call: 'stream_alerts/set-ping-role' },
  { name: 'Stream Alerts: neuer Kanal', path: 'stream-alerts/', open: '#add-sub-btn', fill: { '#new-sub-platform': 'kick', '#new-sub-username': 'kickstar' }, save: '#confirm-sub-btn', call: 'stream_alerts/add' },
  { name: 'Streamplan: Bild (Auswahl speichert sofort)', path: 'stream-alerts/#schedule', fill: { '[data-schedule-image]': 'offline' }, call: 'stream_alerts/schedule-image' },
  { name: 'Tickets: Fristen', path: 'tickets/#settings', fill: { '#closure-select': '48' }, save: '#save-timeouts-btn', call: 'tickets/set-timeouts' },
  { name: 'Tickets: Log-Channel', path: 'tickets/#settings', fill: { '#log-channel-select': CHANNELS[0].id }, save: '#save-log-channel-btn', call: 'settings' },
  { name: 'Tickets: Kategorie (Seite lädt neu)', path: 'tickets/#categories', open: '#add-category-btn', fill: { '#category-name-input': 'Neu' }, save: '#confirm-category-btn', call: 'tickets/create-category' },
  { name: 'Tickets: Formular der Kategorie (Auswahl speichert sofort)', path: 'tickets/#categories', fill: { '[data-category-form]': '' }, call: 'tickets/set-category-form' },
  { name: 'Welcome: Channel', path: 'welcome/', fill: { '#welcome-channel-select': CHANNELS[1].id }, save: '[data-channel-setting="welcome_channel_id"] [data-role="save"]', call: 'settings' },
  { name: 'Welcome: Nachricht', path: 'welcome/', open: '#tab-panel-welcome [data-role="add"]', fill: { '#welcome-message-textarea': 'Hallo' }, save: '#tab-panel-welcome [data-role="confirm"]', call: 'welcome/add-message' },
  { name: 'Welcome: Aussehen', path: 'welcome/', fill: { '#tab-panel-welcome [data-greeting-style] [data-field="title"]': 'Hallo!' }, save: '#tab-panel-welcome [data-greeting-style] [data-role="save"]', call: 'greetings/set-style' },
  { name: 'Welcome: Abschied', path: 'welcome/#goodbye', fill: { '#goodbye-channel-select': CHANNELS[1].id }, save: '#save-goodbye-btn', call: 'settings' },
  { name: 'AutoMod: Regel', path: 'automod/', open: '[data-rule-card="keywords"] [data-rule-expand]', fill: { '#custom-message-keywords': 'Bitte nicht' }, save: '[data-rule-card="keywords"] [data-rule-form="settings"] [data-rule-save]', call: 'automod/rule-settings' },
  { name: 'AutoMod: Eskalation', path: 'automod/', fill: { '#escalation-card [data-step-field="strikes"]': '9' }, save: '#escalation-card [data-escalation-save]', call: 'automod/escalation' },
  { name: 'AutoMod: Honeypot-Strafe', path: 'automod/#honeypot', fill: { '#honeypot-punish-members': 'ban' }, save: '#save-honeypot-punish-btn', call: 'automod/set-honeypot-punishment' },
];

for (const { name, path, open, fill, save, call } of SAVES) {
  test(`„Gespeichert“ — ${name}`, async ({ page }) => {
    const said = collectDialogs(page);
    await page.goto(guildPath(path));
    if (open) await page.locator(open).first().click();
    for (const [selector, value] of Object.entries(fill)) {
      const field = page.locator(selector).first();
      if (value === null) await field.click();
      else if ((await field.evaluate((el) => el.tagName)) === 'SELECT') await field.selectOption(value);
      else await field.fill(value);
    }
    if (save) await page.locator(save).first().click();
    await waitForBotCall(call);
    await expectSaved(page);
    expect(said).toEqual([]);
  });
}

test('Fehler bleibt stehen, lässt sich schließen und ist nach dem nächsten Speichern weg', async ({ page }) => {
  await page.goto(guildPath('levels/'));
  await page.fill('#xp-min-input', '500');   // größer als Max
  await page.click('#save-xp-btn');
  await expect(toast(page, 'error')).toContainText(t('levels.alert_min_gt_max'));
  await page.click('#save-xp-btn');
  await expect(toast(page, 'error')).toHaveCount(1);   // dieselbe Meldung nicht stapeln
  await toast(page, 'error').getByRole('button', { name: t('common.close') }).click();
  await expect(toast(page, 'error')).toHaveCount(0);

  await page.click('#save-xp-btn');
  await expect(toast(page, 'error')).toBeVisible();
  await page.fill('#xp-min-input', '3');
  await page.click('#save-xp-btn');
  await expectSaved(page);
  await expect(toast(page, 'error')).toHaveCount(0);
  await expect(toast(page, 'saved')).toHaveCount(0, { timeout: 6000 });   // verschwindet von selbst
});

test('Einstellungen: Fehler verschwindet, sobald das Speichern klappt', async ({ page }) => {
  await resetBot({ settings: { status: 400, error: 'Kaputt' } });
  await page.goto(guildPath('settings/'));
  await page.selectOption('#setting-locale', 'en');
  await page.click('#save-btn');
  await expect(toast(page, 'error')).toContainText('Kaputt');
  await resetBot();
  await page.click('#save-btn');
  await expect(page.locator('#save-status')).toHaveText(t('settings.saved'));
  await expect(toast(page, 'error')).toHaveCount(0);
});

test('Meldungen sind reiner Text und werden vorgelesen', async ({ page }) => {
  const text = 'böse<img src=x onerror="window.__xss=1">';
  await resetBot({ 'leveling/set-xp-settings': { status: 400, error: text } });
  await page.goto(guildPath('levels/'));
  await expect(page.locator('#toasts')).toHaveAttribute('aria-live', 'polite');   // steht vor der ersten Meldung bereit
  await page.fill('#xp-min-input', '3');
  await page.click('#save-xp-btn');
  await expect(toast(page, 'error')).toContainText(text);
  expect(await page.locator('#toasts img').count()).toBe(0);
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
});

test('Giveaway gestartet: Meldung kommt nach dem Neuladen, aber nur einmal', async ({ page }) => {
  await page.goto(guildPath('giveaways/'));
  await page.fill('#gw-prize', 'Nitro');
  await page.selectOption('#gw-channel', CHANNELS[0].id);
  await page.fill('#gw-date', '2030-01-01');
  await page.fill('#gw-time', '12:00');
  await page.locator('[data-giveaway-form] [type="submit"]').click();
  await expect(toast(page, 'success')).toContainText(t('giveaways.started'));
  await page.reload();
  await expect(page.locator('#gw-prize')).toBeVisible();
  await expect(page.locator('#toasts [data-toast]')).toHaveCount(0);
});

test('Neuladen abgebrochen (andere Änderungen offen): die Meldung kommt trotzdem', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));
  await page.goto(guildPath('tickets/#settings'));
  await page.selectOption('#closure-select', '48');
  await page.locator('#tab-categories').click();
  await page.click('#add-category-btn');
  await page.fill('#category-name-input', 'Neu');
  await page.click('#confirm-category-btn');
  await waitForBotCall('tickets/create-category');
  await expectSaved(page);
  await expect(page.locator('#closure-select')).toHaveValue('48');
});

/** Kategorie speichern: danach lädt die Seite neu. delay: So lange braucht der Server für die neue Seite. */
async function saveCategory(page: Page, delay = 0) {
  await page.click('#add-category-btn');
  await page.fill('#category-name-input', 'Neu');
  if (delay) {
    await page.route('**/tickets/', async (route) => {
      if (route.request().resourceType() === 'document') await new Promise((done) => setTimeout(done, delay));
      await route.fallback();
    });
  }
  await page.click('#confirm-category-btn');
}

test('langsames Neuladen: Meldung hier und auch auf der neuen Seite', async ({ page }) => {
  await page.goto(guildPath('tickets/#categories'));
  await page.evaluate(() => { (window as any).__oldPage = true; });
  const loaded = page.waitForEvent('load');
  await saveCategory(page, 2500);
  await loaded;
  expect(await page.evaluate(() => (window as any).__oldPage)).toBeUndefined();
  await expect(toast(page, 'saved')).toBeVisible();
  await page.unroute('**/tickets/');
  await page.reload();
  await page.waitForTimeout(300);
  // nur einmal — sofort zählen: „Gespeichert“ verschwindet nach 3 Sekunden von selbst
  expect(await page.locator('#toasts [data-toast]').count()).toBe(0);
});

test('Neuladen abgebrochen: die Meldung kommt nicht auf der nächsten Seite noch einmal', async ({ page }) => {
  let answer = false;
  page.on('dialog', (dialog) => (answer ? dialog.accept() : dialog.dismiss()).catch(() => {}));
  await page.goto(guildPath('tickets/#settings'));
  await page.selectOption('#closure-select', '48');
  await page.locator('#tab-categories').click();
  await saveCategory(page);
  await expect(toast(page, 'saved')).toBeVisible();
  answer = true;
  await page.locator('#sidebar a[href$="/levels/"]').click();
  await expect(page.locator('#xp-min-input')).toBeVisible();
  await page.waitForTimeout(400);
  expect(await page.locator('#toasts [data-toast]').count()).toBe(0);
});

test('eine geglückte Aktion räumt alte Fehler weg, auch ohne eigene Meldung', async ({ page }) => {
  collectDialogs(page);
  const failing = { status: 400, error: 'Kein Recht' };
  await resetBot({ 'embeds/post-now': failing, 'embeds/delete': failing });
  await page.goto(guildPath('embeds/'));
  await page.locator('[data-post-now]').first().click();
  await expect(toast(page, 'error')).toBeVisible();
  await page.locator('[data-remove-embed]').first().click();   // klappt auch nicht: Fehler bleibt
  await waitForBotCall('embeds/delete');
  await expect(toast(page, 'error')).toHaveCount(1);
  await resetBot();
  await page.locator('[data-post-now]').first().click();
  await expect(toast(page, 'success')).toBeVisible();
  await expect(toast(page, 'error')).toHaveCount(0);

  await resetBot({ 'embeds/delete': failing });
  await page.locator('[data-remove-embed]').first().click();
  await expect(toast(page, 'error')).toBeVisible();
  await resetBot();
  await page.locator('[data-remove-embed]').first().click();   // Löschen meldet nichts, der Fehler ist trotzdem erledigt
  await expect(toast(page, 'error')).toHaveCount(0);
});

test('Glocke: „Gelesen“ klappt beim zweiten Versuch — der Fehler ist weg', async ({ page }) => {
  const issue = { key: 'roles', severity: 'warn', text: 'Rolle zu tief', dismissed: false };
  const list = { 'guild/health-issues': { data: { issues: [issue] } } };
  await resetBot({ ...list, 'guild/health-dismiss': { status: 500, error: 'internal_error' } });
  await page.goto(guildPath('levels/'));
  await page.click('#notifications-btn');
  const dismiss = page.locator('#notifications-list [data-issue-key] button').first();
  await dismiss.click();
  await expect(toast(page, 'error')).toBeVisible();
  await resetBot({ 'guild/health-dismiss': { data: { issues: [{ ...issue, dismissed: true }] } } });
  await dismiss.click();
  await expect(toast(page, 'error')).toHaveCount(0);
});

test('zwei Aufrufe: der Fehler des zweiten bleibt, obwohl der erste geklappt hat', async ({ page }) => {
  await resetBot({ 'stream_alerts/set-uploads': { status: 400, error: 'Kein Recht' } });
  await page.goto(guildPath('stream-alerts/#youtube'));
  await page.locator('[data-tab-group="youtube"] [data-edit-sub]').first().click();
  await page.fill('#edit-youtube-message', 'Neu');
  await page.locator('[data-editor="youtube"] [data-editor-save]').click();
  await waitForBotCall('stream_alerts/set-uploads');
  await expect(toast(page, 'error')).toBeVisible();
});

test.describe('Handy', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Meldung passt auf den Bildschirm und verdeckt den Rest nicht für Klicks', async ({ page }) => {
    await page.goto(guildPath('levels/'));
    await page.fill('#xp-min-input', '500');
    await page.click('#save-xp-btn');
    const box = (await toast(page, 'error').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    // Neben der Meldung fängt der Behälter keine Klicks ab
    expect(await page.evaluate((y) => !!document.elementFromPoint(195, y)?.closest('#toasts'), box.y - 5)).toBe(false);
  });
});

test.describe('Hinweis: Modul an, aber ohne Channel', () => {
  const note = (page: Page, module: string) => page.locator(`[data-no-channel-note="${module}"]`);
  const set = (modules: Record<string, boolean>, welcome: string | null, boost: string | null = null) => dbQuery(
    'UPDATE guild_settings SET modules = JSON_MERGE_PATCH(modules, ?), welcome_channel_id = ?, boost_channel_id = ? WHERE guild_id = ?',
    [JSON.stringify(modules), welcome, boost, GUILD_ID]);

  test.afterEach(() => set({ welcome: false, boosts: false }, null));

  test('Welcome: erscheint beim Einschalten und verschwindet mit dem gespeicherten Channel', async ({ page }) => {
    await set({ welcome: false }, null);
    await page.goto(guildPath('welcome/'));
    await expect(note(page, 'welcome')).toBeHidden();   // aus: dann steht schon „ausgeschaltet“ da
    await page.locator('[data-module-switch="welcome"]').click();
    await expect(note(page, 'welcome')).toContainText(t('welcome.no_channel_desc'));

    await page.selectOption('#welcome-channel-select', CHANNELS[0].id);
    await expect(note(page, 'welcome')).toBeVisible();   // erst Speichern zählt
    await page.locator('[data-channel-setting="welcome_channel_id"] [data-role="save"]').click();
    await expect(note(page, 'welcome')).toBeHidden();

    await page.selectOption('#welcome-channel-select', '');
    await page.locator('[data-channel-setting="welcome_channel_id"] [data-role="save"]').click();
    await expect(note(page, 'welcome')).toBeVisible();
    await page.locator('[data-module-switch="welcome"]').click();
    await expect(note(page, 'welcome')).toBeHidden();
  });

  test('beim Laden: fehlender und gelöschter Channel; Boosts nehmen sonst den Welcome-Channel', async ({ page }) => {
    const cases: [string | null, string | null, boolean, boolean][] = [   // Welcome-, Boost-Channel → Hinweis Welcome, Boosts
      [null, null, true, true],
      [CHANNELS[0].id, null, false, false],
      [null, CHANNELS[0].id, true, false],
      ['299999999999999999', null, true, true],          // gelöscht
      [CHANNELS[0].id, '299999999999999999', false, true],
    ];
    for (const [welcome, boost, welcomeNote, boostNote] of cases) {
      await set({ welcome: true, boosts: true }, welcome, boost);
      await page.goto(guildPath('welcome/'));
      await expect(note(page, 'welcome')).toBeVisible({ visible: welcomeNote });
      await page.locator('#tab-boosts').click();
      await expect(note(page, 'boosts')).toBeVisible({ visible: boostNote });
    }
  });

  test('Bot offline: kein Hinweis, weil die Channels nicht bekannt sind', async ({ page }) => {
    await set({ welcome: true }, null);
    await resetBot({ 'welcome/list': { status: 503, error: 'bot_unreachable' } });
    await page.goto(guildPath('welcome/'));
    await expect(note(page, 'welcome')).toBeHidden();
  });
});

test('Giveaways und Embeds: Link zur Zeitzone in den Einstellungen', async ({ page }) => {
  await page.goto(guildPath('giveaways/'));
  await page.getByRole('link', { name: t('common.change_timezone') }).click();
  await expect(page).toHaveURL(/\/settings\/#setting-timezone$/);
  await expect(page.locator('#setting-timezone')).toBeInViewport();
});
