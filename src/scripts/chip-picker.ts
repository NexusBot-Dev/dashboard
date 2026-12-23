// Liste mit Chips + Auswahl zum Hinzufügen (z. B. Rollen ohne XP, Auto-Rollen).
// Jede Änderung schickt sofort die ganze Liste an den Bot; angezeigt wird, was er zurückgibt.
import { byId, type DashboardApi } from './dashboard-api';
import { toastError } from './toast';

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

const CHIP_CLASS = 'inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-200 border border-slate-700';
const CHIP_REMOVE_CLASS = 'w-5 h-5 inline-flex items-center justify-center rounded-full text-slate-400 hover:text-red-400 hover:bg-slate-700 disabled:opacity-40';

export interface PickerItem {
  id: string;
  chip: string;     // Text im Chip
  option: string;   // Text in der Auswahl
  group?: string;   // Überschrift der optgroup; ohne: Einträge direkt in der Auswahl
  hidden?: boolean; // nur als Chip, nicht zum Hinzufügen (Kanal, den der User nicht sehen darf)
}

export interface PickerOptions {
  elements: { select: string; add: string; list: string; empty: string; count: string };   // Element-IDs
  items: PickerItem[];
  groups?: string[];            // Reihenfolge der optgroups
  ids: string[];
  limit: number;
  placeholder: string;
  module: string;               // Bot-Modul der Aktion, z. B. leveling
  action: string;               // <module>/<action>
  payload?: Record<string, unknown>;   // weitere Felder im Request (z. B. target)
  botOnline: boolean;
  i18n: { remove: string; countTemplate: string };   // countTemplate enthält "{count}" und "{limit}"
  payloadKey: string;           // Feld im Request
  resultKey: string;            // Feld in der Antwort
}

// Liste mit Chips + Auswahl zum Hinzufügen; jede Änderung speichert sofort die ganze Liste
export function setupChipPicker(api: DashboardApi, opts: PickerOptions) {
  const select = byId<HTMLSelectElement>(opts.elements.select);
  const addBtn = byId<HTMLButtonElement>(opts.elements.add);
  const list = byId(opts.elements.list);
  const emptyNote = byId(opts.elements.empty);
  const countNote = byId(opts.elements.count);
  if (!select || !addBtn || !list || !emptyNote || !countNote || select.dataset.bound === 'true') return;
  select.dataset.bound = 'true';

  const { i18n, botOnline } = opts;
  const { items, limit } = opts;
  let ids = opts.ids;
  const itemById = new Map(items.map((item) => [item.id, item]));
  let busy = false;

  function refreshControls() {
    const full = ids.length >= limit;
    select!.disabled = !botOnline || busy || full || select!.options.length <= 1;
    addBtn!.disabled = select!.disabled || !select!.value;
    countNote!.textContent = i18n.countTemplate.replace('{count}', String(ids.length)).replace('{limit}', String(limit));
  }

  function renderChips() {
    list!.replaceChildren();
    ids.forEach((id) => {
      const item = itemById.get(id);
      if (!item) return;
      const chip = document.createElement('span');
      chip.className = CHIP_CLASS;
      const label = document.createElement('span');
      label.textContent = item.chip;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.textContent = '×';
      removeBtn.setAttribute('aria-label', `${i18n.remove}: ${label.textContent}`);
      removeBtn.disabled = !botOnline;
      removeBtn.className = CHIP_REMOVE_CLASS;
      removeBtn.addEventListener('click', () => save(ids.filter((x) => x !== id)));
      chip.append(label, removeBtn);
      list!.appendChild(chip);
    });
    emptyNote!.classList.toggle('hidden', ids.length > 0);
  }

  function renderSelect() {
    select!.replaceChildren(new Option(opts.placeholder, ''));
    const free = items.filter((item) => !ids.includes(item.id) && !item.hidden);
    if (opts.groups) {
      opts.groups.forEach((groupLabel) => {
        const inGroup = free.filter((item) => item.group === groupLabel);
        if (inGroup.length === 0) return;
        const group = document.createElement('optgroup');
        group.label = groupLabel;
        inGroup.forEach((item) => group.appendChild(new Option(item.option, item.id)));
        select!.appendChild(group);
      });
    } else {
      free.forEach((item) => select!.appendChild(new Option(item.option, item.id)));
    }
    refreshControls();
  }

  async function save(nextIds: string[]) {
    if (busy || !botOnline) return;
    busy = true;
    refreshControls();
    try {
      const result = await api.callModuleAction<Record<string, string[]>>(opts.module, opts.action, { ...opts.payload, [opts.payloadKey]: nextIds });
      ids = result[opts.resultKey];
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      busy = false;
      renderChips();
      renderSelect();
    }
  }

  select.addEventListener('change', refreshControls);
  addBtn.addEventListener('click', () => { if (select.value) save([...ids, select.value]); });

  renderChips();
  renderSelect();
}
