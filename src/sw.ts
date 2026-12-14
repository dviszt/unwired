/// <reference lib="webworker" />
// Service worker: precaches the app shell for offline use and receives files shared from other apps.
import { precacheAndRoute, createHandlerBoundToURL, cleanupOutdatedCaches } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { clientsClaim } from 'workbox-core';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: any };

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

const INBOX = 'unwired-share-inbox';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      const form = await event.request.formData();
      const cache = await caches.open(INBOX);
      let i = 0;
      for (const f of form.getAll('media')) {
        if (f instanceof File) {
          await cache.put(`/inbox/${Date.now()}-${i++}`, new Response(f, { headers: { 'content-type': f.type, 'x-name': encodeURIComponent(f.name) } }));
        }
      }
      return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
    })());
  }
});

