import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, waitForBotCall, botCalls, collectDialogs, guildPath, dbQuery, t } from './support/helpers';
import { defaultBotData } from './support/fixtures.mjs';
import { GUILD_ID } from './support/env.mjs';

// Moderation: Bans, Timeouts und Verwarnungen in je einem Tab, mit Suche, Entbannen, Timeout aufheben
// und Verwarnungen entfernen.

const PAGE = guildPath('moderation/');
const XSS = '<img src=x onerror="window.__xss=1">';
const [MAX, ERIKA] = defaultBotData['moderation/list-bans'].bans;
const TIM = '600000000000000001';

type ListKey = 'bans' | 'timeouts' | 'warnings';
const TIMEOUTS = `${PAGE}#timeouts`;
const section = (page: Page, key: ListKey) =>
  page.locator('section').filter({ has: page.locator(`[data-search="${key}"]`) });
const tab = (page: Page, key: ListKey) => page.locator(`#tab-${key}`);
const row = (page: Page, userId: string) => page.locator('[data-search-value]').filter({ hasText: userId });
const search = (page: Page, key: ListKey) => page.locator(`[data-search="${key}"]`);
const emptySearch = (page: Page, key: ListKey) => page.locator(`[data-empty-search="${key}"]`);
const count = (n: number) => `${n} ${n === 1 ? t('moderation.entry_singular') : t('moderation.entry_plural')}`;
const expectNoXss = async (page: Page) => expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

test.describe('Übersicht', () => {
  test('zeigt gebannte Mitglieder mit Grund und Zähler', async ({ page }) => {
    await page.goto(PAGE);
    await expect(section(page, 'bans')).toContainText(count(2));
    await expect(row(page, MAX.user_id)).toContainText('max_mustermann');
    await expect(row(page, MAX.user_id)).toContainText('Spam in #support');
    await expect(row(page, ERIKA.user_id)).toContainText(t('moderation.no_reason'));
  });

  test('zeigt Timeouts mit Restzeit in Minuten, Stunden und Tagen', async ({ page }) => {
    await page.goto(TIMEOUTS);
    await expect(section(page, 'timeouts')).toContainText(count(3));
    await expect(row(page, TIM)).toContainText(t('moderation.remaining_minutes', { mins: 30 }));
    await expect(row(page, '600000000000000002')).toContainText(t('moderation.remaining_hours', { hours: 2 }));
    await expect(row(page, '600000000000000003')).toContainText(t('moderation.remaining_days', { days: 3 }));
  });

  test('ohne Avatar wird der Standard-Avatar von Discord genutzt', async ({ page }) => {
    await page.goto(PAGE);
    const idx = Number(BigInt(ERIKA.user_id) % 6n);
    await expect(row(page, ERIKA.user_id).locator('img')).toHaveAttribute('src', `https://cdn.discordapp.com/embed/avatars/${idx}.png`);
    await expect(row(page, MAX.user_id).locator('img')).toHaveAttribute('src', MAX.avatar_url!);
  });

  test('Namen und Gründe bleiben Text', async ({ page }) => {
    await resetBot({
      'moderation/list-bans': { data: { bans: [{ ...MAX, username: `Name ${XSS}`, reason: `Grund ${XSS}` }] } },
    });
    await page.goto(PAGE);
    await expect(row(page, MAX.user_id)).toContainText(`Name ${XSS}`);
    await expect(row(page, MAX.user_id)).toContainText(`Grund ${XSS}`);
    await expect(row(page, MAX.user_id).locator('img')).toHaveCount(1); // nur der Avatar
    await expectNoXss(page);
  });

  test('leere Listen zeigen einen Hinweis', async ({ page }) => {
    await resetBot({ 'moderation/list-bans': { data: { bans: [] } }, 'moderation/list-timeouts': { data: { timeouts: [] } } });
    await page.goto(PAGE);
    await expect(page.getByText(t('moderation.no_bans'))).toBeVisible();
    await tab(page, 'timeouts').click();
    await expect(page.getByText(t('moderation.no_timeouts'))).toBeVisible();
    await expect(section(page, 'bans')).toContainText(count(0));
    await expect(page.getByText(t('moderation.data_unavailable'))).toHaveCount(0);
  });

  test('ohne Bot-Daten erscheint der Hinweis', async ({ page }) => {
    await resetBot({
      'moderation/list-bans': { status: 500, error: 'internal_error' },
      'moderation/list-timeouts': { status: 500, error: 'internal_error' },
      'moderation/list-warnings': { status: 500, error: 'internal_error' },
    });
    await page.goto(PAGE);
    await expect(page.getByText(t('moderation.data_unavailable'))).toBeVisible();
    await expect(page.locator('[data-search-value]')).toHaveCount(0);
  });
});

