// Browser-Logik der Moderations-Seite (/server/<id>/moderation/).
// Gebündeltes Modul: läuft einmal pro Seitenladen; bei Navigation über den ClientRouter
// sorgt astro:page-load dafür, dass die neue Seite neu verdrahtet wird.
import { byId, createDashboardApi, readPageConfig, type ApiMessages } from '../dashboard-api';
import { setupScrollFade } from '../scroll-fade';
import { setupTabs } from '../tabs';
import { toastError } from '../toast';

interface ModerationConfig {
  guildId: string;
  i18n: ApiMessages & {
    confirmUnban: string;
    confirmRemoveTimeout: string;
    confirmRemoveWarning: string;
    confirmClearWarnings: string;
    entrySingular: string;
    entryPlural: string;
    warnCountSingular: string;
    warnCountPluralTemplate: string;
    warnLastTemplate: string;
  };
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Entbannen und Timeout aufheben laufen gleich ab: Rückfrage, Aktion, Zeile entfernen
const ROW_ACTIONS = [
  { attr: 'data-unban', action: 'unban', confirmKey: 'confirmUnban' },
  { attr: 'data-remove-timeout', action: 'remove-timeout', confirmKey: 'confirmRemoveTimeout' },
] as const;

/**
 * Zeigt Zähler, Leer-Hinweis und Suchergebnis passend zu den Zeilen, die gerade in der Liste stehen —
 * nach jeder Eingabe in der Suche und nach jedem Entfernen einer Zeile.
 */
function refreshList(root: HTMLElement, key: string, i18n: ModerationConfig['i18n']) {
  const list = root.querySelector<HTMLElement>(`[data-list="${key}"]`);
  if (!list) return;
  const input = root.querySelector<HTMLInputElement>(`[data-search="${key}"]`);
  const items = Array.from(list.querySelectorAll<HTMLElement>('[data-search-value]'));

  const query = input?.value.trim().toLowerCase() ?? '';
  let visibleCount = 0;
  items.forEach((item) => {
    const matches = item.dataset.searchValue!.includes(query);
    item.classList.toggle('hidden', !matches);
    if (matches) visibleCount++;
  });

  // Eigene Bezeichnung (z. B. „Mitglieder“ bei den Verwarnungen) steht am Zähler, sonst „Einträge“
  const count = root.querySelector<HTMLElement>(`[data-count="${key}"]`);
  if (count) {
    const singular = count.dataset.singular ?? i18n.entrySingular;
    const plural = count.dataset.plural ?? i18n.entryPlural;
    count.textContent = `${items.length} ${items.length === 1 ? singular : plural}`;
  }
  // Leere Liste: „keine Bans“ statt „keine Treffer“
  root.querySelector(`[data-empty-list="${key}"]`)?.classList.toggle('hidden', items.length > 0);
  root.querySelector(`[data-empty-search="${key}"]`)?.classList.toggle('hidden', items.length === 0 || visibleCount > 0);
}

/**
 * Nach dem Entfernen einer Verwarnung: Anzahl und „zuletzt …“ des Mitglieds neu setzen.
 * Ohne verbleibende Verwarnung verschwindet das Mitglied aus der Liste.
 */
function refreshWarnedMember(root: HTMLElement, member: HTMLElement, i18n: ModerationConfig['i18n']) {
  const items = Array.from(member.querySelectorAll<HTMLElement>('[data-warning]'));
  if (items.length === 0) {
    member.remove();
  } else {
    const countText = items.length === 1
      ? i18n.warnCountSingular
      : i18n.warnCountPluralTemplate.replace('{count}', String(items.length));
    // Die Liste ist neueste zuerst sortiert — die erste verbleibende ist die letzte Verwarnung
    const last = i18n.warnLastTemplate.replace('{date}', items[0].dataset.date ?? '');
    const summary = member.querySelector('[data-warn-summary]');
    if (summary) summary.textContent = `${countText} · ${last}`;
  }
  refreshList(root, 'warnings', i18n);
}

function setupModerationPage() {
  // Auf anderen Seiten gibt es das Element nicht — dann ist nichts zu tun
  const root = byId('moderation-page');
  if (!root || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  // Konfiguration bei jedem Aufruf neu lesen: nach einem Serverwechsel gilt die neue guildId
  const { guildId, i18n } = readPageConfig<ModerationConfig>(root);
  const api = createDashboardApi(guildId, i18n);

  setupTabs(root);

  root.addEventListener('click', async (event) => {
    const target = event.target as HTMLElement;

    // Verwarnungen eines Mitglieds auf- und zuklappen
    const toggle = target.closest<HTMLButtonElement>('[data-warn-toggle]');
    if (toggle) {
      const expanded = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(expanded));
      byId(toggle.getAttribute('aria-controls')!)?.classList.toggle('hidden', !expanded);
      toggle.querySelector('[data-warn-chevron]')?.classList.toggle('rotate-180', expanded);
      return;
    }

    const removeBtn = target.closest<HTMLButtonElement>('[data-remove-warning]');
    if (removeBtn) {
      if (!confirm(i18n.confirmRemoveWarning)) return;
      removeBtn.disabled = true;
      try {
        await api.callModuleAction('moderation', 'remove-warning', { warning_id: removeBtn.dataset.removeWarning });
        const member = removeBtn.closest<HTMLElement>('[data-warn-member]');
        removeBtn.closest('[data-warning]')?.remove();
        if (member) refreshWarnedMember(root, member, i18n);
      } catch (err) {
        toastError(errorMessage(err));
        removeBtn.disabled = false;
      }
      return;
    }

    const clearBtn = target.closest<HTMLButtonElement>('[data-clear-warnings]');
    if (clearBtn) {
      if (!confirm(i18n.confirmClearWarnings)) return;
      clearBtn.disabled = true;
      try {
        await api.callModuleAction('moderation', 'clear-warnings', { user_id: clearBtn.dataset.clearWarnings });
        clearBtn.closest('[data-warn-member]')?.remove();
        refreshList(root, 'warnings', i18n);
      } catch (err) {
        toastError(errorMessage(err));
        clearBtn.disabled = false;
      }
      return;
    }

    for (const { attr, action, confirmKey } of ROW_ACTIONS) {
      const btn = target.closest<HTMLButtonElement>(`[${attr}]`);
      if (!btn) continue;

      if (!confirm(i18n[confirmKey])) return;
      btn.disabled = true;
      try {
        await api.callModuleAction('moderation', action, { user_id: btn.getAttribute(attr) });
        const key = btn.closest<HTMLElement>('[data-list]')?.dataset.list;
        btn.closest('[data-search-value]')?.remove();
        if (key) refreshList(root, key, i18n);
      } catch (err) {
        toastError(errorMessage(err));
        btn.disabled = false;
      }
      return;
    }
  });

  root.querySelectorAll<HTMLInputElement>('[data-search]').forEach((input) => {
    input.addEventListener('input', () => refreshList(root, input.dataset.search!, i18n));
  });
  root.querySelectorAll<HTMLElement>('[data-list]').forEach(setupScrollFade);
}

document.addEventListener('astro:page-load', setupModerationPage);
