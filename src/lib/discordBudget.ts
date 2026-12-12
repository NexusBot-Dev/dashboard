// Discord sperrt eine IP (über Cloudflare) für längere Zeit, sobald sie in 10 Minuten 10.000 Antworten mit 401, 403
// oder 429 bekommt. Dashboard und Bot gehen über dieselbe IP raus — eine Sperre träfe den Bot auf allen Servern.
// Deshalb zählt das Dashboard seine abgelehnten Anfragen mit und fragt Discord nicht mehr, sobald es seinen Anteil
// verbraucht hat: Lieber ist das Dashboard ein paar Minuten nicht erreichbar als der Bot.
// 429 mit X-RateLimit-Scope: shared zählt Discord nicht (geteiltes Limit einer Ressource, nicht unseres).

const WINDOW_MS = 10 * 60 * 1000;
const BUCKET_MS = 10 * 1000;

// Ein Viertel von Discords Grenze; der Rest bleibt dem Bot (abgelaufene Interaktionen, entzogene Rechte …)
export const DASHBOARD_INVALID_BUDGET = 2_500;

export function isInvalidResponse(res: Pick<Response, 'status' | 'headers'>): boolean {
  if (res.status === 401 || res.status === 403) return true;
  return res.status === 429 && res.headers.get('x-ratelimit-scope') !== 'shared';
}

export class InvalidResponseBudget {
  private readonly buckets = new Map<number, number>(); // Beginn des 10-s-Abschnitts → abgelehnte Antworten
  private warned = false;

  constructor(private readonly limit: number) {}

  /** Antwort von Discord verbuchen (nur 401/403/429 zählen) */
  record(res: Pick<Response, 'status' | 'headers'>, now = Date.now()): void {
    if (!isInvalidResponse(res)) return;
    const start = now - (now % BUCKET_MS);
    this.buckets.set(start, (this.buckets.get(start) ?? 0) + 1);
    if (!this.warned && this.count(now) >= this.limit) {
      this.warned = true;
      console.error(
        `Discord: ${this.limit} abgelehnte Antworten in 10 Minuten — Anfragen an Discord pausiert, damit die IP (auch die des Bots) nicht gesperrt wird.`,
      );
    }
  }

  count(now = Date.now()): number {
    let total = 0;
    for (const [start, n] of this.buckets) {
      if (start <= now - WINDOW_MS) this.buckets.delete(start);
      else total += n;
    }
    return total;
  }

  exhausted(now = Date.now()): boolean {
    const exhausted = this.count(now) >= this.limit;
    if (!exhausted) this.warned = false;
    return exhausted;
  }
}

export const discordBudget = new InvalidResponseBudget(DASHBOARD_INVALID_BUDGET);
