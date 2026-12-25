// Browser-Logik des Levelsystems (/server/<id>/levels/).
// Gebündeltes Modul: läuft einmal pro Seitenladen; bei Navigation über den ClientRouter
// sorgt astro:page-load dafür, dass die neue Seite neu verdrahtet wird.
import { byId, createDashboardApi, readPageConfig, type ApiMessages, type DashboardApi } from '../dashboard-api';
import { watchForm, watchUnsaved } from '../unsaved-changes';
import { isSwitchOn, setSwitch } from '../switch';
import { setupChipPicker, type PickerOptions } from '../chip-picker';
import { toastError, toastSaved } from '../toast';

interface ExcludeTarget {
  id: string;
  name: string;
  type: 'category' | 'channel';
  category: string | null;
  hidden?: boolean;   // Kanal, den der User nicht sehen darf: Name ist ein Platzhalter, nicht zum Hinzufügen
}

interface ExcludeRole {
  id: string;
  name: string;
}

interface LevelsConfig {
  guildId: string;
  botOnline: boolean;
  exclude: { ids: string[]; targets: ExcludeTarget[]; limit: number };
  excludeRoles: { ids: string[]; roles: ExcludeRole[]; limit: number };
  i18n: Omit<ApiMessages, 'unexpectedResponseTemplate'> & {
    save: string;
    saving: string;
    remove: string;
    roleFormAddTitle: string;
    roleFormEditTitleTemplate: string;  // enthält "{level}"
    levelBadgeTemplate: string;         // enthält "{level}"
    alertInvalidXp: string;
    alertMinGtMax: string;
    alertInvalidVoiceXp: string;        // nennt den Höchstwert
    alertInvalidLevel: string;
    alertNoRole: string;
    confirmRemoveRoleTemplate: string;  // enthält "{level}"
    excludeSelectPlaceholder: string;
    excludeGroupCategories: string;
    excludeGroupChannels: string;
    excludeCountTemplate: string;       // enthält "{count}" und "{limit}"
    excludeRolesSelectPlaceholder: string;
  };
}

type I18n = LevelsConfig['i18n'];
const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

function setupXpSettings(api: DashboardApi, i18n: I18n) {
  const minInput = byId<HTMLInputElement>('xp-min-input');
  const maxInput = byId<HTMLInputElement>('xp-max-input');
  const saveBtn = byId<HTMLButtonElement>('save-xp-btn');
  if (!minInput || !maxInput || !saveBtn) return;

  const isDirty = () => minInput.value !== minInput.dataset.initial || maxInput.value !== maxInput.dataset.initial;
  const refresh = () => { saveBtn.disabled = !isDirty(); };
  minInput.addEventListener('input', refresh);
  maxInput.addEventListener('input', refresh);
  // Sofort einmal prüfen: Änderungen vor dem Verdrahten (astro:page-load kommt erst nach dem Laden) lösen kein Ereignis aus
  refresh();
  watchUnsaved(saveBtn.closest<HTMLElement>('section')!, isDirty);

  saveBtn.addEventListener('click', async () => {
    // Number statt parseInt: aus „12.5“ würde sonst still 12
    const xpMin = Number(minInput.value);
    const xpMax = Number(maxInput.value);
    if (!Number.isInteger(xpMin) || !Number.isInteger(xpMax)) { toastError(i18n.alertInvalidXp); return; }
    if (xpMin < 1 || xpMin > 1000 || xpMax < 1 || xpMax > 1000) { toastError(i18n.alertInvalidXp); return; }
    if (xpMin > xpMax) { toastError(i18n.alertMinGtMax); return; }

    saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      await api.callModuleAction('leveling', 'set-xp-settings', { xp_min: xpMin, xp_max: xpMax });
      minInput.dataset.initial = minInput.value;
      maxInput.dataset.initial = maxInput.value;
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      saveBtn.textContent = i18n.save;
      refresh();
    }
  });
}

