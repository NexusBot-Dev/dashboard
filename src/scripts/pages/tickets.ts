// Browser-Logik der Ticket-Seite (/server/<id>/tickets/).
// Gebündeltes Modul: läuft einmal pro Seitenladen; bei Navigation über den ClientRouter
// sorgt astro:page-load dafür, dass die neue Seite neu verdrahtet wird.
import { renderDiscordMarkdown } from '../../lib/discordMarkdown';
import { byId, createDashboardApi, readPageConfig, type ApiMessages, type DashboardApi } from '../dashboard-api';
import { setupMarkdownToolbars } from '../markdown-toolbar';
import { setupTabs } from '../tabs';
import { setupCategoryForms, setupFormEditor, type FormLimits, type FormsI18n } from '../ticket-forms';

interface TicketsConfig {
  guildId: string;
  formLimits: FormLimits | null;
  fieldTypes: string[];
  i18n: ApiMessages & {
    saving: string;
    save: string;
    categoryFormAddTitle: string;
    categoryFormEditTitle: string;
    alertNameRequired: string;
    confirmDeleteCategory: string;
    alertTitleDescRequired: string;
    confirmPostPanelTemplate: string; // enthält "{channel}"
    confirmMovePanelTemplate: string; // enthält "{channel}"
    alertPanelPosted: string;
    alertPanelUpdated: string;
    alertImportLinkRequired: string;
    alertPanelImported: string;
    forms: FormsI18n;
  };
}

type I18n = TicketsConfig['i18n'];
const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ─── Live-Vorschau der Panel-Beschreibung ────────────────────────────────────
function setupPreview() {
  const textarea = byId<HTMLTextAreaElement>('tickets-textarea');
  const previewEl = byId('tickets-preview');
  if (!textarea || !previewEl || textarea.dataset.previewBound === 'true') return;
  textarea.dataset.previewBound = 'true';
  textarea.addEventListener('input', () => {
    const val = textarea.value.trim();
    previewEl.innerHTML = val ? renderDiscordMarkdown(val) : '—';
  });
}

// ─── Kategorien ──────────────────────────────────────────────────────────────
// Nach jeder Änderung wird neu geladen: Zähler, Limit und Panel-Hinweise kommen so immer
// frisch vom Server, und es gibt keinen selbst gebauten HTML-Code mit Nutzereingaben.
function setupCategories(api: DashboardApi, i18n: I18n) {
  const addBtn = byId<HTMLButtonElement>('add-category-btn');
  const form = byId('category-form');
  if (!addBtn || !form || addBtn.dataset.bound === 'true') return;
  addBtn.dataset.bound = 'true';

  const formTitle = byId('category-form-title')!;
  const nameInput = byId<HTMLInputElement>('category-name-input')!;
  const confirmBtn = byId<HTMLButtonElement>('confirm-category-btn')!;
  const cancelBtn = byId<HTMLButtonElement>('cancel-category-btn')!;
  const list = byId('categories-list')!;
  const roleCheckboxes = () => Array.from(form.querySelectorAll<HTMLInputElement>('[data-role-checkbox]'));

  let editingId: string | null = null;
  let editingName = '';

  function openForm(row: HTMLElement | null) {
    editingId = row ? row.dataset.categoryRow ?? null : null;
    editingName = row ? row.dataset.categoryName ?? '' : '';
    formTitle.textContent = row ? i18n.categoryFormEditTitle : i18n.categoryFormAddTitle;
    nameInput.value = editingName;
    const checkedIds: string[] = row ? JSON.parse(row.dataset.roleIds || '[]') : [];
    roleCheckboxes().forEach((cb) => { cb.checked = checkedIds.includes(cb.value); });
    form!.classList.remove('hidden');
    nameInput.focus();
  }
  function closeForm() { form!.classList.add('hidden'); editingId = null; }

  addBtn.addEventListener('click', () => openForm(null));
  cancelBtn.addEventListener('click', closeForm);

  list.querySelectorAll<HTMLButtonElement>('[data-edit-category]').forEach((btn) => {
    btn.addEventListener('click', () => openForm(btn.closest<HTMLElement>('[data-category-row]')));
  });

  list.querySelectorAll<HTMLButtonElement>('[data-remove-category]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(i18n.confirmDeleteCategory)) return;
      const row = btn.closest<HTMLElement>('[data-category-row]')!;
      btn.disabled = true;
      try {
        await api.callModuleAction('tickets', 'delete-category', { category_id: Number(row.dataset.categoryRow) });
        location.reload();
      } catch (err) {
        alert(errorMessage(err));
        btn.disabled = false;
      }
    });
  });

  confirmBtn.addEventListener('click', async () => {
    const name = nameInput.value.trim();
    if (!name) { alert(i18n.alertNameRequired); return; }
    const roleIds = roleCheckboxes().filter((cb) => cb.checked).map((cb) => cb.value);

    confirmBtn.disabled = true;
    try {
      if (editingId) {
        const id = Number(editingId);
        if (name !== editingName) await api.callModuleAction('tickets', 'rename-category', { category_id: id, name });
        await api.callModuleAction('tickets', 'set-category-roles', { category_id: id, role_ids: roleIds });
      } else {
        await api.callModuleAction('tickets', 'create-category', { name, role_ids: roleIds });
      }
      location.reload();
    } catch (err) {
      alert(errorMessage(err));
      confirmBtn.disabled = false;
    }
  });
}

