// Browser-Logik der Embeds-Seite (/server/<id>/embeds/).
// Gebündeltes Modul: läuft einmal pro Seitenladen; bei Navigation über den ClientRouter
// sorgt astro:page-load dafür, dass die neue Seite neu verdrahtet wird.
import { renderDiscordMarkdown } from '../../lib/discordMarkdown';
import type { EmojiPart } from '../../lib/emoji';
import { previewParts, previewText, type MentionLabels, type MentionNames } from '../../lib/mentions';
import { byId, createDashboardApi, readPageConfig, type ApiMessages, type DashboardApi } from '../dashboard-api';
import { watchForm } from '../unsaved-changes';
import { setupMarkdownToolbars } from '../markdown-toolbar';
import { setupScrollFade } from '../scroll-fade';
import { clearProblems, reloadWithToast, toastError, toastSaved, toastSuccess, toastWarning } from '../toast';

interface EmbedsConfig {
  guildId: string;
  limit: number;
  mentions: { names: MentionNames; labels: MentionLabels };
  i18n: ApiMessages & {
    countTemplate: string; // enthält "{count}" und "{limit}"
    embedFormAddTitle: string;
    embedFormEditTitle: string;
    noChannelInline: string;
    alertNameContentRequired: string;
    alertChannelRequired: string;
    alertDateTimeRequired: string;
    confirmPostNow: string;
    alertPosted: string;
    alertPostsFailedTemplate: string; // enthält "{count}"
    alertPostsFailedOne: string;
    confirmDeleteEmbed: string;
  };
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Textfelder einer Zeile (Markup aus src/components/EmbedRow.astro) */
const field = (row: HTMLElement, name: string) => row.querySelector<HTMLElement>(`[data-field="${name}"]`)!;

/** Vorschau-Teile wie src/components/EmojiText.astro: Text als Textknoten, Emojis als Bild — kein innerHTML */
function renderParts(el: HTMLElement, parts: (string | EmojiPart)[]) {
  el.replaceChildren(...parts.map((part) => {
    if (typeof part === 'string') return document.createTextNode(part);
    const img = document.createElement('img');
    img.src = part.url;
    img.alt = img.title = `:${part.name}:`;
    img.className = 'emoji-inline';
    img.loading = 'lazy';
    return img;
  }));
}

function setupEmbeds(list: HTMLElement, api: DashboardApi, config: EmbedsConfig) {
  const { i18n, limit } = config;
  const { names, labels } = config.mentions;
  const addBtn = byId<HTMLButtonElement>('add-embed-btn')!;
  const form = byId('embed-form')!;
  const formTitle = byId('embed-form-title')!;
  const nameInput = byId<HTMLInputElement>('embed-name-input')!;
  const channelSelect = byId<HTMLSelectElement>('embed-channel-select')!;
  const titleInput = byId<HTMLInputElement>('embed-title-input')!;
  const descInput = byId<HTMLTextAreaElement>('embed-description-input')!;
  const previewEl = byId('embed-preview')!;
  const confirmBtn = byId<HTMLButtonElement>('confirm-embed-btn')!;
  const cancelBtn = byId<HTMLButtonElement>('cancel-embed-btn')!;
  const rowTemplate = byId<HTMLTemplateElement>('embed-row-template')!;
  const countEl = byId('embeds-count')!;
  const emptyEl = byId('embeds-empty')!;
  const searchInput = byId<HTMLInputElement>('embeds-search')!;
  const noResultsEl = byId('embeds-no-results')!;

  // Suche wie bei Bans und Timeouts: nicht passende Zeilen ausblenden. Auch nach Erstellen, Bearbeiten und Löschen,
  // damit eine neue Zeile, die nicht zur Suche passt, nicht dazwischen steht
  function applySearch() {
    const query = searchInput.value.trim().toLowerCase();
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-embed-row]'));
    let visible = 0;
    rows.forEach((row) => {
      const match = row.dataset.searchValue!.includes(query);
      row.classList.toggle('hidden', !match);
      if (match) visible++;
    });
    noResultsEl.classList.toggle('hidden', rows.length === 0 || visible > 0);
  }
  searchInput.addEventListener('input', applySearch);
  setupScrollFade(list);

