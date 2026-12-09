// Special Portál – service worker: csak a telepíthetőséghez kell, nem tárol semmit (internet szükséges).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => event.respondWith(fetch(event.request)));
