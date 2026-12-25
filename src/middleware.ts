import type { APIContext, MiddlewareNext } from 'astro';
import { defineMiddleware } from 'astro:middleware';
import { clearSession, loadSession } from './lib/session';
import { DiscordApiError } from './lib/oauth';
import { findManageableGuild, isValidGuildId } from './lib/guildAccess';
import { jsonResponse } from './lib/jsonResponse';
import { getLang, t as translate } from './i18n';
import { apiErrorMessage } from './lib/apiErrors';
import { OWNER_DISCORD_ID } from './lib/secrets';
import { OWNER_ONLY_MODULE_KEYS } from './config';
import { isForeignRequest, isJsonContentType, isWriteRequest } from './lib/requestGuard';
import { parseGoto, rememberGoto } from './lib/goto';
import { isLinkPreviewBot } from './lib/linkPreview';

function isPublicPath(pathname: string): boolean {
  if (pathname === '/') return true;
  if (pathname.startsWith('/auth/')) return true;
  if (pathname.startsWith('/_astro/')) return true;
  if (pathname === '/favicon.svg' || pathname === '/robots.txt' || pathname === '/sitemap.xml') return true;
  if (pathname === '/api/set-lang' || pathname === '/api/set-lang/') return true;
  return false;
}

/** Die normale 404-Seite (src/pages/404.astro) mit Status 404 — wie Astro sie für unbekannte Adressen ausliefert */
async function notFoundPage(next: MiddlewareNext): Promise<Response> {
  const page = await next('/404');
  return new Response(page.body, { status: 404, statusText: 'Not Found', headers: page.headers });
}

function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin/');
}

