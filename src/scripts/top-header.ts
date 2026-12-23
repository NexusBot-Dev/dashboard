// Kopfleiste (src/components/TopHeader.astro): Benutzermenü, Sprache, Serverwechsel, Benachrichtigungen.
// Als eigene Datei gebündelt, damit die Content-Security-Policy ohne 'unsafe-inline' auskommt
// (nginx, siehe tests/e2e/support/csp.mjs).
import { openErrors, toastError } from './toast';

interface Menu {
  btn: HTMLElement;
  dropdown: HTMLElement;
}

let menus: Menu[] = [];

const isOpen = ({ dropdown }: Menu) => !dropdown.classList.contains('hidden');

function setOpen({ btn, dropdown }: Menu, open: boolean) {
  dropdown.classList.toggle('hidden', !open);
  btn.setAttribute('aria-expanded', String(open));
}

/** Knopf und Menü verbinden. null, wenn es sie auf der Seite nicht gibt oder sie schon verbunden sind. */
function setupMenu(btnId: string, dropdownId: string): Menu | null {
  const btn = document.getElementById(btnId);
  const dropdown = document.getElementById(dropdownId);
  if (!btn || !dropdown || btn.dataset.bound === 'true') return null;
  btn.dataset.bound = 'true';
  const menu = { btn, dropdown };
  menus = [...menus.filter((m) => m.btn.isConnected), menu];
  btn.addEventListener('click', () => setOpen(menu, !isOpen(menu)));
  return menu;
}

// Einmal am Dokument statt je Menü: gilt so auch nach einem Seitenwechsel
document.addEventListener('click', (event) => {
  const target = event.target as Node | null;
  menus.filter((m) => isOpen(m) && !m.btn.contains(target) && !m.dropdown.contains(target)).forEach((m) => setOpen(m, false));
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  menus.filter(isOpen).forEach((menu) => {
    const focusInside = menu.dropdown.contains(document.activeElement);
    setOpen(menu, false);
    if (focusInside) menu.btn.focus();   // sonst landete der Fokus wieder am Seitenanfang
  });
});

function initLangSwitcher() {
  const menu = setupMenu('lang-switcher-btn', 'lang-dropdown');
  if (!menu) return;
  const { dropdown } = menu;

  dropdown.querySelectorAll<HTMLElement>('[data-lang-option]').forEach((opt) => {
    opt.addEventListener('click', async () => {
      const lang = opt.dataset.langOption;
      try {
        const res = await fetch('/api/set-lang/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lang }),
        });
        if (!res.ok) throw new Error(res.statusText);
        window.location.reload();
      } catch (err) {
        console.error(err);
        toastError(dropdown.dataset.textError ?? '');
      }
    });
  });
}

// ─── Benachrichtigungen (Bot: guild/health-issues, health-dismiss, health-restore) ───

type Severity = 'error' | 'warn' | 'info';

interface HealthIssue {
  key: string;
  severity: Severity;
  text: string;
  dismissed: boolean;
}

type IssueAction = 'health-dismiss' | 'health-restore';

interface RowOptions {
  dimmed: boolean;
  actionText?: string;
  actionTitle?: string;
  action: IssueAction;
}

/** Antwort der Modul-API: { ok, data: { issues } } */
interface IssuesResponse {
  ok?: boolean;
  data?: { issues?: HealthIssue[] };
}

interface CachedIssues {
  at: number;
  issues: HealthIssue[];
}

const ICON: Record<Severity, string> = { error: '❌', warn: '⚠️', info: 'ℹ️' };
const CACHE_TTL_MS = 60_000;

function initNotifications() {
  const container = document.getElementById('notifications-container');
  if (!container || container.dataset.bound === 'true') return;
  container.dataset.bound = 'true';

  setupMenu('notifications-btn', 'notifications-dropdown');
  const list = document.getElementById('notifications-list');
  const badge = document.getElementById('notifications-badge');
  if (!list || !badge) return;

  setupNotifications(container, list, badge);
}

