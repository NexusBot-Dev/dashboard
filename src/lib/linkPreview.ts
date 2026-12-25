// Vorschau, wenn jemand einen Link zum Dashboard teilt (Discord, WhatsApp, X …). Diese Dienste rufen den Link ohne
// Login ab. Ohne Sonderweg landeten sie bei /server/… über /auth/login auf Discords Login-Seite und zeigten deren
// Vorschau — die Middleware schickt sie deshalb auf die Startseite mit den og:-Angaben (src/pages/index.astro).
const PREVIEW_BOTS =
  /discordbot|twitterbot|facebookexternalhit|whatsapp|telegrambot|slackbot|linkedinbot|redditbot|mastodon|bluesky/i;

/** Nur für die Wahl der öffentlichen Seite — der User-Agent ist frei wählbar und öffnet hier nichts */
export function isLinkPreviewBot(request: Request): boolean {
  return PREVIEW_BOTS.test(request.headers.get('user-agent') ?? '');
}
