// Browser-Logik der Stream-Alerts (/server/<id>/stream-alerts/).
// Gebündeltes Modul: läuft einmal pro Seitenladen; bei Navigation über den ClientRouter
// sorgt astro:page-load dafür, dass die neue Seite neu verdrahtet wird.
import { byId, createDashboardApi, readPageConfig, type ApiMessages, type DashboardApi } from '../dashboard-api';
import { watchForm, watchUnsaved } from '../unsaved-changes';
import { MESSAGE_MAX_LENGTH, PLATFORM_META, PLATFORM_TABS, channelLabel, subscriptionLabel } from '../../lib/streamPlatforms';
import {
  SCHEDULE_IMAGE_HEIGHT, SCHEDULE_IMAGE_MAX_BASE64, SCHEDULE_IMAGE_QUALITIES, SCHEDULE_IMAGE_WIDTH, SCHEDULE_MAX_TEXT_LENGTH, renderScheduleText, scheduleCanToggle, scheduleCropRect,
  scheduleCustomEditable, scheduleImageOptions, scheduleImageSelectable, scheduleLimitNote, scheduleRowText,
  type ScheduleEntry, type ScheduleOverview, type ScheduleTexts,
} from '../../lib/streamSchedule';
import { renderPreview } from '../../lib/discordMarkdown';
import { UPLOADS_OFF, uploadsRowText, type UploadSettings, type UploadTexts } from '../../lib/streamUploads';
import { setupEmojiPickers } from '../emoji-picker';
import { setupMarkdownToolbars } from '../markdown-toolbar';
import { isSwitchOn, setSwitch } from '../switch';
import { setupTabs } from '../tabs';
import { toastError, toastSaved, toastWarning } from '../toast';

interface StreamAlertsConfig {
  guildId: string;
  botOnline: boolean;
  limits: Record<string, number>;   // aktuelles Limit je Plattform
  schedulePremium: boolean;         // Premium laut letzter Antwort des Bots (Streamplan)
  scheduleEntries: ScheduleEntry[]; // Streamplan beim Laden der Seite (danach aus jeder Antwort des Bots)
  i18n: ApiMessages & {
    save: string;
    saving: string;
    editorTitle: string;      // enthält "{name}"
    messageTooLong: string;   // enthält "{max}"
    pingNote: { role: string; none: string };   // role enthält "{role}"
    alertUsernameRequired: string;
    confirmRemoveSub: string;
    alertBothChannels: string;
    alertDifferentChannels: string;
    confirmRemoveLink: string;
    channelDeleted: string;
    uploads: UploadTexts;
    schedule: ScheduleTexts;
    scheduleCustom: ScheduleCustomTexts;
  };
}

interface ScheduleCustomTexts {
  title: string;            // enthält "{streamer}"
  count: string;            // enthält "{count}" und "{max}"
  sampleTitle: string;
  sampleCategory: string;
  defaultSource: string;    // enthält "{streamer}"
  imageNone: string;
  imageBanner: string;
  imageOffline: string;
  imageLoading: string;
  storedHint: string;
  errFileType: string;
  errFileSize: string;      // enthält "{mb}"
  errFileRead: string;
  errImageLoad: string;
}

type I18n = StreamAlertsConfig['i18n'];
const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

const cloneTemplate = (id: string) =>
  (byId<HTMLTemplateElement>(id)!.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;

const targetText = (channelName: string | undefined, message: string) =>
  `→ #${channelName}${message ? ` · "${message}"` : ''}`;

const readUploads = (row: HTMLElement): UploadSettings =>
  (row.dataset.uploads ? JSON.parse(row.dataset.uploads) as UploadSettings : UPLOADS_OFF);

/** Einstellungen „Neue Videos“ in der Zeile merken und anzeigen */
function showUploads(row: HTMLElement, uploads: UploadSettings, texts: UploadTexts) {
  row.dataset.uploads = JSON.stringify(uploads);
  const el = row.querySelector('[data-field="uploads"]')!;
  const text = uploadsRowText(uploads, texts);
  el.textContent = text;
  el.classList.toggle('hidden', !text);
}

/** Alle Zeilen eines Kanals: in der Übersicht und im Tab seiner Plattform */
const rowsOf = (monitoredChannelId: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(`[data-sub-row="${monitoredChannelId}"]`));

/** Payload für set-uploads */
type UploadsPayload = Omit<UploadSettings, 'channel_name'>;

/** Bereich „Neue Videos“ (UploadsFields.astro) mit den Ids <prefix>-videos|shorts|ping|channel|message */
function uploadsForm(prefix: string) {
  const switches = {
    videos: byId<HTMLButtonElement>(`${prefix}-videos`),
    shorts: byId<HTMLButtonElement>(`${prefix}-shorts`),
    ping: byId<HTMLButtonElement>(`${prefix}-ping`),
  };
  const channel = byId<HTMLSelectElement>(`${prefix}-channel`);
  const message = byId<HTMLInputElement | HTMLTextAreaElement>(`${prefix}-message`);
  if (!switches.videos || !switches.shorts || !switches.ping || !channel || !message) return null;
  Object.values(switches).forEach((el) => el!.addEventListener('click', () => setSwitch(el!, !isSwitchOn(el!))));

  return {
    message,
    fill(uploads: UploadSettings) {
      setSwitch(switches.videos!, uploads.videos);
      setSwitch(switches.shorts!, uploads.shorts);
      setSwitch(switches.ping!, uploads.ping);
      // Gelöschter Channel steht nicht in der Liste — dann wieder „wie die Livestreams“
      channel.value = uploads.channel_id ?? '';
      if (channel.value !== (uploads.channel_id ?? '')) channel.value = '';
      message.value = uploads.message ?? '';
      message.dispatchEvent(new Event('input', { bubbles: true }));   // Zeichenzähler
    },
    read(): UploadsPayload {
      return {
        videos: isSwitchOn(switches.videos!),
        shorts: isSwitchOn(switches.shorts!),
        ping: isSwitchOn(switches.ping!),
        channel_id: channel.value || null,
        message: message.value.trim() || null,
      };
    },
  };
}

/** Zeichenzähler „x/200“ (CharCount.astro). Passt ein Emoji nicht mehr hinein, wird er kurz rot. */
function setupCharCounts() {
  document.querySelectorAll<HTMLElement>('[data-char-count]').forEach((counter) => {
    const field = byId<HTMLInputElement | HTMLTextAreaElement>(counter.dataset.charCount!);
    if (!field) return;
    let flash: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      counter.textContent = `${field.value.length}/${field.maxLength}`;
      counter.classList.toggle('text-red-400', field.value.length > field.maxLength);
    };
    field.addEventListener('input', update);
    field.addEventListener('emoji-picker:too-long', () => {
      clearTimeout(flash);
      counter.classList.add('text-red-400');
      flash = setTimeout(update, 1500);
    });
    update();
  });
}

