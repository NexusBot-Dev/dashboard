// Verhalten des Bereichs „Aussehen“ (Markup aus src/components/GreetingStyle.astro).
// Jeder Bereich trägt sein eigenes data-config; Welcome, Boost und Abschied stören sich nicht.
import type { DashboardApi } from './dashboard-api';
import { isSwitchOn, setSwitch } from './switch';
import { watchUnsaved } from './unsaved-changes';
import { imageHost, isKnownImageHost, isUserTrustedHost, trustHost, untrustHost } from '../lib/imageHosts';
import { toastError, toastSaved } from './toast';

type Kind = 'welcome' | 'boost' | 'goodbye';
interface StyleValue {
  style: 'embed' | 'text';
  title: string | null;
  image_url: string | null;
  color: string | null;
  mention_user: boolean;
  wait_for_rules: boolean;
  tier_message: boolean;
}
interface StyleConfig {
  kind: Kind;
  premium: boolean;
  serverColor: string;
  defaultTitle: string;
  previewEmbedHtml: string;
  previewTextHtml: string;
  value: StyleValue;
  i18n: { save: string; saving: string; imageGateText: string; imageGateAlways: string; imageTrustedText: string };
}

const SWITCH_FIELDS = { welcome: ['wait_for_rules', 'mention_user'], boost: ['tier_message'], goodbye: [] } as const;
type SwitchField = 'wait_for_rules' | 'mention_user' | 'tier_message';

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
const withHost = (template: string, host: string) => template.replace('{host}', host);

// Freigaben gelten für alle Bereiche der Seite (Willkommen, Boost, Abschied): die anderen neu zeichnen lassen
const TRUST_CHANGED = 'nexus:image-trust-changed';