  // Nach Erstellen/Löschen: Limit-Sperre, Zähler und Leer-Hinweis nachziehen
  function refreshState() {
    const count = list.querySelectorAll('[data-embed-row]').length;
    addBtn.disabled = count >= limit;
    countEl.textContent = i18n.countTemplate.replace('{count}', String(count)).replace('{limit}', String(limit));
    emptyEl.classList.toggle('hidden', count > 0);
    applySearch();
  }

  let editingId: string | null = null;

  function updatePreview() {
    const val = descInput.value.trim();
    // Ohne Platzhalter-Ersetzung: der Bot postet Embeds wörtlich ({user} bleibt {user})
    previewEl.innerHTML = val ? renderDiscordMarkdown(val, config.mentions) : '—';
  }
  descInput.addEventListener('input', updatePreview);

  const markFormSaved = watchForm(form);
  function openForm(row?: HTMLElement) {
    editingId = row ? row.dataset.embedRow! : null;
    formTitle.textContent = row ? i18n.embedFormEditTitle : i18n.embedFormAddTitle;
    byId('schedule-form')!.classList.add('hidden');
    nameInput.value = row ? field(row, 'name').textContent ?? '' : '';
    nameInput.readOnly = Boolean(row); // die Bot-Action „edit“ speichert keinen Namen — also auch keinen anbieten
    titleInput.value = row?.dataset.title ?? '';
    descInput.value = row?.dataset.description ?? '';
    channelSelect.value = row?.dataset.channelId ?? '';
    updatePreview();
    form.classList.remove('hidden');
    markFormSaved();
    nameInput.focus();
  }
  function closeForm() {
    form.classList.add('hidden');
    editingId = null;
  }

  /** Schreibt die Werte in eine Zeile — wie src/components/EmbedRow.astro, ohne dass etwas davon Markup wird */
  function fillRow(row: HTMLElement, values: { name: string; title: string; description: string; channelId: string; channelName: string }) {
    const channelLabel = values.channelId ? `#${values.channelName}` : i18n.noChannelInline;
    row.dataset.title = values.title;
    row.dataset.description = values.description;
    row.dataset.channelId = values.channelId;
    row.dataset.searchValue = [values.name, previewText(values.title, names, labels), previewText(values.description, names, labels),
      channelLabel].join(' ').toLowerCase();
    field(row, 'name').textContent = values.name;
    renderParts(field(row, 'title'), previewParts(values.title, names, labels));
    renderParts(field(row, 'description'), previewParts(values.description, names, labels));
    field(row, 'channel').textContent = channelLabel;
  }

  addBtn.addEventListener('click', () => openForm());
  cancelBtn.addEventListener('click', closeForm);

