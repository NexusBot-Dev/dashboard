// Ticket-Formulare: Editor (Tab „Formulare“) und Formular-Auswahl je Kategorie (Tab „Kategorien“).
// Geprüft wird endgültig im Bot (systems/ticket_forms.py) — Fehler kommen mit der Nummer des Felds zurück.
// Alles, was Nutzer eingeben, landet nur über textContent/value im DOM; die Hinweistexte in der Vorschau
// gehen durch renderDiscordMarkdown, das HTML vorher escaped.
import { renderDiscordMarkdown } from '../lib/discordMarkdown';
import { byId, type DashboardApi } from './dashboard-api';
import { setupMarkdownToolbars } from './markdown-toolbar';
import { watchForm } from './unsaved-changes';
import { reloadWithToast, toastError, toastSaved } from './toast';

export interface FormsI18n {
  editorAddTitle: string;
  editorEditTitle: string;
  fieldsLabelTemplate: string;   // {count}, {max}
  fieldNumberTemplate: string;   // {n}
  typeLabel: string;
  questionLabel: string;
  helpLabel: string;
  infoTextLabel: string;
  placeholderLabel: string;
  required: string;
  checkboxNote: string;
  minLength: string;
  maxLength: string;
  maxValues: string;
  maxFiles: string;
  optionsLabelTemplate: string;  // {min}, {max}
  optionPlaceholder: string;
  optionDescriptionPlaceholder: string;
  addOption: string;
  moveUp: string;
  moveDown: string;
  removeField: string;
  removeOption: string;
  filesNote: string;
  fileTypesLabel: string;
  fileTypesHintTemplate: string;   // {max}
  fileGroups: Record<string, string>;
  fileExtensionsLabel: string;
  fileExtensionsPlaceholder: string;
  filesTotalNoteTemplate: string;  // {max}
  previewAllowedTemplate: string;  // {types}
  previewSubmit: string;
  previewCancel: string;
  previewUpload: string;
  previewPickOption: string;
  previewPickUser: string;
  previewPickRole: string;
  previewPickChannel: string;
  confirmDelete: string;
  alertNameTitleRequired: string;
  types: Record<string, string>;
}

export interface FormLimits {
  fields: number;
  label: number;
  description: number;
  text: number;
  placeholder: number;
  option_label: number;
  option_description: number;
  answer_length: number;
  option_count: Record<string, [number, number]>;
  max_values: Record<string, number>;
  files_total?: number;            // ältere Bots ohne Dateityp-Filter liefern diese drei nicht
  file_types?: number;
  file_type_groups?: string[];
}

type Option = { label: string; description: string | null };
interface Field {
  type: string;
  label: string;
  description: string | null;
  placeholder: string | null;
  required: boolean;
  min_length: number | null;
  max_length: number | null;
  max_values: number | null;
  options: Option[] | null;
  file_types: string[] | null;     // Gruppen (image, video, audio) und Endungen (.pdf); null: alle
}
interface FormData { id?: number; name: string; title: string; fields: Field[] }

// Wie im Bot — falls list-forms (noch) keine Grenzen liefert
const DEFAULT_LIMITS: FormLimits = {
  fields: 5, label: 45, description: 100, text: 1000, placeholder: 100, option_label: 100,
  option_description: 100, answer_length: 1024,
  option_count: { select: [1, 25], radio: [2, 10], checkboxes: [1, 10] },
  max_values: { select: 25, checkboxes: 10, user: 25, role: 25, channel: 25, file: 10 },
  files_total: 10, file_types: 10, file_type_groups: ['image', 'video', 'audio'],
};

const TEXT_TYPES = ['short', 'paragraph'];
const OPTION_TYPES = ['select', 'radio', 'checkboxes'];
const PLACEHOLDER_TYPES = ['short', 'paragraph', 'select', 'user', 'role', 'channel'];
const DEFAULT_MAX_LENGTH: Record<string, number> = { short: 100, paragraph: 1000 };