/** Text unter der Überschrift eines Plattform-Tabs: welche Rolle erwähnt wird (Stand: gespeichert) */
function refreshPingNotes(root: HTMLElement, i18n: I18n) {
  root.querySelectorAll<HTMLElement>('[data-ping-note]').forEach((note) => {
    // Mit Premium je Plattform eine Auswahl, sonst eine für alle
    const select = root.querySelector<HTMLSelectElement>(`select[data-ping-role="${note.dataset.pingNote}"]`)
      ?? root.querySelector<HTMLSelectElement>('select[data-ping-role="all"]');
    const saved = select?.dataset.initial ?? '';
    const option = saved ? Array.from(select!.options).find((o) => o.value === saved) : undefined;
    note.textContent = option ? i18n.pingNote.role.replace('{role}', `@${option.textContent}`) : i18n.pingNote.none;
  });
}

/** Nachricht zu lang? Dann Hinweis und false. Der Bot nimmt höchstens MESSAGE_MAX_LENGTH Zeichen. */
function messagesFit(i18n: I18n, ...messages: (string | null | undefined)[]) {
  if (messages.every((m) => (m ?? '').length <= MESSAGE_MAX_LENGTH)) return true;
  toastError(i18n.messageTooLong.replace('{max}', String(MESSAGE_MAX_LENGTH)));
  return false;
}

function setupPingRoles(root: HTMLElement, api: DashboardApi, i18n: I18n) {
  const saveBtn = byId<HTMLButtonElement>('save-ping-roles-btn');
  const selects = Array.from(root.querySelectorAll<HTMLSelectElement>('[data-ping-role]'));
  if (!saveBtn || selects.length === 0) return;

  const isDirty = () => selects.some((s) => s.value !== s.dataset.initial);
  const refresh = () => { saveBtn.disabled = !isDirty(); };
  selects.forEach((s) => s.addEventListener('change', refresh));
  // Sofort einmal prüfen: Änderungen vor dem Verdrahten (astro:page-load kommt erst nach dem Laden) lösen kein Ereignis aus
  refresh();
  watchUnsaved(selects[0].closest<HTMLElement>('section')!, isDirty);

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      // Nacheinander, nur die geänderten — bei einem Fehler bleiben die übrigen als ungespeichert markiert
      for (const s of selects) {
        if (s.value === s.dataset.initial) continue;
        await api.callModuleAction('stream_alerts', 'set-ping-role', { platform: s.dataset.pingRole, role_id: s.value || null });
        s.dataset.initial = s.value;
      }
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      saveBtn.textContent = i18n.save;
      saveBtn.disabled = !isDirty();
      refreshPingNotes(root, i18n);
    }
  });
}

/** Zähler je Plattform, Sperre des Hinzufügen-Buttons und Leer-Hinweis passend zu den Zeilen auf der Seite */
function refreshSubscriptions(config: StreamAlertsConfig) {
  let total = 0;
  let capacity = 0;
  Object.entries(config.limits).forEach(([platform, limit]) => {
    const count = document.querySelectorAll(`[data-platform-group="${platform}"] [data-sub-row]`).length;
    document.querySelectorAll(`[data-count="${platform}"], [data-tab-count="${platform}"]`)
      .forEach((counter) => { counter.textContent = String(count); });
    // Plattform-Tab: Leer-Hinweis mit Hinzufügen-Button (gesperrt, wenn die Plattform voll ist)
    document.querySelector(`[data-tab-empty="${platform}"]`)?.classList.toggle('hidden', count > 0);
    const tabAdd = document.querySelector<HTMLButtonElement>(`[data-tab-add="${platform}"]`);
    if (tabAdd) tabAdd.disabled = !config.botOnline || count >= limit;
    total += count;
    capacity += limit;
  });
  const addBtn = byId<HTMLButtonElement>('add-sub-btn');
  if (addBtn) addBtn.disabled = !config.botOnline || total >= capacity;
  byId('no-subs-msg')?.classList.toggle('hidden', total > 0);
}

