// Service worker : le site reste ouvrable hors ligne.
// Règle : on ne touche JAMAIS aux requêtes vers /api/ (base, connexion, compte), donc aucune réponse
// authentifiée n'entre dans ce cache. Les articles lus sont gardés par src/lib/offline.js.
const CACHE = 'feuillet-shell-v1';
const OFFLINE_PAGE = '/hors-ligne.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(OFFLINE_PAGE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('feuillet-shell-') && key !== CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/** Cache d'abord : les fichiers d'/assets/ portent une empreinte, ils ne changent jamais. */
const cacheFirst = async (request) => {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
  return response;
};

/** Le HTML ne dépend que du type de page : tous les articles partagent la même entrée de cache. */
const shellKey = (pathname) => {
  if (pathname.startsWith('/p/')) return '/p.html';
  if (pathname.startsWith('/u/')) return '/u.html';
  return pathname;
};

/** Réseau d'abord : une version à jour, sinon la dernière copie, sinon la page hors ligne. */
const networkFirst = async (request) => {
  const key = shellKey(new URL(request.url).pathname);
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected) (await caches.open(CACHE)).put(key, response.clone());
    return response;
  } catch {
    return (await caches.match(key)) ?? caches.match(OFFLINE_PAGE);
  }
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  // theme-init.js n'a pas d'empreinte : servi depuis le cache, il ne serait jamais mis à jour
  if (request.mode === 'navigate' || url.pathname === '/theme-init.js') event.respondWith(networkFirst(request));
  else if (url.pathname.startsWith('/assets/')) event.respondWith(cacheFirst(request));
});
