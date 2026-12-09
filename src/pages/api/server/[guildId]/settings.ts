import type { APIRoute } from 'astro';
import { BOT_WRITE_TIMEOUT_MS, isTimeoutError, postToBot } from '../../../../lib/botApi';
import { apiErrorMessage } from '../../../../lib/apiErrors';
import { jsonResponse } from '../../../../lib/jsonResponse';
import { isVerifiedGuild } from '../../../../lib/guildAccess';
import { readJsonObject } from '../../../../lib/requestGuard';

export const POST: APIRoute = async ({ params, request, locals }) => {
  // Session hat die Middleware schon geladen (und ohne Session mit 401 abgelehnt)
  const session = locals.session;
  if (!session) {
    return jsonResponse({ ok: false, error: apiErrorMessage(locals.t, 'unauthorized') }, 401);
  }

  const guildId = params.guildId;
  // Zweite Sicherung: Die Middleware hat den Zugriff auf genau diese Guild geprüft
  if (!isVerifiedGuild(locals, guildId)) {
    return jsonResponse({ ok: false, error: apiErrorMessage(locals.t, 'forbidden') }, 403);
  }

  // Nur ein JSON-Objekt — der Bot erwartet `fields` als dict und lehnt alles andere ohnehin ab
  const fields = await readJsonObject(request);
  if (!fields) {
    return jsonResponse({ ok: false, error: apiErrorMessage(locals.t, 'invalid_request') }, 400);
  }

  try {
    const botResponse = await postToBot(
      '/api/dashboard/settings',
      { guild_id: guildId, fields, acting_user_id: session.discordUserId, lang: locals.lang },
      BOT_WRITE_TIMEOUT_MS,
    );

    const data = await botResponse.json();
    // Fachliche Fehler kommen vom Bot schon übersetzt, technische Codes (z. B. rate_limited) noch nicht
    if (data && typeof data === 'object' && 'error' in data) data.error = apiErrorMessage(locals.t, data.error);
    return jsonResponse(data, botResponse.status);
  } catch (err) {
    if (isTimeoutError(err)) {
      console.error('Bot-API: Zeitlimit beim Speichern der Einstellungen überschritten');
      return jsonResponse({ ok: false, error: apiErrorMessage(locals.t, 'bot_timeout') }, 504);
    }
    console.error('Bot-API nicht erreichbar:', err);
    return jsonResponse({ ok: false, error: apiErrorMessage(locals.t, 'bot_unreachable') }, 502);
  }
};
