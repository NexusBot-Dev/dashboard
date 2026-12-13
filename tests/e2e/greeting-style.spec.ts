import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { login, resetBot, waitForBotCall, botCalls, collectDialogs, t, dbQuery } from './support/helpers';
import { CHANNELS, GREETING_STYLE } from './support/fixtures.mjs';
import { GUILD_ID, SESSION_ID } from './support/env.mjs';
import { navigateToArea, openArea } from './support/welcome-areas';

// Bereich „Aussehen“ für Willkommen, Abschied und Boosts (components/GreetingStyle.astro, scripts/greeting-style.ts).

const PREVIEW_NAME = 'Test User';   // global_name der Test-Session
// Bekannter Hoster: lädt die Vorschau sofort (src/lib/imageHosts.ts). img.test ist dagegen eine fremde Domain.
const GIF = 'https://i.imgur.com/hallo.gif';
const BROKEN = 'https://i.imgur.com/kaputt.gif';
const FOREIGN = 'https://img.test/fremd.gif';
// 1×1 PNG für die Bild-Vorschau
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const KINDS = [
  { kind: 'welcome', area: 'welcome', switches: ['wait_for_rules', 'mention_user'], sample: 'Hallo' },
  { kind: 'goodbye', area: 'goodbye', switches: [], sample: t('welcome.default_goodbye_message', { user: PREVIEW_NAME }) },
  { kind: 'boost', area: 'boosts', switches: ['tier_message'], sample: 'Danke' },
] as const;

function styleArea(page: Page, kind: string) {
  const root = page.locator(`[data-greeting-style="${kind}"]`);
  const field = (name: string) => root.locator(`[data-field="${name}"]`);
  const role = (name: string) => root.locator(`[data-role="${name}"]`);
  return {
    root, field, role,
    style: field('style'), title: field('title'), image: field('image_url'),
    customColor: field('custom_color'), color: field('color'),
    save: role('save'),
    embed: role('preview-embed'), embedTitle: role('preview-title'), embedText: role('preview-text'),
    embedImage: role('preview-embed-image'), mention: role('preview-mention'),
    avatar: role('preview-avatar'),
    plainTitle: role('preview-plain-title'), plainText: role('preview-plain-text'), imageEmbed: role('preview-image-embed'),
  };
}

async function setPremium(active: boolean) {
  await dbQuery('DELETE FROM premium WHERE guild_id = ?', [GUILD_ID]);
  if (active) await dbQuery('INSERT INTO premium (guild_id, expires_at, source) VALUES (?, NULL, ?)', [GUILD_ID, 'manual']);
}

