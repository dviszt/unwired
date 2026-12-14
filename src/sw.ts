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
const AI_CACHE = 'unwired-ai-v1';

// AI runtime and models (same origin only): fetched once on first use, then served from the cache, also offline.
// Files are versioned by name, so the cache never needs revalidating; the worker still checks each model's SHA-256.
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && /\/(ort|models)\/[\w.-]+\.(wasm|onnx|mjs)$/.test(url.pathname),
  async ({ request }) => {
    const cache = await caches.open(AI_CACHE);
    const hit = await cache.match(request, { ignoreVary: true });
    if (hit) return hit;
    const res = await fetch(request);
    if (res.ok && res.type === 'basic') await cache.put(request, res.clone());
    return res;
  }
);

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

