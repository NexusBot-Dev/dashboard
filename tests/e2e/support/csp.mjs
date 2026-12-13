// Content-Security-Policy wie in Produktion. Die setzt nginx (dashboard.conf, add_header Content-Security-Policy),
// nicht das Dashboard — hier steht eine Kopie, damit die E2E-Tests unter derselben Richtlinie laufen.
// Ändert sich die Zeile in dashboard.conf, muss sie hier mitgeändert werden (und umgekehrt).
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data: https:",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join('; ');

/** Hängt die Richtlinie an jede Seite (Dokument), die der Browser lädt — wie nginx vor dem Dashboard */
export async function applyProductionCsp(context) {
  await context.route('**/*', async (route) => {
    // Alles andere unverändert weiterreichen — auch an Routen, die ein Test selbst setzt. Formulare (POST, z. B.
    // Abmelden) beantwortet das Dashboard mit einer Weiterleitung, da gibt es keine Seite, für die die CSP gälte.
    const request = route.request();
    if (request.resourceType() !== 'document' || request.method() !== 'GET') return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-security-policy': CONTENT_SECURITY_POLICY },
    });
  });
}
