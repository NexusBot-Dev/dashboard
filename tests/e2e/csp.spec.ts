import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { guildPath, login, resetBot } from './support/helpers';
import { GUILD_ID } from './support/env.mjs';
import { applyProductionCsp } from './support/csp.mjs';

// Content-Security-Policy: Skripte nur als Datei von uns selbst, kein Inline-JavaScript. Eingeschleustes <script>
// oder onerror=… (XSS) liefe dann nicht. Den Header setzt in Produktion nginx; in den Tests login() bzw.
// applyProductionCsp (tests/e2e/support/csp.mjs). Hier: Keine Seite braucht etwas, das die Richtlinie verbietet —
// sonst ginge die Seite still kaputt.

const PAGES = [
  '/server/', '', 'settings/', 'automod/', 'levels/', 'tickets/', 'embeds/', 'welcome/', 'stream-alerts/',
  'moderation/', 'giveaways/', 'reaction-roles/',
];

/** Merkt sich jeden Verstoß gegen die CSP (der Browser meldet ihn als Ereignis und in der Konsole) */
async function recordViolations(context: BrowserContext): Promise<string[]> {
  const violations: string[] = [];
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP-Verstoß: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  context.on('console', (msg) => {
    if (msg.type() === 'error' && /CSP-Verstoß|Content Security Policy/i.test(msg.text())) violations.push(msg.text());
  });
  return violations;
}

const url = (path: string) => (path.startsWith('/') ? path : guildPath(path));

test.beforeEach(async () => {
  await resetBot();
});

test('keine Seite enthält Inline-Skripte, und den Header setzt nicht das Dashboard', async ({ context, request }) => {
  await login(context);
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  for (const path of PAGES) {
    const res = await request.get(url(path), { headers: { Cookie: cookie } });
    expect(res.status(), path).toBe(200);
    expect(res.headers()['content-security-policy'], path).toBeUndefined();   // nur an einer Stelle: nginx
    const html = await res.text();
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim());
    expect(inline.map((m) => m[0].slice(0, 80)), path).toEqual([]);
  }
});

test('keine Seite verstößt gegen die Richtlinie', async ({ context, page }) => {
  const violations = await recordViolations(context);
  await login(context);
  for (const path of PAGES) {
    await page.goto(url(path));
    await page.waitForLoadState('networkidle');
  }
  expect(violations).toEqual([]);
});

test('Kopfleiste funktioniert, auch nach Seitenwechseln ohne Neuladen', async ({ context, page }) => {
  const violations = await recordViolations(context);
  await login(context);
  const openUserMenu = async (p: Page) => {
    await p.locator('#user-menu-btn').click();
    await expect(p.locator('#user-dropdown')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect(p.locator('#user-dropdown')).toBeHidden();
  };

  await page.goto(guildPath(''));
  await openUserMenu(page);
  for (const sub of ['levels/', 'settings/']) {
    await page.locator(`aside a[href="/server/${GUILD_ID}/${sub}"]`).first().click();
    await page.waitForURL(`**/server/${GUILD_ID}/${sub}`);
    await openUserMenu(page);
  }
  expect(violations).toEqual([]);
});

test('Startseite ohne Login', async ({ browser }) => {
  const context = await browser.newContext();
  const violations = await recordViolations(context);
  await applyProductionCsp(context);
  const page = await context.newPage();
  const res = await page.goto('/');
  expect(res!.headers()['content-security-policy']).toContain("script-src 'self'");   // Richtlinie greift
  await page.waitForLoadState('networkidle');
  expect(violations).toEqual([]);
  await context.close();
});
