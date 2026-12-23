// Kurze Meldungen unten rechts (Behälter #toasts in src/layouts/DashboardLayout.astro) statt alert().
// Erfolg verschwindet von selbst, Hinweise und Fehler bleiben, bis man sie schließt oder das nächste Speichern klappt
// (Fehler: sobald irgendeine Aktion klappt, siehe openErrors).

export type ToastKind = 'saved' | 'success' | 'warning' | 'error';

const STORAGE_KEY = 'nexus-toasts';
const REMEMBER_MS = 30_000;
const MAX_VISIBLE = 3;
const HIDE_AFTER_MS: Partial<Record<ToastKind, number>> = { saved: 3000, success: 6000 };

const STYLE: Record<ToastKind, { icon: string; className: string }> = {
  saved: { icon: '✓', className: 'border-primary-800 text-primary-300' },
  success: { icon: '✓', className: 'border-primary-800 text-primary-300' },
  warning: { icon: '⚠️', className: 'border-amber-800 text-amber-300' },
  error: { icon: '❌', className: 'border-red-800 text-red-300' },
};

/** Nach einem geglückten Speichern sind die Fehler und Hinweise davor erledigt */
export function clearProblems() {
  document.querySelectorAll('#toasts [data-toast="error"], #toasts [data-toast="warning"]').forEach((el) => el.remove());
}

/** Fehler, die gerade zu sehen sind. Vor einer Aktion holen und entfernen, wenn sie klappt — ein Fehler, der erst
 * währenddessen dazukommt (z. B. von einem zweiten Aufruf), bleibt so stehen. */
export const openErrors = () => Array.from(document.querySelectorAll('#toasts [data-toast="error"]'));

function show(kind: ToastKind, text?: string) {
  const container = document.getElementById('toasts');
  if (!container) return;
  const message = text ?? container.dataset.textSaved ?? '';

  const toasts = () => Array.from(container.querySelectorAll<HTMLElement>('[data-toast]'));
  if (kind === 'saved') clearProblems();
  toasts().filter((el) => el.dataset.text === message).forEach((el) => el.remove());   // dieselbe Meldung nicht stapeln

  const toast = document.createElement('div');
  toast.dataset.toast = kind;
  toast.dataset.text = message;
  toast.className = `pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-slate-900 px-4 py-3 text-sm shadow-xl ${STYLE[kind].className}`;

  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = STYLE[kind].icon;
  const body = document.createElement('p');
  body.className = 'flex-1 min-w-0 break-words whitespace-pre-line text-slate-100';
  body.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = '-mr-1.5 -mt-0.5 h-6 w-6 flex-shrink-0 rounded text-slate-400 hover:text-white hover:bg-slate-800';
  close.setAttribute('aria-label', container.dataset.textClose ?? '');
  close.textContent = '×';
  close.addEventListener('click', () => toast.remove());
  toast.append(icon, body, close);
  container.append(toast);
  toasts().slice(0, -MAX_VISIBLE).forEach((el) => el.remove());

  const hideAfter = HIDE_AFTER_MS[kind];
  if (!hideAfter) return;
  let timer = window.setTimeout(() => toast.remove(), hideAfter);
  toast.addEventListener('pointerenter', () => window.clearTimeout(timer));   // beim Lesen nicht wegnehmen
  toast.addEventListener('pointerleave', () => { timer = window.setTimeout(() => toast.remove(), hideAfter); });
}

/** „Gespeichert“ */
export const toastSaved = () => show('saved');
export const toastSuccess = (text: string) => show('success', text);
/** Gespeichert, aber etwas stimmt noch nicht (z. B. fehlende Rechte im Channel) */
export const toastWarning = (text: string) => show('warning', text);
/** Fehler vom Server oder ungültige Eingabe */
export const toastError = (text: string) => show('error', text);

let shownHere = false;   // die gemerkte Meldung stand schon auf dieser Seite (reloadWithToast)

/** Meldung für die nächste Seite merken — für Aktionen, nach denen die Seite neu lädt oder wechselt */
export function toastOnNextPage(kind: ToastKind, text?: string) {
  shownHere = false;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ kind, text, at: Date.now() }));
  } catch {
    // z. B. privater Modus ohne sessionStorage — dann eben ohne Meldung
  }
}

function showRemembered({ keep = false } = {}) {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (!stored) return;
    if (!keep) sessionStorage.removeItem(STORAGE_KEY);
    if (shownHere) return;
    shownHere = keep;
    const { kind, text, at } = JSON.parse(stored) as { kind: ToastKind; text?: string; at: number };
    if (kind in STYLE && Date.now() - at < REMEMBER_MS) show(kind, text);
  } catch {
    // kaputter oder fehlender Speicher — nichts zu zeigen
  }
}

/** Seite neu laden und dort melden. Nach kurzer Zeit auch hier melden: Vielleicht bleibt man doch (Rückfrage zu anderen
 * Änderungen abgebrochen). Gemerkt bleibt die Meldung trotzdem — das Neuladen kann auch nur langsam sein. */
export function reloadWithToast(kind: ToastKind, text?: string) {
  toastOnNextPage(kind, text);
  window.location.reload();
  window.setTimeout(() => showRemembered({ keep: true }), 1500);
}

document.addEventListener('astro:page-load', () => {
  showRemembered();
  shownHere = false;
});