const INPUT = 'w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 text-white text-sm focus:outline-none focus:ring-2 focus:ring-primary-500';
const LABEL = 'block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5';
const SMALL_BTN = 'px-2 py-1 rounded text-xs font-medium text-slate-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed';

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
const fill = (template: string, vars: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? String(vars[key]) : m));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let nextUid = 0;
const uid = (prefix: string) => `${prefix}-${++nextUid}`;

function newField(type = 'short'): Field {
  const field: Field = {
    type, label: '', description: null, placeholder: null, required: true,
    min_length: null, max_length: null, max_values: null, options: null, file_types: null,
  };
  return withType(field, type);
}

/** Typ wechseln: Frage und Hilfetext bleiben, typabhängige Angaben passen sich an */
function withType(field: Field, type: string): Field {
  const next: Field = { ...field, type };
  if (!TEXT_TYPES.includes(type)) { next.min_length = null; next.max_length = null; }
  if (!PLACEHOLDER_TYPES.includes(type)) next.placeholder = null;
  if (OPTION_TYPES.includes(type)) {
    next.options = field.options && field.options.length >= 2 ? field.options : [{ label: '', description: null }, { label: '', description: null }];
  } else {
    next.options = null;
  }
  next.max_values = type in DEFAULT_LIMITS.max_values ? (field.max_values ?? 1) : null;
  next.file_types = type === 'file' ? (field.file_types ?? null) : null;
  if (type === 'checkbox') next.required = false;
  if (type === 'text') { next.label = ''; next.required = false; }
  return next;
}

/** Was an den Bot geht: leere Texte als null, nur die Angaben, die zum Typ passen */
function toPayload(field: Field): Record<string, unknown> {
  const text = (v: string | null) => (v && v.trim() ? v.trim() : null);
  if (field.type === 'text') return { type: 'text', description: text(field.description) };
  const out: Record<string, unknown> = {
    type: field.type, label: field.label.trim(), description: text(field.description), required: field.required,
  };
  if (PLACEHOLDER_TYPES.includes(field.type)) out.placeholder = text(field.placeholder);
  if (TEXT_TYPES.includes(field.type)) { out.min_length = field.min_length; out.max_length = field.max_length; }
  if (OPTION_TYPES.includes(field.type)) {
    out.options = (field.options ?? []).map((o) => ({ label: o.label.trim(), description: text(o.description) }));
  }
  if (field.max_values !== null && field.type !== 'radio') out.max_values = field.max_values;
  if (field.type === 'file') out.file_types = field.file_types && field.file_types.length ? field.file_types : null;
  return out;
}

// ─── Vorschau ────────────────────────────────────────────────────────────────
function renderPreview(target: HTMLElement, form: FormData, i18n: FormsI18n) {
  target.replaceChildren();
  target.append(el('p', 'text-base font-semibold text-white mb-4 break-words', form.title.trim() || '…'));

  form.fields.forEach((field) => {
    const block = el('div', 'mb-4');
    if (field.type === 'text') {
      const info = el('div', 'text-sm text-slate-300 break-words');
      info.innerHTML = field.description?.trim() ? renderDiscordMarkdown(field.description.trim()) : '…';
      block.append(info);
      target.append(block);
      return;
    }
    const label = el('p', 'text-xs font-semibold text-slate-200 mb-1 break-words', field.label.trim() || '…');
    if (field.required) label.append(el('span', 'text-red-400 ml-0.5', '*'));
    block.append(label);
    if (field.description?.trim()) block.append(el('p', 'text-xs text-slate-400 mb-1.5 break-words', field.description.trim()));

    const box = 'rounded bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-400';
    const options = (field.options ?? []).map((o) => o.label.trim() || '…');
    if (TEXT_TYPES.includes(field.type)) {
      block.append(el('div', `${box} ${field.type === 'paragraph' ? 'min-h-16' : ''} break-words`, field.placeholder?.trim() || ''));
    } else if (field.type === 'select') {
      block.append(el('div', box, field.placeholder?.trim() || i18n.previewPickOption));
    } else if (field.type === 'radio' || field.type === 'checkboxes') {
      const list = el('div', 'space-y-1');
      options.forEach((text) => {
        const row = el('div', 'flex items-center gap-2 text-sm text-slate-300');
        row.append(el('span', `inline-block w-3.5 h-3.5 border border-slate-500 ${field.type === 'radio' ? 'rounded-full' : 'rounded-sm'}`));
        row.append(el('span', 'break-words', text));
        list.append(row);
      });
      block.append(list);
    } else if (field.type === 'checkbox') {
      block.append(el('span', 'inline-block w-4 h-4 rounded-sm border border-slate-500'));
    } else if (field.type === 'user' || field.type === 'role' || field.type === 'channel') {
      const text = field.placeholder?.trim()
        || { user: i18n.previewPickUser, role: i18n.previewPickRole, channel: i18n.previewPickChannel }[field.type];
      block.append(el('div', box, text));
    } else if (field.type === 'file') {
      block.append(el('div', 'rounded border border-dashed border-slate-600 px-3 py-3 text-center text-sm text-slate-400', i18n.previewUpload));
      if (field.file_types?.length) {
        const types = field.file_types.map((type) => i18n.fileGroups[type] ?? type).join(', ');
        block.append(el('p', 'text-xs text-slate-400 mt-1 break-words', fill(i18n.previewAllowedTemplate, { types })));
      }
    }
    target.append(block);
  });

  const buttons = el('div', 'flex justify-end gap-2 pt-2');
  buttons.append(el('span', 'px-3 py-1.5 rounded text-sm text-slate-300', i18n.previewCancel));
  buttons.append(el('span', 'px-3 py-1.5 rounded text-sm font-semibold bg-primary-600 text-white', i18n.previewSubmit));
  target.append(buttons);
}

