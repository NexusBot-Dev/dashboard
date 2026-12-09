import type { APIRoute } from 'astro';
import { setLang, SUPPORTED_LANGS, type Lang } from '../../i18n';
import { jsonResponse } from '../../lib/jsonResponse';
 
export const POST: APIRoute = async ({ request, cookies }) => {
  const body = await request.json().catch(() => ({}));
  const lang = body?.lang;
 
  if (!SUPPORTED_LANGS.includes(lang)) {
    return jsonResponse({ ok: false, error: 'Unbekannte Sprache' }, 400);
  }
 
  setLang(cookies, lang as Lang);
  return jsonResponse({ ok: true });
};