/** Gruppe der Plattform in einer Verknüpfungs-Auswahl — fehlt sie, wird sie in Plattform-Reihenfolge angelegt */
function linkGroup(select: HTMLSelectElement, platform: string): HTMLOptGroupElement {
  const existing = select.querySelector<HTMLOptGroupElement>(`optgroup[data-platform="${platform}"]`);
  if (existing) return existing;
  const group = document.createElement('optgroup');
  group.label = PLATFORM_META[platform]?.label ?? platform;
  group.dataset.platform = platform;
  const order = Object.keys(PLATFORM_META);
  const next = Array.from(select.querySelectorAll<HTMLOptGroupElement>('optgroup'))
    .find((g) => order.indexOf(g.dataset.platform!) > order.indexOf(platform));
  select.insertBefore(group, next ?? null);
  return group;
}

/** Auswahllisten für Verknüpfungen: Kanal hinzufügen bzw. entfernen */
function addLinkOption(subscriptionId: string, platform: string, name: string, channel: string) {
  ['link-sub-a', 'link-sub-b'].forEach((id) => {
    const select = byId<HTMLSelectElement>(id);
    if (!select) return;
    const option = new Option(subscriptionLabel(name, platform, channel), subscriptionId);
    option.dataset.platform = platform;
    option.dataset.name = name;
    option.dataset.channel = channel;
    linkGroup(select, platform).appendChild(option);
  });
}

/** Ziel-Channel eines Kanals geändert: Auswahllisten und bestehende Verknüpfungen zeigen den neuen */
function updateLinkTarget(subscriptionId: string, channel: string) {
  document.querySelectorAll<HTMLOptionElement>(`#link-sub-a option[value="${subscriptionId}"], #link-sub-b option[value="${subscriptionId}"]`)
    .forEach((option) => {
      option.dataset.channel = channel;
      option.textContent = subscriptionLabel(option.dataset.name!, option.dataset.platform!, channel);
    });
  document.querySelectorAll<HTMLElement>('[data-link-row]').forEach((row) => {
    row.dataset.subscriptionIds?.split(',').forEach((id, i) => {
      if (id !== subscriptionId) return;
      row.querySelector(`[data-side="${i === 0 ? 'a' : 'b'}"] [data-field="target"]`)!.textContent = `→ ${channel}`;
    });
  });
}

/** Kanal entfernt: raus aus den Auswahllisten, seine Verknüpfungen verschwinden (der Bot listet sie nicht mehr) */
function forgetSubscription(subscriptionId: string) {
  document.querySelectorAll(`#link-sub-a option[value="${subscriptionId}"], #link-sub-b option[value="${subscriptionId}"]`)
    .forEach((option) => {
      const group = option.parentElement;
      option.remove();
      if (group instanceof HTMLOptGroupElement && group.children.length === 0) group.remove();   // keine leere Überschrift
    });
  document.querySelectorAll<HTMLElement>('[data-link-row]').forEach((row) => {
    if (row.dataset.subscriptionIds?.split(',').includes(subscriptionId)) row.remove();
  });
  refreshLinks();
}

function refreshLinks() {
  byId('no-links-msg')?.classList.toggle('hidden', document.querySelector('#links-list [data-link-row]') !== null);
}

// ── Tab „Streamplan“ ─────────────────────────────────────────────────────────────────────────────

// Einträge laut letzter Antwort des Bots — für den Editor „Text & Bild“
let scheduleEntries = new Map<string, ScheduleEntry>();
// Nach jedem Neuaufbau der Liste: offenen Editor schließen, wenn sein Kanal weg oder ausgeschaltet ist
let onScheduleRendered: (() => void) | null = null;

/** Liste, Limit-Hinweis und Leer-Hinweis aus der Antwort des Bots neu aufbauen */
function renderSchedule(overview: ScheduleOverview, config: StreamAlertsConfig) {
  const list = byId('schedule-list');
  if (!list) return;   // Streamplan nicht geladen (Hinweis statt Liste)
  const texts = config.i18n.schedule;
  config.schedulePremium = overview.premium_active;
  scheduleEntries = new Map(overview.entries.map((e) => [String(e.monitored_channel_id), e]));
  list.replaceChildren(...overview.entries.map((entry) => {
    const row = cloneTemplate('schedule-row-template');
    const { status, error } = scheduleRowText(entry, texts, overview.premium_active);
    row.dataset.scheduleRow = String(entry.monitored_channel_id);
    row.querySelector('[data-field="name"]')!.textContent = entry.streamer_name;
    row.querySelector('[data-field="status"]')!.textContent = status;
    const errorEl = row.querySelector('[data-field="error"]')!;
    errorEl.textContent = error;
    errorEl.classList.toggle('hidden', !error);
    const toggle = row.querySelector<HTMLButtonElement>('[data-schedule-toggle]')!;
    toggle.setAttribute('aria-label', texts.toggleLabel.replace('{name}', entry.streamer_name));
    setSwitch(toggle, entry.enabled);
    toggle.disabled = !config.botOnline || !scheduleCanToggle(entry, overview);
    const image = row.querySelector<HTMLSelectElement>('[data-schedule-image]')!;
    image.classList.toggle('hidden', !scheduleImageSelectable(entry));
    const allowed = new Set(scheduleImageOptions(entry, overview.premium_active));
    image.querySelectorAll('option').forEach((option) => { if (!allowed.has(option.value as never)) option.remove(); });
    if (entry.image_source) image.value = entry.image_source;
    row.querySelector('[data-schedule-custom]')!.classList.toggle('hidden', !scheduleCustomEditable(entry));
    image.dataset.initial = image.value;
    return row;
  }));
  const note = scheduleLimitNote(overview, texts);
  const noteEl = byId('schedule-limit-note');
  if (noteEl) {
    noteEl.textContent = note;
    noteEl.classList.toggle('hidden', !note);
  }
  byId('no-schedule-msg')?.classList.toggle('hidden', overview.entries.length > 0);
  byId('schedule-permission-warning')?.classList.toggle('hidden', overview.can_create_events);
  onScheduleRendered?.();
}

