/**
 * Content-Security-Policy des Dashboards. Steht hier (gesetzt in src/middleware.ts) statt in der nginx-Konfiguration,
 * damit die E2E-Tests mit genau dieser Richtlinie laufen: Blockiert der Browser ein Skript, fällt das dort auf.
 *
 * script-src ohne 'unsafe-inline': Eingeschleustes Inline-JavaScript (XSS) läuft nicht. Dafür liegt jedes Skript als
 * Datei unter /_astro/ — kein <script is:inline>, keine on…=-Attribute, und Astro schreibt auch kleine Skripte nicht
 * ins HTML (astro.config.mjs: assetsInlineLimit).
 * style-src behält 'unsafe-inline' (einzelne style=-Attribute, eingebettete Stylesheets): Über CSS lässt sich weit
 * weniger anrichten als über Skripte.
 * img-src https:: Vorschauen zeigen Bilder von beliebigen Adressen, z. B. das Bild einer Begrüßung.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join('; ');

/** CSP an HTML-Antworten hängen (Weiterleitungen, JSON und Dateien brauchen keine) */
export function withContentSecurityPolicy(response: Response): Response {
  if (!response.headers.get('content-type')?.includes('text/html')) return response;
  try {
    response.headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    return response;
  } catch {
    // Manche Responses haben unveränderliche Header: dann eine Kopie mit Header
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}
