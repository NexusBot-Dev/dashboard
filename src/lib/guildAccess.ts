import { getCachedUserGuilds } from './guildsCache';

const ADMINISTRATOR = 0x8n;
const MANAGE_GUILD = 0x20n;

// Guild-IDs sind Discord-Snowflakes (64 Bit, höchstens 20 Ziffern)
const GUILD_ID_PATTERN = /^\d{1,20}$/;

export function isValidGuildId(value: string): boolean {
  return GUILD_ID_PATTERN.test(value);
}

/** Owner, Administrator oder „Server verwalten“ — dieselbe Regel wie im Bot (dashboard/discord_auth_check.py). */
export function hasManageAccess(guild: { owner?: boolean; permissions: string }): boolean {
  if (guild.owner) return true;
  const perms = BigInt(guild.permissions);
  return (perms & ADMINISTRATOR) === ADMINISTRATOR || (perms & MANAGE_GUILD) === MANAGE_GUILD;
}

export function guildIconUrl(guild: { id: string; icon: string | null }): string | null {
  return guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png` : null;
}

/** Der Server, wenn der User ihn verwalten darf, sonst null */
export async function findManageableGuild(accessToken: string, guildId: string): Promise<App.GuildInfo | null> {
  const guilds = await getCachedUserGuilds(accessToken, false, false);
  const guild = guilds.find((g: any) => g.id === guildId);
  return guild && hasManageAccess(guild) ? { name: guild.name, iconUrl: guildIconUrl(guild) } : null;
}

/**
 * Zweite Sicherung in den API-Endpunkten: true nur, wenn die Middleware genau diese Guild
 * für die aktuelle Session geprüft hat (locals.verifiedGuildId). Fällt die Prüfung in der
 * Middleware einmal weg (Umbau, neue Route), lehnt der Endpunkt trotzdem ab.
 */
export function isVerifiedGuild(locals: App.Locals, guildId: string | undefined): guildId is string {
  return !!guildId && locals.verifiedGuildId === guildId;
}
