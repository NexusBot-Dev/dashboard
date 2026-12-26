import { test, expect, type Page } from '@playwright/test';
import { login, resetBot, guildPath, dbQuery, t } from './support/helpers';

// Grundbedienung auf allen Seiten: Kopfleiste und Menü auf dem Handy, Tastatur, Namen für Screenreader,
// Sprache der 404-Seite und der Zeitangaben.

const PHONE = { width: 390, height: 844 };
const PAGES = ['', 'moderation/', 'automod/', 'embeds/', 'giveaways/', 'levels/', 'reaction-roles/', 'settings/',
  'stream-alerts/', 'tickets/', 'welcome/'];

/** Liegt das Element frei (nichts darüber) und ist es damit anklickbar? */
const reachable = (page: Page, selector: string) => page.locator(selector).evaluate((el) => {
  const r = el.getBoundingClientRect();
  const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return !!top && el.contains(top);
});

async function useLang(page: Page, lang: string) {
  await page.context().addCookies([{ name: 'nexus_lang', value: lang, url: page.url() }]);
}

test.beforeEach(async ({ context }) => {
  await resetBot();
  await login(context);
});

test.describe('Handy', () => {
  test.use({ viewport: PHONE });

  test('Glocke, Serverwechsel und Profil bleiben beim Scrollen erreichbar', async ({ page }) => {
    await page.goto(guildPath('levels/'));
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
    for (const id of ['#notifications-btn', '#server-switcher-btn', '#user-menu-btn', '#lang-switcher-btn', '#mobile-sidebar-btn']) {
      expect(await reachable(page, id), id).toBe(true);
    }
    await page.locator('#user-menu-btn').click();
    await expect(page.locator('#user-dropdown')).toBeVisible();
  });

  test('Menü schließt mit Knopf, Tippen daneben und Escape', async ({ page }) => {
    await page.goto(guildPath('levels/'));
    const menu = page.locator('#sidebar');
    const button = page.locator('#mobile-sidebar-btn');
    const open = async () => {
      await button.click();
      await expect(menu).toBeVisible();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    };
    await expect(menu).toBeHidden();

    await open();
    await button.click();
    await expect(menu).toBeHidden();
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    await open();
    await page.mouse.click(PHONE.width - 20, 600);
    await expect(menu).toBeHidden();
    expect(new URL(page.url()).pathname).toBe(guildPath('levels/'));   // nichts darunter angeklickt

    await open();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('Tastatur: Fokus geht ins geöffnete Menü', async ({ page }) => {
    await page.goto(guildPath('levels/'));
    await page.locator('#mobile-sidebar-btn').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#sidebar nav a').first()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#sidebar nav a').nth(1)).toBeFocused();
  });

  test('nach einem Seitenwechsel ist das Menü zu und lässt sich wieder öffnen', async ({ page }) => {
    await page.goto(guildPath('levels/'));
    await page.locator('#mobile-sidebar-btn').click();
    await page.locator(`#sidebar a[href="${guildPath('settings/')}"]`).click();
    await expect(page).toHaveURL(new RegExp('/settings/$'));
    await expect(page.locator('#sidebar')).toBeHidden();
    await expect(page.locator('#mobile-sidebar-backdrop')).toBeHidden();
    await page.locator('#mobile-sidebar-btn').click();
    await expect(page.locator('#sidebar')).toBeVisible();
  });
});

for (const [name, viewport] of [['Handy', PHONE], ['Desktop', { width: 1280, height: 720 }]] as const) {
  test(`Einstellungen, ${name}: Speichern-Leiste bleibt beim Scrollen sichtbar`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(guildPath('settings/'));
    await page.getByLabel(t('settings.language_label'), { exact: true }).selectOption('en');
    await expect(page.locator('#save-bar')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    expect(await reachable(page, '#save-btn')).toBe(true);
    expect(await reachable(page, '#user-menu-btn')).toBe(true);
  });
}

for (const [name, viewport] of [['Handy', PHONE], ['Desktop', { width: 1280, height: 720 }]] as const) {
  test(`${name}: mit Shift+Tab liegt kein Feld hinter der Kopfleiste`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const sub of ['levels/', 'settings/']) {
      await page.goto(guildPath(sub));
      await page.addStyleTag({ content: 'html { scroll-behavior: auto !important; }' });
      if (sub === 'settings/') await page.selectOption('#setting-locale', 'en');   // Speichern-Leiste klebt zusätzlich
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        [...document.querySelectorAll<HTMLElement>('main button, main select, main input')].filter((el) => el.offsetParent && !(el as any).disabled).at(-1)!.focus();
      });
      const covered: string[] = [];
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Shift+Tab');
        const el = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          if (!el.closest('main')) return null;
          const bars = [...document.querySelectorAll('header, #save-bar:not(.hidden)')].filter((bar) => !bar.contains(el));
          const bottom = Math.max(...bars.map((bar) => bar.getBoundingClientRect().bottom));
          return { name: el.id || el.innerText, hidden: el.getBoundingClientRect().top < bottom - 1 && !el.closest('#save-bar') };
        });
        if (!el) break;
        if (el.hidden) covered.push(el.name);
      }
      expect(covered, sub).toEqual([]);
    }
  });
}

test('Desktop: Seitenleiste ohne Fläche daneben, Escape blendet sie nicht aus', async ({ page }) => {
  await page.goto(guildPath('levels/'));
  await page.keyboard.press('Escape');
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect(page.locator('#mobile-sidebar-backdrop')).toBeHidden();
});

test('erster Tab-Schritt: „Zum Inhalt springen“', async ({ page }) => {
  await page.goto(guildPath('levels/'));
  const skip = page.getByRole('link', { name: t('common.skip_to_content') });
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true);
});

