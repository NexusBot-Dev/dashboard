// Menü auf dem Handy (src/components/Sidebar.astro): öffnen über den Knopf oben rechts, schließen über denselben
// Knopf, Tippen neben das Menü oder Escape. Beim Seitenwechsel kommt das Menü frisch (geschlossen) vom Server.

const el = (id: string) => document.getElementById(id);

function setOpen(open: boolean) {
  const sidebar = el('sidebar');
  if (!sidebar) return;
  sidebar.classList.toggle('hidden', !open);
  sidebar.classList.toggle('flex', open);
  el('mobile-sidebar-backdrop')?.classList.toggle('hidden', !open);
  el('mobile-sidebar-btn')?.setAttribute('aria-expanded', String(open));
}

const isOpen = () => el('mobile-sidebar-btn')?.getAttribute('aria-expanded') === 'true';

// Einmal am Dokument statt an den Elementen: gilt so auch nach einem Seitenwechsel
document.addEventListener('click', (event) => {
  const target = event.target as Element | null;
  if (target?.closest('#mobile-sidebar-btn')) {
    setOpen(!isOpen());
    // Das Menü steht im Dokument vor dem Knopf: Ohne das ginge es mit Tab dahinter weiter
    if (isOpen()) el('sidebar')?.querySelector<HTMLElement>('nav a')?.focus({ preventScroll: true });
  } else if (target?.closest('#mobile-sidebar-backdrop')) setOpen(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !isOpen()) return;
  setOpen(false);
  el('mobile-sidebar-btn')?.focus();
});
