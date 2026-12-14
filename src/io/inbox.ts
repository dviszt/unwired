// Files shared into the app through the system share sheet land in a Cache Storage inbox (see sw.ts).
const INBOX = 'unwired-share-inbox';
export async function takeSharedFiles(): Promise<File[]> {
  if (!('caches' in self)) return [];
  const cache = await caches.open(INBOX);
  const out: File[] = [];
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    if (res) {
      const blob = await res.blob();
      out.push(new File([blob], decodeURIComponent(res.headers.get('x-name') || 'shared'), { type: res.headers.get('content-type') || blob.type }));
    }
    await cache.delete(req);
  }
  return out;
}
