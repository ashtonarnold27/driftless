/**
 * Keeps a copy of the app itself, so that it opens without a network and not only keeps running
 * without one. Boards are none of its business: they live in IndexedDB.
 *
 * The build replaces the two constants below. A new build therefore changes this file, which is how
 * the browser notices that there is something new to fetch.
 */
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];
const CACHE = `driftless-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('driftless-') && name !== CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  if (request.mode === 'navigate') {
    // The newest page if there is a network, and the last one that worked if there is not.
    event.respondWith(fetch(request).catch(() => caches.match('./')));
    return;
  }
  // Everything else has a hash in its name or hardly ever changes.
  event.respondWith(caches.match(request).then((found) => found ?? fetch(request)));
});