// ─── Panel ───────────────────────────────────────────────────────────────────
function setupPanel(api: DashboardApi, i18n: I18n) {
  const btn = byId<HTMLButtonElement>('post-panel-btn');
  const form = byId('panel-form');
  if (!btn || !form || btn.dataset.bound === 'true') return;
  btn.dataset.bound = 'true';

  const channelSelect = byId<HTMLSelectElement>('panel-channel-select');
  const titleInput = byId<HTMLInputElement>('panel-title-input')!;
  const descInput = byId<HTMLTextAreaElement>('tickets-textarea')!;
  const modeSelect = byId<HTMLSelectElement>('panel-mode-select');

  btn.addEventListener('click', async () => {
    const title = titleInput.value.trim();
    const description = descInput.value.trim();
    if (!title || !description) { alert(i18n.alertTitleDescRequired); return; }

    const hasPanel = form.dataset.hasPanel === 'true';
    const currentChannel = form.dataset.panelChannelId || '';
    const selected = channelSelect ? channelSelect.value : '';
    const option = channelSelect ? channelSelect.selectedOptions[0] : null;
    const channelName = option?.textContent?.replace('#', '') ?? '';

    if (!hasPanel) {
      if (!confirm(i18n.confirmPostPanelTemplate.replace('{channel}', () => channelName))) return;
    } else if (selected && currentChannel && selected !== currentChannel) {
      if (!confirm(i18n.confirmMovePanelTemplate.replace('{channel}', () => channelName))) return;
    }

    btn.disabled = true;
    try {
      const body: Record<string, unknown> = { title, description };
      if (selected) body.channel_id = selected;
      if (modeSelect) body.panel_mode = modeSelect.value;
      const result = await api.callModuleAction<{ edited: boolean }>('tickets', 'post-panel', body);
      alert(result.edited ? i18n.alertPanelUpdated : i18n.alertPanelPosted);
      location.reload();
    } catch (err) {
      alert(errorMessage(err));
      btn.disabled = false;
    }
  });
}

function setupImport(api: DashboardApi, i18n: I18n) {
  const btn = byId<HTMLButtonElement>('import-panel-btn');
  const input = byId<HTMLInputElement>('import-panel-input');
  if (!btn || !input || btn.dataset.bound === 'true') return;
  btn.dataset.bound = 'true';

  btn.addEventListener('click', async () => {
    const link = input.value.trim();
    if (!link) { alert(i18n.alertImportLinkRequired); return; }
    btn.disabled = true;
    try {
      await api.callModuleAction('tickets', 'import-panel', { link });
      alert(i18n.alertPanelImported);
      location.reload();
    } catch (err) {
      alert(errorMessage(err));
      btn.disabled = false;
    }
  });
}

