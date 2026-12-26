import { createHash } from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { botCalls, dbQuery, guildPath, login, resetBot, t } from './support/helpers';
import { AUTOMOD_STATUS, CHANNELS, HIDDEN_CHANNEL_NAME, MODERATOR_ID, defaultBotData } from './support/fixtures.mjs';
import { GUILD_ID, SESSION_ENCRYPTION_KEY } from './support/env.mjs';

// Kanäle, die der eingeloggte User in Discord nicht sehen darf, schickt der Bot ohne Namen (hidden: true).
// Sie bleiben in den Auswahllisten, damit eine dort gespeicherte Einstellung erhalten bleibt, werden aber nicht
// zum Auswählen angeboten. Und ein User bekommt nie die (zwischengespeicherte) Kanalliste eines anderen.

const MOD_SESSION_ID = 'e2e-moderator-session';
const SECRET = CHANNELS[1];   // #ticket-logs — sieht nur der Owner

test.beforeAll(async () => {
  process.env.NEXUS_SESSION_ENCRYPTION_KEY = SESSION_ENCRYPTION_KEY;   // crypto.ts liest den Schlüssel beim Import
  const { encrypt } = await import('../../src/lib/crypto');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);   // > 1 Tag → kein Token-Refresh
  await dbQuery(
    `REPLACE INTO dashboard_sessions (id, discord_user_id, username, global_name, access_token, refresh_token, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [createHash('sha256').update(MOD_SESSION_ID).digest('hex'), MODERATOR_ID, 'moderator', 'Moderator',
      encrypt('e2e-moderator-access-token'), encrypt('e2e-moderator-refresh-token'), expiresAt],
  );
});

test.beforeEach(async () => {
  await resetBot();
  await dbQuery('UPDATE guild_settings SET log_channel_id = ? WHERE guild_id = ?', [SECRET.id, GUILD_ID]);
});

test.afterEach(async () => {
  await dbQuery('UPDATE guild_settings SET log_channel_id = NULL, welcome_channel_id = NULL WHERE guild_id = ?', [GUILD_ID]);
});

async function moderatorPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ locale: 'de-DE' });
  await login(context, MOD_SESSION_ID);
  return context.newPage();
}

const logSelect = (page: Page) => page.locator('select[name="log_channel_id"]');

test('versteckter Log-Channel bleibt ausgewählt, ohne Namen und ohne Auswahlmöglichkeit', async ({ browser }) => {
  const page = await moderatorPage(browser);
  await page.goto(guildPath('settings/'));

  await expect(logSelect(page)).toHaveValue(SECRET.id);   // gespeicherter Wert bleibt → Speichern ändert ihn nicht
  const option = logSelect(page).locator(`option[value="${SECRET.id}"]`);
  await expect(option).toHaveText(`#${HIDDEN_CHANNEL_NAME}`);
  await expect(option).toHaveAttribute('hidden', '');
  await expect(option).toBeDisabled();

  // In den anderen Listen taucht der Kanal nicht als wählbare Option auf, und sein Name nirgends
  await expect(page.locator(`select[name="welcome_channel_id"] option[value="${SECRET.id}"]`)).toHaveAttribute('hidden', '');
  await expect(page.locator(`select[name="welcome_channel_id"] option[value="${CHANNELS[0].id}"]`)).not.toHaveAttribute('hidden', '');
  expect(await page.content()).not.toContain(SECRET.name);

  // Etwas anderes speichern: Der versteckte Log-Channel wird dabei nicht angefasst (sonst lehnt der Bot alles ab)
  await page.locator('select[name="welcome_channel_id"]').selectOption(CHANNELS[0].id);
  await page.locator('#save-btn').click();
  await expect.poll(async () => (await botCalls('settings')).length).toBe(1);
  const [{ body }] = await botCalls('settings');
  expect(body.acting_user_id).toBe(MODERATOR_ID);
  expect(body.fields).toEqual({ welcome_channel_id: CHANNELS[0].id });
  await page.context().close();
});