test.describe('Suche', () => {
  test('filtert nach Username und ID, ohne Groß-/Kleinschreibung', async ({ page }) => {
    await page.goto(PAGE);
    await search(page, 'bans').fill('MAX');
    await expect(row(page, MAX.user_id)).toBeVisible();
    await expect(row(page, ERIKA.user_id)).toBeHidden();

    await search(page, 'bans').fill(ERIKA.user_id);
    await expect(row(page, ERIKA.user_id)).toBeVisible();
    await expect(row(page, MAX.user_id)).toBeHidden();

    // Die Suche wirkt nur auf ihre eigene Liste
    await tab(page, 'timeouts').click();
    await expect(row(page, TIM)).toBeVisible();
  });

  test('ohne Treffer erscheint ein Hinweis, Leeren zeigt wieder alles', async ({ page }) => {
    await page.goto(TIMEOUTS);
    await search(page, 'timeouts').fill('niemand');
    await expect(emptySearch(page, 'timeouts')).toBeVisible();
    await expect(page.locator('[data-list="timeouts"] [data-search-value]:visible')).toHaveCount(0);

    await search(page, 'timeouts').fill('');
    await expect(emptySearch(page, 'timeouts')).toBeHidden();
    await expect(page.locator('[data-list="timeouts"] [data-search-value]:visible')).toHaveCount(3);
    await tab(page, 'bans').click();
    await expect(emptySearch(page, 'bans')).toBeHidden();
  });
});

test.describe('Aktionen', () => {
  test('Entbannen: Rückfrage, Payload, Zeile verschwindet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    await row(page, MAX.user_id).locator('[data-unban]').click();
    expect(await waitForBotCall('moderation/unban')).toMatchObject({ user_id: MAX.user_id });
    expect(dialogs).toEqual([t('moderation.confirm_unban')]);
    await expect(row(page, MAX.user_id)).toHaveCount(0);
    await expect(row(page, ERIKA.user_id)).toBeVisible();
  });

  test('Entbannen abgebrochen: nichts wird gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page, { accept: false });
    await page.goto(PAGE);
    await row(page, MAX.user_id).locator('[data-unban]').click();
    await expect.poll(() => dialogs.length).toBe(1);
    await page.waitForTimeout(300);
    expect(await botCalls('moderation/unban')).toHaveLength(0);
    await expect(row(page, MAX.user_id)).toBeVisible();
  });

  test('Fehler des Bots wird angezeigt, Zeile bleibt und der Button ist wieder bedienbar', async ({ page }) => {
    await resetBot({ 'moderation/unban': { status: 400, error: 'User ist nicht gebannt' } });
    const dialogs = collectDialogs(page);
    await page.goto(PAGE);
    const btn = row(page, MAX.user_id).locator('[data-unban]');
    await btn.click();
    await expect.poll(() => dialogs.join('\n')).toContain('User ist nicht gebannt');
    await expect(row(page, MAX.user_id)).toBeVisible();
    await expect(btn).toBeEnabled();
  });

  test('Timeout aufheben: Rückfrage, Payload, Zeile verschwindet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(TIMEOUTS);
    await row(page, TIM).locator('[data-remove-timeout]').click();
    expect(await waitForBotCall('moderation/remove-timeout')).toMatchObject({ user_id: TIM });
    expect(dialogs).toEqual([t('moderation.confirm_remove_timeout')]);
    await expect(row(page, TIM)).toHaveCount(0);
  });
});

