import { getCachedUserGuilds } from './guildsCache';
import { hasManageAccess } from './guildAccess';
import pool from './db';

export interface ManageableGuild {
  guildId: string;
  name: string;
  iconUrl: string | null;
  botPresent: boolean;
  targetUrl: string;
  isExternal: boolean;
}

export async function getManageableGuilds(
  accessToken: string,
  clientId: string,
  forceRefresh = false
): Promise<ManageableGuild[]> {
  const discordGuilds = await getCachedUserGuilds(accessToken, forceRefresh);
  const manageableGuilds = discordGuilds.filter(hasManageAccess);

  const guildIds = manageableGuilds.map((g: any) => g.id);
  let botGuildIds = new Set<string>();

  if (guildIds.length > 0) {
    const placeholders = guildIds.map(() => '?').join(',');
    const [rows] = await pool.query(
      // left_at: Nexus wurde entfernt, die Daten liegen nur noch bis zur automatischen Löschung da
      `SELECT guild_id FROM guild_settings WHERE guild_id IN (${placeholders}) AND left_at IS NULL`,
      guildIds
    );
    botGuildIds = new Set((rows as any[]).map((r) => String(r.guild_id)));
  }

  return manageableGuilds.map((g: any) => {
    const botPresent = botGuildIds.has(g.id);
    const inviteUrl = `https://discord.com/oauth2/authorize?client_id=${clientId}&guild_id=${g.id}&disable_guild_select=true`;

    return {
      guildId: g.id,
      name: g.name,
      iconUrl: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png` : null,
      botPresent,
      targetUrl: botPresent ? `/server/${g.id}/` : inviteUrl,
      isExternal: !botPresent,
    };
  });
}