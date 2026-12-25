// Written by build.mjs: every file of this version, fetched once and served from the cache afterwards. Answers only for its own files; it never talks to another host.
const VERSION = '__VERSION__', NAME = 'mm-' + VERSION, FILES = __FILES__;
const home = new URL('./', self.location), wanted = new Map(FILES.map((f) => [new URL(f, home).href, f]));
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES.map((f) => new Request(new URL(f, home), { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('mm-') && k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', (e) => { if (e.data === 'now') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== home.origin) return; u.search = u.hash = ''; if (u.href.endsWith('/')) u.href += 'index.html';
  if (wanted.has(u.href)) e.respondWith(caches.open(NAME).then((c) => c.match(u.href)).then((r) => r || fetch(e.request)));
});