function setupNotifications(
  container: HTMLElement,
  list: HTMLElement,
  badge: HTMLElement,
) {
  const guildId = container.dataset.guildId;
  const lang = container.dataset.lang;
  const baseCount = Number(badge.dataset.baseCount || 0); // z.B. Premium-Hinweis
  const CACHE_KEY = `nexus-health:${guildId}:${lang}`;
  let openHidden = false;   // „Ausgeblendet“ bleibt nach dem Neuzeichnen aufgeklappt

  function setBadge(n: number) {
    if (n > 0) {
      badge.textContent = n > 9 ? '9+' : String(n);
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  }

  // Backticks aus den Bot-Texten als <code> darstellen — ohne innerHTML, also XSS-sicher
  function renderText(el: HTMLElement, text: string) {
    text.split('`').forEach((part, i) => {
      if (i % 2) {
        const code = document.createElement('code');
        code.className = 'px-1 rounded bg-slate-800 text-[11px]';
        code.textContent = part;
        el.appendChild(code);
      } else if (part) {
        el.appendChild(document.createTextNode(part));
      }
    });
  }

  function showMessage(text: string | undefined) {
    const p = document.createElement('p');
    p.className = 'px-4 py-2 text-xs text-slate-400';
    p.textContent = text ?? '';
    list.replaceChildren(p);
  }

  function issueRow(issue: HealthIssue, { dimmed, actionText, actionTitle, action }: RowOptions) {
    const row = document.createElement('div');
    row.className = 'flex items-start gap-2.5 px-4 py-2 ' + (dimmed ? 'text-slate-400' : 'text-slate-300');
    row.dataset.issueKey = issue.key;
    const icon = document.createElement('span');
    icon.className = 'flex-shrink-0' + (dimmed ? ' opacity-60' : '');
    icon.textContent = ICON[issue.severity] || '•';
    const text = document.createElement('span');
    text.className = 'flex-1 min-w-0';
    renderText(text, issue.text);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'flex-shrink-0 text-[11px] text-slate-400 hover:text-slate-200 underline-offset-2 hover:underline';
    button.textContent = actionText ?? '';
    if (actionTitle) button.title = actionTitle;
    button.addEventListener('click', () => changeIssue(action, issue.key, button));
    row.append(icon, text, button);
    return row;
  }

  // Ausgeblendete Hinweise („Gelesen“) zählen nicht mehr und stehen eingeklappt unten — mit „Wieder anzeigen“
  function render(issues: HealthIssue[]) {
    list.replaceChildren();
    const visible = issues.filter((i) => !i.dismissed);
    const hidden = issues.filter((i) => i.dismissed);
    for (const issue of visible) {
      list.appendChild(issueRow(issue, {
        dimmed: false,
        actionText: container.dataset.textDismiss,
        actionTitle: container.dataset.textDismissTitle,
        action: 'health-dismiss',
      }));
    }
    if (visible.length === 0 && baseCount === 0) {
      const p = document.createElement('p');
      p.className = 'px-4 py-2 text-xs text-slate-400';
      p.textContent = container.dataset.textEmpty ?? '';
      list.appendChild(p);
    }
    if (hidden.length > 0) {
      const details = document.createElement('details');
      details.id = 'notifications-hidden';
      details.className = 'border-t border-slate-800 mt-1';
      if (openHidden) details.open = true;
      details.addEventListener('toggle', () => { openHidden = details.open; });
      const summary = document.createElement('summary');
      summary.className = 'px-4 py-2 text-xs text-slate-400 cursor-pointer hover:text-slate-300 select-none';
      summary.textContent = (container.dataset.textHidden ?? '').replace('{count}', String(hidden.length));
      details.appendChild(summary);
      for (const issue of hidden) {
        details.appendChild(issueRow(issue, {
          dimmed: true,
          actionText: container.dataset.textRestore,
          action: 'health-restore',
        }));
      }
      list.appendChild(details);
    }
    // "info" wird angezeigt, zählt aber nicht zum roten Zähler
    setBadge(baseCount + visible.filter((i) => i.severity !== 'info').length);
  }

  function remember(issues: HealthIssue[]) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), issues } satisfies CachedIssues));
    } catch {
      // z. B. privater Modus ohne sessionStorage — dann eben ohne Cache
    }
  }

  async function changeIssue(action: IssueAction, key: string, button: HTMLButtonElement) {
    button.disabled = true;
    const oldErrors = openErrors();
    try {
      const res = await fetch(`/api/server/${guildId}/module/guild/${action}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang, key }),
      });
      const data: IssuesResponse = await res.json();
      if (!res.ok || !data.ok) throw new Error(`${action} failed`);
      oldErrors.forEach((el) => el.remove());
      const issues = data.data?.issues || [];
      remember(issues);
      render(issues);
    } catch {
      button.disabled = false;
      toastError(container.dataset.textActionError ?? '');
    }
  }

  async function load() {
    try {
      const cached: CachedIssues | null = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
        render(cached.issues);
        return;
      }
    } catch {
      // kaputter oder fehlender Cache — neu laden
    }

    try {
      const res = await fetch(`/api/server/${guildId}/module/guild/health-issues/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang }),
      });
      const data: IssuesResponse = await res.json();
      if (!res.ok || !data.ok) throw new Error('health-issues failed');
      const issues = data.data?.issues || [];
      remember(issues);
      render(issues);
    } catch {
      showMessage(container.dataset.textError);
      setBadge(baseCount);
    }
  }

  setBadge(baseCount);
  load();
}

// Gebündeltes Skript: läuft einmal; astro:page-load kommt beim ersten Laden und nach jedem Seitenwechsel
document.addEventListener('astro:page-load', () => {
  setupMenu('user-menu-btn', 'user-dropdown');
  setupMenu('server-switcher-btn', 'server-switcher-dropdown');
  initLangSwitcher();
  initNotifications();
});
