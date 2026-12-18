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
    try {
      const response = await route.fetch({ maxRedirects: 0 });
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': CONTENT_SECURITY_POLICY },
      });
    } catch (error) {
      // Test schon vorbei, während die Seite noch lädt (z. B. lädt sie nach dem Löschen neu und der Test prüft nur
      // die Aufrufe an den Bot): Die Seite sieht niemand mehr an. Jeder andere Fehler bleibt ein Fehler.
      if (String(error?.message).includes('Test ended')) return;
      throw error;
    }
  });
}
