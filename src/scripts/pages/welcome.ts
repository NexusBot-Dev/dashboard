// Browser-Logik der Seite Welcome & Boosts (/server/<id>/welcome/).
// Gebündeltes Modul: läuft einmal pro Seitenladen; bei Navigation über den ClientRouter
// sorgt astro:page-load dafür, dass die neue Seite neu verdrahtet wird.
import { byId, createDashboardApi, readPageConfig, type ApiMessages, type DashboardApi } from '../dashboard-api';
import { watchUnsaved } from '../unsaved-changes';
import { setupChannelSettings } from '../channel-setting';
import { setupChipPicker } from '../chip-picker';
import { setupGreetingStyles } from '../greeting-style';
import { setupMarkdownToolbars } from '../markdown-toolbar';
import { setupMessageEditors } from '../message-editor';
import { isSwitchOn, setSwitch } from '../switch';
import { setupTabs } from '../tabs';
import { toastError, toastSaved } from '../toast';

interface WelcomeConfig {
  guildId: string;
  i18n: ApiMessages & { save: string; saving: string; remove: string; autoRolesCountTemplate: string; autoRolesPlaceholder: string };
  autoRoles: { members: string[]; bots: string[]; limit: number; roles: { id: string; name: string }[] };
  autoRolesReady: boolean;   // Bot online und Auto-Rollen geladen
}

type I18n = WelcomeConfig['i18n'];
const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

// ─── Goodbye: Schalter + Channel, gemeinsam gespeichert ──────────────────────
function setupGoodbye(api: DashboardApi, i18n: I18n) {
  const toggle = byId<HTMLButtonElement>('goodbye-toggle');
  const channelSelect = byId<HTMLSelectElement>('goodbye-channel-select');
  const saveBtn = byId<HTMLButtonElement>('save-goodbye-btn');
  if (!toggle || !channelSelect || !saveBtn || saveBtn.dataset.bound === 'true') return;
  saveBtn.dataset.bound = 'true';

  const isDirty = () =>
    String(isSwitchOn(toggle)) !== toggle.dataset.initial || channelSelect.value !== channelSelect.dataset.initial;
  const refresh = () => { saveBtn.disabled = !isDirty(); };

  toggle.addEventListener('click', () => {
    setSwitch(toggle, !isSwitchOn(toggle));
    refresh();
  });
  channelSelect.addEventListener('change', refresh);
  watchUnsaved(channelSelect.closest<HTMLElement>('section')!, isDirty);

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      await api.saveSettings({ goodbye_enabled: isSwitchOn(toggle), goodbye_channel_id: channelSelect.value });
      toggle.dataset.initial = String(isSwitchOn(toggle));
      channelSelect.dataset.initial = channelSelect.value;
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      saveBtn.textContent = i18n.save;
      refresh();
    }
  });
}

// ─── Hinweis „Es fehlt noch ein Channel“ (src/components/NoChannelNote.astro) ────
/** Nachziehen, wenn ein Modul umgeschaltet oder ein Channel gespeichert wurde — gleiche Regeln wie beim Rendern der Seite */
function refreshNoChannelNotes() {
  const saved = (id: string) => byId<HTMLSelectElement>(id)?.dataset.initial ?? '';
  const channelIds = new Set(Array.from(byId<HTMLSelectElement>('welcome-channel-select')?.options ?? [], (o) => o.value).filter(Boolean));
  const channels: Record<string, string> = {
    welcome: saved('welcome-channel-select'),
    boosts: saved('boost-channel-select') || saved('welcome-channel-select'),
  };
  document.querySelectorAll<HTMLElement>('[data-no-channel-note]').forEach((note) => {
    const module = note.dataset.noChannelNote!;
    const toggle = document.querySelector(`[data-module-switch="${module}"]`);
    note.classList.toggle('hidden', !toggle || !isSwitchOn(toggle) || channelIds.has(channels[module]));
  });
}

// ─── Auto-Rollen: je eine Chip-Liste für Mitglieder und Bots ─────────────────
function setupAutoRoles(api: DashboardApi, config: WelcomeConfig) {
  const { i18n, autoRoles } = config;
  for (const target of ['members', 'bots'] as const) {
    const prefix = `auto-roles-${target}`;
    setupChipPicker(api, {
      elements: { select: `${prefix}-select`, add: `${prefix}-add`, list: `${prefix}-list`, empty: `${prefix}-empty`, count: `${prefix}-count` },
      items: autoRoles.roles.map((role) => ({ id: role.id, chip: `@${role.name}`, option: role.name })),
      ids: autoRoles[target],
      limit: autoRoles.limit,
      placeholder: i18n.autoRolesPlaceholder,
      module: 'auto_roles',
      action: 'set',
      payload: { target },
      botOnline: config.autoRolesReady,
      i18n: { remove: i18n.remove, countTemplate: i18n.autoRolesCountTemplate },
      payloadKey: 'role_ids',
      resultKey: 'role_ids',
    });
  }
}

function setupWelcomePage() {
  // Auf anderen Seiten gibt es das Element nicht — dann ist nichts zu tun
  const root = byId('welcome-page');
  if (!root) return;

  // Konfiguration bei jedem Aufruf neu lesen: nach einem Serverwechsel gilt die neue guildId
  const config = readPageConfig<WelcomeConfig>(root);
  const { guildId, i18n } = config;
  const api = createDashboardApi(guildId, i18n);

  setupTabs(root);
  setupMarkdownToolbars();
  setupMessageEditors(api);
  setupGreetingStyles(api);
  setupChannelSettings(api, i18n, refreshNoChannelNotes);
  root.querySelectorAll('[data-module-toggle-root]').forEach((toggle) => {
    toggle.addEventListener('module-on', refreshNoChannelNotes);
    toggle.addEventListener('module-off', refreshNoChannelNotes);
  });
  setupGoodbye(api, i18n);
  setupAutoRoles(api, config);
}

document.addEventListener('astro:page-load', setupWelcomePage);
