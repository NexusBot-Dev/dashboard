/// <reference types="astro/client" />
declare module '@fontsource-variable/*';

declare namespace App {
  interface GuildInfo {
    name: string;
    iconUrl: string | null;
  }
  interface Locals {
    /** undefined = noch nicht geladen, null = nicht eingeloggt (siehe loadSession in lib/session.ts) */
    session?: import('./lib/session').SessionData | null;
    /** Guild-ID, deren Zugriff die Middleware für diese Session geprüft hat (nur auf Guild-Routen gesetzt) */
    verifiedGuildId?: string;
    /** Name und Icon dieses Servers laut Discord, bis zu ein paar Minuten alt: für die Anzeige, wenn der Bot offline ist */
    guild?: GuildInfo;
    lang: import('./i18n').Lang;
    t: (key: string, vars?: Record<string, string | number>) => string;
  }
}