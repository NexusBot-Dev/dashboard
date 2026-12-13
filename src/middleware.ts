import type { APIContext } from 'astro';
import { defineMiddleware, sequence } from 'astro:middleware';
import { clearSession, loadSession } from './lib/session';
import { DiscordApiError } from './lib/oauth';
import { isValidGuildId, userHasGuildAccess } from './lib/guildAccess';
import { jsonResponse } from './lib/jsonResponse';
import { getLang, t as translate } from './i18n';
import { apiErrorMessage } from './lib/apiErrors';
import { OWNER_DISCORD_ID } from './lib/secrets';
import { OWNER_ONLY_MODULE_KEYS } from './config';
import { isForeignRequest, isJsonContentType, isWriteRequest } from './lib/requestGuard';
import { parseGoto, rememberGoto } from './lib/goto';
import { withContentSecurityPolicy } from './lib/csp';

function isPublicPath(pathname: string): boolean {
  if (pathname === '/') return true;
  if (pathname.startsWith('/auth/')) return true;
  if (pathname.startsWith('/_astro/')) return true;
  if (pathname === '/favicon.svg' || pathname === '/robots.txt' || pathname === '/sitemap.xml') return true;
  if (pathname === '/api/set-lang' || pathname === '/api/set-lang/') return true;
  return false;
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
  return new Response(context.locals.t('api_errors.discord_unavailable'), {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' },
  });
}

const guard = defineMiddleware(async (context, next) => {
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
    return context.redirect('/auth/login');
  }

  const isOwner = Boolean(OWNER_DISCORD_ID && session.discordUserId === OWNER_DISCORD_ID);

  const moduleKey = extractModuleKey(pathname);
  if (moduleKey && OWNER_ONLY_MODULE_KEYS.includes(moduleKey) && !isOwner) {
    if (isApiRoute) return jsonError(404, 'not_found');
    return new Response('Nicht gefunden.', { status: 404 });
  }

  // Jede Route mit [guildId] wird geprüft — über den Route-Parameter, nicht nur über das Pfadmuster.
  // So ist auch eine neue Route unter einem anderen Präfix automatisch geschützt. Das Pfadmuster bleibt
  // als Rückfall (z. B. /server/<id>/… ohne passende Route, also die 404-Seite).
  const guildIdParam = context.params.guildId;
  const guildId = guildIdParam ?? extractGuildId(pathname);
  if (guildId !== null && guildId !== undefined) {
    if (!isValidGuildId(guildId)) {
      if (isApiRoute) return jsonError(400, apiErrorMessage(context.locals.t, 'invalid_request'));
      return new Response('Nicht gefunden.', { status: 404 });
    }
    let hasAccess: boolean;
    try {
      hasAccess = await userHasGuildAccess(session.accessToken, guildId);
    } catch (err) {
      if (err instanceof DiscordApiError) return discordErrorResponse(err, context, isApiRoute);
      throw err;
    }
    if (!hasAccess) {
      if (isApiRoute) return jsonError(403, apiErrorMessage(context.locals.t, 'forbidden'));
      return context.redirect('/server');
    }
    // Für die zweite Prüfung in den API-Endpunkten (isVerifiedGuild)
    context.locals.verifiedGuildId = guildId;
  }

  return next();
});

// Content-Security-Policy für jede HTML-Seite (src/lib/csp.ts). Nicht im Dev-Server: Vite lädt dort Skripte inline.
const contentSecurityPolicy = defineMiddleware(async (_context, next) => {
  const response = await next();
  return import.meta.env.PROD ? withContentSecurityPolicy(response) : response;
});

export const onRequest = sequence(contentSecurityPolicy, guard);
