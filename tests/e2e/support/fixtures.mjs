// Standard-Antworten des Fake-Bots. Ein Test kann einzelne Aktionen per /__test/reset überschreiben.
// Werte als Funktion bekommen den Request-Body (z.B. um gespeicherte Werte zurückzugeben).

// Aussehen einer Willkommens-, Boost- oder Abschiedsnachricht ohne eigene Einstellungen (Bot: greetings/get-styles)
export const GREETING_STYLE = {
  style: 'embed', title: null, image_url: null, color: null, mention_user: false, wait_for_rules: false, tier_message: false,
};

// Zweiter Dashboard-User mit eigener Session (channel-visibility.spec.ts)
export const MODERATOR_ID = '500000000000000002';
// Platzhalter des Bots (translations/de.py: dash_hidden_channel)
export const HIDDEN_CHANNEL_NAME = '(versteckter Kanal)';

export const CHANNELS = [
  { id: '200000000000000001', name: 'support' },
  { id: '200000000000000002', name: 'ticket-logs' },
  // Kategorie-/Voice-Namen dürfen bei Discord Sonderzeichen enthalten — muss überall als Text landen
  { id: '200000000000000003', name: 'böse<img src=x onerror="window.__xss=1">' },
];

export const ROLES = [
  { id: '300000000000000001', name: 'Mods', color: 0 },
  { id: '300000000000000002', name: 'Helfer', color: 0 },
];

// AutoMod 2.0 (automod/status mit v2): alle Regeln mit Einstellungen. Wortlisten noch nicht angelegt,
// den Namensfilter-Platz belegt eine Regel des Servers (übernehmbar).
const RULE_BASE = { enabled: true, custom_message: null, exempt_role_ids: [], exempt_channel_ids: [], timeout_minutes: 0 };
export const AUTOMOD_V2 = {
  spam_enabled: true, mentions_enabled: true, keywords_enabled: true, keywords: ['spoiler', 'kaufen'],
  shield_enabled: false, honeypot_channel_id: null, honeypot_timeout_days: 7, honeypot_catches: 0,
  honeypot_title: '⚠️ Achtung', honeypot_text: 'Nicht schreiben!',
  honeypot_punish_members: 'timeout', honeypot_punish_bots: 'kick', honeypot_day_options: [1, 3, 7, 14, 28],
  v2: true,
  rules: {
    spam: { ...RULE_BASE, exempt_role_ids: ['300000000000000001'] },
    mentions: { ...RULE_BASE, mention_limit: 5, raid_protection: false },
    keywords: { ...RULE_BASE, keywords: ['spoiler', 'kaufen'], timeout_minutes: 10 },
    presets: null,
    links: {
      ...RULE_BASE, block_invites: true, allow_support: true, blocked_domains: ['example.com'], partner_codes: ['partner1'],
      allow_list_count: 4,
    },
    names: null,
  },
  foreign_rules: { names: 'Namen vom Admin' },
  presets: ['profanity', 'sexual_content', 'slurs'],
  rule_limits: {
    custom_message: 150, exempt_roles: 20, exempt_channels: 50, mention_limit: 50, timeout_minutes: 40320,
    timeout_kinds: ['keywords', 'links', 'mentions'], words: 1000, allow_list: 1000, word_length: 60, partners: 25, link_allow_list: 100,
  },
  // Eskalation (automod/escalation): aus, eine Stufe, Free-Limit 1
  escalation: {
    enabled: false, steps: [{ strikes: 3, window_minutes: 60, action: 'warn' }], max_steps: 1, premium_max_steps: 5,
    actions: ['warn', 'timeout', 'kick', 'ban'], window_options: [10, 60, 360, 1440, 10080, 43200],
    timeout_options: [5, 10, 60, 360, 1440, 10080, 40320], max_strikes: 50,
  },
};