function setupSchedule(api: DashboardApi, config: StreamAlertsConfig) {
  const list = byId('schedule-list');
  if (!list) return;
  list.addEventListener('click', async (event) => {
    const toggle = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-schedule-toggle]');
    const row = toggle?.closest<HTMLElement>('[data-schedule-row]');
    if (!toggle || !row || toggle.disabled) return;
    toggle.disabled = true;
    try {
      // Der Bot gleicht sofort ab (Events anlegen oder löschen) und schickt die neue Übersicht zurück
      const overview = await api.callModuleAction<ScheduleOverview>('stream_alerts', 'schedule-toggle', {
        monitored_channel_id: row.dataset.scheduleRow, enabled: !isSwitchOn(toggle),
      });
      renderSchedule(overview, config);
    } catch (err) {
      toastError(errorMessage(err));
      toggle.disabled = false;
    }
  });

  // Bildquelle: Der Bot gleicht sofort ab (kommende Events bekommen das neue Bild)
  list.addEventListener('change', async (event) => {
    const image = (event.target as HTMLElement).closest<HTMLSelectElement>('[data-schedule-image]');
    const row = image?.closest<HTMLElement>('[data-schedule-row]');
    if (!image || !row) return;
    image.disabled = true;
    try {
      const overview = await api.callModuleAction<ScheduleOverview>('stream_alerts', 'schedule-image', {
        monitored_channel_id: row.dataset.scheduleRow, source: image.value,
      });
      renderSchedule(overview, config);
      toastSaved();   // Auswahl speichert sofort, ohne Knopf
    } catch (err) {
      toastError(errorMessage(err));
      image.value = image.dataset.initial ?? image.value;   // zurück auf die gespeicherte Quelle
      image.disabled = false;
    }
  });
}

// ── Editor „Text & Bild“ (Premium) ──────────────────────────────────────────────────────────────

const MAX_SOURCE_FILE_MB = 20;   // Das Bild wird hier im Browser verkleinert — hochgeladen werden nur ~100–200 KB
const SOURCE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const IMAGE_BACKGROUND = '#111214';   // wie der Bot (schedule_images.BACKGROUND) hinter durchsichtigen Stellen

