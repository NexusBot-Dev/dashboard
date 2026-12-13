// Welche Bild-URLs die Vorschau sofort lädt. Ein Bild von einem fremden Server verrät diesem die IP-Adresse und den
// Browser jedes Admins, der die Seite öffnet — ein Co-Admin könnte so mitlesen, wer wann von wo hereinschaut.
// Bekannte große Hoster laden sofort; alle anderen erst nach Klick oder wenn der Admin der Domain auf diesem Gerät
// vertraut (localStorage, nicht in der DB: die Freigabe schützt die IP genau dieses Geräts).

/** Große Bild-Hoster, inklusive ihrer Subdomains (i.imgur.com, media1.giphy.com, media.tenor.com, …) */
export const TRUSTED_IMAGE_DOMAINS = ['discordapp.com', 'discordapp.net', 'imgur.com', 'giphy.com', 'tenor.com'] as const;

const STORAGE_KEY = 'nexus.trustedImageHosts';
const MAX_STORED_HOSTS = 50;

export function imageHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export const isKnownImageHost = (host: string) =>
  TRUSTED_IMAGE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));

/** Domains, denen der Admin auf diesem Gerät vertraut. Genau der Host, ohne Subdomains. */
export function userTrustedHosts(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((h): h is string => typeof h === 'string') : [];
  } catch {
    return [];   // gesperrter Speicher (privates Fenster, Einstellungen): dann eben jedes Mal klicken
  }
}

function storeHosts(hosts: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(hosts.slice(-MAX_STORED_HOSTS)));
  } catch {
    // nicht speicherbar: Freigabe gilt nur bis zum Neuladen
  }
}

export const isUserTrustedHost = (host: string) => userTrustedHosts().includes(host);

export function trustHost(host: string): void {
  storeHosts([...userTrustedHosts().filter((h) => h !== host), host]);
}

export function untrustHost(host: string): void {
  storeHosts(userTrustedHosts().filter((h) => h !== host));
}
