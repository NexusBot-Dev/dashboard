import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, waitForBotCall, botCalls, collectDialogs, guildPath, t } from './support/helpers';

// Ticket-Formulare: Editor im Tab „Formulare“ und Auswahl je Kategorie. Geprüft wird, was der Nutzer sieht
// und was beim Bot ankommt — die endgültige Prüfung der Eingaben macht der Bot.

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

const formsTab = (page: Page) => page.locator('#tab-panel-forms');
const preview = (page: Page) => page.locator('#form-preview');
const field = (page: Page, index: number) => page.locator(`[data-form-field="${index}"]`);

async function openNewForm(page: Page) {
  await page.goto(guildPath('tickets/#forms'));
  await page.locator('#add-form-btn').click();
  await expect(page.locator('#form-editor')).toBeVisible();
}

test.describe('Liste', () => {
  test('zeigt Formulare mit Feldern, Kategorien und Limit', async ({ page }) => {
    await page.goto(guildPath('tickets/'));
    await page.getByRole('tab', { name: t('tickets.tab_forms') }).click();
    await expect(page).toHaveURL(/#forms$/);
    const tab = formsTab(page);
    await expect(tab.getByText('Bewerbung', { exact: true })).toBeVisible();
    await expect(tab.getByText(t('tickets.forms.field_many', { count: 2 }))).toBeVisible();
    await expect(tab.getByText(t('tickets.forms.used_by', { names: 'Allgemein' }))).toBeVisible();
    await expect(tab.getByText(t('tickets.forms.count', { count: 1, limit: 1 }))).toBeVisible();
    // Free mit 1 von 1: kein weiteres, Premium-Hinweis
    await expect(page.locator('#add-form-btn')).toBeDisabled();
    await expect(tab.getByText(t('tickets.forms.premium_hint', { max: 10 }))).toBeVisible();
  });

  test('ohne Formulare: Hinweis und Anlegen möglich', async ({ page }) => {
    await resetBot({ 'tickets/list-forms': { data: {
      forms: [], limit_free: 1, limit_premium: 10, premium_active: false,
      field_types: ['short', 'text'], limits: null,
    } } });
    await page.goto(guildPath('tickets/#forms'));
    await expect(formsTab(page).getByText(t('tickets.forms.none'))).toBeVisible();
    await expect(page.locator('#add-form-btn')).toBeEnabled();
  });

  test('älterer Bot ohne Formulare: Rest der Seite läuft weiter', async ({ page }) => {
    await resetBot({ 'tickets/list-forms': { status: 404, error: 'unknown_action' } });
    await page.goto(guildPath('tickets/#categories'));
    await expect(page.getByText(t('common.bot_offline'))).toHaveCount(0);
    await expect(page.locator('[data-category-form]')).toHaveCount(0);
    await expect(page.locator('#add-category-btn')).toBeEnabled();
  });

  test('Formular löschen nach Bestätigung', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(guildPath('tickets/#forms'));
    await page.locator('[data-remove-form="5"]').click();
    expect(await waitForBotCall('tickets/delete-form')).toMatchObject({ form_id: 5 });
    expect(dialogs).toContain(t('tickets.forms.confirm_delete'));
  });
});

// Premium-Limit, damit „Erstellen“ geht
const PREMIUM_FORMS = { 'tickets/list-forms': { data: {
  forms: [{ id: 5, name: 'Bewerbung', title: 'Bewerbung als Mod', field_count: 2, category_ids: [1] }],
  limit_free: 1, limit_premium: 10, premium_active: true,
  field_types: ['short', 'paragraph', 'select', 'radio', 'checkboxes', 'checkbox', 'user', 'role', 'channel', 'file', 'text'],
  limits: {
    fields: 5, name: 100, title: 45, label: 45, description: 100, text: 1000, placeholder: 100,
    option_label: 100, option_description: 100, answer_length: 1024,
    option_count: { select: [1, 25], radio: [2, 10], checkboxes: [1, 10] },
    max_values: { select: 25, checkboxes: 10, user: 25, role: 25, channel: 25, file: 10 },
  },
} } };

