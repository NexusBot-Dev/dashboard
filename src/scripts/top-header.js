// Kopfleiste (src/components/TopHeader.astro): Benutzermenü, Sprache, Serverwechsel, Benachrichtigungen.
// Unverändert aus dem früheren <script is:inline> übernommen — als eigene Datei gebündelt, damit die
// Content-Security-Policy ohne 'unsafe-inline' auskommt (nginx, siehe tests/e2e/support/csp.mjs). Reines JavaScript, nicht typgeprüft.
function initUserDropdown() {
  const btn = document.getElementById('user-menu-btn');
  const dropdown = document.getElementById('user-dropdown');

  if (!btn || !dropdown) return;

  const newBtn = btn.cloneNode(true);
  btn.parentNode.replaceChild(newBtn, btn);

  newBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdown.classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && e.target !== newBtn) {
      dropdown.classList.add('hidden');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      dropdown.classList.add('hidden');
    }
  });
}

function initLangSwitcher() {
  const btn = document.getElementById('lang-switcher-btn');
  const dropdown = document.getElementById('lang-dropdown');
  if (!btn || !dropdown || btn.dataset.bound === 'true') return;
  btn.dataset.bound = 'true';

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdown.classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && e.target !== btn) {
      dropdown.classList.add('hidden');
    }
  });

  dropdown.querySelectorAll('[data-lang-option]').forEach((opt) => {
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
        alert(dropdown.dataset.textError);
      }
    });
  });
}

function initServerSwitcher() {
  const btn = document.getElementById('server-switcher-btn');
  const dropdown = document.getElementById('server-switcher-dropdown');
  if (!btn || !dropdown || btn.dataset.bound === 'true') return;
  btn.dataset.bound = 'true';

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdown.classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      dropdown.classList.add('hidden');
    }
  });
}

function initNotifications() {
  const container = document.getElementById('notifications-container');
  if (!container || container.dataset.bound === 'true') return;
  container.dataset.bound = 'true';

  const btn = document.getElementById('notifications-btn');
  const dropdown = document.getElementById('notifications-dropdown');
  const list = document.getElementById('notifications-list');
  const badge = document.getElementById('notifications-badge');
  if (!btn || !dropdown || !list || !badge) return;

  const guildId = container.dataset.guildId;
  const lang = container.dataset.lang;
  const baseCount = Number(badge.dataset.baseCount || 0); // z.B. Premium-Hinweis
  const ICON = { error: '❌', warn: '⚠️', info: 'ℹ️' };
  const CACHE_KEY = `nexus-health:${guildId}:${lang}`;
  const CACHE_TTL_MS = 60_000;

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdown.classList.toggle('hidden');
  });
  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && !btn.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') dropdown.classList.add('hidden');
  });

  function setBadge(n) {
    if (n > 0) {
      badge.textContent = n > 9 ? '9+' : String(n);
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  }

  // Backticks aus den Bot-Texten als <code> darstellen — ohne innerHTML, also XSS-sicher
  function renderText(el, text) {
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

  function showMessage(text) {
    const p = document.createElement('p');
    p.className = 'px-4 py-2 text-xs text-slate-400';
    p.textContent = text;
    list.replaceChildren(p);
  }

  function issueRow(issue, { dimmed, actionText, actionTitle, action }) {
    const row = document.createElement('div');
    row.className = 'flex items-start gap-2.5 px-4 py-2 ' + (dimmed ? 'text-slate-500' : 'text-slate-300');
    row.dataset.issueKey = issue.key;
    const icon = document.createElement('span');
    icon.className = 'flex-shrink-0' + (dimmed ? ' opacity-60' : '');
    icon.textContent = ICON[issue.severity] || '•';
    const text = document.createElement('span');
    text.className = 'flex-1 min-w-0';
    renderText(text, issue.text);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'flex-shrink-0 text-[11px] text-slate-500 hover:text-slate-200 underline-offset-2 hover:underline';
    button.textContent = actionText;
    if (actionTitle) button.title = actionTitle;
    button.addEventListener('click', () => changeIssue(action, issue.key, button));
    row.append(icon, text, button);
    return row;
  }

  // Ausgeblendete Hinweise („Gelesen“) zählen nicht mehr und stehen eingeklappt unten — mit „Wieder anzeigen“
  function render(issues) {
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
      p.textContent = container.dataset.textEmpty;
      list.appendChild(p);
    }
    if (hidden.length > 0) {
      const details = document.createElement('details');
      details.id = 'notifications-hidden';
      details.className = 'border-t border-slate-800 mt-1';
      if (openHidden) details.open = true;
      details.addEventListener('toggle', () => { openHidden = details.open; });
      const summary = document.createElement('summary');
      summary.className = 'px-4 py-2 text-xs text-slate-500 cursor-pointer hover:text-slate-300 select-none';
      summary.textContent = container.dataset.textHidden.replace('{count}', String(hidden.length));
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

  let openHidden = false;

  async function changeIssue(action, key, button) {
    button.disabled = true;
    try {
      const res = await fetch(`/api/server/${guildId}/module/guild/${action}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang, key }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(`${action} failed`);
      const issues = data.data?.issues || [];
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), issues })); } catch {}
      render(issues);
    } catch {
      button.disabled = false;
      alert(container.dataset.textActionError);
    }
  }

  async function load() {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
        render(cached.issues);
        return;
      }
    } catch {}

    try {
      const res = await fetch(`/api/server/${guildId}/module/guild/health-issues/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error('health-issues failed');
      const issues = data.data?.issues || [];
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), issues })); } catch {}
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
  initUserDropdown();
  initLangSwitcher();
  initServerSwitcher();
  initNotifications();
});