test.beforeEach(async ({ context, page }) => {
  await resetBot();
  await setPremium(false);
  await dbQuery('UPDATE guild_settings SET welcome_channel_id = ?, color = NULL WHERE guild_id = ?', [CHANNELS[0].id, GUILD_ID]);
  await login(context);
  for (const pattern of ['https://img.test/**', 'https://i.imgur.com/**']) {
    await page.route(pattern, (route) =>
      route.request().url() === BROKEN ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  }
});

test.afterAll(async () => {
  await setPremium(false);
  await dbQuery('UPDATE guild_settings SET welcome_channel_id = NULL, color = NULL WHERE guild_id = ?', [GUILD_ID]);
});

for (const { kind, area, switches, sample } of KINDS) {
  test.describe(`${kind}: Aussehen`, () => {
    test('Standard: Embed-Vorschau mit Standardtitel, Speichern aus', async ({ page }) => {
      await openArea(page, area);
      const s = styleArea(page, kind);
      await expect(s.avatar).toBeVisible();
      await expect(s.avatar.locator('img')).toHaveCount(0);   // Test-Session ohne Profilbild: grauer Kreis
      await expect(s.root).toBeVisible();
      await expect(s.style).toHaveValue('embed');
      await expect(s.save).toBeDisabled();
      await expect(s.embed).toBeVisible();
      await expect(s.embedTitle).toHaveText(t(`greeting_style.default_title_${kind}`));
      await expect(s.embedText).toContainText(sample);
      await expect(s.plainText).toBeHidden();
      await expect(s.root.locator('button[role="switch"]')).toHaveCount(switches.length);
      for (const name of switches) await expect(s.field(name)).toHaveAttribute('aria-checked', 'false');
    });

    test('Klartext mit Titel und Bild: Vorschau und Payload', async ({ page }) => {
      await openArea(page, area);
      const s = styleArea(page, kind);
      await s.style.selectOption('text');
      await s.title.fill('  Mein Titel  ');
      await s.image.fill(GIF);

      await expect(s.embed).toBeHidden();
      await expect(s.plainTitle).toHaveText('Mein Titel');
      await expect(s.plainText).toBeVisible();
      await expect(s.plainText).toContainText(sample);
      await expect(s.imageEmbed).toBeVisible();
      await expect(s.imageEmbed.locator('img')).toHaveAttribute('src', GIF);
      await expect(s.role('image-broken')).toBeHidden();
      await expect(s.root.locator('[data-hint="text"]')).toBeVisible();
      await expect(s.root.locator('[data-hint="embed"]')).toBeHidden();

      await s.save.click();
      const body = await waitForBotCall('greetings/set-style');
      const expected: Record<string, unknown> = { kind, style: 'text', title: 'Mein Titel', image_url: GIF };
      for (const name of switches) expected[name] = false;
      expect(Object.fromEntries(Object.entries(body).filter(([k]) => !['guild_id', 'acting_user_id', 'lang'].includes(k)))).toEqual(expected);
      await expect(s.save).toBeDisabled();
      await expect(s.title).toHaveValue('Mein Titel');   // wie vom Bot zurückgegeben

      await s.title.fill('');   // Titel geleert: wieder anders als gespeichert
      await expect(s.save).toBeEnabled();
      await expect(s.plainTitle).toHaveClass(/\bhidden\b/);   // im Klartext ohne eigenen Titel keine Titelzeile
    });
  });
}

test('gespeicherte Werte werden angezeigt', async ({ page }) => {
  await resetBot({ 'greetings/get-styles': { data: { premium: false, styles: {
    welcome: { ...GREETING_STYLE, style: 'text', title: 'Hi <b>du</b>', image_url: GIF, wait_for_rules: true },
    boost: { ...GREETING_STYLE, tier_message: true },
    goodbye: { ...GREETING_STYLE },
  } } } });
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  await expect(s.style).toHaveValue('text');
  await expect(s.title).toHaveValue('Hi <b>du</b>');
  await expect(s.plainTitle).toHaveText('Hi <b>du</b>');   // als Text, nicht als HTML
  await expect(s.image).toHaveValue(GIF);
  await expect(s.field('wait_for_rules')).toHaveAttribute('aria-checked', 'true');
  await expect(s.field('mention_user')).toBeDisabled();   // im Klartext wird immer erwähnt
  await expect(s.save).toBeDisabled();

  await page.getByRole('tab', { name: t('boost.title') }).click();
  await expect(styleArea(page, 'boost').field('tier_message')).toHaveAttribute('aria-checked', 'true');
});

test('Willkommen: Erwähnung über dem Embed und Regel-Bestätigung', async ({ page }) => {
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  await expect(s.mention).toBeHidden();
  await s.field('mention_user').click();
  await expect(s.mention).toHaveText(`@${PREVIEW_NAME}`);
  // Wie im Bot: im Embed steht der Name fett, im Klartext ist {user} eine Erwähnung
  await expect(s.embedText.locator('strong').first()).toHaveText(PREVIEW_NAME);
  await expect(s.embedText).not.toContainText(`@${PREVIEW_NAME}`);
  await expect(s.plainText).toContainText(`@${PREVIEW_NAME}`);
  await s.field('wait_for_rules').click();
  await expect(s.save).toBeEnabled();

  await s.style.selectOption('text');   // im Klartext: Schalter aus, keine extra Erwähnungszeile
  await expect(s.field('mention_user')).toBeDisabled();
  await expect(s.mention).toBeHidden();
  await s.style.selectOption('embed');

  await s.save.click();
  const body = await waitForBotCall('greetings/set-style');
  expect([body.mention_user, body.wait_for_rules, 'tier_message' in body, 'color' in body]).toEqual([true, true, false, false]);
});

test('Boost: Meldung bei neuer Boost-Stufe', async ({ page }) => {
  await openArea(page, 'boosts');
  const s = styleArea(page, 'boost');
  await s.field('tier_message').click();
  await s.save.click();
  const body = await waitForBotCall('greetings/set-style');
  expect([body.kind, body.tier_message, 'wait_for_rules' in body]).toEqual(['boost', true, false]);
});

test('ungültiger Bild-Link: Hinweis, Speichern gesperrt', async ({ page }) => {
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  for (const bad of ['http://img.test/a.gif', 'https://img.test/a b.gif', 'kein link']) {
    await s.image.fill(bad);
    await expect(s.role('image-invalid')).toBeVisible();
    await expect(s.save).toBeDisabled();
    await expect(s.embedImage).toBeHidden();
  }
  await s.image.fill(GIF);
  await expect(s.role('image-invalid')).toBeHidden();
  await expect(s.save).toBeEnabled();
  await expect(s.embedImage).toBeVisible();
});

test('Bild lädt nicht: Warnung, Speichern geht trotzdem', async ({ page }) => {
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  await s.image.fill(BROKEN);
  await expect(s.role('image-broken')).toBeVisible();
  await expect(s.save).toBeEnabled();
  await s.image.fill(GIF);
  await expect(s.role('image-broken')).toBeHidden();
});

test('Farbe ohne Premium: gesperrt mit Hinweis, Vorschau in Serverfarbe', async ({ page }) => {
  // Eine Farbe aus früherer Premium-Zeit bleibt gespeichert, wirkt aber nicht — und wird nicht mitgeschickt
  await resetBot({ 'greetings/get-styles': { data: { premium: false, styles: {
    welcome: { ...GREETING_STYLE, color: '#FF0000' }, boost: { ...GREETING_STYLE }, goodbye: { ...GREETING_STYLE },
  } } } });
  await dbQuery('UPDATE guild_settings SET color = ? WHERE guild_id = ?', [0x112233, GUILD_ID]);   // Serverfarbe wirkt ohne Premium auch nicht
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  await expect(s.customColor).toBeDisabled();
  await expect(s.customColor).not.toBeChecked();
  await expect(s.color).toBeDisabled();
  await expect(s.role('color-premium')).toContainText(t('greeting_style.color_premium_hint'));
  await expect(s.embed).toHaveCSS('border-left-color', 'rgb(0, 245, 212)');
  await expect(s.save).toBeDisabled();

  await s.title.fill('x');
  await s.save.click();
  expect('color' in (await waitForBotCall('greetings/set-style'))).toBe(false);
});

test('Farbe mit Premium: eigene Farbe setzen und zurücknehmen', async ({ page }) => {
  await setPremium(true);
  await dbQuery('UPDATE guild_settings SET color = ? WHERE guild_id = ?', [0x112233, GUILD_ID]);
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  await expect(s.role('color-premium')).toHaveCount(0);
  await expect(s.color).toBeDisabled();
  await expect(s.embed).toHaveCSS('border-left-color', 'rgb(17, 34, 51)');   // Serverfarbe

  await s.customColor.check();
  await expect(s.color).toBeEnabled();
  await s.color.fill('#aabbcc');
  await expect(s.embed).toHaveCSS('border-left-color', 'rgb(170, 187, 204)');
  await s.save.click();
  expect((await waitForBotCall('greetings/set-style')).color).toBe('#AABBCC');
  await expect(s.save).toBeDisabled();

  await s.customColor.uncheck();
  await expect(s.embed).toHaveCSS('border-left-color', 'rgb(17, 34, 51)');
  await s.save.click();
  expect((await waitForBotCall('greetings/set-style', 1)).color).toBeNull();
});

test('Fehler beim Speichern: Meldung, Änderung bleibt stehen', async ({ page }) => {
  await resetBot({ 'greetings/set-style': { status: 400, error: 'Kaputt' } });
  const dialogs = collectDialogs(page);
  await openArea(page, 'goodbye');
  const s = styleArea(page, 'goodbye');
  await s.title.fill('Tschüss');
  await s.save.click();
  await expect.poll(() => dialogs.length).toBe(1);
  expect(dialogs[0]).toContain('Kaputt');
  await expect(s.save).toBeEnabled();
  await expect(s.save).toHaveText(t('common.save'));
});

test('Aussehen nicht ladbar: Hinweis, Felder gesperrt, Rest der Seite geht', async ({ page }) => {
  await resetBot({ 'greetings/get-styles': { status: 404, error: 'Unbekannte Aktion' } });
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  await expect(s.role('load-error')).toHaveText(t('greeting_style.load_error'));
  await expect(s.style).toBeDisabled();
  await expect(s.title).toBeDisabled();
  await expect(s.save).toBeDisabled();
  await expect(page.locator('[data-message-editor="welcome"] [data-role="add"]')).toBeEnabled();
});

test('nach Navigation ohne Neuladen: genau ein Aufruf pro Speichern', async ({ page }) => {
  await page.goto(`/server/${GUILD_ID}/levels/`);
  await navigateToArea(page, 'goodbye');
  await page.goBack();
  await navigateToArea(page, 'goodbye');
  const s = styleArea(page, 'goodbye');
  await s.title.fill('Einmal');
  await s.save.click();
  await expect(s.save).toBeDisabled();
  await expect.poll(async () => (await botCalls('greetings/set-style')).length).toBe(1);
});

test('Handy: keine seitliche Scrollleiste', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openArea(page, 'welcome');
  const s = styleArea(page, 'welcome');
  await s.image.fill('https://img.test/' + 'sehr-langer-dateiname-'.repeat(6) + '.gif');
  await s.title.fill('Ein ziemlich langer Titel ohne Leerzeichen'.replaceAll(' ', ''));
  await expect(s.root).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});


