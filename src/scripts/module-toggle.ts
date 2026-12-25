// Ein/Aus-Schalter eines Moduls auf seiner Seite (src/components/ModuleToggle.astro).
// Speichert sofort über die Bot-Schnittstelle modules/toggle; schlägt das fehl, springt der Schalter zurück.
import { createDashboardApi, readPageConfig, type ApiMessages } from './dashboard-api';
import { isSwitchOn, setSwitch } from './switch';
import { toastError } from './toast';

interface ModuleToggleConfig {
  guildId: string;
  moduleKey: string;
  i18n: ApiMessages & { stateOn: string; stateOff: string };
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Punkt in der Sidebar (src/components/Sidebar.astro) nachziehen: an, sobald ein Modul der Seite an ist */
function updateSidebar(moduleKey: string, enabled: boolean) {
  document.querySelectorAll<HTMLElement>('[data-nav-modules]').forEach((dot) => {
    const modules = JSON.parse(dot.dataset.navModules!) as Record<string, boolean>;
    if (!(moduleKey in modules)) return;
    modules[moduleKey] = enabled;
    dot.dataset.navModules = JSON.stringify(modules);
    dot.dataset.on = String(Object.values(modules).some(Boolean));
  });
}

function setupToggle(root: HTMLElement) {
  if (root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  const { guildId, moduleKey, i18n } = readPageConfig<ModuleToggleConfig>(root);
  const api = createDashboardApi(guildId, i18n);
  const toggle = root.querySelector<HTMLButtonElement>('[data-module-switch]')!;
  const state = root.querySelector<HTMLElement>('[data-module-state]')!;
  const note = root.querySelector<HTMLElement>('[data-module-off-note]')!;
  const enableBtn = root.querySelector<HTMLButtonElement>('[data-module-enable]')!;

  const show = (enabled: boolean) => {
    setSwitch(toggle, enabled);
    state.textContent = enabled ? i18n.stateOn : i18n.stateOff;
    note.classList.toggle('hidden', enabled);
  };

  async function save(enabled: boolean) {
    // Folge des Ausschaltens, die eine Seite ansagen will (AutoMod: Honeypot-Channel wird gelöscht)
    if (!enabled && root.dataset.confirmOff && !confirm(root.dataset.confirmOff)) return;
    const before = isSwitchOn(toggle);
    show(enabled);
    toggle.disabled = enableBtn.disabled = true;
    try {
      await api.callModuleAction('modules', 'toggle', { changes: { [moduleKey]: enabled } });
      updateSidebar(moduleKey, enabled);
      root.dispatchEvent(new Event(enabled ? 'module-on' : 'module-off'));
    } catch (err) {
      show(before);
      toastError(errorMessage(err));
    } finally {
      toggle.disabled = enableBtn.disabled = false;
    }
  }

  toggle.addEventListener('click', () => save(!isSwitchOn(toggle)));
  enableBtn.addEventListener('click', () => save(true));
}

function setupAll() {
  document.querySelectorAll<HTMLElement>('[data-module-toggle-root]').forEach(setupToggle);
}

document.addEventListener('astro:page-load', setupAll);