function setupVoiceXp(api: DashboardApi, i18n: I18n) {
  const toggle = byId<HTMLButtonElement>('voice-xp-toggle');
  const minInput = byId<HTMLInputElement>('voice-xp-min-input');
  const maxInput = byId<HTMLInputElement>('voice-xp-max-input');
  const saveBtn = byId<HTMLButtonElement>('save-voice-xp-btn');
  if (!toggle || !minInput || !maxInput || !saveBtn) return;

  const isDirty = () => minInput.value !== minInput.dataset.initial || maxInput.value !== maxInput.dataset.initial;
  const refresh = () => { saveBtn.disabled = !isDirty(); };
  // Wie die anderen Schalter oben an einer Karte: speichert sofort, mit den gespeicherten Werten. Geänderte bleiben offen
  toggle.addEventListener('click', async () => {
    const enabled = !isSwitchOn(toggle);
    setSwitch(toggle, enabled);
    toggle.disabled = saveBtn.disabled = true;
    try {
      await api.callModuleAction('leveling', 'set-voice-xp', {
        enabled, xp_min: Number(minInput.dataset.initial), xp_max: Number(maxInput.dataset.initial),
      });
      toastSaved();
    } catch (err) {
      setSwitch(toggle, !enabled);
      toastError(errorMessage(err));
    } finally {
      toggle.disabled = false;
      refresh();
    }
  });
  minInput.addEventListener('input', refresh);
  maxInput.addEventListener('input', refresh);
  refresh();
  watchUnsaved(saveBtn.closest<HTMLElement>('section')!, isDirty);

  saveBtn.addEventListener('click', async () => {
    const xpMin = Number(minInput.value);
    const xpMax = Number(maxInput.value);
    const limit = Number(maxInput.max);
    if (![xpMin, xpMax].every((v) => Number.isInteger(v) && v >= 1 && v <= limit)) { toastError(i18n.alertInvalidVoiceXp); return; }
    if (xpMin > xpMax) { toastError(i18n.alertMinGtMax); return; }

    toggle.disabled = saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      await api.callModuleAction('leveling', 'set-voice-xp', { enabled: isSwitchOn(toggle), xp_min: xpMin, xp_max: xpMax });
      minInput.dataset.initial = minInput.value;
      maxInput.dataset.initial = maxInput.value;
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      toggle.disabled = false;
      saveBtn.textContent = i18n.save;
      refresh();
    }
  });
}

function setupLevelUpChannel(api: DashboardApi, i18n: I18n) {
  const select = byId<HTMLSelectElement>('levelup-channel-select');
  const saveBtn = byId<HTMLButtonElement>('save-levelup-btn');
  if (!select || !saveBtn) return;

  const refresh = () => { saveBtn.disabled = select.value === select.dataset.initial; };
  select.addEventListener('change', refresh);
  // Sofort einmal prüfen: Änderungen vor dem Verdrahten (astro:page-load kommt erst nach dem Laden) lösen kein Ereignis aus
  refresh();
  watchUnsaved(select, () => select.value !== select.dataset.initial);

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      await api.callModuleAction('leveling', 'set-levelup-channel', { channel_id: select.value || null });
      select.dataset.initial = select.value;
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      saveBtn.textContent = i18n.save;
      refresh();
    }
  });
}

function setupXpExclude(api: DashboardApi, config: LevelsConfig) {
  const { i18n } = config;
  const shared: Pick<PickerOptions, 'module' | 'botOnline' | 'i18n'> = {
    module: 'leveling', botOnline: config.botOnline, i18n: { remove: i18n.remove, countTemplate: i18n.excludeCountTemplate },
  };
  setupChipPicker(api, {
    ...shared,
    elements: { select: 'xp-exclude-select', add: 'add-xp-exclude-btn', list: 'xp-excluded-list', empty: 'xp-excluded-empty', count: 'xp-exclude-count' },
    items: config.exclude.targets.map((item: ExcludeTarget) => ({
      id: item.id,
      chip: (item.type === 'category' ? '📁 ' : '#') + item.name,
      option: item.type === 'category' ? item.name : `#${item.name}${item.category ? ` · ${item.category}` : ''}`,
      group: item.type === 'category' ? i18n.excludeGroupCategories : i18n.excludeGroupChannels,
      hidden: item.hidden,
    })),
    groups: [i18n.excludeGroupCategories, i18n.excludeGroupChannels],
    ids: config.exclude.ids,
    limit: config.exclude.limit,
    placeholder: i18n.excludeSelectPlaceholder,
    action: 'set-excluded',
    payloadKey: 'channel_ids',
    resultKey: 'excluded_ids',
  });
  setupChipPicker(api, {
    ...shared,
    elements: {
      select: 'xp-exclude-role-select', add: 'add-xp-exclude-role-btn', list: 'xp-excluded-role-list',
      empty: 'xp-excluded-role-empty', count: 'xp-exclude-role-count',
    },
    items: config.excludeRoles.roles.map((role) => ({ id: role.id, chip: `@${role.name}`, option: role.name })),
    ids: config.excludeRoles.ids,
    limit: config.excludeRoles.limit,
    placeholder: i18n.excludeRolesSelectPlaceholder,
    action: 'set-excluded-roles',
    payloadKey: 'role_ids',
    resultKey: 'excluded_role_ids',
  });
}

