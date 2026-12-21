import { expect, test } from '@playwright/test';

// security.txt nach RFC 9116: Kontakt für Sicherheitsmeldungen, unter der eigenen Adresse als Canonical

test('security.txt is served as plain text with contact, expiry and own canonical', async ({ request }) => {
  const response = await request.get('/.well-known/security.txt');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/plain');

  const text = await response.text();
  expect(text).toMatch(/^Contact: mailto:\S+@trynexus\.de$/m);
  expect(text).toContain('Canonical: https://dashboard.trynexus.de/.well-known/security.txt');
  expect(text).toMatch(/^Policy: https:\/\/\S+\/SECURITY\.md$/m);

  // Ablaufdatum: in der Zukunft, aber höchstens ein Jahr voraus (RFC 9116 empfiehlt weniger als ein Jahr)
  const expires = Date.parse(text.match(/^Expires: (\S+)$/m)![1]);
  expect(expires).toBeGreaterThan(Date.now());
  expect(expires - Date.now()).toBeLessThan(366 * 24 * 3600 * 1000);
});
