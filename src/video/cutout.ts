// AI background removal for video: the people model runs on the phone over the used part of a clip (15 frames a
// second), the masks are packed into one small compressed file of the project, and the renderer cuts the person out
// frame by frame (over nothing, a blurred copy or a colour).
import * as storage from '../io/storage';
import type { Asset } from '../doc/model';
import { aiSelectPixels } from '../engine/aiClient';

export interface MaskSet { w: number; h: number; fps: number; start: number; n: number; frame: (t: number) => OffscreenCanvas | null }
const MAGIC = 0x4b4d5755; // "UWMK"

async function gzip(b: Uint8Array): Promise<Blob> {
  if (typeof CompressionStream === 'undefined') return new Blob([b as BlobPart]);
  return new Response(new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
}
async function gunzip(b: Blob): Promise<Uint8Array> {
  const head = new Uint8Array(await b.slice(0, 2).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b && typeof DecompressionStream !== 'undefined') return new Uint8Array(await new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  return new Uint8Array(await b.arrayBuffer());
}

/** Masks of the people in [from, to] seconds of a video. Returns the packed file. */
export async function makeMasks(projectId: string, a: Asset, from: number, to: number, fps = 15, onProgress?: (p: number) => void, signal?: { cancel: boolean }): Promise<Blob | null> {
  const b = await storage.readAsset(projectId, a.path); if (!b) return null;
  const url = URL.createObjectURL(b), v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise<void>((r) => { v.onloadeddata = () => r(); v.onerror = () => r(); setTimeout(r, 10000); });
    if (!v.videoWidth) return null;
    const dur = v.duration || to, a0 = Math.max(0, from), a1 = Math.min(dur, to), n = Math.max(1, Math.min(3000, Math.round((a1 - a0) * fps) + 1));
    const k = 384 / Math.max(v.videoWidth, v.videoHeight), iw = Math.round(v.videoWidth * k), ih = Math.round(v.videoHeight * k);
    const mk = 256 / Math.max(iw, ih), mw = Math.round(iw * mk), mh = Math.round(ih * mk);
    const c = new OffscreenCanvas(iw, ih), g = c.getContext('2d', { willReadFrequently: true })!;
    const mc = new OffscreenCanvas(mw, mh), mg = mc.getContext('2d', { willReadFrequently: true })!;
    const out = new Uint8Array(20 + n * mw * mh), dv = new DataView(out.buffer);
    dv.setUint32(0, MAGIC, true); dv.setUint16(4, mw, true); dv.setUint16(6, mh, true); dv.setFloat32(8, fps, true); dv.setFloat32(12, a0, true); dv.setUint32(16, n, true);
    for (let i = 0; i < n; i++) {
      if (signal?.cancel) return null;
      const t = Math.min(a1 - 0.01, a0 + i / fps);
      await new Promise<void>((r) => { const d = () => { v.removeEventListener('seeked', d); r(); }; v.addEventListener('seeked', d); v.currentTime = t; setTimeout(d, 2000); });
      g.drawImage(v, 0, 0, iw, ih);
      const r = await aiSelectPixels(new Uint8Array(g.getImageData(0, 0, iw, ih).data.buffer), iw, ih, 'people');
      const bm = await createImageBitmap(await (await fetch(r.image)).blob());
      mg.clearRect(0, 0, mw, mh); mg.drawImage(bm, 0, 0, mw, mh); bm.close();
      const d = mg.getImageData(0, 0, mw, mh).data, o = 20 + i * mw * mh;
      for (let p = 0; p < mw * mh; p++) out[o + p] = d[p * 4];
      onProgress?.((i + 1) / n);
    }
    return gzip(out);
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}

export async function readMasks(projectId: string, a: Asset): Promise<MaskSet | null> {
  const b = await storage.readAsset(projectId, a.path); if (!b) return null;
  const u = await gunzip(b), dv = new DataView(u.buffer);
  if (u.length < 20 || dv.getUint32(0, true) !== MAGIC) return null;
  const w = dv.getUint16(4, true), h = dv.getUint16(6, true), fps = dv.getFloat32(8, true), start = dv.getFloat32(12, true), n = dv.getUint32(16, true);
  const cache = new Map<number, OffscreenCanvas>();
  const make = (i: number) => {
    const hit = cache.get(i); if (hit) return hit;
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!, id = g.createImageData(w, h), o = 20 + i * w * h;
    for (let p = 0; p < w * h; p++) { const j = p * 4; id.data[j] = id.data[j + 1] = id.data[j + 2] = 255; id.data[j + 3] = u[o + p]; }
    g.putImageData(id, 0, 0);
    if (cache.size > 48) cache.delete(cache.keys().next().value!);
    cache.set(i, c); return c;
  };
  return { w, h, fps, start, n, frame: (t) => (n ? make(Math.max(0, Math.min(n - 1, Math.round((t - start) * fps)))) : null) };
}