// ─── Fristen ─────────────────────────────────────────────────────────────────
function setupTimeouts(api: DashboardApi, i18n: I18n) {
  const closure = byId<HTMLSelectElement>('closure-select');
  const deletion = byId<HTMLSelectElement>('deletion-select');
  const saveBtn = byId<HTMLButtonElement>('save-timeouts-btn');
  if (!closure || !deletion || !saveBtn || saveBtn.dataset.bound === 'true') return;
  saveBtn.dataset.bound = 'true';

  const closureChanged = () => closure.value !== closure.dataset.initial;
  const deletionChanged = () => deletion.value !== deletion.dataset.initial;
  const refresh = () => { saveBtn.disabled = !(closureChanged() || deletionChanged()); };
  closure.addEventListener('change', refresh);
  deletion.addEventListener('change', refresh);

  saveBtn.addEventListener('click', async () => {
    // Nur geänderte Werte schicken — der Bot akzeptiert ausschließlich die festen Auswahlwerte
    const body: Record<string, number> = {};
    if (closureChanged()) body.closure_timeout_hours = Number(closure.value);
    if (deletionChanged()) body.deletion_delay_hours = Number(deletion.value);

    saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      const result = await api.callModuleAction<{ closure_timeout_hours: number; deletion_delay_hours: number }>(
        'tickets', 'set-timeouts', body
      );
      closure.dataset.initial = String(result.closure_timeout_hours);
      deletion.dataset.initial = String(result.deletion_delay_hours);
    } catch (err) {
      alert(errorMessage(err));
    } finally {
      saveBtn.textContent = i18n.save;
      refresh();
    }
  });
}

// ─── Ticket-Log-Channel ("editable in both places") ──────────────────────────
function setupLogChannel(api: DashboardApi, i18n: I18n) {
  const select = byId<HTMLSelectElement>('log-channel-select');
  const saveBtn = byId<HTMLButtonElement>('save-log-channel-btn');
  if (!select || !saveBtn || saveBtn.dataset.bound === 'true') return;
  saveBtn.dataset.bound = 'true';

  select.addEventListener('change', () => { saveBtn.disabled = select.value === select.dataset.initial; });

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      await api.saveSettings({ ticket_log_channel_id: select.value }); // '' = kein eigener Channel
      select.dataset.initial = select.value;
    } catch (err) {
      alert(errorMessage(err));
    } finally {
      saveBtn.textContent = i18n.save;
      saveBtn.disabled = select.value === select.dataset.initial;
    }
  });
}

function setupTicketsPage() {
  // Auf anderen Seiten gibt es das Element nicht — dann ist nichts zu tun
  const root = byId('tickets-tabs');
  if (!root) return;

  // Konfiguration bei jedem Aufruf neu lesen: nach einem Serverwechsel gilt die neue guildId
  const config = readPageConfig<TicketsConfig>(root);
  const api = createDashboardApi(config.guildId, config.i18n);

  setupTabs(root);
  setupMarkdownToolbars();
  setupPreview();
  setupCategories(api, config.i18n);
  setupPanel(api, config.i18n);
  setupImport(api, config.i18n);
  setupTimeouts(api, config.i18n);
  setupLogChannel(api, config.i18n);
  setupFormEditor(api, config.i18n.forms, config.fieldTypes, config.formLimits);
  setupCategoryForms(api);
}

// Feuert beim ersten Laden und nach jeder Navigation über den ClientRouter.
// Das Modul selbst läuft nur einmal, daher wird der Listener genau einmal registriert.
document.addEventListener('astro:page-load', setupTicketsPage);
