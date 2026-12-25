import { expect, test, type APIRequestContext } from '@playwright/test';
import { GUILD_ID } from './support/env.mjs';
import { t } from './support/helpers';
import { SITE_URL } from '../../src/config';

// Vorschau beim Teilen eines Links (src/lib/linkPreview.ts): Discord & Co. rufen ihn ohne Login ab

const DISCORD = 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)';
const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const get = (request: APIRequestContext, url: string, userAgent: string) =>
  request.get(url, { headers: { 'User-Agent': userAgent, 'Accept-Language': 'de' }, maxRedirects: 0 });

test('Startseite liefert Titel, Text und Bild für die Vorschau', async ({ page, request }) => {
  await page.goto('/');
  const meta = (name: string) => page.locator(`head meta[property="${name}"], head meta[name="${name}"]`).getAttribute('content');
  expect(await meta('og:title')).toBe('Nexus Dashboard');
  expect(await meta('og:description')).toBe(t('landing.intro'));
  expect(await meta('og:url')).toBe(`${SITE_URL}/`);
  expect(await meta('twitter:card')).toBe('summary_large_image');

  // Bild: volle Adresse (sonst zeigt Discord keins), ohne Login erreichbar, Größe wie angegeben
  const image = new URL((await meta('og:image'))!);
  expect(image.origin).toBe(SITE_URL);
  const response = await get(request, image.pathname, DISCORD);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');
  const png = await response.body();
  expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(`${await meta('og:image:width')}x${await meta('og:image:height')}`);
  expect(png.length).toBeLessThan(300_000);   // größere Bilder lässt WhatsApp weg
});

test('Links hinter dem Login: Vorschau-Dienste sehen die Startseite, alle anderen den Login', async ({ request }) => {
  for (const url of ['/server/', `/server/${GUILD_ID}/levels/`, '/server/?goto=tickets']) {
    const preview = await get(request, url, DISCORD);
    expect([preview.status(), preview.headers()['location']], url).toEqual([302, '/']);
    const browser = await get(request, url, BROWSER);
    expect([browser.status(), browser.headers()['location']], url).toEqual([302, '/auth/login']);
  }
  expect((await get(request, `/api/server/${GUILD_ID}/channels/`, DISCORD)).status()).toBe(401);
});

test('robots.txt erlaubt das Bild (X hält sich daran)', async ({ request }) => {
  expect(await (await request.get('/robots.txt')).text()).toContain('Allow: /og-image.png\n');
});