function setupScheduleCustom(api: DashboardApi, config: StreamAlertsConfig) {
  const form = byId('schedule-custom-form');
  const list = byId('schedule-list');
  if (!form || !list) return;
  const texts = config.i18n.scheduleCustom;
  const el = <T extends HTMLElement>(id: string) => byId<T>(id)!;
  const textarea = el<HTMLTextAreaElement>('schedule-custom-text');
  const fileInput = el<HTMLInputElement>('schedule-custom-file');
  const position = el<HTMLInputElement>('schedule-custom-position');
  const canvas = el<HTMLCanvasElement>('schedule-custom-canvas');
  const storedImage = el<HTMLImageElement>('schedule-custom-stored-image');
  const saveBtn = el<HTMLButtonElement>('schedule-custom-save');

  let entry: ScheduleEntry | null = null;
  let picked: ImageBitmap | null = null;   // neu gewähltes Bild (noch nicht gespeichert)
  let removeStored = false;                // gespeichertes Bild beim Speichern entfernen
  let storedState: 'none' | 'loading' | 'loaded' | 'failed' = 'none';
  let opened = 0;                          // verwirft Antworten zu einem inzwischen anders geöffneten Editor
  const markSaved = watchForm(form, () => [picked !== null, removeStored]);

  const sample = () => {
    const login = entry!.streamer_name.toLowerCase();
    return { title: texts.sampleTitle, category: texts.sampleCategory, link: `https://twitch.tv/${login}`, streamer: entry!.streamer_name, login };
  };

  function drawPicked() {
    if (!picked) return;
    const rect = scheduleCropRect(picked.width, picked.height, Number(position.value) / 100);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = IMAGE_BACKGROUND;
    ctx.fillRect(0, 0, SCHEDULE_IMAGE_WIDTH, SCHEDULE_IMAGE_HEIGHT);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';   // Standard „low“ macht verkleinerte Bilder weich
    ctx.drawImage(picked, rect.x, rect.y, rect.width, rect.height, 0, 0, SCHEDULE_IMAGE_WIDTH, SCHEDULE_IMAGE_HEIGHT);
  }

  /** Canvas als JPEG (Base64) in der besten Qualität, die unter die Größengrenze des Bots passt */
  function encodeCanvas(): string {
    let data = '';
    for (const quality of SCHEDULE_IMAGE_QUALITIES) {
      data = canvas.toDataURL('image/jpeg', quality).split(',', 2)[1];
      if (data.length <= SCHEDULE_IMAGE_MAX_BASE64) break;
    }
    return data;
  }

  function renderImage() {
    const hasStored = Boolean(entry?.custom_image_hash);
    const showStored = !picked && hasStored && !removeStored;
    canvas.classList.toggle('hidden', !picked);
    storedImage.classList.toggle('hidden', !(showStored && storedState === 'loaded'));
    const note = el('schedule-custom-image-note');
    let noteText = '';
    if (showStored && storedState === 'loading') noteText = texts.imageLoading;
    else if (showStored && storedState === 'failed') noteText = texts.errImageLoad;
    else if (!picked && !showStored) {
      // Ohne eigenes Bild gilt die gewählte Quelle (nach dem Entfernen wieder das Spiel-Banner)
      const source = entry?.image_source === 'custom' ? 'banner' : entry?.image_source;
      noteText = source === 'none' ? texts.imageNone : source === 'offline' ? texts.imageOffline : texts.imageBanner;
    }
    note.textContent = noteText;
    note.classList.toggle('hidden', !noteText);
    el('schedule-custom-remove').classList.toggle('hidden', !(picked || showStored));
    el('schedule-custom-restore').classList.toggle('hidden', !(removeStored && hasStored && !picked));
    const overflow = picked ? Math.abs(picked.width / picked.height - SCHEDULE_IMAGE_WIDTH / SCHEDULE_IMAGE_HEIGHT) > 0.01 : false;
    el('schedule-custom-position-wrap').classList.toggle('hidden', !overflow);
    drawPicked();
  }

  function renderText() {
    const value = textarea.value;
    el('schedule-custom-count').textContent = texts.count.replace('{count}', String(value.length)).replace('{max}', String(SCHEDULE_MAX_TEXT_LENGTH));
    const values = sample();
    const description = value.trim()
      ? renderScheduleText(value.trim(), values)
      : `🎮 ${values.category}\ntwitch.tv/${values.login}\n\n${texts.defaultSource.replace('{streamer}', values.streamer)}`;
    el('schedule-custom-preview-title').textContent = values.title;
    el('schedule-custom-preview-text').innerHTML = renderPreview(description);   // escaped
  }

  async function loadStored(token: number, monitoredChannelId: number) {
    storedState = 'loading';
    renderImage();
    try {
      const { image } = await api.callModuleAction<{ image: string | null }>('stream_alerts', 'schedule-custom-image', {
        monitored_channel_id: String(monitoredChannelId),
      });
      if (token !== opened) return;
      if (!image) throw new Error('no image');
      storedImage.src = `data:image/jpeg;base64,${image}`;
      storedState = 'loaded';
    } catch {
      if (token !== opened) return;
      storedState = 'failed';
    }
    renderImage();
  }

  function open(target: ScheduleEntry) {
    entry = target;
    opened += 1;
    picked?.close();
    picked = null;
    removeStored = false;
    storedState = 'none';
    storedImage.removeAttribute('src');
    fileInput.value = '';
    position.value = '50';
    form!.dataset.editing = String(target.monitored_channel_id);
    el('schedule-custom-title').textContent = texts.title.replace('{streamer}', target.streamer_name);

    const premium = config.schedulePremium;
    el('schedule-custom-premium').classList.toggle('hidden', premium);
    el('schedule-custom-fields').classList.toggle('hidden', !premium);
    saveBtn.classList.toggle('hidden', !premium);
    const stored = el('schedule-custom-stored');
    const hasStored = Boolean(target.custom_text || target.custom_image_hash);
    stored.textContent = texts.storedHint;
    stored.classList.toggle('hidden', premium || !hasStored);

    textarea.value = target.custom_text ?? '';
    form!.classList.remove('hidden');
    markSaved();
    renderText();
    renderImage();
    if (premium && target.custom_image_hash) void loadStored(opened, target.monitored_channel_id);
    form!.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function close() {
    opened += 1;
    entry = null;
    picked?.close();
    picked = null;
    delete form!.dataset.editing;
    form!.classList.add('hidden');
  }

  onScheduleRendered = () => {
    if (!entry) return;
    const current = scheduleEntries.get(String(entry.monitored_channel_id));
    if (!current || !scheduleCustomEditable(current)) close();
  };

  list.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-schedule-custom]');
    const row = button?.closest<HTMLElement>('[data-schedule-row]');
    const target = row ? scheduleEntries.get(row.dataset.scheduleRow ?? '') : undefined;
    if (button && !button.disabled && target) open(target);
  });

  textarea.addEventListener('input', renderText);
  form.querySelectorAll<HTMLButtonElement>('[data-insert-placeholder]').forEach((button) => {
    button.addEventListener('click', () => {
      textarea.focus();
      textarea.setRangeText(`{${button.dataset.insertPlaceholder}}`, textarea.selectionStart, textarea.selectionEnd, 'end');
      renderText();
    });
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';   // dieselbe Datei noch einmal wählbar
    if (!file || !entry) return;
    if (!SOURCE_TYPES.includes(file.type)) {
      toastError(texts.errFileType);
      return;
    }
    if (file.size > MAX_SOURCE_FILE_MB * 1024 * 1024) {
      toastError(texts.errFileSize.replace('{mb}', String(MAX_SOURCE_FILE_MB)));
      return;
    }
    const token = opened;
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });   // Handyfotos richtig herum
    } catch {
      toastError(texts.errFileRead);
      return;
    }
    if (token !== opened) {
      bitmap.close();
      return;
    }
    picked?.close();
    picked = bitmap;
    removeStored = false;
    position.value = '50';
    renderImage();
  });

  position.addEventListener('input', drawPicked);
  el('schedule-custom-remove').addEventListener('click', () => {
    if (picked) {
      picked.close();
      picked = null;   // neues Bild verwerfen — das gespeicherte bleibt
    } else {
      removeStored = true;
    }
    renderImage();
  });
  el('schedule-custom-restore').addEventListener('click', () => {
    removeStored = false;
    renderImage();
  });
  el('schedule-custom-cancel').addEventListener('click', close);

  saveBtn.addEventListener('click', async () => {
    if (!entry || saveBtn.disabled) return;
    const payload: Record<string, unknown> = { monitored_channel_id: String(entry.monitored_channel_id), text: textarea.value };
    if (picked) {
      drawPicked();
      payload.image = encodeCanvas();
    } else if (removeStored) {
      payload.image = null;
    }
    saveBtn.disabled = true;
    try {
      const overview = await api.callModuleAction<ScheduleOverview>('stream_alerts', 'schedule-custom', payload);
      close();
      renderSchedule(overview, config);
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      saveBtn.disabled = false;
    }
  });
}

