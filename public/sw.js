// Service worker minimal de Jeux (espace hôte) : le réseau d’abord, le cache seulement hors ligne.
// Version remplacée par le serveur à chaque mise à jour (numéro de version + empreinte des fichiers).
const VERSION = '__JEUX_SW_VERSION__';
const CACHE = `jeux-${VERSION}`;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const nom of await caches.keys()) if (nom !== CACHE) await caches.delete(nom);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const requete = event.request;
  const adresse = new URL(requete.url);
  // Jamais l’API, la page des joueurs, la passerelle, les sons (lecture par morceaux) ni les autres sites.
  if (requete.method !== 'GET' || adresse.origin !== location.origin || requete.headers.has('range') ||
      /^\/(?:api|jouer|outpost\.goauthentik\.io)(?:\/|$)/.test(adresse.pathname) || adresse.pathname.startsWith('/audio/')) return;
  event.respondWith((async () => {
    try {
      const reponse = await fetch(requete);
      if (reponse.ok && reponse.type === 'basic') {
        const copie = reponse.clone();
        event.waitUntil(caches.open(CACHE).then(cache => cache.put(requete, copie)).catch(() => {}));
      }
      return reponse;
    } catch (incident) {
      const enCache = await caches.match(requete, { ignoreSearch: requete.mode === 'navigate' });
      if (enCache) return enCache;
      throw incident;
    }
  })());
});
