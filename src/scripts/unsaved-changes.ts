// Rückfrage beim Verlassen einer Seite mit ungespeicherten Änderungen (Text: data-unsaved-confirm an <main>).
// Seiten melden ihre Bereiche an: watchUnsaved() für Bereiche, die selbst wissen, ob etwas geändert ist,
// watchForm() für Formulare zum Aufklappen. Neuladen, Tab schließen und fremde Seiten fragt der Browser selbst ab.

interface Watched {
  el: HTMLElement;
  isDirty: () => boolean;
  dirtyAtStart: boolean;
}

let watched: Watched[] = [];
let touched: Element[] = [];   // Felder und Schalter, die auf dieser Seite jemand angefasst hat
let leaving = false;   // schon bestätigt: beim Laden der nächsten Seite nicht noch einmal fragen
let restoring = false; // das nächste popstate kommt von unserem eigenen Zurückspringen
let here = { index: 0, url: '' };

export function watchUnsaved(el: HTMLElement, isDirty: () => boolean) {
  watched.push({ el, isDirty, dirtyAtStart: isDirty() });
}

/** Alle Eingaben eines Formulars als Text. Suchfelder und Dateiauswahl zählen nicht. */
function snapshot(form: HTMLElement): string {
  const fields = [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')];
  return JSON.stringify(fields
    .filter((f) => f.type !== 'search' && f.type !== 'file')
    .map((f) => (f instanceof HTMLInputElement && ['checkbox', 'radio'].includes(f.type) ? f.checked : f.value)));
}

/**
 * Formular überwachen, solange es sichtbar ist (ohne Klasse „hidden“). Die Rückgabe übernimmt den jetzigen Inhalt als
 * gespeicherten Stand: nach dem Öffnen und Füllen aufrufen und nach dem Speichern, wenn die Seite danach neu lädt.
 * extra: Zustand, der in keinem Feld steht (z. B. ein gewähltes Bild).
 */
export function watchForm(form: HTMLElement, extra: () => unknown = () => null): () => void {
  const state = () => snapshot(form) + JSON.stringify(extra());
  let saved = state();
  watchUnsaved(form, () => !form.classList.contains('hidden') && state() !== saved);
  return () => { saved = state(); };
}

function hasUnsaved(): boolean {
  watched = watched.filter((w) => w.el.isConnected);   // Bereiche der vorigen Seite
  touched = touched.filter((el) => el.isConnected);
  // Schon beim Laden „geändert“ (z. B. der gespeicherte Channel ist gelöscht) zählt erst, wenn jemand etwas anfasst —
  // auch vor dem Anmelden des Bereichs (langsamer Rechner: astro:page-load kommt erst nach dem Laden)
  return watched.some((w) => w.isDirty() && (!w.dirtyAtStart || touched.some((el) => w.el.contains(el))));
}

/** Ohne Rückfrage gehen (z. B. Nexus wurde gerade vom Server entfernt) */
export function allowLeaving() {
  leaving = true;
}

function mayLeave(): boolean {
  if (leaving || !hasUnsaved()) return true;
  leaving = confirm(document.getElementById('main')?.dataset.unsavedConfirm ?? '');
  return leaving;
}

for (const type of ['input', 'change', 'click']) {
  document.addEventListener(type, (event) => {
    const el = type === 'click' ? (event.target as Element).closest?.('[role="switch"]') : (event.target as Element);
    if (el && !touched.includes(el)) touched.push(el);
  }, true);
}

const pageUrl = (url: URL | Location) => url.pathname + url.search;

function stop(event: Event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

// Links: vor dem ClientRouter fragen (capture) — bricht man erst bei ihm ab, lädt er die Seite trotzdem
document.addEventListener('click', (event) => {
  const link = (event.target as Element).closest?.<HTMLAnchorElement>('a[href]');
  if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return;
  if (link.origin !== location.origin || pageUrl(new URL(link.href)) === pageUrl(location)) return;
  if (!mayLeave()) stop(event);
}, true);

// Formulare, die wirklich eine Seite aufrufen (Abmelden); die übrigen haben kein action und speichern per Skript
document.addEventListener('submit', (event) => {
  if ((event.target as HTMLElement).hasAttribute('action') && !mayLeave()) stop(event);
}, true);

// Zurück/Vorwärts: Die Adresse hat schon gewechselt, wenn das Ereignis kommt — bei „Abbrechen“ wieder zurückspringen
// (Das Layout lädt dieses Skript vor dem ClientRouter: Am window zählt für popstate die Reihenfolge der Anmeldung)
window.addEventListener('popstate', (event) => {
  const index: unknown = history.state?.index;
  if (restoring) {
    restoring = false;
    event.stopImmediatePropagation();
    return;
  }
  if (typeof index !== 'number') return;
  if (pageUrl(location) !== here.url && index !== here.index && !mayLeave()) {
    event.stopImmediatePropagation();
    restoring = true;
    history.go(here.index - index);
    return;
  }
  here.index = index;
});

window.addEventListener('beforeunload', (event) => {
  if (!leaving && hasUnsaved()) event.preventDefault();
});

document.addEventListener('astro:page-load', () => {
  leaving = false;
  here = { index: history.state?.index ?? 0, url: pageUrl(location) };
});