test('„Zum Inhalt springen“ behält den offenen Tab, auch nach dem Neuladen', async ({ page }) => {
  await page.goto(guildPath('tickets/#categories'));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  expect(new URL(page.url()).hash).toBe('#categories');
  await page.reload();
  await expect(page.locator('#tab-categories')).toHaveAttribute('aria-selected', 'true');
});

test('Menüs der Kopfleiste: aria-expanded stimmt, nur eins ist offen, Escape gibt den Fokus zurück', async ({ page }) => {
  await page.goto(guildPath(''));
  const menus = [['#server-switcher-btn', '#server-switcher-dropdown'], ['#lang-switcher-btn', '#lang-dropdown'],
    ['#notifications-btn', '#notifications-dropdown'], ['#user-menu-btn', '#user-dropdown']];
  const open = () => page.evaluate((all) => all.filter(([, menu]) => !document.querySelector(menu)!.classList.contains('hidden')).map(([btn]) => btn), menus);
  for (const [btn, menu] of menus) {
    await expect(page.locator(btn)).toHaveAttribute('aria-expanded', 'false');
    await page.locator(btn).click();
    await expect(page.locator(menu)).toBeVisible();
    await expect(page.locator(btn)).toHaveAttribute('aria-expanded', 'true');
    expect(await open()).toEqual([btn]);   // das vorige ist zu
  }
  await page.locator('h1').click();
  expect(await open()).toEqual([]);
  await expect(page.locator('#user-menu-btn')).toHaveAttribute('aria-expanded', 'false');

  await page.locator('#lang-switcher-btn').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.locator('#lang-dropdown button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lang-switcher-btn')).toBeFocused();
  await expect(page.locator('#lang-switcher-btn')).toHaveAttribute('aria-expanded', 'false');
});

test('Sprachmenü schließt mit Escape', async ({ page }) => {
  await page.goto(guildPath(''));
  await page.locator('#lang-switcher-btn').click();
  await expect(page.locator('#lang-dropdown')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lang-dropdown')).toBeHidden();
});

test('jedes Feld und jeder Schalter hat einen Namen für Screenreader', async ({ page }) => {
  for (const sub of PAGES) {
    await page.goto(guildPath(sub));
    // Auch Felder in noch zugeklappten Formularen und Tabs; Vorlagen (<template>) füllt erst das Skript
    const unnamed = await page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>(
      'main select, main input:not([type=hidden]), main textarea, main [role=switch]')]
      .filter((el) => {
        const label = [...(el.labels ?? [])].map((l) => l.textContent).join('');
        const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join('');
        return !(label + by + (el.getAttribute('aria-label') ?? '') + (el.title ?? '')).trim();
      })
      .map((el) => `${el.tagName.toLowerCase()}#${el.id}[${el.name ?? ''}] ${Object.keys(el.dataset).join()}`));
    expect.soft(unnamed, sub || 'Übersicht').toEqual([]);
  }
});

test('Vote-Button ist gut lesbar (Kontrast mindestens 4,5:1)', async ({ page }) => {
  await dbQuery('DELETE FROM topgg_votes');
  await page.goto(guildPath(''));
  const ratio = await page.locator('[data-vote-link]').evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const rgb = (color: string) => { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (c: number[]) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const [a, b] = [getComputedStyle(el).color, getComputedStyle(el).backgroundColor].map((c) => lum(rgb(c)));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  expect(ratio).toBeGreaterThan(4.5);
});

test('404-Seite in der eingestellten Sprache', async ({ page }) => {
  const texts = { de: 'Seite nicht gefunden', en: 'Page not found', es: 'Página no encontrada', pt: 'Página não encontrada' };
  await page.goto('/gibt-es-nicht/');
  for (const [lang, text] of Object.entries(texts)) {
    await useLang(page, lang);
    const res = await page.goto('/gibt-es-nicht/');
    expect(res!.status()).toBe(404);
    await expect(page.locator('h1')).toHaveText(text);
    await expect(page).toHaveTitle(new RegExp(`^${text}`));
  }
});

test('Browser-Tab: „Titel | Nexus Hub“, der Name steht genau einmal da', async ({ page, context }) => {
  const once = /^[^|]+ \| Nexus Hub$/;
  for (const path of [...PAGES.map((sub) => guildPath(sub)), '/server/', '/gibt-es-nicht/']) {
    await page.goto(path);
    expect.soft(await page.title(), path).toMatch(once);
  }
  await context.clearCookies();   // Startseite: für alle, die nicht eingeloggt sind
  for (const lang of ['de', 'en', 'es', 'pt']) {
    await page.goto('/');
    await useLang(page, lang);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    expect.soft(await page.title(), lang).toMatch(once);
  }
});

test('Alter der Tickets in der eingestellten Sprache', async ({ page }) => {
  const created = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  await resetBot({ 'guild/overview': { data: {
    name: 'Testserver', icon_url: null, online: true, uptime_since: null, stats: { open_tickets: 1234 }, top_levels: [],
    recent_tickets: [{ number: 1, ticket_number: 1, category_name: 'Support', created_at: created, username: 'Lea', user_id: '1' }],
  } } });
  await page.goto(guildPath(''));
  for (const [lang, age, number] of [['de', 'vor 2 Stunden', '1.234'], ['en', '2 hours ago', '1,234'],
    ['es', 'hace 2 horas', '1,234'], ['pt', 'há 2 horas', '1.234']]) {
    await useLang(page, lang);
    await page.goto(guildPath(''));
    await expect(page.locator('main'), lang).toContainText(age);
    await expect(page.locator('main'), lang).toContainText(number);
  }
});
