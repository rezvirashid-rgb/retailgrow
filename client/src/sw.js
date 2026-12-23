/* Lets the app open without a connection. The build puts in the list of files and a version. It never touches the API: offline sales are handled by the app itself. */
const FILES = self.__FILES, CACHE = `rf-${self.__VERSION}`;
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('rf-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /^\/(api|health|metrics)(\/|$)/.test(u.pathname)) return;
  const saved = () => caches.open(CACHE);
  if (e.request.mode === 'navigate') {
    const late = new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000));
    return e.respondWith(Promise.race([fetch(e.request), late]).then((r) => (r.status >= 502 ? Promise.reject(r) : r)).catch(async () => (await (await saved()).match('/')) ?? fetch(e.request)));
  }
  // Built files have their content in their name, so a saved copy is never out of date.
  e.respondWith(saved().then(async (c) => (await c.match(e.request)) ?? fetch(e.request).then((r) => { if (r.ok && u.pathname.startsWith('/assets/')) void c.put(e.request, r.clone()); return r; })));
});
