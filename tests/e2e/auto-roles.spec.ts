import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, waitForBotCall, collectDialogs, guildPath, t, dbQuery } from './support/helpers';
import { ROLES } from './support/fixtures.mjs';
import { GUILD_ID } from './support/env.mjs';

// Auto-Rollen: Tab auf der Welcome-Seite, je eine Chip-Liste für neue Mitglieder und neue Bots.
// Fake-Bot (support/fixtures.mjs): „Mods“ für Mitglieder, keine für Bots, Limit 2 (Premium 5).

const PAGE = guildPath('welcome/#auto-roles');

type Target = 'members' | 'bots';
const chips = (page: Page, target: Target) => page.locator(`#auto-roles-${target}-list > span`);
const select = (page: Page, target: Target) => page.locator(`#auto-roles-${target}-select`);
const addBtn = (page: Page, target: Target) => page.locator(`#auto-roles-${target}-add`);
const empty = (page: Page, target: Target) => page.locator(`#auto-roles-${target}-empty`);
const count = (page: Page, target: Target) => page.locator(`#auto-roles-${target}-count`);

async function setPremium(active: boolean) {
  if (active) await dbQuery("INSERT IGNORE INTO premium (guild_id, expires_at) VALUES (?, NULL)", [GUILD_ID]);
  else await dbQuery('DELETE FROM premium WHERE guild_id = ?', [GUILD_ID]);
}

test.beforeEach(async ({ context }) => {
  await resetBot();
  await setPremium(false);
  await login(context);
});

test('zeigt gespeicherte Rollen, Zähler und Hinweise', async ({ page }) => {
  await page.goto(PAGE);
  await expect(page.getByRole('tab', { name: t('auto_roles.title') })).toHaveAttribute('aria-selected', 'true');
  await expect(chips(page, 'members')).toHaveCount(1);
  await expect(chips(page, 'members').first()).toContainText(`@${ROLES[0].name}`);
  await expect(count(page, 'members')).toHaveText(t('auto_roles.count', { count: 1, limit: 2 }));
  await expect(empty(page, 'members')).toBeHidden();
  await expect(chips(page, 'bots')).toHaveCount(0);
  await expect(empty(page, 'bots')).toBeVisible();
  await expect(select(page, 'members').locator(`option[value="${ROLES[0].id}"]`)).toHaveCount(0);   // schon eingetragen
  await expect(select(page, 'bots').locator(`option[value="${ROLES[0].id}"]`)).toHaveCount(1);
  await expect(page.getByText(t('auto_roles.pending_hint'))).toBeVisible();
  await expect(page.getByText(t('auto_roles.premium_hint', { max: 5 }))).toBeVisible();
});

test('mit Premium kein Premium-Hinweis', async ({ page }) => {
  await setPremium(true);
  await page.goto(PAGE);
  await expect(chips(page, 'members')).toHaveCount(1);
  await expect(page.getByText(t('auto_roles.premium_hint', { max: 5 }))).toHaveCount(0);
  await setPremium(false);
});

test('hinzufügen schickt Ziel und ganze Liste, volle Liste sperrt die Auswahl', async ({ page }) => {
  await page.goto(PAGE);
  await select(page, 'members').selectOption(ROLES[1].id);
  await addBtn(page, 'members').click();
  const body = await waitForBotCall('auto_roles/set');
  expect(body.target).toBe('members');
  expect(body.role_ids).toEqual([ROLES[0].id, ROLES[1].id]);
  await expect(chips(page, 'members')).toHaveCount(2);
  await expect(count(page, 'members')).toHaveText(t('auto_roles.count', { count: 2, limit: 2 }));
  await expect(select(page, 'members')).toBeDisabled();
  await expect(select(page, 'bots')).toBeEnabled();   // die andere Liste bleibt unberührt
});

test('Bots: eigene Liste', async ({ page }) => {
  await page.goto(PAGE);
  await select(page, 'bots').selectOption(ROLES[1].id);
  await addBtn(page, 'bots').click();
  const body = await waitForBotCall('auto_roles/set');
  expect(body).toMatchObject({ target: 'bots', role_ids: [ROLES[1].id] });
  await expect(chips(page, 'bots')).toHaveCount(1);
  await expect(empty(page, 'bots')).toBeHidden();
  await expect(chips(page, 'members')).toHaveCount(1);
});

test('entfernen: Liste ohne die Rolle, danach Leer-Hinweis', async ({ page }) => {
  await page.goto(PAGE);
  await chips(page, 'members').first().getByRole('button').click();
  expect(await waitForBotCall('auto_roles/set')).toMatchObject({ target: 'members', role_ids: [] });
  await expect(chips(page, 'members')).toHaveCount(0);
  await expect(empty(page, 'members')).toBeVisible();
});

test('Fehler des Bots (z. B. Rolle mit Mod-Rechten): Meldung, Chips bleiben', async ({ page }) => {
  const error = '@Helfer hat Moderations-/Admin-Rechte (`Kick Members`).';
  await resetBot({ 'auto_roles/set': { status: 400, error } });
  const dialogs = collectDialogs(page);
  await page.goto(PAGE);
  await select(page, 'members').selectOption(ROLES[1].id);
  await addBtn(page, 'members').click();
  await expect.poll(() => dialogs.join('\n')).toContain(error);
  await expect(chips(page, 'members')).toHaveCount(1);
  await expect(select(page, 'members').locator(`option[value="${ROLES[1].id}"]`)).toHaveCount(1);
});

test('Auto-Rollen nicht ladbar: Hinweis, übrige Tabs funktionieren', async ({ page }) => {
  await resetBot({ 'auto_roles/get': { status: 500, error: 'Unbekannte Aktion' } });
  await page.goto(PAGE);
  await expect(page.getByText(t('auto_roles.load_error'))).toBeVisible();
  await expect(select(page, 'members')).toBeDisabled();
  await expect(page.getByText(t('common.bot_offline'))).toHaveCount(0);
  await page.getByRole('tab', { name: t('welcome.title') }).click();
  await expect(page.locator('[data-message-editor="welcome"] [data-message-row]')).toHaveCount(1);
});
