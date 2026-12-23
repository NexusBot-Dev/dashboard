// „Zum Inhalt springen“ (src/layouts/DashboardLayout.astro). Als normaler Link ersetzte er den #hash in der Adresse —
// und damit den offenen Tab (src/scripts/tabs.ts), der nach dem Neuladen dann weg war.

document.addEventListener('click', (event) => {
  if (!(event.target as Element).closest?.('a[href="#main"]')) return;
  const main = document.getElementById('main');
  if (!main) return;
  event.preventDefault();
  main.focus({ preventScroll: true });
  main.scrollIntoView();
}, true);   // capture: vor dem ClientRouter, der den Link sonst selbst ausführt