// Eigene Session mit Profilbild, damit die gemeinsame Test-Session unverändert bleibt
async function loginWithAvatar(context: import('@playwright/test').BrowserContext, avatarUrl: string) {
  const hash = (id: string) => createHash('sha256').update(id).digest('hex');
  const ownId = `e2e-avatar-${createHash('sha256').update(avatarUrl).digest('hex').slice(0, 8)}`;
  await dbQuery('DELETE FROM dashboard_sessions WHERE id = ?', [hash(ownId)]);
  await dbQuery(
    `INSERT INTO dashboard_sessions (id, discord_user_id, username, global_name, avatar_url, access_token, refresh_token, expires_at)
     SELECT ?, discord_user_id, username, global_name, ?, access_token, refresh_token, expires_at
     FROM dashboard_sessions WHERE id = ?`,
    [hash(ownId), avatarUrl, hash(SESSION_ID)]
  );
  await login(context, ownId);
  return () => dbQuery('DELETE FROM dashboard_sessions WHERE id = ?', [hash(ownId)]);
}

test('Vorschau zeigt das eigene Profilbild statt des grauen Kreises (alle drei Bereiche)', async ({ page, context }) => {
  const avatar = 'https://img.test/avatar.png';
  const cleanup = await loginWithAvatar(context, avatar);
  try {
    await openArea(page, 'welcome');
    for (const { kind, area } of KINDS) {
      if (area !== 'welcome') await page.getByRole('tab', { name: t(area === 'goodbye' ? 'welcome.goodbye_title' : 'boost.title') }).click();
      const img = styleArea(page, kind).avatar.locator('img');
      await expect(img).toBeVisible();
      await expect(img).toHaveAttribute('src', avatar);
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    }
    // Klartext: kein Embed, also auch kein Profilbild (wie in Discord)
    await page.getByRole('tab', { name: t('welcome.title') }).click();
    const s = styleArea(page, 'welcome');
    await s.style.selectOption('text');
    await expect(s.avatar).toBeHidden();
  } finally {
    await cleanup();
  }
});