/** Nach dem Hinzufügen oder Entfernen eines Kanals: Twitch-Kanäle im Tab „Streamplan“ auf Stand bringen */
async function refreshSchedule(api: DashboardApi, config: StreamAlertsConfig) {
  if (!byId('schedule-list')) return;
  try {
    renderSchedule(await api.callModuleAction<ScheduleOverview>('stream_alerts', 'schedule'), config);
  } catch {
    // Nicht schlimm: nach dem Neuladen stimmt die Liste wieder
  }
}

/** Neue Videos speichern und in allen Zeilen des Kanals anzeigen. Gibt den Hinweis des Bots zurück. */
async function saveUploads(api: DashboardApi, i18n: I18n, monitoredChannelId: string, payload: UploadsPayload) {
  const result = await api.callModuleAction<{ uploads: UploadSettings; warning?: string | null }>('stream_alerts', 'set-uploads', {
    monitored_channel_id: monitoredChannelId, ...payload,
  });
  rowsOf(monitoredChannelId).forEach((row) => showUploads(row, result.uploads, i18n.uploads));
  return result.warning;
}

type Editors = Record<string, { open(row: HTMLElement): void; close(): void; editing(): string | null }>;

/** Bearbeitung im Tab der Plattform (ChannelEditor.astro): öffnet sich unter dem Kanal */
function setupEditors(api: DashboardApi, config: StreamAlertsConfig): Editors {
  const { i18n } = config;
  const editors: Editors = {};
  PLATFORM_TABS.forEach((platform) => {
    const editor = document.querySelector<HTMLElement>(`[data-editor="${platform}"]`);
    const title = editor?.querySelector<HTMLElement>('[data-editor-title]');
    const channelSelect = byId<HTMLSelectElement>(`edit-${platform}-channel`);
    const messageInput = byId<HTMLTextAreaElement>(`edit-${platform}-message`);
    const saveBtn = editor?.querySelector<HTMLButtonElement>('[data-editor-save]');
    const cancelBtn = editor?.querySelector<HTMLButtonElement>('[data-editor-cancel]');
    if (!editor || !title || !channelSelect || !messageInput || !saveBtn || !cancelBtn) return;
    const uploads = platform === 'youtube' ? uploadsForm('edit-youtube-uploads') : null;
    let editing: string | null = null;
    const markSaved = watchForm(editor);

    const close = () => {
      editor.classList.add('hidden');
      editing = null;
    };
    const open = (row: HTMLElement) => {
      editing = row.dataset.subRow!;
      title.textContent = i18n.editorTitle.replace('{name}', row.querySelector('[data-field="name"]')?.textContent ?? '');
      channelSelect.value = row.dataset.channelId!;
      messageInput.value = row.dataset.message ?? '';
      messageInput.dispatchEvent(new Event('input', { bubbles: true }));   // Zeichenzähler
      uploads?.fill(readUploads(row));
      row.after(editor);
      editor.classList.remove('hidden');
      markSaved();
      editor.scrollIntoView({ block: 'nearest' });
      messageInput.focus({ preventScroll: true });
    };
    cancelBtn.addEventListener('click', close);

    saveBtn.addEventListener('click', async () => {
      const id = editing;
      if (!id) return;
      const channelId = channelSelect.value;
      const channelName = channelSelect.selectedOptions[0]?.dataset.channelName;
      const message = messageInput.value.trim();
      const uploadsPayload = uploads?.read();
      if (!messagesFit(i18n, message, uploadsPayload?.message)) return;

      saveBtn.disabled = true;
      // Hinweise vom Bot (z. B. fehlende Rechte im Kanal) — gespeichert ist trotzdem. Gleiche nur einmal.
      const warnings = new Set<string>();
      const warn = (text: string | null | undefined) => { if (text) warnings.add(text); };
      try {
        const { warning } = await api.callModuleAction<{ warning?: string | null }>('stream_alerts', 'edit', {
          monitored_channel_id: id, channel_id: channelId, message: message || null,
        });
        warn(warning);
        rowsOf(id).forEach((row) => {
          row.dataset.channelId = channelId;
          row.dataset.message = message;
          row.querySelector('[data-field="target"]')!.textContent = targetText(channelName, message);
        });
        const subscriptionId = rowsOf(id)[0]?.dataset.subscriptionId;
        if (subscriptionId) updateLinkTarget(subscriptionId, channelLabel(channelName, i18n.channelDeleted));
        if (uploadsPayload) warn(await saveUploads(api, i18n, id, uploadsPayload));
        close();
        toastSaved();
        warnings.forEach((text) => toastWarning(text));
      } catch (err) {
        toastError(errorMessage(err));
      } finally {
        saveBtn.disabled = false;
      }
    });
    editors[platform] = { open, close, editing: () => editing };
  });
  return editors;
}