  confirmBtn.addEventListener('click', async () => {
    const name = nameInput.value.trim();
    const description = descInput.value.trim();
    if (!name || !description) { toastError(i18n.alertNameContentRequired); return; }

    const channelId = channelSelect.value;
    const title = titleInput.value.trim();
    const channelName = channelSelect.selectedOptions[0]?.textContent?.replace('#', '') ?? '';

    // Auch beim Bearbeiten: ohne Channel behielte der Bot still den alten, die Zeile zeigte aber „kein Channel“
    if (!channelId) { toastError(i18n.alertChannelRequired); return; }

    confirmBtn.disabled = true;
    try {
      if (editingId) {
        const result = await api.callModuleAction<{ posts_failed?: number }>('embeds', 'edit', { embed_id: editingId, title, description, channel_id: channelId });
        const row = list.querySelector<HTMLElement>(`[data-embed-row="${CSS.escape(editingId)}"]`);
        if (row) fillRow(row, { name, title, description, channelId, channelName });
        applySearch();
        // Gespeichert ist es — aber bereits gepostete Nachrichten zeigen in Discord sonst still den alten Stand
        if (result?.posts_failed) {
          clearProblems();
          toastWarning(result.posts_failed === 1
            ? i18n.alertPostsFailedOne
            : i18n.alertPostsFailedTemplate.replace('{count}', String(result.posts_failed)));
        } else toastSaved();
      } else {
        const result = await api.callModuleAction<{ id: number }>('embeds', 'add', { name, title, description, channel_id: channelId });
        const row = (rowTemplate.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
        const id = String(result.id);
        row.dataset.embedRow = id;
        row.querySelector<HTMLElement>('[data-post-now]')!.dataset.postNow = id;
        row.querySelector<HTMLElement>('[data-schedule-btn]')!.dataset.scheduleBtn = id;
        row.querySelector<HTMLElement>('[data-edit-embed]')!.dataset.editEmbed = id;
        row.querySelector<HTMLElement>('[data-remove-embed]')!.dataset.removeEmbed = id;
        fillRow(row, { name, title, description, channelId, channelName });
        list.appendChild(row);
        refreshState();
        toastSaved();
      }
      closeForm();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      confirmBtn.disabled = false;
    }
  });

  // ─── Zeitplan ──────────────────────────────────────────────────────────────
  const scheduleForm = byId('schedule-form')!;
  const scheduleDateInput = byId<HTMLInputElement>('schedule-date-input');   // nur mit Premium vorhanden
  const scheduleTimeInput = byId<HTMLInputElement>('schedule-time-input');
  const confirmScheduleBtn = byId<HTMLButtonElement>('confirm-schedule-btn');
  const cancelScheduleBtn = byId<HTMLButtonElement>('cancel-schedule-btn');
  let schedulingId: string | null = null;
  const markScheduleSaved = watchForm(scheduleForm);

  cancelScheduleBtn?.addEventListener('click', () => { scheduleForm.classList.add('hidden'); schedulingId = null; });

  confirmScheduleBtn?.addEventListener('click', async () => {
    const date = scheduleDateInput!.value;
    const time = scheduleTimeInput!.value;
    if (!date || !time) { toastError(i18n.alertDateTimeRequired); return; }

    confirmScheduleBtn.disabled = true;
    try {
      // Der Bot rechnet Datum/Uhrzeit in der Zeitzone des Servers um
      await api.callModuleAction('embeds', 'schedule', { embed_id: schedulingId, scheduled_at: `${date}T${time}` });
      markScheduleSaved();
      reloadWithToast('saved'); // einfachste zuverlässige Art, die neue Badge korrekt anzuzeigen
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      confirmScheduleBtn.disabled = false;
    }
  });

  // ─── Buttons in den Zeilen (delegiert, gilt auch für neu angelegte) ───────
  list.addEventListener('click', async (event) => {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>('[data-embed-row]');
    if (!row) return;
    const id = row.dataset.embedRow!;

    if (target.closest('[data-edit-embed]')) {
      openForm(row);
    } else if (target.closest('[data-schedule-btn]')) {
      schedulingId = id;
      form.classList.add('hidden');
      scheduleForm.classList.remove('hidden');
      markScheduleSaved();
    } else if (target.closest('[data-post-now]')) {
      if (!confirm(i18n.confirmPostNow)) return;
      try {
        await api.callModuleAction('embeds', 'post-now', { embed_id: id });
        toastSuccess(i18n.alertPosted);
      } catch (err) {
        toastError(errorMessage(err));
      }
    } else if (target.closest('[data-remove-embed]')) {
      if (!confirm(i18n.confirmDeleteEmbed)) return;
      try {
        await api.callModuleAction('embeds', 'delete', { embed_id: id });
        if (editingId === id) closeForm();
        row.remove();
        refreshState();
      } catch (err) {
        toastError(errorMessage(err));
      }
    } else if (target.closest('[data-unschedule]')) {
      try {
        await api.callModuleAction('embeds', 'unschedule', { embed_id: id });
        location.reload();
      } catch (err) {
        toastError(errorMessage(err));
      }
    }
  });
}

function setupEmbedsPage() {
  // Auf anderen Seiten gibt es das Element nicht — dann ist nichts zu tun
  const list = byId('embeds-list');
  if (!list || list.dataset.bound === 'true') return;
  list.dataset.bound = 'true';

  // Konfiguration bei jedem Aufruf neu lesen: nach einem Serverwechsel gilt die neue guildId
  const config = readPageConfig<EmbedsConfig>(list);
  const api = createDashboardApi(config.guildId, config.i18n);

  setupMarkdownToolbars();
  setupEmbeds(list, api, config);
}

document.addEventListener('astro:page-load', setupEmbedsPage);
