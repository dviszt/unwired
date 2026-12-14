// Timeline pictures: a filmstrip per video (one small frame per second or so) and waveform peaks per sound, made in the
// background once and kept in the project's cache folder.
import * as storage from '../io/storage';
import type { Asset } from '../doc/model';
import { decodeAsset, peaks } from './audio';

export interface Strip { bmp: ImageBitmap; n: number; w: number; h: number; dur: number }
const strips = new Map<string, Strip | 'loading' | 'none'>();
const waves = new Map<string, Float32Array | 'loading' | 'none'>();
const queue: (() => Promise<void>)[] = []; let running = false;
const run = async () => { if (running) return; running = true; while (queue.length) { try { await queue.shift()!(); } catch { /* next */ } } running = false; };

export function stripOf(projectId: string, a: Asset, onDone: () => void): Strip | null {
  const k = projectId + '/' + a.id, s = strips.get(k);
  if (s && s !== 'loading' && s !== 'none') return s;
  if (s) return null;
  strips.set(k, 'loading');
  queue.push(async () => {
    const dur = Number((a as any).duration) || 5, n = Math.max(2, Math.min(40, Math.ceil(dur / 1.5)));
    const h = 54, w = Math.round((h * (a.width || 16)) / (a.height || 9));
    const cached = await storage.readAsset(projectId, `cache/strip-${a.id}-${n}.jpg`).catch(() => null);
    if (cached) { strips.set(k, { bmp: await createImageBitmap(cached), n, w, h, dur }); onDone(); return; }
    const b = await storage.readAsset(projectId, a.path); if (!b) { strips.set(k, 'none'); return; }
    const url = URL.createObjectURL(b), v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise<void>((r) => { v.onloadeddata = () => r(); v.onerror = () => r(); setTimeout(r, 8000); });
    const c = new OffscreenCanvas(w * n, h), g = c.getContext('2d')!;
    for (let i = 0; i < n; i++) {
      await new Promise<void>((r) => { const d = () => { v.removeEventListener('seeked', d); r(); }; v.addEventListener('seeked', d); v.currentTime = Math.min(dur - 0.05, ((i + 0.5) * dur) / n); setTimeout(d, 1200); });
      try { g.drawImage(v, i * w, 0, w, h); } catch { /* not ready */ }
    }
    v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url);
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
    void storage.writeAsset(projectId, `cache/strip-${a.id}-${n}.jpg`, blob).catch(() => {});
    strips.set(k, { bmp: await createImageBitmap(blob), n, w, h, dur }); onDone();
  });
  void run();
  return null;
}
const pics = new Map<string, ImageBitmap | 'loading'>();
export function pictureOf(projectId: string, a: Asset, onDone: () => void): ImageBitmap | null {
  const k = projectId + '/' + a.id, p = pics.get(k); if (p && p !== 'loading') return p; if (p) return null;
  pics.set(k, 'loading');
  queue.push(async () => { const b = await storage.readAsset(projectId, a.path); if (!b) return; const bm = await createImageBitmap(b, { resizeHeight: 108, resizeQuality: 'medium' }); pics.set(k, bm); onDone(); });
  void run(); return null;
}
/** 50 peaks per second. */
export function waveOf(projectId: string, a: Asset, onDone: () => void): Float32Array | null {
  const k = projectId + '/' + a.id, w = waves.get(k);
  if (w && w !== 'loading' && w !== 'none') return w;
  if (w) return null;
  waves.set(k, 'loading');
  queue.push(async () => {
    const cached = await storage.readAsset(projectId, `cache/wave-${a.id}.bin`).catch(() => null);
    if (cached) { waves.set(k, new Float32Array(await cached.arrayBuffer())); onDone(); return; }
    const buf = await decodeAsset(projectId, a); if (!buf) { waves.set(k, 'none'); return; }
    const p = peaks(buf, 50); waves.set(k, p); onDone();
    void storage.writeAsset(projectId, `cache/wave-${a.id}.bin`, new Blob([p.buffer as ArrayBuffer])).catch(() => {});
  });
  void run();
  return null;
}
export function forgetWave(projectId: string, assetId: string) { waves.delete(projectId + '/' + assetId); }