function setupSubscriptions(api: DashboardApi, config: StreamAlertsConfig, editors: Editors) {
  const { i18n } = config;
  const root = byId('stream-alerts-page');
  const addBtn = byId<HTMLButtonElement>('add-sub-btn');
  const list = byId('subs-list');
  const form = byId('sub-form');
  const platformSelect = byId<HTMLSelectElement>('new-sub-platform');
  const usernameInput = byId<HTMLInputElement>('new-sub-username');
  const channelSelect = byId<HTMLSelectElement>('new-sub-channel');
  const messageInput = byId<HTMLInputElement>('new-sub-message');
  const confirmBtn = byId<HTMLButtonElement>('confirm-sub-btn');
  const cancelBtn = byId<HTMLButtonElement>('cancel-sub-btn');
  if (!root || !addBtn || !list || !form || !platformSelect || !usernameInput || !channelSelect
    || !messageInput || !confirmBtn || !cancelBtn) return;

  const uploadsSection = byId('sub-uploads');
  const uploads = uploadsForm('uploads');
  const showUploadsSection = () => uploadsSection?.classList.toggle('hidden', platformSelect.value !== 'youtube');
  platformSelect.addEventListener('change', showUploadsSection);
  const markFormSaved = watchForm(form);

  /** Formular „Hinzufügen“ in der Übersicht, optional mit vorgewählter Plattform */
  function openForm(platform?: string) {
    if (platform) platformSelect!.value = platform;
    usernameInput!.value = '';
    channelSelect!.value = channelSelect!.options[0]?.value ?? '';
    messageInput!.value = '';
    uploads?.fill(UPLOADS_OFF);
    showUploadsSection();
    form!.classList.remove('hidden');
    markFormSaved();
    usernameInput!.focus();
  }
  const closeForm = () => form!.classList.add('hidden');

  addBtn.addEventListener('click', () => openForm());
  cancelBtn.addEventListener('click', closeForm);

  // Leerer Plattform-Tab: „Hinzufügen“ führt zum Formular in der Übersicht
  root.querySelectorAll<HTMLButtonElement>('[data-tab-add]').forEach((btn) => btn.addEventListener('click', () => {
    byId('tab-alerts')?.click();
    openForm(btn.dataset.tabAdd);
    form!.scrollIntoView({ block: 'nearest' });
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-goto-overview]').forEach((btn) => btn.addEventListener('click', () => {
    byId('tab-alerts')?.click();
  }));

  confirmBtn.addEventListener('click', async () => {
    const channelId = channelSelect.value;
    const channelName = channelSelect.selectedOptions[0]?.dataset.channelName;
    const message = messageInput.value.trim();
    const platform = platformSelect.value;

    if (!usernameInput.value.trim()) {
      toastError(i18n.alertUsernameRequired);
      return;
    }
    // Neue Videos (nur YouTube): eigener Aufruf nach dem Anlegen — ohne Einstellungen nicht nötig (ohne Eintrag ist alles aus)
    const uploadsPayload = platform === 'youtube' ? uploads?.read() : undefined;
    const withUploads = uploadsPayload && Object.values(uploadsPayload).some(Boolean);
    if (!messagesFit(i18n, message, uploadsPayload?.message)) return;

    confirmBtn.disabled = true;
    const warnings = new Set<string>();
    const warn = (text: string | null | undefined) => { if (text) warnings.add(text); };
    try {
      const result = await api.callModuleAction<{ monitored_channel_id: number; subscription_id?: number; streamer_name: string; warning?: string | null }>('stream_alerts', 'add', {
        platform, username: usernameInput.value.trim(), channel_id: channelId, message: message || null,
      });

      // Zeile in der Übersicht und im Tab der Plattform
      const id = String(result.monitored_channel_id);
      [list.querySelector(`[data-platform-group="${platform}"]`), document.querySelector(`[data-tab-group="${platform}"]`)].forEach((group) => {
        if (!group) return;
        const row = cloneTemplate('sub-row-template');
        row.dataset.subRow = id;
        row.dataset.subscriptionId = result.subscription_id ? String(result.subscription_id) : '';
        row.dataset.platform = platform;
        row.dataset.channelId = channelId;
        row.dataset.message = message;
        row.querySelector('[data-field="name"]')!.textContent = result.streamer_name;
        row.querySelector('[data-field="target"]')!.textContent = targetText(channelName, message);
        group.appendChild(row);
      });
      list.querySelector<HTMLElement>(`[data-platform-section="${platform}"]`)!.style.display = '';
      // Ältere Bot-Versionen liefern keine Abo-ID — dann ist der Kanal erst nach dem Neuladen verknüpfbar
      if (result.subscription_id) {
        addLinkOption(String(result.subscription_id), platform, result.streamer_name, channelLabel(channelName, i18n.channelDeleted));
      }
      refreshSubscriptions(config);
      if (platform === 'twitch') void refreshSchedule(api, config);
      warn(result.warning);
      try {
        if (withUploads) warn(await saveUploads(api, i18n, id, uploadsPayload));
      } catch (err) {
        // Der Kanal ist angelegt — die neuen Videos lassen sich im YouTube-Tab nochmal speichern
        closeForm();
        warnings.forEach((text) => toastWarning(text));
        toastError(errorMessage(err));
        return;
      }
      closeForm();
      toastSaved();
      warnings.forEach((text) => toastWarning(text));
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      confirmBtn.disabled = false;
    }
  });

  // Ein Klick-Handler für alle Zeilen (Übersicht und Plattform-Tabs) — auch für neu angelegte
  root.addEventListener('click', async (event) => {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>('[data-sub-row]');
    if (!row) return;
    const id = row.dataset.subRow!;
    const platform = row.dataset.platform!;

    if (target.closest('[data-edit-sub]')) {
      // Bearbeitet wird im Tab der Plattform — aus der Übersicht dorthin wechseln
      const tabRow = document.querySelector<HTMLElement>(`[data-tab-group="${platform}"] [data-sub-row="${id}"]`);
      if (!tabRow || !editors[platform]) return;
      if (!row.closest('[data-tab-group]')) byId(`tab-${platform}`)?.click();
      editors[platform].open(tabRow);
      return;
    }
    if (target.closest('[data-remove-sub]')) {
      if (!confirm(i18n.confirmRemoveSub)) return;
      try {
        await api.callModuleAction('stream_alerts', 'remove', { monitored_channel_id: id });
        if (editors[platform]?.editing() === id) editors[platform].close();
        const section = list.querySelector<HTMLElement>(`[data-platform-section="${platform}"]`);
        rowsOf(id).forEach((r) => r.remove());
        if (section && !section.querySelector('[data-sub-row]')) section.style.display = 'none';
        if (row.dataset.subscriptionId) forgetSubscription(row.dataset.subscriptionId);
        refreshSubscriptions(config);
        if (platform === 'twitch') void refreshSchedule(api, config);
      } catch (err) {
        toastError(errorMessage(err));
      }
    }
  });
}