// Direkt aufgerufen verdrahtet Astro die Seite erst nach „load“ (das Bild ist dann schon gescheitert);
// beim Wechsel ohne Neuladen (ClientRouter) kann das Bild erst danach scheitern — beide Wege abdecken.
for (const { how, navigate } of [{ how: 'direkt aufgerufen', navigate: false }, { how: 'ohne Neuladen geöffnet', navigate: true }]) {
  test(`Profilbild lädt nicht (${how}): Bild wird entfernt, grauer Kreis bleibt`, async ({ page, context }) => {
    const url = `https://img.test/avatar-weg-${navigate ? 'spaet' : 'sofort'}.png`;
    let release = () => {};
    const failed = new Promise<void>((resolve) => { release = resolve; });
    await page.route(url, async (route) => {
      if (navigate) await failed;   // erst scheitern lassen, wenn das Skript sicher durch ist
      await route.fulfill({ status: 404, body: '' });
    });
    const cleanup = await loginWithAvatar(context, url);
    try {
      const s = styleArea(page, 'welcome');
      if (navigate) {
        // Der Header zeigt dasselbe Profilbild — „load“ käme erst nach release(), daher nur bis domcontentloaded
        await page.goto(`/server/${GUILD_ID}/levels/`, { waitUntil: 'domcontentloaded' });
        await navigateToArea(page, 'welcome');
        await expect(s.root).toHaveAttribute('data-bound', 'true');
        await expect(s.avatar.locator('img')).toHaveCount(1);   // Skript ist durch, Bild lädt noch
        release();
      } else {
        await openArea(page, 'welcome');
      }
      await expect(s.avatar.locator('img')).toHaveCount(0);
      await expect(s.avatar).toBeVisible();
      await expect(s.avatar).toHaveClass(/bg-slate-700/);
    } finally {
      release();
      await cleanup();
    }
  });
}