test.describe('Editor', () => {
  test.beforeEach(async () => {
    await resetBot(PREMIUM_FORMS);
  });

  test('neues Formular mit mehreren Feldtypen speichern', async ({ page }) => {
    await openNewForm(page);
    await page.locator('#form-name-input').fill('Meldung');
    await page.locator('#form-title-input').fill('Spieler melden');
    await expect(preview(page)).toContainText('Spieler melden');

    // Feld 1: Text (kurz) ist vorgegeben
    await field(page, 0).getByLabel(t('tickets.forms.question_label')).fill('Dein Name');
    await field(page, 0).getByLabel(t('tickets.forms.max_length')).fill('32');

    // Feld 2: Einzelauswahl mit zwei Optionen
    await page.locator('#add-field-btn').click();
    await field(page, 1).locator('[data-field-type]').selectOption('radio');
    await field(page, 1).getByLabel(t('tickets.forms.question_label')).fill('Plattform');
    await field(page, 1).locator('[data-option-label="0"]').fill('PC');
    await field(page, 1).locator('[data-option-label="1"]').fill('Konsole');

    // Feld 3: Mitglied wählen, optional
    await page.locator('#add-field-btn').click();
    await field(page, 2).locator('[data-field-type]').selectOption('user');
    await field(page, 2).getByLabel(t('tickets.forms.question_label')).fill('Wen?');
    await field(page, 2).locator('[data-field-required="2"]').uncheck();

    // Feld 4: Hinweistext
    await page.locator('#add-field-btn').click();
    await field(page, 3).locator('[data-field-type]').selectOption('text');
    await field(page, 3).getByLabel(t('tickets.forms.info_text_label')).fill('Bitte **ehrlich** antworten.');

    await expect(preview(page)).toContainText('Dein Name');
    await expect(preview(page)).toContainText('Konsole');
    await expect(preview(page).locator('strong')).toHaveText('ehrlich');

    await page.locator('#save-form-btn').click();
    const body = await waitForBotCall('tickets/save-form');
    expect(body).not.toHaveProperty('form_id');
    expect(body).toMatchObject({ name: 'Meldung', title: 'Spieler melden' });
    expect(body.fields).toEqual([
      { type: 'short', label: 'Dein Name', description: null, required: true, placeholder: null, min_length: null, max_length: 32 },
      { type: 'radio', label: 'Plattform', description: null, required: true,
        options: [{ label: 'PC', description: null }, { label: 'Konsole', description: null }] },
      { type: 'user', label: 'Wen?', description: null, required: false, placeholder: null, max_values: 1 },
      { type: 'text', description: 'Bitte **ehrlich** antworten.' },
    ]);
  });

  test('bestehendes Formular bearbeiten: vorbefüllt, mit form_id gespeichert', async ({ page }) => {
    await page.goto(guildPath('tickets/#forms'));
    await page.locator('[data-edit-form="5"]').click();
    await expect(page.locator('#form-editor-title')).toHaveText(t('tickets.forms.editor_edit_title'));
    await expect(page.locator('#form-name-input')).toHaveValue('Bewerbung');
    await expect(field(page, 1).locator('[data-option-label="1"]')).toHaveValue('Konsole');
    await expect(preview(page)).toContainText('Wo spielst du?');

    // Reihenfolge tauschen
    await field(page, 1).getByRole('button', { name: t('tickets.forms.move_up') }).click();
    await expect(field(page, 0).getByLabel(t('tickets.forms.question_label'))).toHaveValue('Plattform');
    await page.locator('#save-form-btn').click();

    const body = await waitForBotCall('tickets/save-form');
    expect(body.form_id).toBe(5);
    expect(body.fields.map((f: { label: string }) => f.label)).toEqual(['Plattform', 'Ingame-Name']);
  });

  test('Grenzen: höchstens 5 Felder, Optionen und Häkchen', async ({ page }) => {
    await openNewForm(page);
    for (let i = 0; i < 4; i++) await page.locator('#add-field-btn').click();
    await expect(page.locator('#add-field-btn')).toBeDisabled();
    await expect(page.locator('#form-fields-label')).toHaveText(t('tickets.forms.fields_label', { count: 5, max: 5 }));

    // Einzelauswahl: mindestens 2 Optionen, also lässt sich keine entfernen
    await field(page, 0).locator('[data-field-type]').selectOption('radio');
    await expect(field(page, 0).getByRole('button', { name: t('tickets.forms.remove_option') }).first()).toBeDisabled();

    // Ein Häkchen kann kein Pflichtfeld sein
    await field(page, 1).locator('[data-field-type]').selectOption('checkbox');
    await expect(field(page, 1).getByText(t('tickets.forms.checkbox_note'))).toBeVisible();
    await expect(field(page, 1).locator('[data-field-required]')).toHaveCount(0);

    // Feld entfernen gibt den Knopf wieder frei
    await field(page, 4).getByRole('button', { name: t('tickets.forms.remove_field') }).click();
    await expect(page.locator('#add-field-btn')).toBeEnabled();
  });

  test('Fehler des Bots wird angezeigt, Editor bleibt offen', async ({ page }) => {
    const message = 'Feld 2: 2 bis 10 Optionen nötig.';
    await resetBot({ ...PREMIUM_FORMS, 'tickets/save-form': { status: 400, error: message } });
    const dialogs = collectDialogs(page);
    await openNewForm(page);
    await page.locator('#form-name-input').fill('X');
    await page.locator('#form-title-input').fill('Y');
    await field(page, 0).getByLabel(t('tickets.forms.question_label')).fill('Frage');
    await page.locator('#save-form-btn').click();
    await expect.poll(() => dialogs.some((d) => d.includes(message))).toBe(true);
    await expect(page.locator('#form-editor')).toBeVisible();
    await expect(page.locator('#save-form-btn')).toBeEnabled();
  });

  test('ohne Name und Titel wird nichts gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await openNewForm(page);
    await page.locator('#save-form-btn').click();
    await expect.poll(() => dialogs).toContain(t('tickets.forms.alert_name_title_required'));
    expect(await botCalls('tickets/save-form')).toHaveLength(0);
  });

  test('Eingaben landen als Text in der Vorschau, nicht als HTML', async ({ page }) => {
    await openNewForm(page);
    await page.locator('#form-title-input').fill('<img src=x onerror="window.__xss=1">');
    await field(page, 0).getByLabel(t('tickets.forms.question_label')).fill('<b>fett</b>');
    await expect(preview(page)).toContainText('<b>fett</b>');
    await expect(preview(page).locator('img, b')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  });
});

test.describe('Formular je Kategorie', () => {
  test('Auswahl zeigt das zugewiesene Formular und speichert Änderungen', async ({ page }) => {
    await page.goto(guildPath('tickets/#categories'));
    const select = page.locator('[data-category-form="1"]');
    await expect(select).toHaveValue('5');

    await select.selectOption('');
    expect(await waitForBotCall('tickets/set-category-form')).toMatchObject({ category_id: 1, form_id: null });
    await select.selectOption('5');
    expect(await waitForBotCall('tickets/set-category-form', 1)).toMatchObject({ category_id: 1, form_id: 5 });
  });

  test('bei einem Fehler springt die Auswahl zurück', async ({ page }) => {
    await resetBot({ 'tickets/set-category-form': { status: 400, error: 'Dieses Formular wurde nicht gefunden.' } });
    const dialogs = collectDialogs(page);
    await page.goto(guildPath('tickets/#categories'));
    const select = page.locator('[data-category-form="1"]');
    await select.selectOption('');
    await expect.poll(() => dialogs.length).toBe(1);
    await expect(select).toHaveValue('5');
    await expect(select).toBeEnabled();
  });
});