function setupLinks(api: DashboardApi, i18n: I18n) {
  const addLinkBtn = byId<HTMLButtonElement>('add-link-btn');
  const linkForm = byId('link-form');
  const subASelect = byId<HTMLSelectElement>('link-sub-a');
  const subBSelect = byId<HTMLSelectElement>('link-sub-b');
  const confirmLinkBtn = byId<HTMLButtonElement>('confirm-link-btn');
  const cancelLinkBtn = byId<HTMLButtonElement>('cancel-link-btn');
  const linksList = byId('links-list');
  if (!addLinkBtn || !linkForm || !subASelect || !subBSelect || !confirmLinkBtn || !cancelLinkBtn || !linksList) return;

  const markFormSaved = watchForm(linkForm);
  addLinkBtn.addEventListener('click', () => {
    if (linkForm.classList.contains('hidden')) markFormSaved();   // Auswahl vom letzten Mal zählt nicht
    linkForm.classList.remove('hidden');
  });
  cancelLinkBtn.addEventListener('click', () => linkForm.classList.add('hidden'));

  function fillSide(row: HTMLElement, side: 'a' | 'b', option: HTMLOptionElement) {
    const el = row.querySelector(`[data-side="${side}"]`)!;
    // Nur hidden oder inline-flex — beide zugleich gesetzt, gewinnt inline-flex und alle Icons wären sichtbar
    el.querySelectorAll<HTMLElement>('[data-platform-icon]').forEach((icon) => {
      const match = icon.dataset.platformIcon === option.dataset.platform;
      icon.classList.toggle('hidden', !match);
      icon.classList.toggle('inline-flex', match);
    });
    el.querySelector('[data-field="name"]')!.textContent = option.dataset.name ?? '';
    el.querySelector('[data-field="target"]')!.textContent = option.dataset.channel ? `→ ${option.dataset.channel}` : '';
  }

  confirmLinkBtn.addEventListener('click', async () => {
    const subA = subASelect.value;
    const subB = subBSelect.value;
    if (!subA || !subB) { toastError(i18n.alertBothChannels); return; }
    if (subA === subB) { toastError(i18n.alertDifferentChannels); return; }

    confirmLinkBtn.disabled = true;
    try {
      const result = await api.callModuleAction<{ id: number }>('stream_alerts', 'create-link', {
        subscription_a_id: subA,
        subscription_b_id: subB,
      });

      const row = cloneTemplate('link-row-template');
      row.dataset.linkRow = String(result.id);
      row.dataset.subscriptionIds = `${subA},${subB}`;
      fillSide(row, 'a', subASelect.selectedOptions[0]);
      fillSide(row, 'b', subBSelect.selectedOptions[0]);
      linksList.appendChild(row);
      refreshLinks();

      linkForm.classList.add('hidden');
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      confirmLinkBtn.disabled = false;
    }
  });

  linksList.addEventListener('click', async (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-link-row]');
    if (!row || !(event.target as HTMLElement).closest('[data-remove-link]')) return;
    if (!confirm(i18n.confirmRemoveLink)) return;
    try {
      await api.callModuleAction('stream_alerts', 'delete-link', { link_id: row.dataset.linkRow });
      row.remove();
      refreshLinks();
    } catch (err) {
      toastError(errorMessage(err));
    }
  });
}

function setupStreamAlertsPage() {
  // Auf anderen Seiten gibt es das Element nicht — dann ist nichts zu tun
  const root = byId('stream-alerts-page');
  if (!root || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  // Konfiguration bei jedem Aufruf neu lesen: nach einem Serverwechsel gilt die neue guildId
  const config = readPageConfig<StreamAlertsConfig>(root);
  const { i18n } = config;
  const api = createDashboardApi(config.guildId, i18n);
  scheduleEntries = new Map(config.scheduleEntries.map((e) => [String(e.monitored_channel_id), e]));
  onScheduleRendered = null;

  setupTabs(root);
  setupPingRoles(root, api, i18n);
  setupSubscriptions(api, config, setupEditors(api, config));
  setupLinks(api, i18n);
  setupSchedule(api, config);
  setupScheduleCustom(api, config);
  setupMarkdownToolbars();
  setupEmojiPickers();
  setupCharCounts();
}

document.addEventListener('astro:page-load', setupStreamAlertsPage);
