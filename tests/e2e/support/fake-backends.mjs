// Fake-Bot (interne Dashboard-API) und Fake-Discord für die E2E-Tests.
// Läuft als eigener Prozess (von Playwright als webServer gestartet).
//
// Steuerung aus den Tests:
//   POST /__test/reset   { overrides?: { "<module>/<action>": { status, error } | { data } } }
//   GET  /__test/calls   -> alle seit dem letzten Reset empfangenen Bot-Aufrufe
//   GET  <Discord>/__test/calls -> alle Aufrufe an den Fake-Discord ({ path, token }), seit dem Start
//   Token-Tausch mit Code „throttled-code“ -> 429 mit Retry-After: 1
//   Access- oder Refresh-Token mit UNREACHABLE_TOKEN_PREFIX -> Verbindung abgebrochen, keine Antwort (auch beim Widerruf)
import http from 'node:http';
import { BOT_PORT, DISCORD_PORT, DASHBOARD_SECRET, GUILD_ID, FOREIGN_GUILD_ID, SECOND_GUILD_ID, USER_ID, REVOKED_TOKEN_PREFIX, UNREACHABLE_TOKEN_PREFIX } from './env.mjs';
import { defaultBotData } from './fixtures.mjs';

let calls = [];
let overrides = {};

function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve(null); }
    });
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

// ─── Fake-Bot ────────────────────────────────────────────────────────────────
const bot = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/__test/health') return send(res, 200, { ok: true });
  if (url.pathname === '/__test/calls') return send(res, 200, calls);
  if (url.pathname === '/__test/reset') {
    const body = (await readJson(req)) ?? {};
    calls = [];
    overrides = body.overrides ?? {};
    return send(res, 200, { ok: true });
  }

  // Wie der echte Bot: ohne korrektes Bearer-Token wird nichts beantwortet
  if (req.headers.authorization !== `Bearer ${DASHBOARD_SECRET}`) {
    return send(res, 401, { ok: false, error: 'invalid_token' });
  }

  const body = await readJson(req);
  let key;
  const moduleMatch = url.pathname.match(/^\/api\/dashboard\/module\/([a-z_]+)\/([a-z-]+)$/);
  if (moduleMatch) key = `${moduleMatch[1]}/${moduleMatch[2]}`;
  else if (url.pathname === '/api/dashboard/settings') key = 'settings';
  else if (url.pathname === '/api/dashboard/admin/overview') key = 'admin/overview';
  else return send(res, 404, { ok: false, error: 'unknown_route' });

  calls.push({ key, body });

  const override = overrides[key];
  if (override?.error) return send(res, override.status ?? 400, { ok: false, error: override.error });
  if (override?.data !== undefined) return send(res, 200, { ok: true, data: override.data });

  const handler = defaultBotData[key];
  if (!handler) return send(res, 404, { ok: false, error: 'unknown_action' });
  return send(res, 200, { ok: true, data: typeof handler === 'function' ? handler(body) : handler });
});

// ─── Fake-Discord ────────────────────────────────────────────────────────────
const OWNER_PERMS = '2147483647';
const discordCalls = [];
const discord = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__test/calls') return send(res, 200, discordCalls);
  // „Überall abmelden“: Token-Widerruf. Aufgezeichnet wird das widerrufene Token aus dem Formular-Body.
  if (url.pathname === '/api/oauth2/token/revoke' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const params = new URLSearchParams(raw);
    const revoked = params.get('token') ?? '';
    discordCalls.push({ path: url.pathname, token: revoked, hint: params.get('token_type_hint'), clientId: params.get('client_id') });
    if (revoked.startsWith(UNREACHABLE_TOKEN_PREFIX)) return req.socket.destroy();
    return send(res, 200, {});
  }
  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  discordCalls.push({ path: url.pathname, token });
  // Login (auth/callback.ts): Code gegen Token tauschen, dann das Profil holen. Code „bad-code“ lehnt Discord ab.
  if (url.pathname === '/api/oauth2/token' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const params = new URLSearchParams(raw);
    if (params.get('grant_type') === 'authorization_code' && params.get('code') === 'bad-code') {
      return send(res, 400, { error: 'invalid_grant' });
    }
    // Discord drosselt den Token-Endpunkt (pro IP): 429 mit kurzem Retry-After, damit folgende Tests nicht warten
    if (params.get('refresh_token')?.startsWith(UNREACHABLE_TOKEN_PREFIX)) return req.socket.destroy();
    if (params.get('code') === 'throttled-code') {
      res.setHeader('Retry-After', '1');
      return send(res, 429, { message: 'You are being rate limited.', retry_after: 1, global: false });
    }
    return send(res, 200, {
      access_token: 'e2e-login-access-token', refresh_token: 'e2e-login-refresh-token',
      expires_in: 604800, token_type: 'Bearer', scope: 'identify guilds',
    });
  }
  if (url.pathname === '/api/users/@me') {
    return send(res, 200, { id: USER_ID, username: 'e2e-user', global_name: 'E2E User', avatar: null });
  }
  if (url.pathname === '/api/users/@me/guilds') {
    if (token.startsWith(REVOKED_TOKEN_PREFIX)) return send(res, 401, { message: '401: Unauthorized', code: 0 });
    if (token.startsWith(UNREACHABLE_TOKEN_PREFIX)) return req.socket.destroy();
    return send(res, 200, [
      { id: GUILD_ID, name: 'Testserver', icon: 'e2eicon', owner: true, permissions: OWNER_PERMS },
      { id: FOREIGN_GUILD_ID, name: 'Fremder Server', icon: null, owner: false, permissions: '0' },
      { id: SECOND_GUILD_ID, name: 'Zweiter Server', icon: null, owner: true, permissions: OWNER_PERMS },
    ]);
  }
  return send(res, 404, { message: 'Not Found' });
});

bot.listen(BOT_PORT, '127.0.0.1');
discord.listen(DISCORD_PORT, '127.0.0.1');
console.log(`Fake-Bot auf :${BOT_PORT}, Fake-Discord auf :${DISCORD_PORT}`);