// Tab „Streamplan“ (stream_alerts/schedule): TwitchStar ist eingeschaltet, Free-Limit 1
export const SCHEDULE = {
  entries: [{
    monitored_channel_id: 11, streamer_name: 'TwitchStar', enabled: true, active: true, error: null, events: 2, image_source: 'banner',
    custom_text: null, custom_image_hash: null,
  }],
  limit: 1, premium_limit: 5, days: 7, premium_days: 7, premium_active: false, can_create_events: true, available: true,
};

// Gespeichertes eigenes Bild (stream_alerts/schedule-custom-image): ein kleines JPEG als Base64
export const STORED_IMAGE = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDl6KKK+4PBP//Z';

// Shield-Whitelist (automod/shield-whitelist): Mod-Bot eingetragen, Helfer-Bot mit Mod-Rechten nicht, Musikbot harmlos
export const SHIELD_WHITELIST = {
  bots: [
    { id: '400000000000000001', name: 'Mod-Bot', avatar: null, mod_permissions: true, whitelisted: true },
    { id: '400000000000000002', name: 'Helfer-Bot', avatar: null, mod_permissions: true, whitelisted: false },
    { id: '400000000000000003', name: 'Musikbot', avatar: null, mod_permissions: false, whitelisted: false },
  ],
  roles: ['300000000000000002'],
  can_manage_bots: true,
  is_owner: true,
  limits: { bots: 25, roles: 10 },
};