test('Kanalliste wird pro User zwischengespeichert, nicht pro Server', async ({ page, browser }) => {
  await login(page.context());
  await page.goto(guildPath('settings/'));
  await expect(logSelect(page).locator(`option[value="${SECRET.id}"]`)).toHaveText(`#${SECRET.name}`);

  // Direkt danach (Cache noch frisch) der Moderator: bekommt seine eigene Liste, nicht die des Owners
  const modPage = await moderatorPage(browser);
  await modPage.goto(guildPath('settings/'));
  await expect(logSelect(modPage).locator(`option[value="${SECRET.id}"]`)).toHaveText(`#${HIDDEN_CHANNEL_NAME}`);
  expect(await modPage.content()).not.toContain(SECRET.name);
  await modPage.context().close();
});

test('Channels ohne XP: versteckter Kanal bleibt als Chip, wird aber nicht angeboten', async ({ page }) => {
  const excluded = defaultBotData['leveling/get-excluded'];
  const hiddenTarget = { id: '200000000000000009', name: HIDDEN_CHANNEL_NAME, type: 'channel', category: null, hidden: true };
  await resetBot({
    'leveling/get-excluded': { data: {
      ...excluded,
      excluded_ids: [SECRET.id],
      targets: [...excluded.targets.map((c) => (c.id === SECRET.id ? { ...c, name: HIDDEN_CHANNEL_NAME, category: null, hidden: true } : c)), hiddenTarget],
    } },
  });
  await login(page.context());
  await page.goto(guildPath('levels/'));
  await expect(page.locator('#xp-excluded-list > span')).toContainText(`#${HIDDEN_CHANNEL_NAME}`);
  await expect(page.locator(`#xp-exclude-select option[value="${hiddenTarget.id}"]`)).toHaveCount(0);
  await expect(page.locator(`#xp-exclude-select option[value="${CHANNELS[0].id}"]`)).toHaveCount(1);
});

test('Moderation: lehnt der Bot eine Liste ab, steht sein Grund bei der Liste', async ({ page }) => {
  const reason = 'Dir fehlt die Berechtigung „Mitglieder bannen“.';
  await resetBot({ 'moderation/list-bans': { status: 400, error: reason } });
  await login(page.context());
  await page.goto(guildPath('moderation/'));
  const bans = page.locator('[data-list-error="bans"]');
  await expect(bans).toHaveText(reason);
  await expect(page.getByText(t('moderation.data_unavailable'))).toHaveCount(0);
});

test('AutoMod: versteckter Kanal erscheint nur, wenn er schon ausgenommen ist', async ({ browser }) => {
  const exemptList = (page: Page) => page.locator('[data-rule-card="spam"] [data-field="exempt_channel_ids"]');
  const secretLabel = (page: Page) => exemptList(page).locator('label').filter({ has: page.locator(`input[value="${SECRET.id}"]`) });
  const withSpam = (exempt: string[]) => ({
    'automod/status': { data: { ...AUTOMOD_STATUS, rules: { ...AUTOMOD_STATUS.rules, spam: { ...AUTOMOD_STATUS.rules.spam, exempt_channel_ids: exempt } } } },
  });

  await resetBot(withSpam([]));
  const page = await moderatorPage(browser);
  await page.goto(guildPath('automod/'));
  await page.locator('[data-rule-card="spam"] [data-rule-expand]').click();
  await expect(exemptList(page).getByLabel(`#${CHANNELS[0].name}`)).toBeVisible();
  await expect(secretLabel(page)).toBeHidden();

  // Hat ein Admin ihn ausgenommen, bleibt er angehakt (und damit beim Speichern erhalten)
  await resetBot(withSpam([SECRET.id]));
  await page.reload();
  await page.locator('[data-rule-card="spam"] [data-rule-expand]').click();
  await expect(secretLabel(page)).toBeVisible();
  await expect(secretLabel(page)).toHaveText(`#${HIDDEN_CHANNEL_NAME}`);
  await expect(secretLabel(page).locator('input')).toBeChecked();
  await page.context().close();
});
