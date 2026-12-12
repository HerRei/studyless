// Replaced by scripts/build-web.mjs with a fingerprint of the bundled app files.
const CACHE = '__STUDYLESS_WEB_CACHE__';
const SHELL = [
  '/dashboard/',
  '/dashboard/app/styles.css',
  '/dashboard/app/tokens.css',
  '/dashboard/app/styles/screens.css',
  '/dashboard/app/styles/planning.css',
  '/dashboard/app/styles/occlusion.css',
  '/dashboard/app/styles/quiz.css',
  '/dashboard/app/styles/focus.css',
  '/dashboard/app/styles/onboarding.css',
  '/dashboard/app/styles/refresh.css',
  '/dashboard/app/styles/v34.css',
  '/dashboard/app/features.css',
  '/dashboard/app/web-api.js',
  '/dashboard/app/app.js',
  '/dashboard/app/vendor/fonts/fonts.css',
  '/dashboard/app/vendor/katex/katex.min.css',
  '/dashboard/app/vendor/katex/katex.min.js',
  '/dashboard/app/vendor/katex/contrib/auto-render.min.js',
];
self.addEventListener('install', (event) => {
  // A file that does not exist (any more) must not break the install: cache what is there.
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.all(SHELL.map(async (url) => {
    try { const response = await fetch(new Request(url, { cache: 'reload' })); if (response.ok) await cache.put(url, response); } catch { /* offline or removed */ }
  }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Sync, blob and assistant calls always go to the network: never cached, never answered from the cache.
  if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/dashboard/assistant/')) return;
  if (event.request.method !== 'GET' || url.origin !== location.origin || (url.pathname !== '/dashboard/' && !url.pathname.startsWith('/dashboard/app/'))) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(event.request);
    if (url.pathname !== '/dashboard/' && cached) return cached;
    try {
      const response = await fetch(new Request(event.request, { cache: 'reload' }));
      if (response.ok) cache.put(event.request, response.clone());
      return response;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  })());
});
