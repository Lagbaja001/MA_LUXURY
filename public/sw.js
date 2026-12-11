// MA Luxury service worker: makes the site installable and keeps it usable on a weak connection.
// Pages, scripts and styles always come from the network first, so a deploy shows up straight away;
// the saved copies are used only when the network fails. API calls and receipts are never stored.
const SHELL = 'ma-shell-v2';
const PHOTOS = 'ma-photos-v1';
const FONTS = 'ma-fonts-v1';
const KEEP = [SHELL, PHOTOS, FONTS];
const PRECACHE = ['/offline.html', '/styles.css', '/app.js', '/pricing.js', '/booking-phone.js', '/media.json', '/icons/icon-192.png'];
const MAX_PHOTOS = 150;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (!KEEP.includes(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(request, {ignoreSearch: true});
    if (saved) return saved;
    throw error;
  }
}

async function cacheFirst(name, request, limit) {
  const cache = await caches.open(name);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') {
    await cache.put(request, response.clone());
    if (limit) {
      const keys = await cache.keys();
      for (const key of keys.slice(0, Math.max(0, keys.length - limit))) await cache.delete(key);
    }
  }
  return response;
}

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(cacheFirst(FONTS, request));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/r/') || url.pathname === '/sw.js') return;
  if (request.mode === 'navigate') {
    // Without a connection every page starts from the same plain page, saved when this worker was installed.
    event.respondWith(fetch(request).catch(async error => {
      const saved = await caches.match('/offline.html');
      if (saved) return saved;
      throw error;
    }));
    return;
  }
  if (url.pathname.startsWith('/previews/')) {
    if (url.pathname.endsWith('.mp4') || request.headers.has('range')) return;   // videos stream from the network
    event.respondWith(url.searchParams.has('v') ? cacheFirst(PHOTOS, request, MAX_PHOTOS) : networkFirst(request));
    return;
  }
  if (/^\/(styles\.css|app\.js|pricing\.js|booking-phone\.js|media\.json|manifest\.webmanifest|icons\/)/.test(url.pathname)) {
    event.respondWith(networkFirst(request));
  }
});