/** Wie der Bot (systems/greeting.valid_image_url): https, Host, keine Leerzeichen */
export function isValidImageUrl(url: string): boolean {
  if (!url || url.length > 500 || /\s/.test(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname !== '';
  } catch {
    return false;
  }
}

function setupStyle(root: HTMLElement, api: DashboardApi) {
  if (root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  const config = JSON.parse(root.dataset.config ?? '{}') as StyleConfig;
  const { kind, premium, serverColor, defaultTitle, i18n } = config;
  let saved: StyleValue = { ...config.value };

  const q = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const field = <T extends HTMLElement = HTMLElement>(name: string) => q<T>(`[data-field="${name}"]`);
  const role = <T extends HTMLElement = HTMLElement>(name: string) => q<T>(`[data-role="${name}"]`);

  // Profilbild in der Vorschau: lädt es nicht (z. B. inzwischen geändert), Bild entfernen — sonst zeigt der Browser
  // ein Fehlersymbol im Kreis. Der Fehler kann schon vor diesem Skript passiert sein, daher auch den Ist-Zustand prüfen.
  const avatar = role('preview-avatar').querySelector('img');
  if (avatar) {
    const dropIfBroken = () => { if (avatar.complete && avatar.naturalWidth === 0) avatar.remove(); };
    avatar.addEventListener('error', () => avatar.remove());
    dropIfBroken();
  }

  const styleSelect = field<HTMLSelectElement>('style');
  const titleInput = field<HTMLInputElement>('title');
  const imageInput = field<HTMLInputElement>('image_url');
  const customColor = field<HTMLInputElement>('custom_color');
  const colorInput = field<HTMLInputElement>('color');
  const switches = SWITCH_FIELDS[kind].map((name) => [name, field<HTMLButtonElement>(name)] as const);
  const saveBtn = role<HTMLButtonElement>('save');
  const imageInvalid = role('image-invalid');
  const imageBroken = role('image-broken');
  if (styleSelect.disabled) return;   // Bot offline oder Aussehen nicht geladen

  const current = (): StyleValue => {
    const value: StyleValue = {
      style: styleSelect.value as StyleValue['style'],
      title: titleInput.value.trim() || null,
      image_url: imageInput.value.trim() || null,
      // Ohne Premium bleibt eine gespeicherte Farbe (aus früherer Premium-Zeit) unverändert und wird nicht gesendet
      color: premium ? (customColor.checked ? colorInput.value.toUpperCase() : null) : saved.color,
      mention_user: saved.mention_user,
      wait_for_rules: saved.wait_for_rules,
      tier_message: saved.tier_message,
    };
    for (const [name, el] of switches) value[name as SwitchField] = isSwitchOn(el);
    return value;
  };
  const isDirty = () => JSON.stringify(current()) !== JSON.stringify(saved);
  const imageOk = () => !current().image_url || isValidImageUrl(current().image_url!);

  // ── Vorschau ──────────────────────────────────────────────────────────────
  const preview = {
    mention: role('preview-mention'),
    plainTitle: role('preview-plain-title'),
    plainText: role('preview-plain-text'),
    embed: role('preview-embed'),
    title: role('preview-title'),
    text: role('preview-text'),
    embedImage: role<HTMLImageElement>('preview-embed-image'),
    imageEmbed: role('preview-image-embed'),
    plainImage: role<HTMLImageElement>('preview-plain-image'),
  };
  preview.text.innerHTML = config.previewEmbedHtml;
  preview.plainText.innerHTML = config.previewTextHtml;

  let shownImage: string | null = null;
  const allowedOnce = new Set<string>();   // „Vorschau laden“ ohne Haken: nur diese URL, bis zum Neuladen

  // Sofort laden (bekannter Hoster, einmal freigegeben), laden mit Hinweis (Domain auf diesem Gerät freigegeben)
  // oder gar nicht laden, bis der Admin es will — sonst sähe der fremde Server seine IP-Adresse
  const imageMode = (url: string): 'load' | 'trusted' | 'gate' => {
    const host = imageHost(url);
    if (host && isKnownImageHost(host)) return 'load';
    if (host && isUserTrustedHost(host)) return 'trusted';
    return allowedOnce.has(url) ? 'load' : 'gate';
  };
  const gate = {
    box: role('image-gate'),
    text: role('image-gate-text'),
    load: role<HTMLButtonElement>('image-gate-load'),
    always: role<HTMLInputElement>('image-gate-always'),
    alwaysLabel: role('image-gate-always-label'),
    trusted: role('image-trusted'),
    trustedText: role('image-trusted-text'),
    remove: role<HTMLButtonElement>('image-trusted-remove'),
  };
  for (const img of [preview.embedImage, preview.plainImage]) {
    img.addEventListener('error', () => { if (img.getAttribute('src')) imageBroken.classList.remove('hidden'); });
    img.addEventListener('load', () => imageBroken.classList.add('hidden'));
  }

  const renderPreview = () => {
    const value = current();
    const text = value.style === 'text';
    const color = premium && value.color ? value.color : serverColor;   // ohne Premium nimmt der Bot die Serverfarbe
    const candidate = value.image_url && isValidImageUrl(value.image_url) ? value.image_url : null;
    const mode = candidate ? imageMode(candidate) : 'load';
    const image = mode === 'gate' ? null : candidate;
    const host = candidate ? imageHost(candidate) ?? '' : '';

    const gated = candidate !== null && mode === 'gate';
    if (gated && gate.box.classList.contains('hidden')) gate.always.checked = false;
    gate.box.classList.toggle('hidden', !gated);
    gate.text.textContent = withHost(config.i18n.imageGateText, host);
    gate.alwaysLabel.textContent = withHost(config.i18n.imageGateAlways, host);
    gate.trusted.classList.toggle('hidden', mode !== 'trusted' || candidate === null);
    gate.trustedText.textContent = withHost(config.i18n.imageTrustedText, host);

    preview.mention.classList.toggle('hidden', !(kind === 'welcome' && !text && value.mention_user));
    preview.plainTitle.textContent = value.title ?? '';
    preview.plainTitle.classList.toggle('hidden', !text || !value.title);
    preview.plainText.classList.toggle('hidden', !text);
    preview.embed.classList.toggle('hidden', text);
    preview.embed.style.borderLeftColor = color;
    preview.title.textContent = value.title ?? defaultTitle;
    preview.imageEmbed.classList.toggle('hidden', !text || !image);
    preview.imageEmbed.style.borderLeftColor = color;
    preview.embedImage.classList.toggle('hidden', text || !image);

    if (image !== shownImage) {
      shownImage = image;
      imageBroken.classList.add('hidden');
      for (const img of [preview.embedImage, preview.plainImage]) {
        if (image) img.src = image;
        else img.removeAttribute('src');
      }
    }
  };

  const refresh = () => {
    const value = current();
    root.querySelectorAll<HTMLElement>('[data-hint="embed"], [data-hint="text"]').forEach((hint) => {
      hint.classList.toggle('hidden', hint.dataset.hint !== value.style);
    });
    const mention = switches.find(([name]) => name === 'mention_user')?.[1];
    if (mention) mention.disabled = value.style === 'text';   // im Klartext wird immer erwähnt
    colorInput.disabled = !premium || !customColor.checked;
    imageInvalid.classList.toggle('hidden', imageOk());
    saveBtn.disabled = !isDirty() || !imageOk();
    renderPreview();
  };

  gate.load.addEventListener('click', () => {
    const url = current().image_url;
    const host = url ? imageHost(url) : null;
    if (!url || !host) return;
    if (gate.always.checked) {
      trustHost(host);
      document.dispatchEvent(new CustomEvent(TRUST_CHANGED));
    } else {
      allowedOnce.add(url);
    }
    renderPreview();
  });
  gate.remove.addEventListener('click', () => {
    const url = current().image_url;
    const host = url ? imageHost(url) : null;
    if (!host) return;
    untrustHost(host);
    for (const u of [...allowedOnce]) if (imageHost(u) === host) allowedOnce.delete(u);
    document.dispatchEvent(new CustomEvent(TRUST_CHANGED));
    renderPreview();
  });
  document.addEventListener(TRUST_CHANGED, () => renderPreview());

  styleSelect.addEventListener('change', refresh);
  titleInput.addEventListener('input', refresh);
  imageInput.addEventListener('input', refresh);
  colorInput.addEventListener('input', refresh);
  customColor.addEventListener('change', refresh);
  for (const [, el] of switches) {
    el.addEventListener('click', () => {
      setSwitch(el, !isSwitchOn(el));
      refresh();
    });
  }

  saveBtn.addEventListener('click', async () => {
    const value = current();
    const payload: Record<string, unknown> = { kind, style: value.style, title: value.title, image_url: value.image_url };
    if (premium) payload.color = customColor.checked ? value.color : null;
    for (const [name] of switches) payload[name] = value[name as SwitchField];

    saveBtn.disabled = true;
    saveBtn.textContent = i18n.saving;
    try {
      const result = await api.callModuleAction<StyleValue>('greetings', 'set-style', payload);
      saved = {
        style: result.style, title: result.title, image_url: result.image_url, color: result.color,
        mention_user: result.mention_user, wait_for_rules: result.wait_for_rules, tier_message: result.tier_message,
      };
      titleInput.value = saved.title ?? '';
      imageInput.value = saved.image_url ?? '';
      toastSaved();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      saveBtn.textContent = i18n.save;
      refresh();
    }
  });

  refresh();
  watchUnsaved(root, isDirty);
}

export function setupGreetingStyles(api: DashboardApi) {
  document.querySelectorAll<HTMLElement>('[data-greeting-style]').forEach((root) => setupStyle(root, api));
}