test.describe('Anzeige nach Änderungen', () => {
  test('Zähler passt sich nach dem Entbannen an', async ({ page }) => {
    collectDialogs(page);
    await page.goto(PAGE);
    await row(page, MAX.user_id).locator('[data-unban]').click();
    await expect(row(page, MAX.user_id)).toHaveCount(0);
    await expect(section(page, 'bans')).toContainText(count(1), { timeout: 2000 });
  });

  test('nach dem letzten Timeout erscheint der Leer-Hinweis', async ({ page }) => {
    await resetBot({ 'moderation/list-timeouts': { data: { timeouts: [{ user_id: TIM, username: 'Tim', avatar_url: null, until: '2099-01-01T00:00:00Z' }] } } });
    collectDialogs(page);
    await page.goto(TIMEOUTS);
    await row(page, TIM).locator('[data-remove-timeout]').click();
    await expect(row(page, TIM)).toHaveCount(0);
    await expect(page.getByText(t('moderation.no_timeouts'))).toBeVisible({ timeout: 2000 });
  });

  test('Suche nach einem gerade Entbannten zeigt „Keine Treffer“', async ({ page }) => {
    collectDialogs(page);
    await page.goto(PAGE);
    await row(page, MAX.user_id).locator('[data-unban]').click();
    await expect(row(page, MAX.user_id)).toHaveCount(0);
    await search(page, 'bans').fill('max');
    await expect(emptySearch(page, 'bans')).toBeVisible({ timeout: 2000 });
  });

  test('fällt eine Liste aus, wird die andere trotzdem angezeigt', async ({ page }) => {
    await resetBot({ 'moderation/list-bans': { status: 500, error: 'internal_error' } });
    await page.goto(TIMEOUTS);
    await expect(row(page, TIM)).toBeVisible({ timeout: 2000 });
    await tab(page, 'bans').click();
    // Die ausgefallene Liste darf nicht behaupten, es gäbe keine Bans
    await expect(page.getByText(t('moderation.no_bans'))).toBeHidden();
    await expect(section(page, 'bans')).toContainText(t('moderation.list_unavailable'));
  });
});

