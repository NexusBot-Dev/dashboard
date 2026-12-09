/// <reference types="astro/client" />
declare module '@fontsource-variable/*';

declare namespace App {
  interface Locals {
    /** undefined = noch nicht geladen, null = nicht eingeloggt (siehe loadSession in lib/session.ts) */
    session?: import('./lib/session').SessionData | null;
    /** Guild-ID, deren Zugriff die Middleware für diese Session geprüft hat (nur auf Guild-Routen gesetzt) */
    verifiedGuildId?: string;
    lang: import('./i18n').Lang;
    t: (key: string, vars?: Record<string, string | number>) => string;
  }
}