function setupLevelRoles(api: DashboardApi, i18n: I18n) {
  const addBtn = byId<HTMLButtonElement>('add-level-role-btn');
  const form = byId('level-role-form');
  const formTitle = byId('level-role-form-title');
  const confirmBtn = byId<HTMLButtonElement>('confirm-level-role-btn');
  const cancelBtn = byId<HTMLButtonElement>('cancel-level-role-btn');
  const levelInput = byId<HTMLInputElement>('new-level-input');
  const roleSelect = byId<HTMLSelectElement>('new-role-select');
  const list = byId('level-roles-list');
  const template = byId<HTMLTemplateElement>('level-role-template');
  const emptyNote = byId('level-roles-empty');
  if (!addBtn || !form || !formTitle || !confirmBtn || !cancelBtn || !levelInput || !roleSelect || !list || !template || !emptyNote) return;

  const refreshEmptyNote = () => emptyNote.classList.toggle('hidden', list.querySelector('[data-level-role-row]') !== null);
  const markFormSaved = watchForm(form);

  function openForm(row?: HTMLElement) {
    const level = row?.dataset.levelRoleRow;
    formTitle!.textContent = level ? i18n.roleFormEditTitleTemplate.replace('{level}', level) : i18n.roleFormAddTitle;
    levelInput!.value = level ?? '';
    levelInput!.disabled = Boolean(level);
    roleSelect!.value = row?.dataset.roleId ?? '';
    form!.classList.remove('hidden');
    markFormSaved();
    levelInput!.focus();
  }

  function closeForm() {
    form!.classList.add('hidden');
    levelInput!.disabled = false;
  }

  function buildRoleRow(level: number, result: { role_id: string; role_name: string; role_color: string }) {
    const row = (template!.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    row.dataset.levelRoleRow = String(level);
    row.dataset.roleId = result.role_id;
    row.querySelector('[data-field="badge"]')!.textContent = i18n.levelBadgeTemplate.replace('{level}', String(level));
    row.querySelector<HTMLElement>('[data-field="color"]')!.style.backgroundColor = result.role_color;
    row.querySelector('[data-field="name"]')!.textContent = result.role_name;
    return row;
  }

  addBtn.addEventListener('click', () => openForm());
  cancelBtn.addEventListener('click', closeForm);

  confirmBtn.addEventListener('click', async () => {
    const level = Number(levelInput.value);
    if (!Number.isInteger(level) || level < 1 || level > 1000) { toastError(i18n.alertInvalidLevel); return; }
    if (!roleSelect.value) { toastError(i18n.alertNoRole); return; }

    confirmBtn.disabled = true;
    try {
      const result = await api.callModuleAction('leveling', 'set-role', { level, role_id: roleSelect.value });

      const newRow = buildRoleRow(level, result);
      const existing = list.querySelector(`[data-level-role-row="${level}"]`);
      if (existing) existing.replaceWith(newRow);
      else list.appendChild(newRow);

      // Nach Level sortiert halten
      Array.from(list.querySelectorAll<HTMLElement>('[data-level-role-row]'))
        .sort((a, b) => Number(a.dataset.levelRoleRow) - Number(b.dataset.levelRoleRow))
        .forEach((r) => list.appendChild(r));

      refreshEmptyNote();
      closeForm();
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      confirmBtn.disabled = false;
    }
  });

  // Ein Klick-Handler für alle Zeilen — auch für neu angelegte
  list.addEventListener('click', async (event) => {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>('[data-level-role-row]');
    if (!row) return;

    if (target.closest('[data-edit-level-role]')) {
      openForm(row);
      return;
    }
    if (target.closest('[data-remove-level-role]')) {
      const level = row.dataset.levelRoleRow!;
      if (!confirm(i18n.confirmRemoveRoleTemplate.replace('{level}', level))) return;
      try {
        await api.callModuleAction('leveling', 'remove-role', { level: Number(level) });
        row.remove();
        refreshEmptyNote();
      } catch (err) {
        toastError(errorMessage(err));
      }
    }
  });
}

function setupLevelsPage() {
  // Auf anderen Seiten gibt es das Element nicht — dann ist nichts zu tun
  const root = byId('levels-page');
  if (!root || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  // Konfiguration bei jedem Aufruf neu lesen: nach einem Serverwechsel gilt die neue guildId
  const config = readPageConfig<LevelsConfig>(root);
  // Die Seite hatte nie einen eigenen Text für unlesbare Antworten — wie bisher den Server-Fehler zeigen
  const api = createDashboardApi(config.guildId, { ...config.i18n, unexpectedResponseTemplate: config.i18n.errorServerTemplate });

  setupXpSettings(api, config.i18n);
  setupVoiceXp(api, config.i18n);
  setupLevelUpChannel(api, config.i18n);
  setupXpExclude(api, config);
  setupLevelRoles(api, config.i18n);
}

document.addEventListener('astro:page-load', setupLevelsPage);