// ─── Editor ──────────────────────────────────────────────────────────────────
export function setupFormEditor(api: DashboardApi, i18n: FormsI18n, fieldTypes: string[], limitsIn: FormLimits | null) {
  const addBtn = byId<HTMLButtonElement>('add-form-btn');
  const editor = byId('form-editor');
  if (!addBtn || !editor || addBtn.dataset.bound === 'true') return;
  addBtn.dataset.bound = 'true';

  const limits = limitsIn ?? DEFAULT_LIMITS;
  const editorTitle = byId('form-editor-title')!;
  const nameInput = byId<HTMLInputElement>('form-name-input')!;
  const titleInput = byId<HTMLInputElement>('form-title-input')!;
  const fieldsLabel = byId('form-fields-label')!;
  const fieldsBox = byId('form-fields')!;
  const toolbarTemplate = byId<HTMLTemplateElement>('form-text-toolbar')!;
  const addFieldBtn = byId<HTMLButtonElement>('add-field-btn')!;
  const preview = byId('form-preview')!;
  const saveBtn = byId<HTMLButtonElement>('save-form-btn')!;
  const cancelBtn = byId<HTMLButtonElement>('cancel-form-btn')!;
  const list = byId('forms-list');

  let form: FormData = { name: '', title: '', fields: [] };

  const updatePreview = () => renderPreview(preview, form, i18n);

  function input(value: string, maxLength: number, onInput: (v: string) => void, placeholder = '') {
    const node = el('input', INPUT);
    node.type = 'text';
    node.value = value;
    node.maxLength = maxLength;
    if (placeholder) node.placeholder = placeholder;
    node.addEventListener('input', () => { onInput(node.value); updatePreview(); });
    return node;
  }

  function numberInput(value: number | null, min: number, max: number, onInput: (v: number | null) => void) {
    const node = el('input', INPUT);
    node.type = 'number';
    node.min = String(min);
    node.max = String(max);
    node.value = value === null ? '' : String(value);
    node.addEventListener('input', () => {
      const n = node.value === '' ? null : Math.trunc(Number(node.value));
      onInput(n === null || Number.isNaN(n) ? null : n);
      updatePreview();
    });
    return node;
  }

  function labelled(text: string, control: HTMLElement) {
    const wrap = el('div');
    const id = uid('form-field-input');
    control.id = id;
    const label = el('label', LABEL, text);
    label.htmlFor = id;
    wrap.append(label, control);
    return wrap;
  }

  function renderOptions(field: Field, index: number) {
    const [min, max] = limits.option_count[field.type] ?? [1, 25];
    const wrap = el('div');
    wrap.append(el('p', LABEL, fill(i18n.optionsLabelTemplate, { min, max })));
    const rows = el('div', 'space-y-2');
    (field.options ?? []).forEach((option, o) => {
      const row = el('div', 'flex gap-2 items-start');
      const labelInput = input(option.label, limits.option_label, (v) => { option.label = v; }, i18n.optionPlaceholder);
      labelInput.setAttribute('aria-label', `${fill(i18n.fieldNumberTemplate, { n: index + 1 })} – ${i18n.optionPlaceholder} ${o + 1}`);
      labelInput.dataset.optionLabel = String(o);
      const descInput = input(option.description ?? '', limits.option_description, (v) => { option.description = v; }, i18n.optionDescriptionPlaceholder);
      descInput.setAttribute('aria-label', `${i18n.optionDescriptionPlaceholder} ${o + 1}`);
      const remove = el('button', SMALL_BTN, '✕');
      remove.type = 'button';
      remove.title = i18n.removeOption;
      remove.setAttribute('aria-label', i18n.removeOption);
      remove.disabled = (field.options ?? []).length <= min;
      remove.addEventListener('click', () => { field.options!.splice(o, 1); renderFields(); });
      row.append(labelInput, descInput, remove);
      rows.append(row);
    });
    wrap.append(rows);
    const add = el('button', `${SMALL_BTN} mt-2`, i18n.addOption);
    add.type = 'button';
    add.dataset.addOption = String(index);
    add.disabled = (field.options ?? []).length >= max;
    add.addEventListener('click', () => { field.options!.push({ label: '', description: null }); renderFields(); });
    wrap.append(add);
    return wrap;
  }

  /** Erlaubte Dateitypen: Häkchen für Discords Gruppen, dazu eigene Endungen (Komma oder Leerzeichen getrennt).
   *  Bereinigt und begrenzt wird im Bot; hier nur so übernommen, wie es eingegeben wurde. */
  function renderFileTypes(field: Field, index: number) {
    const groups = limits.file_type_groups ?? DEFAULT_LIMITS.file_type_groups!;
    const chosen = () => field.file_types ?? [];
    const extensions = () => chosen().filter((type) => !groups.includes(type));
    const update = (nextGroups: string[], nextExtensions: string[]) => {
      const all = [...nextGroups, ...nextExtensions];
      field.file_types = all.length ? all : null;
      updatePreview();
    };

    const wrap = el('div', 'space-y-2');
    wrap.append(el('p', LABEL, i18n.fileTypesLabel));
    const boxes = el('div', 'flex flex-wrap gap-4');
    for (const group of groups) {
      const label = el('label', 'flex items-center gap-2 text-sm text-slate-300 cursor-pointer');
      const box = el('input', 'accent-primary-600');
      box.type = 'checkbox';
      box.checked = chosen().includes(group);
      box.dataset.fileGroup = `${index}:${group}`;
      box.addEventListener('change', () => {
        const current = groups.filter((g) => (g === group ? box.checked : chosen().includes(g)));
        update(current, extensions());
      });
      label.append(box, document.createTextNode(i18n.fileGroups[group] ?? group));
      boxes.append(label);
    }
    wrap.append(boxes);

    const extInput = input(extensions().join(', '), 200, (value) => {
      const parts = value.split(/[\s,;]+/).filter(Boolean);
      update(groups.filter((g) => chosen().includes(g)), parts);
    }, i18n.fileExtensionsPlaceholder);
    extInput.dataset.fileExtensions = String(index);
    wrap.append(labelled(i18n.fileExtensionsLabel, extInput));
    wrap.append(el('p', 'text-xs text-slate-400', fill(i18n.fileTypesHintTemplate, { max: limits.file_types ?? 10 })));
    return wrap;
  }

  function renderField(field: Field, index: number) {
    const card = el('div', 'rounded-lg border border-slate-800 p-3 space-y-3');
    card.dataset.formField = String(index);

    const head = el('div', 'flex items-center gap-2');
    head.append(el('span', 'text-xs font-semibold text-slate-300 flex-shrink-0', fill(i18n.fieldNumberTemplate, { n: index + 1 })));
    const typeSelect = el('select', `${INPUT} max-w-[14rem]`);
    typeSelect.setAttribute('aria-label', i18n.typeLabel);
    typeSelect.dataset.fieldType = String(index);
    fieldTypes.forEach((type) => {
      const option = el('option', '', i18n.types[type] ?? type);
      option.value = type;
      option.selected = type === field.type;
      typeSelect.append(option);
    });
    typeSelect.addEventListener('change', () => { form.fields[index] = withType(field, typeSelect.value); renderFields(); });
    head.append(typeSelect, el('span', 'flex-1'));

    const button = (text: string, title: string, disabled: boolean, onClick: () => void) => {
      const b = el('button', SMALL_BTN, text);
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.disabled = disabled;
      b.addEventListener('click', onClick);
      return b;
    };
    const move = (to: number) => () => {
      const [moved] = form.fields.splice(index, 1);
      form.fields.splice(to, 0, moved);
      renderFields();
    };
    head.append(
      button('↑', i18n.moveUp, index === 0, move(index - 1)),
      button('↓', i18n.moveDown, index === form.fields.length - 1, move(index + 1)),
      button('✕', i18n.removeField, false, () => { form.fields.splice(index, 1); renderFields(); }),
    );
    card.append(head);

    if (field.type === 'text') {
      const area = el('textarea', `${INPUT} resize-y`);
      area.rows = 3;
      area.maxLength = limits.text;
      area.value = field.description ?? '';
      area.addEventListener('input', () => { field.description = area.value; updatePreview(); });
      const block = labelled(i18n.infoTextLabel, area);
      const toolbar = toolbarTemplate.content.cloneNode(true) as DocumentFragment;
      toolbar.querySelector<HTMLElement>('[data-md-toolbar]')!.dataset.mdToolbar = area.id;
      toolbar.querySelector<HTMLElement>('[data-emoji-picker]')!.dataset.emojiPicker = area.id;
      area.before(toolbar);
      card.append(block);
      return card;
    }

    const texts = el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
    texts.append(labelled(i18n.questionLabel, input(field.label, limits.label, (v) => { field.label = v; })));
    texts.append(labelled(i18n.helpLabel, input(field.description ?? '', limits.description, (v) => { field.description = v; })));
    card.append(texts);

    if (PLACEHOLDER_TYPES.includes(field.type)) {
      card.append(labelled(i18n.placeholderLabel, input(field.placeholder ?? '', limits.placeholder, (v) => { field.placeholder = v; })));
    }

    if (TEXT_TYPES.includes(field.type)) {
      const lengths = el('div', 'grid grid-cols-2 gap-3');
      lengths.append(labelled(i18n.minLength, numberInput(field.min_length, 0, limits.answer_length, (v) => { field.min_length = v; })));
      lengths.append(labelled(i18n.maxLength, numberInput(field.max_length ?? DEFAULT_MAX_LENGTH[field.type], 1, limits.answer_length, (v) => { field.max_length = v; })));
      card.append(lengths);
    }

    if (OPTION_TYPES.includes(field.type)) card.append(renderOptions(field, index));

    if (field.type in limits.max_values && field.type !== 'radio') {
      const high = OPTION_TYPES.includes(field.type)
        ? Math.min(limits.max_values[field.type], (field.options ?? []).length || 1)
        : limits.max_values[field.type];
      const control = numberInput(field.max_values ?? 1, 1, high, (v) => { field.max_values = v; });
      const wrap = el('div', 'max-w-[12rem]');
      wrap.append(labelled(field.type === 'file' ? i18n.maxFiles : i18n.maxValues, control));
      card.append(wrap);
    }

    if (field.type === 'checkbox') {
      card.append(el('p', 'text-xs text-slate-400', i18n.checkboxNote));
    } else {
      const label = el('label', 'flex items-center gap-2 text-sm text-slate-300 cursor-pointer');
      const box = el('input', 'accent-primary-600');
      box.type = 'checkbox';
      box.checked = field.required;
      box.dataset.fieldRequired = String(index);
      box.addEventListener('change', () => { field.required = box.checked; updatePreview(); });
      label.append(box, document.createTextNode(i18n.required));
      card.append(label);
    }
    if (field.type === 'file') {
      card.append(renderFileTypes(field, index));
      card.append(el('p', 'text-xs text-slate-400', `${i18n.filesNote} ${fill(i18n.filesTotalNoteTemplate, { max: limits.files_total ?? 10 })}`));
    }
    return card;
  }

  function renderFields() {
    fieldsBox.replaceChildren(...form.fields.map(renderField));
    setupMarkdownToolbars();   // Leisten über neu gebauten Textblöcken
    fieldsLabel.textContent = fill(i18n.fieldsLabelTemplate, { count: form.fields.length, max: limits.fields });
    addFieldBtn.disabled = form.fields.length >= limits.fields;
    updatePreview();
  }

  const markSaved = watchForm(editor);
  function open(data: FormData | null) {
    form = data
      ? { ...data, fields: data.fields.map((f) => ({
        ...f,
        options: f.options ? f.options.map((o) => ({ ...o })) : null,
        file_types: f.file_types ? [...f.file_types] : null,   // ältere Bots: Feld fehlt
      })) }
      : { name: '', title: '', fields: [newField()] };
    editorTitle.textContent = data ? i18n.editorEditTitle : i18n.editorAddTitle;
    nameInput.value = form.name;
    titleInput.value = form.title;
    renderFields();
    editor!.classList.remove('hidden');
    markSaved();
    nameInput.focus();
  }

  nameInput.addEventListener('input', () => { form.name = nameInput.value; });
  titleInput.addEventListener('input', () => { form.title = titleInput.value; updatePreview(); });
  addFieldBtn.addEventListener('click', () => { form.fields.push(newField()); renderFields(); });
  addBtn.addEventListener('click', () => open(null));
  cancelBtn.addEventListener('click', () => editor!.classList.add('hidden'));

  list?.querySelectorAll<HTMLButtonElement>('[data-edit-form]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        open(await api.callModuleAction<FormData>('tickets', 'get-form', { form_id: Number(btn.dataset.editForm) }));
      } catch (err) {
        toastError(errorMessage(err));
      } finally {
        btn.disabled = false;
      }
    });
  });

  list?.querySelectorAll<HTMLButtonElement>('[data-remove-form]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(i18n.confirmDelete)) return;
      btn.disabled = true;
      try {
        await api.callModuleAction('tickets', 'delete-form', { form_id: Number(btn.dataset.removeForm) });
        location.reload();
      } catch (err) {
        toastError(errorMessage(err));
        btn.disabled = false;
      }
    });
  });

  saveBtn.addEventListener('click', async () => {
    if (!form.name.trim() || !form.title.trim()) { toastError(i18n.alertNameTitleRequired); return; }
    const body: Record<string, unknown> = { name: form.name.trim(), title: form.title.trim(), fields: form.fields.map(toPayload) };
    if (form.id !== undefined) body.form_id = form.id;
    saveBtn.disabled = true;
    try {
      await api.callModuleAction('tickets', 'save-form', body);
      markSaved();
      reloadWithToast('saved');
    } catch (err) {
      toastError(errorMessage(err));
      saveBtn.disabled = false;
    }
  });
}

// ─── Formular je Kategorie (Tab „Kategorien“) ────────────────────────────────
export function setupCategoryForms(api: DashboardApi) {
  document.querySelectorAll<HTMLSelectElement>('[data-category-form]').forEach((select) => {
    if (select.dataset.bound === 'true') return;
    select.dataset.bound = 'true';
    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        await api.callModuleAction('tickets', 'set-category-form', {
          category_id: Number(select.dataset.categoryForm),
          form_id: select.value ? Number(select.value) : null,
        });
        select.dataset.initial = select.value;
        toastSaved();   // Auswahl speichert sofort, ohne Knopf
      } catch (err) {
        toastError(errorMessage(err));
        select.value = select.dataset.initial ?? '';
      } finally {
        select.disabled = false;
      }
    });
  });
}
