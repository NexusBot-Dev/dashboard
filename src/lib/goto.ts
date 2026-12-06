import type { AstroCookies } from 'astro';

// Direktlinks ins Dashboard für Wiki, Changelog & Co.: dashboard.trynexus.de/?goto=shield oder /server/?goto=shield.
// Nach Login und Serverauswahl geht es direkt zur passenden Seite. Nur Ziele aus dieser Liste – nie eine freie
// Adresse, sonst ließen sich über das Dashboard Weiterleitungen auf fremde Seiten bauen.
export const GOTO_TARGETS = {
  automod: 'automod/',
  shield: 'automod/#shield',
  honeypot: 'automod/#honeypot',
  'stream-alerts': 'stream-alerts/',
  'stream-schedule': 'stream-alerts/#schedule',
  levels: 'levels/',
  'reaction-roles': 'reaction-roles/',
  tickets: 'tickets/',
  welcome: 'welcome/',
  goodbye: 'welcome/#goodbye',
  'auto-roles': 'welcome/#auto-roles',
  boosts: 'welcome/#boosts',
  embeds: 'embeds/',
  giveaways: 'giveaways/',
  moderation: 'moderation/',
  bans: 'moderation/#bans',
  timeouts: 'moderation/#timeouts',
  warnings: 'moderation/#warnings',
  modules: 'modules/',
  settings: 'settings/',
} as const;

export type GotoTarget = keyof typeof GOTO_TARGETS;

// Merkt sich das Ziel über den Discord-Login hinweg (Login → Discord → Callback → Serverauswahl)
export const GOTO_COOKIE = '__Host-nexus_goto';
const GOTO_COOKIE_MAX_AGE = 600;   // 10 Minuten reichen für den Login

export function parseGoto(value: string | null | undefined): GotoTarget | null {
  return value && Object.hasOwn(GOTO_TARGETS, value) ? (value as GotoTarget) : null;
}

export function gotoUrl(guildId: string, target: GotoTarget): string {
  return `/server/${guildId}/${GOTO_TARGETS[target]}`;
}

// __Host-Cookies nimmt der Browser nur mit Secure und Path=/ an – auch zum Löschen
const COOKIE_OPTIONS = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const;

export function rememberGoto(cookies: AstroCookies, target: GotoTarget): void {
  cookies.set(GOTO_COOKIE, target, { ...COOKIE_OPTIONS, maxAge: GOTO_COOKIE_MAX_AGE });
}

/** Gemerktes Ziel einmalig abholen (danach ist es weg, damit es nicht bei jedem Besuch der Serverauswahl greift). */
export function takeGoto(cookies: AstroCookies): GotoTarget | null {
  const target = parseGoto(cookies.get(GOTO_COOKIE)?.value);
  if (cookies.has(GOTO_COOKIE)) cookies.delete(GOTO_COOKIE, COOKIE_OPTIONS);
  return target;
}
