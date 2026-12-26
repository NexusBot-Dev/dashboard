/** Standard-Profilbild von Discord, wenn der Bot keins mitschickt (z. B. Mitglied ist nicht mehr auf dem Server) */
export function avatarFallback(userId: string): string {
  const idx = Number(BigInt(userId) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
}