function extractGuildId(pathname: string): string | null {
  const match = pathname.match(/^\/(?:api\/)?server\/(\d+)\//);
  return match ? match[1] : null;
}

function extractModuleKey(pathname: string): string | null {
  const match =
    pathname.match(/^\/server\/\d+\/modules\/([a-z0-9-]+)\//) ||     // alte Adressen /modules/<key>/ (leiten weiter)
    pathname.match(/^\/server\/\d+\/([a-z0-9-]+)\//) ||               // Modul- und andere Seiten, z. B. /levels/
    pathname.match(/^\/api\/server\/\d+\/module\/([a-z0-9_-]+)\//);   // Modul-API
  return match ? match[1].replace(/_/g, '-') : null;
}

function jsonError(status: number, error: string): Response {
  return jsonResponse({ ok: false, error }, status);
}

/**
 * Discord hat die Serverliste nicht geliefert. Bei 401 kennt Discord das Token nicht mehr (z. B. Nexus unter
 * „Autorisierte Apps“ entfernt): Session beenden — sonst fragt jeder weitere Request erneut, und jede 401 zählt
 * Discord gegen die IP, die sich Dashboard und Bot teilen (src/lib/discordBudget.ts). Alles andere: 503.
 */
async function discordErrorResponse(
  err: DiscordApiError,
  context: APIContext,
  isApiRoute: boolean,
): Promise<Response> {
  if (err.status === 401) {
    await clearSession(context.cookies);
    context.locals.session = null;
    if (isApiRoute) return jsonError(401, apiErrorMessage(context.locals.t, 'unauthorized'));
    return context.redirect('/auth/login');
  }
  console.warn(`Discord-Serverliste nicht verfügbar (${err.status}): ${err.message}`);
  if (isApiRoute) return jsonError(503, apiErrorMessage(context.locals.t, 'discord_unavailable'));
  return new Response(discordUnavailablePage(context.locals.lang, context.locals.t), {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '60', 'Cache-Control': 'no-store' },
  });
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Seite für „Discord antwortet nicht“: eigenständig, ohne Layout — das Layout bräuchte Session und Serverliste,
 * und genau die fehlt gerade. Nur Inline-CSS (erlaubt die CSP), kein Skript. „Erneut versuchen“ lädt dieselbe Adresse.
 */
function discordUnavailablePage(lang: string, t: (key: string) => string): string {
  const message = escapeHtml(t('api_errors.discord_unavailable'));
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Nexus Dashboard</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 16px;
         box-sizing: border-box; background: #09090b; color: #f1f5f9; font-family: system-ui, sans-serif; }
  main { max-width: 28rem; text-align: center; }
  p { font-size: 1.125rem; line-height: 1.6; color: #cbd5e1; margin: 0 0 1.5rem; }
  a { display: inline-block; padding: 0.75rem 1.5rem; border-radius: 0.75rem; background: #1e293b; color: #fff;
      font-weight: 600; text-decoration: none; border: 1px solid #334155; }
  a:hover, a:focus-visible { background: #334155; }
</style>
</head>
<body>
<main>
  <p data-discord-unavailable>${message}</p>
  <a href="">${escapeHtml(t('common.try_again'))}</a>
</main>
</body>
</html>`;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;

  // Sprache gilt für ALLE Requests, auch public paths (Login-Seite etc.)
  const lang = getLang(context.cookies, context.request.headers.get('accept-language'));
  context.locals.lang = lang;
  context.locals.t = (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars);

  // Vor allem anderen (auch vor den öffentlichen Pfaden wie /api/set-lang und /auth/logout):
  // schreibende Anfragen nur von unseren eigenen Seiten, an die API nur als JSON.
  const isApiRoute = pathname.startsWith('/api/');

  if (isWriteRequest(context.request)) {
    if (isForeignRequest(context.request, context.url, import.meta.env.SITE)) {
      return isApiRoute
        ? jsonError(403, apiErrorMessage(context.locals.t, 'invalid_request'))
        : new Response('Anfrage von fremder Seite abgelehnt.', { status: 403 });
    }
    if (isApiRoute && !isJsonContentType(context.request)) {
      return jsonError(415, apiErrorMessage(context.locals.t, 'invalid_request'));
    }
  }

  // Direktlink mit ?goto=… (src/lib/goto.ts): Ziel merken, damit es den Discord-Login übersteht
  if (context.request.method === 'GET') {
    const target = parseGoto(context.url.searchParams.get('goto'));
    if (target) rememberGoto(context.cookies, target);
  }

  if (isPublicPath(pathname)) {
    return next();
  }

  const session = await loadSession(context.locals, context.cookies);

  if (!session) {
    if (isApiRoute) return jsonError(401, apiErrorMessage(context.locals.t, 'unauthorized'));
    return context.redirect(isLinkPreviewBot(context.request) ? '/' : '/auth/login');
  }

  const isOwner = Boolean(OWNER_DISCORD_ID && session.discordUserId === OWNER_DISCORD_ID);

  // Admin-Bereich (Kontingente, Kennzahlen): nur für OWNER_DISCORD_ID. Alle anderen bekommen ein 404 wie für eine
  // Seite, die es nicht gibt. Der Bot prüft seinerseits noch einmal gegen OWNER_ID (dashboard/dashboard_auth.py).
  // Dieselbe Antwort wie für eine Adresse, die es wirklich nicht gibt (src/pages/404.astro) — sonst sähe man am
  // Unterschied, dass hier etwas ist. Auch unter /api/admin/, denn dort gibt es keine Route.
  if (isAdminPath(pathname) && !isOwner) {
    return notFoundPage(next);
  }

  const moduleKey = extractModuleKey(pathname);
  if (moduleKey && OWNER_ONLY_MODULE_KEYS.includes(moduleKey) && !isOwner) {
    if (isApiRoute) return jsonError(404, 'not_found');
    return notFoundPage(next);
  }

  // Jede Route mit [guildId] wird geprüft — über den Route-Parameter, nicht nur über das Pfadmuster.
  // So ist auch eine neue Route unter einem anderen Präfix automatisch geschützt. Das Pfadmuster bleibt
  // als Rückfall (z. B. /server/<id>/… ohne passende Route, also die 404-Seite).
  const guildIdParam = context.params.guildId;
  const guildId = guildIdParam ?? extractGuildId(pathname);
  if (guildId !== null && guildId !== undefined) {
    if (!isValidGuildId(guildId)) {
      if (isApiRoute) return jsonError(400, apiErrorMessage(context.locals.t, 'invalid_request'));
      return notFoundPage(next);
    }
    let guild: App.GuildInfo | null;
    try {
      guild = await findManageableGuild(session.accessToken, guildId);
    } catch (err) {
      if (err instanceof DiscordApiError) return discordErrorResponse(err, context, isApiRoute);
      throw err;
    }
    if (!guild) {
      if (isApiRoute) return jsonError(403, apiErrorMessage(context.locals.t, 'forbidden'));
      return context.redirect('/server');
    }
    // Für die zweite Prüfung in den API-Endpunkten (isVerifiedGuild)
    context.locals.verifiedGuildId = guildId;
    context.locals.guild = guild;
  }

  return next();
});