// ── Bilder von fremden Domains: erst auf Wunsch laden ─────────────────────────────────────────────────────────
// Sonst sähe der Server hinter der Bild-URL die IP-Adresse jedes Admins, der die Seite öffnet.

test.describe('Bild von fremder Domain', () => {
  /** Alle Anfragen des Browsers an img.test mitschreiben */
  const watchForeign = (page: Page) => {
    const requests: string[] = [];
    page.on('request', (request) => { if (request.url().startsWith('https://img.test/')) requests.push(request.url()); });
    return requests;
  };
  const savedForeign = () => resetBot({ 'greetings/get-styles': { data: { premium: false, styles: {
    welcome: { ...GREETING_STYLE, image_url: FOREIGN }, boost: { ...GREETING_STYLE, image_url: FOREIGN }, goodbye: { ...GREETING_STYLE },
  } } } });
  const gateText = t('greeting_style.image_gate_text').replace('{host}', 'img.test');

  test('gespeichert: beim Öffnen keine Anfrage, nur der Hinweis mit Domain', async ({ page }) => {
    await savedForeign();
    const requests = watchForeign(page);
    await openArea(page, 'welcome');
    const s = styleArea(page, 'welcome');
    await expect(s.role('image-gate')).toBeVisible();
    await expect(s.role('image-gate-text')).toHaveText(gateText);
    await expect(s.embedImage).toBeHidden();
    await expect(s.embedImage).not.toHaveAttribute('src', /./);
    await expect(s.image).toHaveValue(FOREIGN);   // der Link selbst bleibt unverändert
    await page.waitForLoadState('networkidle');
    expect(requests).toEqual([]);
  });

  test('„Vorschau laden“ ohne Haken: einmalig, nach Neuladen wieder gesperrt', async ({ page }) => {
    await savedForeign();
    const requests = watchForeign(page);
    await openArea(page, 'welcome');
    const s = styleArea(page, 'welcome');
    await s.role('image-gate-load').click();
    await expect(s.role('image-gate')).toBeHidden();
    await expect(s.embedImage).toBeVisible();
    await expect(s.embedImage).toHaveAttribute('src', FOREIGN);
    await expect(s.role('image-trusted')).toBeHidden();
    expect(requests).toEqual([FOREIGN]);

    await page.reload();
    await expect(styleArea(page, 'welcome').role('image-gate')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(requests).toEqual([FOREIGN]);
  });

  test('„immer laden“: gilt nach Neuladen und in den anderen Bereichen, Freigabe lässt sich entfernen', async ({ page }) => {
    await savedForeign();
    await openArea(page, 'welcome');
    const s = styleArea(page, 'welcome');
    await s.role('image-gate-always').check();
    await s.role('image-gate-load').click();
    await expect(s.embedImage).toHaveAttribute('src', FOREIGN);
    await expect(s.role('image-trusted-text')).toHaveText(t('greeting_style.image_trusted_text').replace('{host}', 'img.test'));
    expect(await page.evaluate(() => localStorage.getItem('nexus.trustedImageHosts'))).toBe('["img.test"]');

    await page.reload();
    const after = styleArea(page, 'welcome');
    await expect(after.embedImage).toHaveAttribute('src', FOREIGN);
    await expect(after.role('image-gate')).toBeHidden();
    await page.getByRole('tab', { name: t('boost.title') }).click();
    await expect(styleArea(page, 'boost').embedImage).toHaveAttribute('src', FOREIGN);   // gleiche Domain, anderer Bereich

    await page.getByRole('tab', { name: t('welcome.title') }).click();
    await after.role('image-trusted-remove').click();
    await expect(after.role('image-gate')).toBeVisible();
    await expect(after.embedImage).toBeHidden();
    await expect(after.role('image-gate-always')).not.toBeChecked();
    expect(await page.evaluate(() => localStorage.getItem('nexus.trustedImageHosts'))).toBe('[]');
  });

  test('Freigabe gilt nur für genau diese Domain, bekannte Hoster laden sofort', async ({ page }) => {
    await openArea(page, 'welcome');
    await page.evaluate(() => localStorage.setItem('nexus.trustedImageHosts', JSON.stringify(['img.test'])));
    for (const pattern of ['https://media.discordapp.net/**', 'https://media1.giphy.com/**']) {
      await page.route(pattern, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    }
    const s = styleArea(page, 'welcome');
    await s.image.fill('https://evil.img.test/a.gif');   // Subdomain: nicht freigegeben
    await expect(s.role('image-gate')).toBeVisible();
    await expect(s.role('image-gate-text')).toHaveText(t('greeting_style.image_gate_text').replace('{host}', 'evil.img.test'));
    for (const known of ['https://media.discordapp.net/a.gif', 'https://media1.giphy.com/a.gif', GIF]) {
      await s.image.fill(known);
      await expect(s.role('image-gate')).toBeHidden();
      await expect(s.embedImage).toHaveAttribute('src', known);
    }
    await s.image.fill('https://imgur.com.img.test/a.gif');   // sieht aus wie imgur, ist es nicht
    await expect(s.role('image-gate')).toBeVisible();
  });
});

