// Works without a network from the second visit on. A new version is fetched in the background and waits; it takes over when the visitor says so or when the last tab is closed,
// so a page never runs with files of two versions.
/** ready(use): called when a new version waits; use() switches to it and reloads. */
export function offline(ready) {
  if (!('serviceWorker' in navigator)) return; const sw = navigator.serviceWorker; let asked = false;
  sw.addEventListener('controllerchange', () => { if (asked) { asked = false; location.reload(); } });
  sw.register(new URL('../../sw.js', import.meta.url)).then((reg) => {
    const tell = (w) => { if (w && sw.controller) ready(() => { asked = true; w.postMessage('now'); }); }; tell(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') tell(w); }); });
  }).catch(() => { /* no storage or a private window: the page works online as before */ });
}