export const defaultBotData = {
  'guild/info': {
    name: 'Testserver', icon_url: null, member_count: 42, bot_nickname: 'Nexus',
    online: true, hierarchy_ok: true, boost_tier: 1, boost_count: 3,
    uptime_since: '2026-01-01T00:00:00+00:00',
  },
  // Wie der echte Bot: Kanäle, die der eingeloggte User nicht sehen darf, kommen ohne Namen. Der Test-User (Owner)
  // sieht alles; jeder andere User (MODERATOR_ID) sieht #ticket-logs nicht.
  // Admin-Bereich (/admin/): antwortet wie der echte Bot nur dem Owner (OWNER_DISCORD_ID in env.mjs)
  'admin/overview': {
    twitch: { ok: true, total: 6, total_cost: 6, max_total_cost: 10000, statuses: { enabled: 5, webhook_callback_verification_failed: 1 } },
    kick: { ok: true, by_event: { 'livestream.status.updated': 2 }, limit_per_event: 10000 },
    youtube: { ok: true, day: '2026-12-17', units: 7500, daily_quota: 10000, last_quota_exceeded: null },
    bot: { guilds: 42, latency_ms: 51, streamers: { twitch: 2, kick: 2 } },
    cached_seconds: 60,
  },
  'guild/channels': (body) => ({
    channels: CHANNELS.map((ch) => (body.acting_user_id !== MODERATOR_ID || ch.id !== CHANNELS[1].id
      ? ch : { id: ch.id, name: HIDDEN_CHANNEL_NAME, hidden: true })),
  }),
  'guild/roles': { roles: ROLES },
  'guild/health-issues': { issues: [] },   // Glocke im Header, auf jeder Seite
  'guild/leave': (body) => ({ left: true, deleted: body.delete_now === true }),   // Danger Zone (Settings)

  'tickets/list-categories': {
    categories: [
      { id: 1, name: 'Allgemein', role_ids: [ROLES[0].id], roles: [{ id: ROLES[0].id, name: 'Mods' }], form_id: 5, panel_id: 3 },
    ],
    limit_free: 2, limit_premium: 10, premium_active: false,
  },
  'tickets/list-open': {
    tickets: [
      { id: 7, ticket_number: 12, status: 'open', category_name: 'Allgemein', user_tag: 'Max Mustermann', channel_id: '250000000000000001' },
      { id: 8, ticket_number: 13, status: 'pending_closure', category_name: 'Allgemein', user_tag: 'Erika', channel_id: '250000000000000002' },
    ],
  },
  'tickets/get-settings': {
    closure_timeout_hours: 24,
    deletion_delay_hours: 48,
    closure_options: [12, 24, 48],
    deletion_options: [24, 48, 168],
  },

  // Panels: ein gepostetes Panel mit der Kategorie „Allgemein“; Grenzen wie im Bot (db_ticket_panels.py)
  'tickets/list-panels': {
    panels: [
      { id: 3, name: 'Support', title: '🎫 Support', description: 'Hallo **Welt**', mode: 'buttons',
        channel_id: CHANNELS[0].id, message_id: '900000000000000001', category_ids: [1] },
    ],
    limit_free: 1, limit_premium: 5, premium_active: false,
    modes: ['buttons', 'dropdown'],
    limits: { name: 100, title: 256, description: 1000 },
  },
  'tickets/save-panel': (body) => ({
    id: body.panel_id ?? 4, name: body.name, title: body.title, description: body.description, mode: body.mode,
    channel_id: null, message_id: null, category_ids: [],
  }),
  'tickets/post-panel': (body) => ({
    id: body.panel_id, channel_id: body.channel_id ?? CHANNELS[0].id, message_id: '900000000000000002', edited: false,
  }),
  'tickets/delete-panel': (body) => ({ id: body.panel_id }),
  'tickets/set-category-panel': (body) => ({ category_id: body.category_id, panel_id: body.panel_id }),
  'tickets/import-panel': (body) => ({
    id: body.panel_id ?? 4, name: 'Alt', title: 'Alt', description: 'Altes Panel', mode: 'buttons',
    channel_id: CHANNELS[0].id, message_id: '900000000000000003', category_ids: [1],
  }),
  'tickets/create-category': (body) => ({ id: 2, name: body.name }),
  'tickets/rename-category': (body) => ({ id: body.category_id, name: body.name }),
  'tickets/set-category-roles': (body) => ({ id: body.category_id, roles: [] }),
  'tickets/delete-category': (body) => ({ id: body.category_id }),
  // Formulare: Grenzen wie im Bot (systems/ticket_forms.py)
  'tickets/list-forms': {
    forms: [{ id: 5, name: 'Bewerbung', title: 'Bewerbung als Mod', field_count: 2, category_ids: [1] }],
    limit_free: 1, limit_premium: 10, premium_active: false,
    field_types: ['short', 'paragraph', 'select', 'radio', 'checkboxes', 'checkbox', 'user', 'role', 'channel', 'file', 'text'],
    limits: {
      fields: 5, name: 100, title: 45, label: 45, description: 100, text: 1000, placeholder: 100,
      option_label: 100, option_description: 100, answer_length: 1024,
      option_count: { select: [1, 25], radio: [2, 10], checkboxes: [1, 10] },
      max_values: { select: 25, checkboxes: 10, user: 25, role: 25, channel: 25, file: 10 },
      files_total: 10, file_types: 10, file_type_groups: ['image', 'video', 'audio'],
    },
  },
  'tickets/get-form': (body) => ({
    id: body.form_id, name: 'Bewerbung', title: 'Bewerbung als Mod',
    fields: [
      { type: 'short', label: 'Ingame-Name', description: null, placeholder: 'z. B. Rusi', required: true,
        min_length: null, max_length: 32, max_values: null, options: null },
      { type: 'radio', label: 'Plattform', description: 'Wo spielst du?', placeholder: null, required: true,
        min_length: null, max_length: null, max_values: null,
        options: [{ label: 'PC', description: null }, { label: 'Konsole', description: null }] },
    ],
  }),
  'tickets/save-form': (body) => ({ id: body.form_id ?? 6, name: body.name, title: body.title, fields: body.fields }),
  'tickets/delete-form': (body) => ({ id: body.form_id }),
  'tickets/set-category-form': (body) => ({ category_id: body.category_id, form_id: body.form_id }),
  'tickets/set-timeouts': (body) => ({
    closure_timeout_hours: body.closure_timeout_hours ?? 24,
    deletion_delay_hours: body.deletion_delay_hours ?? 48,
  }),

  // Mehr als die früher angezeigten 30, eins davon animiert
  'guild/emojis': {
    emojis: Array.from({ length: 40 }, (_, i) => {
      const id = String(400000000000000001n + BigInt(i));
      const [name, animated] = i === 0 ? ['blau', false] : i === 1 ? ['party', true] : [`emoji_${i + 1}`, false];
      return { name, id, animated, url: `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}` };
    }),
  },

  'reaction_roles/list-groups': { groups: [{ id: 5, name: 'Farben' }] },
  'reaction_roles/list-messages': {
    premium_active: false,
    messages: [
      {
        message_id: '700000000000000001', channel_id: CHANNELS[0].id, channel_name: CHANNELS[0].name,
        title: 'Rollen-Auswahl', description: '**Wähle** deine Farbe', display_mode: 'reaction',
        entries: [
          { id: 11, emoji: '🔴', role_id: ROLES[0].id, role_name: 'Mods', mode: 'toggle', group_id: null },
          { id: 12, emoji: '<:blau:400000000000000001>', role_id: ROLES[1].id, role_name: 'Helfer', mode: 'unique', group_id: 5 },
        ],
      },
      {
        message_id: '700000000000000002', channel_id: CHANNELS[1].id, channel_name: null,
        title: 'Pronomen', description: 'Wähle aus dem Menü', display_mode: 'dropdown',
        entries: [],
      },
    ],
  },
  'reaction_roles/create-group': (body) => ({ id: 6, name: body.name }),
  'reaction_roles/create-message': (body) => ({
    message_id: '700000000000000009', channel_id: body.channel_id,
    channel_name: CHANNELS.find((c) => c.id === body.channel_id)?.name, display_mode: body.display_mode,
  }),
  'reaction_roles/add-entry': (body) => ({
    entry_id: 99, role_id: body.role_id, role_name: ROLES.find((r) => r.id === body.role_id)?.name ?? '?',
    emoji: body.emoji, mode: body.mode,
  }),
  'reaction_roles/update-message': (body) => ({
    message_id: body.message_id, title: body.title, description: body.description, message_updated: true, status: 'updated',
  }),
  'reaction_roles/delete-entry': (body) => ({ entry_id: Number(body.entry_id) }),
  'reaction_roles/delete-message': (body) => ({ message_id: body.message_id }),

  'welcome/list': {
    messages: [{ id: 1, message: 'Hallo {user}, willkommen auf **{server}**! <b>Mitglied {membercount}</b>' }],
    limit_free: 2, limit_premium: 5,
  },
  'welcome/add-message': (body) => ({ id: 9, message: body.message }),
  'welcome/edit-message': (body) => ({ id: Number(body.message_id), message: body.message }),
  'welcome/delete-message': (body) => ({ id: Number(body.message_id) }),
  // Auto-Rollen (Tab auf der Welcome-Seite): „Mods“ für Mitglieder, keine für Bots, Free-Limit 2
  'auto_roles/get': { members: [ROLES[0].id], bots: [], limit: 2, limit_free: 2, limit_premium: 5 },
  'auto_roles/set': (body) => ({ target: body.target, role_ids: body.role_ids }),
  'greetings/get-styles': {
    premium: false,
    styles: Object.fromEntries(['welcome', 'boost', 'goodbye'].map((kind) => [kind, { ...GREETING_STYLE }])),
  },
  // Antwortet wie der Bot: gespeicherte Werte (leere Texte → null), nicht gesendete Felder bleiben Standard
  'greetings/set-style': (body) => ({
    ...GREETING_STYLE, ...Object.fromEntries(Object.entries(body).filter(([k]) => k in GREETING_STYLE)),
    title: body.title?.trim() || null, image_url: body.image_url?.trim() || null, color: body.color ?? null, kind: body.kind,
  }),
  'boosts/list': {
    messages: [{ id: 1, message: 'Danke {user} für den Boost! **{server}** hat <b>{count}</b> Boosts' }],
    limit_free: 2, limit_premium: 5,
  },
  'boosts/add-message': (body) => ({ id: 9, message: body.message }),
  'boosts/edit-message': (body) => ({ id: Number(body.message_id), message: body.message }),
  'boosts/delete-message': (body) => ({ id: Number(body.message_id) }),

  'embeds/list': {
    embeds: [
      { id: 1, name: 'Regeln', title: '📋 Regeln', description: '**Sei nett** zu {user}', channel_id: CHANNELS[0].id, scheduled_at: null },
      { id: 2, name: 'Event', title: '', description: 'Treffen am Freitag', channel_id: CHANNELS[1].id, scheduled_at: '2030-01-02T12:45:00Z' },
    ],
    limit_free: 3, limit_premium: 100, premium_active: false,
  },
  'embeds/add': (body) => ({ id: 9, name: body.name, title: body.title, description: body.description, channel_id: body.channel_id }),
  'embeds/edit': (body) => ({ id: Number(body.embed_id), posts_updated: 0, posts_removed: 0, posts_failed: 0 }),
  'embeds/delete': (body) => ({ id: Number(body.embed_id) }),
  'embeds/post-now': (body) => ({ id: Number(body.embed_id), message_id: '910000000000000001' }),
  'embeds/schedule': (body) => ({ id: Number(body.embed_id), scheduled_at: '2030-03-04T09:30:00Z' }),
  'embeds/unschedule': (body) => ({ id: Number(body.embed_id) }),

  'moderation/list-bans': {
    bans: [
      { user_id: '500000000000000001', username: 'max_mustermann', avatar_url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', reason: 'Spam in #support' },
      { user_id: '500000000000000002', username: 'Erika', avatar_url: null, reason: null },
    ],
  },
  // Restzeit wird beim Rendern aus "until" berechnet — deshalb relativ zur aktuellen Zeit
  'moderation/list-timeouts': () => {
    const inMinutes = (mins) => new Date(Date.now() + mins * 60_000).toISOString();
    return {
      timeouts: [
        { user_id: '600000000000000001', username: 'Tim', avatar_url: null, until: inMinutes(30.5) },
        { user_id: '600000000000000002', username: 'Tina', avatar_url: null, until: inMinutes(150) },
        { user_id: '600000000000000003', username: 'Theo', avatar_url: null, until: inMinutes(3 * 24 * 60 + 60) },
      ],
    };
  },
  'moderation/unban': (body) => ({ user_id: body.user_id }),
  'moderation/remove-timeout': (body) => ({ user_id: body.user_id }),
  // Neueste Verwarnung zuerst; Mitglieder nach ihrer letzten Verwarnung sortiert (wie der Bot)
  'moderation/list-warnings': {
    members: [
      {
        user_id: '700000000000000001', username: 'Wanda', avatar_url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
        last_at: '2026-11-20T09:15:00+00:00',
        warnings: [
          { id: 12, reason: 'Spam in #general', moderator_id: '700000000000000010', moderator_name: 'ModMia', created_at: '2026-11-20T09:15:00+00:00' },
          { id: 7, reason: 'Beleidigung', moderator_id: '700000000000000011', moderator_name: null, created_at: '2026-11-02T18:00:00+00:00' },
        ],
      },
      {
        user_id: '700000000000000002', username: 'Walter', avatar_url: null,
        last_at: '2026-10-05T12:00:00+00:00',
        warnings: [
          { id: 3, reason: 'Werbung', moderator_id: '700000000000000010', moderator_name: 'ModMia', created_at: '2026-10-05T12:00:00+00:00' },
        ],
      },
    ],
    truncated: false, can_remove: true, can_clear: true,
  },
  'moderation/remove-warning': (body) => ({ warning_id: Number(body.warning_id), user_id: '700000000000000001' }),
  'moderation/clear-warnings': (body) => ({ user_id: body.user_id, count: 2 }),

  'automod/status': {
    spam_enabled: true, mentions_enabled: false, keywords_enabled: true,
    keywords: ['spoiler', 'kaufen'],
    shield_enabled: false, honeypot_channel_id: null, honeypot_timeout_days: 7, honeypot_catches: 0,
    honeypot_title: '⚠️ Achtung', honeypot_text: 'Nicht schreiben!',
    honeypot_punish_members: 'timeout', honeypot_punish_bots: 'kick', honeypot_day_options: [1, 3, 7, 14, 28],
  },
  // Wie der Bot: toggle-rule meldet nur die Regel zurück, nicht den neuen Zustand
  'automod/toggle-rule': (body) => ({ rule_key: body.rule_key }),
  'automod/set-keywords': (body) => ({ keywords: body.keywords }),
  'automod/toggle-shield': { shield_enabled: true },
  'automod/shield-whitelist': SHIELD_WHITELIST,
  // Wie der Bot: antwortet mit dem ganzen Stand (nur Mitgeschicktes geändert)
  'automod/escalation': (body) => ({
    ...AUTOMOD_V2.escalation,
    ...(body.steps !== undefined ? { steps: body.steps } : {}),
    ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
  }),
  // Wie der Bot: antwortet mit der ganzen Übersicht
  'automod/shield-bot': (body) => ({
    ...SHIELD_WHITELIST,
    bots: SHIELD_WHITELIST.bots.map((b) => (b.id === body.bot_id ? { ...b, whitelisted: body.whitelisted } : b)),
  }),
  'automod/shield-roles': (body) => ({ ...SHIELD_WHITELIST, roles: body.role_ids }),
  // Wie der Bot: leerer Titel → Standardtitel in der Server-Sprache
  'automod/create-honeypot': (body) => ({
    channel_id: '200000000000000009', channel_name: 'honeypot-falle', title: body.title || '⚠️ Achtung', text: body.warn_text,
  }),
  'automod/set-honeypot-text': (body) => ({ title: body.title || '⚠️ Achtung', text: body.warn_text, status: 'updated' }),
  'automod/set-honeypot-punishment': (body) => ({ members: body.members ?? 'timeout', bots: body.bots ?? 'kick', days: body.days ?? 7 }),
  'automod/delete-honeypot': { deleted: true },
  // AutoMod 2.0 — wie der Bot: gibt den neuen Stand der Regel zurück (bereinigt)
  'automod/rule-settings': (body) => {
    const { rule_key: kind, ...fields } = body;
    return { rule_key: kind, ...AUTOMOD_V2.rules[kind], ...fields, custom_message: fields.custom_message?.trim() || null };
  },
  'automod/rule-content': (body) => {
    const { rule_key: kind, partner_links, ...fields } = body;
    const base = { presets: { presets: ['slurs'], allow_list: [] }, names: { keywords: [] }, links: AUTOMOD_V2.rules.links }[kind] ?? {};
    const out = { rule_key: kind, ...base, ...fields };
    if (fields.keywords) out.keywords = fields.keywords.map((k) => k.toLowerCase());
    if (fields.allow_list) out.allow_list = fields.allow_list.map((k) => k.toLowerCase());
    if (partner_links) out.partner_codes = partner_links.map((l) => l.split('/').pop());
    if (kind === 'links') out.allow_list_count = 2 + (out.partner_codes ?? []).length;
    return out;
  },
  'automod/adopt-rule': (body) => ({ rule_key: body.rule_key, ...RULE_BASE }),

  'leveling/get-xp-settings': {
    xp_min: 15, xp_max: 25, cooldown_seconds: 60, levelup_channel_id: null,
    voice_xp_enabled: false, voice_xp_min: 5, voice_xp_max: 8,
  },
  'leveling/list-roles': {
    roles: [
      { level: 5, role_id: ROLES[0].id, role_name: 'Mods', role_color: '#ff0000' },
      { level: 10, role_id: ROLES[1].id, role_name: 'Helfer', role_color: '#94a3b8' },
    ],
  },
  'leveling/leaderboard': {
    entries: [
      { user_id: '510000000000000001', username: 'Anna', avatar_url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', xp: 12345, level: 12 },
      { user_id: '510000000000000002', username: 'Ben', avatar_url: null, xp: 800, level: 4 },
      { user_id: '510000000000000003', username: 'Cleo', avatar_url: null, xp: 120, level: 1 },
      { user_id: '510000000000000004', username: 'Dana', avatar_url: null, xp: 15, level: 0 },
    ],
  },
  'leveling/get-excluded': {
    excluded_ids: [CHANNELS[1].id],
    targets: [
      { id: '210000000000000001', name: 'Talk', type: 'category', category: null },
      { id: CHANNELS[0].id, name: CHANNELS[0].name, type: 'channel', category: 'Talk' },
      { id: CHANNELS[1].id, name: CHANNELS[1].name, type: 'channel', category: null },
    ],
    limit: 25,
    excluded_role_ids: [ROLES[1].id],
    role_limit: 25,
  },
  'leveling/set-xp-settings': (body) => ({ xp_min: body.xp_min, xp_max: body.xp_max }),
  'leveling/set-voice-xp': (body) => ({ voice_xp_enabled: body.enabled, voice_xp_min: body.xp_min, voice_xp_max: body.xp_max }),
  'leveling/set-levelup-channel': (body) => ({ levelup_channel_id: body.channel_id ?? null }),
  'leveling/set-excluded': (body) => ({ excluded_ids: body.channel_ids }),
  'leveling/set-excluded-roles': (body) => ({ excluded_role_ids: body.role_ids }),
  'leveling/set-role': (body) => ({
    level: body.level, role_id: body.role_id,
    role_name: ROLES.find((r) => r.id === body.role_id)?.name ?? '?', role_color: '#00ff00',
  }),
  'leveling/remove-role': (body) => ({ level: body.level }),

  'giveaways/list': {
    active: [
      {
        id: 1, prize: 'Nitro', status: 'running', winners_count: 2, participant_count: 17,
        end_time: '2030-01-02T12:45:00Z', channel_id: CHANNELS[0].id, channel_name: CHANNELS[0].name,
        message_url: 'https://discord.com/channels/100000000000000001/200000000000000001/800000000000000001',
      },
    ],
    history: [
      {
        id: 2, prize: 'Steam-Key', status: 'ended', winners_count: 1, participant_count: 40,
        end_time: '2026-05-01T18:00:00Z', channel_id: CHANNELS[0].id, channel_name: CHANNELS[0].name,
        message_url: 'https://discord.com/channels/100000000000000001/200000000000000001/800000000000000002',
      },
      {
        id: 3, prize: 'Merch', status: 'cancelled', winners_count: 3, participant_count: 5,
        end_time: '2026-04-01T18:00:00Z', channel_id: CHANNELS[1].id, channel_name: null,
        message_url: 'https://discord.com/channels/100000000000000001/200000000000000002/800000000000000003',
      },
    ],
    limits: { max_prize: 200, max_description: 2000, max_winners: 20 },
  },
  'giveaways/create': { id: 9 },
  'giveaways/cancel': { cancelled: true },

  'stream_alerts/list': {
    subscriptions: {
      twitch: [{
        monitored_channel_id: 11, subscription_id: 101, streamer_name: 'TwitchStar', channel_id: CHANNELS[0].id,
        channel_name: CHANNELS[0].name, message: 'Er ist live!', live: true, active: true,
      }],
      youtube: [{
        monitored_channel_id: 12, subscription_id: 102, streamer_name: 'TubeStar', channel_id: CHANNELS[1].id,
        channel_name: null, message: null, live: false, active: false,
        uploads: { videos: false, shorts: false, ping: false, channel_id: null, channel_name: null, message: null },
      }],
      kick: [],
    },
    limits: { twitch: { free: 1, premium: 5 }, youtube: { free: 1, premium: 3 }, kick: { free: 1, premium: 5 } },
    premium_active: false,
    ping_roles: { all: null, twitch: null, youtube: null, kick: null },
  },
  'stream_alerts/list-links': {
    links: [{
      id: 7,
      a: { subscription_id: 101, platform: 'twitch', streamer_name: 'TwitchStar' },
      b: { subscription_id: 102, platform: 'youtube', streamer_name: 'TubeStar' },
    }],
  },
  // Streamplan: Twitch-Kanäle mit Schalter. Umschalten antwortet wie der Bot mit der neuen Übersicht.
  'stream_alerts/schedule': SCHEDULE,
  'stream_alerts/schedule-image': (body) => ({
    ...SCHEDULE,
    entries: SCHEDULE.entries.map((e) => (String(e.monitored_channel_id) === String(body.monitored_channel_id)
      ? { ...e, image_source: body.source }
      : e)),
  }),
  // Eigener Text und eigenes Bild: wie der Bot — Bild hochgeladen → Quelle „custom“, entfernt → zurück aufs Banner
  'stream_alerts/schedule-custom': (body) => ({
    ...SCHEDULE,
    premium_active: true,
    entries: SCHEDULE.entries.map((e) => {
      if (String(e.monitored_channel_id) !== String(body.monitored_channel_id)) return e;
      const next = { ...e };
      if ('text' in body) next.custom_text = String(body.text ?? '').trim() || null;
      if (typeof body.image === 'string') Object.assign(next, { custom_image_hash: 'a'.repeat(64), image_source: 'custom' });
      if (body.image === null) Object.assign(next, { custom_image_hash: null, image_source: 'banner' });
      return next;
    }),
  }),
  'stream_alerts/schedule-custom-image': { image: STORED_IMAGE },
  'stream_alerts/schedule-toggle': (body) => ({
    ...SCHEDULE,
    entries: SCHEDULE.entries.map((e) => (String(e.monitored_channel_id) === String(body.monitored_channel_id)
      ? { ...e, enabled: body.enabled, active: body.enabled, events: body.enabled ? 3 : 0, error: null }
      : e)),
  }),
  // Wie der Bot: add meldet keine subscription_id zurück
  'stream_alerts/add': (body) => ({ monitored_channel_id: 20, streamer_name: body.username, platform: body.platform }),
  'stream_alerts/edit': (body) => ({ monitored_channel_id: body.monitored_channel_id }),
  'stream_alerts/remove': (body) => ({ monitored_channel_id: body.monitored_channel_id }),
  // Neue YouTube-Videos: wie der Bot — gespeicherte Einstellungen mit Channel-Namen zurück
  'stream_alerts/set-uploads': (body) => ({
    monitored_channel_id: body.monitored_channel_id,
    uploads: {
      videos: body.videos, shorts: body.shorts, ping: body.ping,
      channel_id: body.channel_id || null,
      channel_name: CHANNELS.find((c) => c.id === body.channel_id)?.name ?? null,
      message: body.message,
    },
    warning: null,
  }),
  'stream_alerts/set-ping-role': (body) => ({ platform: body.platform, role_id: body.role_id }),
  'stream_alerts/create-link': { id: 8 },
  'stream_alerts/delete-link': (body) => ({ id: body.link_id }),

  'modules/toggle': (body) => ({ modules: { ...body.changes } }),

  settings: (body) => ({ updated_fields: Object.keys(body.fields ?? {}), warnings: [] }),
};