test.describe('Navigation ohne Neuladen (ClientRouter)', () => {
  const sidebarLink = (page: Page, sub: string) => page.locator(`aside a[href="/server/${GUILD_ID}/${sub}"]`).first();

  test('mehrfach hin und zurück: Suche geht, Entbannen wird genau einmal gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(guildPath(''));
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => ((window as any).__noReload = true));
      await sidebarLink(page, 'moderation/').click();
      await expect(search(page, 'bans')).toBeVisible();
      await sidebarLink(page, '').click();
      await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/$`));
    }
    await sidebarLink(page, 'moderation/').click();
    await expect(search(page, 'bans')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__noReload)).toBe(true);

    await search(page, 'bans').fill('erika');
    await expect(row(page, MAX.user_id)).toBeHidden();
    await search(page, 'bans').fill('');

    await row(page, MAX.user_id).locator('[data-unban]').click();
    await waitForBotCall('moderation/unban');
    await page.waitForTimeout(500); // etwaige doppelte Aufrufe abwarten
    expect(await botCalls('moderation/unban')).toHaveLength(1);
    expect(dialogs).toHaveLength(1);
  });
});

// ── Verwarnungen ──────────────────────────────────────────────────────────────────────────────────

const WARNINGS = `${PAGE}#warnings`;
const [WANDA, WALTER] = defaultBotData['moderation/list-warnings'].members;
const member = (page: Page, userId: string) => page.locator(`[data-warn-member="${userId}"]`);
const toggle = (page: Page, userId: string) => member(page, userId).locator('[data-warn-toggle]');
const details = (page: Page, userId: string) => member(page, userId).locator('[data-warn-details]');
const warning = (page: Page, id: number) => page.locator(`[data-warning="${id}"]`);
const memberCount = (n: number) => `${n} ${n === 1 ? t('moderation.warn_member_singular') : t('moderation.warn_member_plural')}`;
const warnList = (overrides: Record<string, unknown>) =>
  ({ 'moderation/list-warnings': { data: { ...defaultBotData['moderation/list-warnings'], ...overrides } } });

test.describe('Tabs', () => {
  test('Bans ist der Start-Tab, Wechsel setzt den #hash ohne Neuladen', async ({ page }) => {
    await page.goto(PAGE);
    await expect(tab(page, 'bans')).toHaveAttribute('aria-selected', 'true');
    await expect(section(page, 'bans')).toBeVisible();
    await expect(section(page, 'timeouts')).toBeHidden();
    await expect(section(page, 'warnings')).toBeHidden();

    await page.evaluate(() => ((window as any).__noReload = true));
    await tab(page, 'warnings').click();
    await expect(page).toHaveURL(/#warnings$/);
    await expect(section(page, 'warnings')).toBeVisible();
    await expect(section(page, 'bans')).toBeHidden();
    await tab(page, 'timeouts').click();
    await expect(page).toHaveURL(/#timeouts$/);
    await expect(section(page, 'timeouts')).toBeVisible();
    expect(await page.evaluate(() => (window as any).__noReload)).toBe(true);
  });

  test('#warnings in der URL öffnet direkt den Tab', async ({ page }) => {
    await page.goto(WARNINGS);
    await expect(tab(page, 'warnings')).toHaveAttribute('aria-selected', 'true');
    await expect(section(page, 'warnings')).toBeVisible();
    await expect(section(page, 'bans')).toBeHidden();
  });

  test('Pfeiltasten wechseln den Tab', async ({ page }) => {
    await page.goto(PAGE);
    await tab(page, 'bans').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tab(page, 'warnings')).toBeFocused();
    await expect(section(page, 'warnings')).toBeVisible();
  });

  test('über den ClientRouter: Tabs und Aufklappen funktionieren, Entfernen wird einmal gesendet', async ({ page }) => {
    collectDialogs(page);
    const link = (sub: string) => page.locator(`aside a[href="/server/${GUILD_ID}/${sub}"]`).first();
    await page.goto(guildPath(''));
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => ((window as any).__noReload = true));
      await link('moderation/').click();
      await expect(tab(page, 'warnings')).toBeVisible();
      await link('').click();
      await expect(page).toHaveURL(new RegExp(`/server/${GUILD_ID}/$`));
    }
    await link('moderation/').click();
    await tab(page, 'warnings').click();
    await toggle(page, WANDA.user_id).click();
    await expect(details(page, WANDA.user_id)).toBeVisible();
    expect(await page.evaluate(() => (window as any).__noReload)).toBe(true);

    await warning(page, 12).locator('[data-remove-warning]').click();
    await waitForBotCall('moderation/remove-warning');
    await page.waitForTimeout(500);
    expect(await botCalls('moderation/remove-warning')).toHaveLength(1);
  });
});

test.describe('Verwarnungen', () => {
  test('Liste: Name, Profilbild, Anzahl und letzte Verwarnung, neueste zuerst', async ({ page }) => {
    await page.goto(WARNINGS);
    await expect(section(page, 'warnings')).toContainText(memberCount(2));
    const members = page.locator('[data-warn-member]');
    await expect(members).toHaveCount(2);
    await expect(members.nth(0)).toHaveAttribute('data-warn-member', WANDA.user_id);
    await expect(member(page, WANDA.user_id)).toContainText('Wanda');
    await expect(member(page, WANDA.user_id).locator('img')).toHaveAttribute('src', WANDA.avatar_url!);
    // Test-DB: Zeitzone UTC
    await expect(member(page, WANDA.user_id)).toContainText(
      `${t('moderation.warn_count_plural', { count: 2 })} · ${t('moderation.warn_last', { date: '20.11.2026, 09:15' })}`);
    await expect(member(page, WALTER.user_id)).toContainText(
      `${t('moderation.warn_count_singular')} · ${t('moderation.warn_last', { date: '05.10.2026, 12:00' })}`);
    const idx = Number(BigInt(WALTER.user_id) % 6n);
    await expect(member(page, WALTER.user_id).locator('img')).toHaveAttribute('src', `https://cdn.discordapp.com/embed/avatars/${idx}.png`);
    await expect(page.getByText(t('moderation.warn_leave_hint'))).toBeVisible();
    await expect(page.locator('[data-warn-truncated]')).toHaveCount(0);
  });

  test('Zeitpunkte in der Zeitzone des Servers', async ({ page }) => {
    await dbQuery('UPDATE guild_settings SET timezone = ? WHERE guild_id = ?', ['Europe/Berlin', GUILD_ID]);
    try {
      await page.goto(WARNINGS);
      await expect(member(page, WANDA.user_id)).toContainText(t('moderation.warn_last', { date: '20.11.2026, 10:15' }));
    } finally {
      await dbQuery('UPDATE guild_settings SET timezone = ? WHERE guild_id = ?', ['UTC', GUILD_ID]);
    }
  });

  test('Aufklappen zeigt jede Verwarnung mit Nummer, Grund, Moderator und Datum', async ({ page }) => {
    await page.goto(WARNINGS);
    await expect(details(page, WANDA.user_id)).toBeHidden();
    await expect(toggle(page, WANDA.user_id)).toHaveAttribute('aria-expanded', 'false');

    await toggle(page, WANDA.user_id).click();
    await expect(details(page, WANDA.user_id)).toBeVisible();
    await expect(toggle(page, WANDA.user_id)).toHaveAttribute('aria-expanded', 'true');
    await expect(warning(page, 12)).toContainText('#12');
    await expect(warning(page, 12)).toContainText('Spam in #general');
    await expect(warning(page, 12)).toContainText(t('moderation.warn_by', { moderator: 'ModMia' }));
    await expect(warning(page, 12)).toContainText('20.11.2026, 09:15');
    // Moderator ohne Namen: die ID
    await expect(warning(page, 7)).toContainText(t('moderation.warn_by', { moderator: '700000000000000011' }));
    // Andere Mitglieder bleiben zu
    await expect(details(page, WALTER.user_id)).toBeHidden();

    await toggle(page, WANDA.user_id).click();
    await expect(details(page, WANDA.user_id)).toBeHidden();
  });

  test('Mitglied ohne Namen (gerade gegangen) erscheint mit ID', async ({ page }) => {
    await resetBot(warnList({ members: [{ ...WALTER, username: null }] }));
    await page.goto(WARNINGS);
    await expect(member(page, WALTER.user_id)).toContainText(t('moderation.warn_unknown_member'));
    await expect(member(page, WALTER.user_id)).toContainText(WALTER.user_id);
  });

  test('Namen und Gründe bleiben Text', async ({ page }) => {
    await resetBot(warnList({ members: [{
      ...WALTER, username: `Name ${XSS}`,
      warnings: [{ ...WALTER.warnings[0], reason: `Grund ${XSS}`, moderator_name: `Mod ${XSS}` }],
    }] }));
    await page.goto(WARNINGS);
    await toggle(page, WALTER.user_id).click();
    await expect(member(page, WALTER.user_id)).toContainText(`Name ${XSS}`);
    await expect(warning(page, 3)).toContainText(`Grund ${XSS}`);
    await expect(warning(page, 3)).toContainText(`Mod ${XSS}`);
    await expect(member(page, WALTER.user_id).locator('img')).toHaveCount(1);
    await expectNoXss(page);
  });

  test('Suche nach Name und ID', async ({ page }) => {
    await page.goto(WARNINGS);
    await search(page, 'warnings').fill('WANDA');
    await expect(member(page, WANDA.user_id)).toBeVisible();
    await expect(member(page, WALTER.user_id)).toBeHidden();
    await search(page, 'warnings').fill(WALTER.user_id);
    await expect(member(page, WALTER.user_id)).toBeVisible();
    await expect(member(page, WANDA.user_id)).toBeHidden();
    await search(page, 'warnings').fill('niemand');
    await expect(emptySearch(page, 'warnings')).toBeVisible();
    await search(page, 'warnings').fill('');
    await expect(page.locator('[data-warn-member]:visible')).toHaveCount(2);
    await expect(emptySearch(page, 'warnings')).toBeHidden();
  });

  test('Entfernen: Rückfrage, Payload, Anzahl und „zuletzt“ passen sich an', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await warning(page, 12).locator('[data-remove-warning]').click();
    const body = await waitForBotCall('moderation/remove-warning');
    expect(body).toMatchObject({ warning_id: '12' });
    expect(Object.keys(body).sort()).toEqual(['acting_user_id', 'guild_id', 'lang', 'warning_id']);
    expect(dialogs).toEqual([t('moderation.confirm_remove_warning')]);
    await expect(warning(page, 12)).toHaveCount(0);
    await expect(warning(page, 7)).toBeVisible();
    await expect(member(page, WANDA.user_id)).toContainText(
      `${t('moderation.warn_count_singular')} · ${t('moderation.warn_last', { date: '02.11.2026, 18:00' })}`);
    await expect(section(page, 'warnings')).toContainText(memberCount(2));
  });

  test('Entfernen der neuesten von drei: „zuletzt“ zeigt die nächstneuere', async ({ page }) => {
    await resetBot(warnList({ members: [{ ...WANDA, warnings: [...WANDA.warnings,
      { id: 2, reason: 'Alt', moderator_id: '700000000000000010', moderator_name: 'ModMia', created_at: '2026-09-01T08:00:00+00:00' }] }] }));
    collectDialogs(page);
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await warning(page, 12).locator('[data-remove-warning]').click();
    await expect(member(page, WANDA.user_id)).toContainText(
      `${t('moderation.warn_count_plural', { count: 2 })} · ${t('moderation.warn_last', { date: '02.11.2026, 18:00' })}`);
  });

  test('Entfernen der letzten Verwarnung nimmt das Mitglied aus der Liste', async ({ page }) => {
    collectDialogs(page);
    await page.goto(WARNINGS);
    await toggle(page, WALTER.user_id).click();
    await warning(page, 3).locator('[data-remove-warning]').click();
    await expect(member(page, WALTER.user_id)).toHaveCount(0);
    await expect(section(page, 'warnings')).toContainText(memberCount(1));
  });

  test('Entfernen abgebrochen: nichts wird gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page, { accept: false });
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await warning(page, 12).locator('[data-remove-warning]').click();
    await expect.poll(() => dialogs.length).toBe(1);
    await page.waitForTimeout(300);
    expect(await botCalls('moderation/remove-warning')).toHaveLength(0);
    await expect(warning(page, 12)).toBeVisible();
  });

  test('Fehler beim Entfernen: Meldung, Verwarnung bleibt, Button wieder bedienbar', async ({ page }) => {
    await resetBot({ 'moderation/remove-warning': { status: 400, error: 'Diese Verwarnung gibt es nicht (mehr).' } });
    const dialogs = collectDialogs(page);
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    const btn = warning(page, 12).locator('[data-remove-warning]');
    await btn.click();
    await expect.poll(() => dialogs.join('\n')).toContain('Diese Verwarnung gibt es nicht (mehr).');
    await expect(warning(page, 12)).toBeVisible();
    await expect(btn).toBeEnabled();
  });

  test('Alle löschen: Rückfrage, Payload, Mitglied verschwindet', async ({ page }) => {
    const dialogs = collectDialogs(page);
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await member(page, WANDA.user_id).locator('[data-clear-warnings]').click();
    expect(await waitForBotCall('moderation/clear-warnings')).toMatchObject({ user_id: WANDA.user_id });
    expect(dialogs).toEqual([t('moderation.confirm_clear_warnings')]);
    await expect(member(page, WANDA.user_id)).toHaveCount(0);
    await expect(member(page, WALTER.user_id)).toBeVisible();
    await expect(section(page, 'warnings')).toContainText(memberCount(1));
  });

  test('Alle löschen abgebrochen: nichts wird gesendet', async ({ page }) => {
    const dialogs = collectDialogs(page, { accept: false });
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await member(page, WANDA.user_id).locator('[data-clear-warnings]').click();
    await expect.poll(() => dialogs.length).toBe(1);
    await page.waitForTimeout(300);
    expect(await botCalls('moderation/clear-warnings')).toHaveLength(0);
    await expect(member(page, WANDA.user_id)).toBeVisible();
  });

  test('Fehler bei „Alle löschen“: Meldung, Mitglied bleibt', async ({ page }) => {
    await resetBot({ 'moderation/clear-warnings': { status: 400, error: 'Nur Administratoren können das.' } });
    const dialogs = collectDialogs(page);
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    const btn = member(page, WANDA.user_id).locator('[data-clear-warnings]');
    await btn.click();
    await expect.poll(() => dialogs.join('\n')).toContain('Nur Administratoren können das.');
    await expect(member(page, WANDA.user_id)).toBeVisible();
    await expect(btn).toBeEnabled();
  });

  test('ohne Administrator gibt es „Alle löschen“ nicht', async ({ page }) => {
    await resetBot(warnList({ can_clear: false }));
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await expect(page.locator('[data-clear-warnings]')).toHaveCount(0);
    await expect(warning(page, 12).locator('[data-remove-warning]')).toBeVisible();
  });

  test('ohne „Mitglieder moderieren“ gibt es kein Entfernen', async ({ page }) => {
    await resetBot(warnList({ can_remove: false, can_clear: false }));
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await expect(warning(page, 12)).toBeVisible();
    await expect(page.locator('[data-remove-warning], [data-clear-warnings]')).toHaveCount(0);
  });

  test('leere Liste zeigt „Keine Verwarnungen.“', async ({ page }) => {
    await resetBot(warnList({ members: [] }));
    await page.goto(WARNINGS);
    await expect(page.getByText(t('moderation.no_warnings'))).toBeVisible();
    await expect(section(page, 'warnings')).toContainText(memberCount(0));
    await expect(emptySearch(page, 'warnings')).toBeHidden();
  });

  test('abgeschnittene Liste zeigt einen Hinweis', async ({ page }) => {
    await resetBot(warnList({ truncated: true }));
    await page.goto(WARNINGS);
    await expect(page.locator('[data-warn-truncated]')).toHaveText(t('moderation.warn_truncated'));
  });

  test('fallen Bans und Timeouts aus, aber Verwarnungen nicht: kein Hinweis oben', async ({ page }) => {
    await resetBot({
      'moderation/list-bans': { status: 500, error: 'internal_error' },
      'moderation/list-timeouts': { status: 500, error: 'internal_error' },
    });
    await page.goto(WARNINGS);
    await expect(member(page, WANDA.user_id)).toBeVisible();
    await expect(page.getByText(t('moderation.data_unavailable'))).toHaveCount(0);
  });

  test('fällt nur die Verwarnungsliste aus, steht der Fehler beim Tab', async ({ page }) => {
    await resetBot({ 'moderation/list-warnings': { status: 500, error: 'internal_error' } });
    await page.goto(WARNINGS);
    await expect(section(page, 'warnings')).toContainText(t('moderation.list_unavailable'));
    await expect(page.getByText(t('moderation.no_warnings'))).toBeHidden();
    await expect(page.getByText(t('moderation.data_unavailable'))).toHaveCount(0);
    await expect(search(page, 'warnings')).toBeHidden();
  });

  test('Handy: keine seitliche Scrollleiste, auch aufgeklappt mit langem Grund', async ({ page }) => {
    await resetBot(warnList({ members: [{
      ...WANDA, username: 'Ein_sehr_langer_Benutzername_ohne_Leerzeichen_1234567890',
      warnings: [{ ...WANDA.warnings[0], reason: 'X'.repeat(300) }, WANDA.warnings[1]],
    }] }));
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(WARNINGS);
    await toggle(page, WANDA.user_id).click();
    await expect(details(page, WANDA.user_id)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});
