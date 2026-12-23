// Ticket-Panels: Liste und Editor (Tab „Panels“), Übernehmen per Nachrichtenlink und die Panel-Auswahl
// je Kategorie (Tab „Kategorien“). Geprüft wird endgültig im Bot (dashboard/tickets.py): Limit, Textlängen,
// Kategorien. Nutzereingaben landen nur über value/textContent im DOM.
import { renderDiscordMarkdown } from '../lib/discordMarkdown';
import { plainEmojiText } from '../lib/emoji';
import { byId, type DashboardApi } from './dashboard-api';
import { watchForm } from './unsaved-changes';
import { reloadWithToast, toastError, toastSaved, type ToastKind } from './toast';

export interface PanelInfo {
  id: number;
  name: string;
  title: string;
  description: string;
  mode: 'buttons' | 'dropdown';
  channel_id: string | null;
  message_id: string | null;
  category_ids: number[];
}

export interface PanelsI18n {
  alertTitleDescRequired: string;
  alertPanelNameRequired: string;
  confirmPostPanelTemplate: string;     // {channel}
  confirmMovePanelTemplate: string;     // {channel}
  confirmDeletePanelTemplate: string;   // {name}
  confirmImportReplaceTemplate: string; // {channel}
  alertPanelPosted: string;
  alertPanelUpdated: string;
  alertImportLinkRequired: string;
  alertPanelImported: string;
  panelEditorAddTitle: string;
  panelEditorEditTitle: string;
  defaultPanelTitle: string;
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
const fill = (template: string, name: string, value: string) => template.replace(`{${name}}`, () => value);
const MESSAGE_LINK = /discord(?:app)?\.com\/channels\/\d+\/(\d+)\/(\d+)/;

// Kanalname aus der Auswahl im Editor (dort stehen alle Kanäle, die der Bot sieht)
function channelName(id: string | null): string {
  if (!id) return '';
  const option = document.querySelector<HTMLOptionElement>(`#panel-channel-select option[value="${CSS.escape(id)}"]`);
  return option?.textContent?.replace(/^#/, '') ?? id;
}

function setupPreview() {
  const textarea = byId<HTMLTextAreaElement>('tickets-textarea');
  const previewEl = byId('tickets-preview');
  if (!textarea || !previewEl || textarea.dataset.previewBound === 'true') return;
  textarea.dataset.previewBound = 'true';
  const render = () => {
    const val = textarea.value.trim();
    previewEl.innerHTML = val ? renderDiscordMarkdown(val) : '—';
  };
  textarea.addEventListener('input', render);
  // Der Editor setzt den Text per value — dann ebenfalls neu zeichnen
  textarea.addEventListener('panel-editor:filled', render);
}

// ─── Liste und Editor ────────────────────────────────────────────────────────
function setupPanelEditor(api: DashboardApi, i18n: PanelsI18n, panels: PanelInfo[]) {
  const addBtn = byId<HTMLButtonElement>('add-panel-btn');
  const editor = byId('panel-editor');
  if (!addBtn || !editor || addBtn.dataset.bound === 'true') return;
  addBtn.dataset.bound = 'true';

  const titleEl = byId('panel-editor-title')!;
  const nameInput = byId<HTMLInputElement>('panel-name-input')!;
  const titleInput = byId<HTMLInputElement>('panel-title-input')!;
  const channelSelect = byId<HTMLSelectElement>('panel-channel-select')!;
  const modeSelect = byId<HTMLSelectElement>('panel-mode-select')!;
  const descInput = byId<HTMLTextAreaElement>('tickets-textarea')!;
  const saveBtn = byId<HTMLButtonElement>('save-panel-btn')!;
  const cancelBtn = byId<HTMLButtonElement>('cancel-panel-btn')!;
  const list = byId('panels-list')!;

  let editing: PanelInfo | null = null;

  const markSaved = watchForm(editor);
  function open(panel: PanelInfo | null) {
    editing = panel;
    titleEl.textContent = panel ? i18n.panelEditorEditTitle : i18n.panelEditorAddTitle;
    nameInput.value = panel?.name ?? '';
    titleInput.value = panel?.title ?? i18n.defaultPanelTitle;
    descInput.value = panel?.description ?? '';
    modeSelect.value = panel?.mode ?? 'buttons';
    // Kanal vorauswählen, in dem das Panel steht (auch wenn die Nachricht gelöscht wurde)
    const known = panel?.channel_id && Array.from(channelSelect.options).some((o) => o.value === panel.channel_id);
    channelSelect.value = known ? panel!.channel_id! : '';
    descInput.dispatchEvent(new Event('panel-editor:filled'));
    editor!.classList.remove('hidden');
    markSaved();
    nameInput.focus();
  }
  function close() { editor!.classList.add('hidden'); editing = null; }

  addBtn.addEventListener('click', () => open(null));
  cancelBtn.addEventListener('click', close);

  const byRow = (btn: HTMLElement) => {
    const id = Number(btn.closest<HTMLElement>('[data-panel-row]')?.dataset.panelRow);
    return panels.find((p) => p.id === id) ?? null;
  };

  list.querySelectorAll<HTMLButtonElement>('[data-edit-panel]').forEach((btn) => {
    btn.addEventListener('click', () => open(byRow(btn)));
  });

  list.querySelectorAll<HTMLButtonElement>('[data-remove-panel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const panel = byRow(btn);
      if (!panel || !confirm(fill(i18n.confirmDeletePanelTemplate, 'name', plainEmojiText(panel.name)))) return;
      btn.disabled = true;
      try {
        await api.callModuleAction('tickets', 'delete-panel', { panel_id: panel.id });
        location.reload();
      } catch (err) {
        toastError(errorMessage(err));
        btn.disabled = false;
      }
    });
  });

  saveBtn.addEventListener('click', async () => {
    const name = nameInput.value.trim();
    const title = titleInput.value.trim();
    const description = descInput.value.trim();
    if (!name) { toastError(i18n.alertPanelNameRequired); return; }
    if (!title || !description) { toastError(i18n.alertTitleDescRequired); return; }

    // Posten, wenn ein Kanal gewählt ist und das Panel dort noch nicht steht. Steht es schon dort,
    // aktualisiert der Bot die Nachricht beim Speichern selbst.
    const channel = channelSelect.value;
    const posted = Boolean(editing?.message_id);
    let post = false;
    if (channel && (!posted || editing!.channel_id !== channel)) {
      const template = posted ? i18n.confirmMovePanelTemplate : i18n.confirmPostPanelTemplate;
      if (!confirm(fill(template, 'channel', channelName(channel)))) return;
      post = true;
    }

    saveBtn.disabled = true;
    try {
      const body: Record<string, unknown> = { name, title, description, mode: modeSelect.value };
      if (editing) body.panel_id = editing.id;
      const saved = await api.callModuleAction<PanelInfo>('tickets', 'save-panel', body);
      let message: [ToastKind, string?] = ['saved'];
      if (post) {
        try {
          const result = await api.callModuleAction<{ edited: boolean }>(
            'tickets', 'post-panel', { panel_id: saved.id, channel_id: channel }
          );
          message = ['success', result.edited ? i18n.alertPanelUpdated : i18n.alertPanelPosted];
        } catch (err) {
          message = ['error', errorMessage(err)];   // gespeichert ist das Panel trotzdem
        }
      }
      markSaved();
      reloadWithToast(...message);
    } catch (err) {
      toastError(errorMessage(err));
      saveBtn.disabled = false;
    }
  });
}

// ─── Übernehmen per Nachrichtenlink ──────────────────────────────────────────
function setupImport(api: DashboardApi, i18n: PanelsI18n, panels: PanelInfo[]) {
  const btn = byId<HTMLButtonElement>('import-panel-btn');
  const input = byId<HTMLInputElement>('import-panel-input');
  if (!btn || !input || btn.dataset.bound === 'true') return;
  btn.dataset.bound = 'true';
  const target = byId<HTMLSelectElement>('import-panel-target');   // fehlt, solange es kein Panel gibt

  btn.addEventListener('click', async () => {
    const link = input.value.trim();
    if (!link) { toastError(i18n.alertImportLinkRequired); return; }

    const panel = target?.value ? panels.find((p) => String(p.id) === target.value) ?? null : null;
    // Wie im Kontextmenü: Vor dem Löschen der bisherigen Nachricht des Ziel-Panels nachfragen.
    // Ist der Link dieselbe Nachricht, wird nichts gelöscht.
    const linkMessageId = MESSAGE_LINK.exec(link)?.[2] ?? null;
    if (panel?.message_id && panel.message_id !== linkMessageId) {
      if (!confirm(fill(i18n.confirmImportReplaceTemplate, 'channel', channelName(panel.channel_id)))) return;
    }

    btn.disabled = true;
    try {
      const body: Record<string, unknown> = { link };
      if (panel) body.panel_id = panel.id;
      await api.callModuleAction('tickets', 'import-panel', body);
      reloadWithToast('success', i18n.alertPanelImported);
    } catch (err) {
      toastError(errorMessage(err));
      btn.disabled = false;
    }
  });
}

// ─── Panel je Kategorie (nur bei mehr als einem Panel sichtbar) ─────────────
function setupCategoryPanels(api: DashboardApi) {
  document.querySelectorAll<HTMLSelectElement>('[data-category-panel]').forEach((select) => {
    if (select.dataset.bound === 'true') return;
    select.dataset.bound = 'true';
    const hint = select.parentElement?.querySelector<HTMLElement>('[data-category-no-panel]');
    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        await api.callModuleAction('tickets', 'set-category-panel', {
          category_id: Number(select.dataset.categoryPanel),
          panel_id: select.value ? Number(select.value) : null,
        });
        select.dataset.initial = select.value;
        toastSaved();   // Auswahl speichert sofort, ohne Knopf
      } catch (err) {
        toastError(errorMessage(err));
        select.value = select.dataset.initial ?? '';
      } finally {
        select.disabled = false;
        hint?.classList.toggle('hidden', select.value !== '');
      }
    });
  });
}

export function setupTicketPanels(api: DashboardApi, i18n: PanelsI18n, panels: PanelInfo[]) {
  setupPreview();
  setupPanelEditor(api, i18n, panels);
  setupImport(api, i18n, panels);
  setupCategoryPanels(api);
}
