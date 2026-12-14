// On-device video analysis: samples frames of a video for sharpness, motion, exposure and colour (to find the best
// moments and scene changes), estimates camera shake (for stabilising) and finds where people speak (to cut silences).
import * as storage from '../io/storage';
import type { Asset } from '../doc/model';
import { decodeAsset, rms } from './audio';

export interface Sample { t: number; sharp: number; motion: number; lum: number; color: number; hist: number[] }
export interface Analysis { dur: number; samples: Sample[]; scenes: number[]; score: number[] }

async function videoEl(projectId: string, a: Asset): Promise<{ v: HTMLVideoElement; url: string } | null> {
  const b = await storage.readAsset(projectId, a.path); if (!b) return null;
  const url = URL.createObjectURL(b), v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  await new Promise<void>((res) => { v.onloadeddata = () => res(); v.onerror = () => res(); setTimeout(res, 10000); });
  return v.readyState >= 1 ? { v, url } : (URL.revokeObjectURL(url), null);
}
const seek = (v: HTMLVideoElement, t: number) => new Promise<void>((res) => { const d = () => { v.removeEventListener('seeked', d); res(); }; v.addEventListener('seeked', d); v.currentTime = t; setTimeout(d, 1500); });

const cache = new Map<string, Analysis>();
/** Frame statistics every `step` seconds (at most 160 samples). */
export async function analyzeVideo(projectId: string, a: Asset, onProgress?: (p: number) => void): Promise<Analysis | null> {
  const key = projectId + '/' + a.id; if (cache.has(key)) return cache.get(key)!;
  const stored = await storage.readAsset(projectId, `cache/an-${a.id}.json`).catch(() => null);
  if (stored) { try { const r = JSON.parse(await stored.text()) as Analysis; cache.set(key, r); return r; } catch { /* redo */ } }
  const ve = await videoEl(projectId, a); if (!ve) return null;
  const { v } = ve, dur = v.duration || Number((a as any).duration) || 1;
  const n = Math.max(2, Math.min(160, Math.ceil(dur / 0.5))), step = dur / n;
  const W = 96, H = Math.max(24, Math.round((96 * (v.videoHeight || 9)) / (v.videoWidth || 16)));
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true })!;
  const samples: Sample[] = []; let prev: Float32Array | null = null;
  for (let i = 0; i < n; i++) {
    const t = Math.min(dur - 0.05, (i + 0.5) * step);
    await seek(v, t); g.drawImage(v, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data, L = new Float32Array(W * H), hist = new Array(24).fill(0);
    let sum = 0, col = 0;
    for (let p = 0, j = 0; p < W * H; p++, j += 4) {
      const r = d[j], gg = d[j + 1], b = d[j + 2], l = 0.299 * r + 0.587 * gg + 0.114 * b; L[p] = l; sum += l;
      col += Math.abs(r - gg) + Math.abs(gg - b);
      hist[r >> 5]++; hist[8 + (gg >> 5)]++; hist[16 + (b >> 5)]++;
    }
    let lap = 0, lapN = 0;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const p = y * W + x, q = 4 * L[p] - L[p - 1] - L[p + 1] - L[p - W] - L[p + W]; lap += q * q; lapN++; }
    let mo = 0; if (prev) { for (let p = 0; p < L.length; p++) mo += Math.abs(L[p] - prev[p]); mo /= L.length; }
    prev = L;
    samples.push({ t, sharp: lap / Math.max(1, lapN), motion: mo, lum: sum / (W * H), color: col / (W * H), hist: hist.map((h) => h / (W * H)) });
    onProgress?.((i + 1) / n);
  }
  v.removeAttribute('src'); v.load(); URL.revokeObjectURL(ve.url);
  // scene changes: big jumps of the colour histogram
  const scenes: number[] = [];
  for (let i = 1; i < samples.length; i++) { let dd = 0; for (let k = 0; k < 24; k++) dd += Math.abs(samples[i].hist[k] - samples[i - 1].hist[k]); if (dd > 0.9) scenes.push((samples[i].t + samples[i - 1].t) / 2); }
  const mx = (f: (s: Sample) => number) => Math.max(1e-6, ...samples.map(f));
  const ms = mx((s) => s.sharp), mc = mx((s) => s.color), mm = mx((s) => s.motion);
  const score = samples.map((s) => {
    const sharp = Math.sqrt(s.sharp / ms), expo = 1 - Math.min(1, Math.abs(s.lum - 120) / 110), motion = s.motion / mm;
    return 0.4 * sharp + 0.25 * expo + 0.15 * (s.color / mc) + 0.2 * (motion > 0.85 ? 0.4 : motion); // lively, but not a blurry whip
  });
  const res: Analysis = { dur, samples, scenes, score };
  cache.set(key, res);
  try { await storage.writeAsset(projectId, `cache/an-${a.id}.json`, new Blob([JSON.stringify(res)], { type: 'application/json' })); } catch { /* cache only */ }
  return res;
}

/** Best window of `len` seconds in [from, to] (avoiding scene changes inside it). */
export function bestWindow(an: Analysis, len: number, used: [number, number][] = [], from = 0, to = an.dur): number {
  const L = Math.min(len, Math.max(0.1, to - from)); let best = from, bestV = -Infinity;
  for (let t = from; t <= to - L + 1e-6; t += Math.max(0.1, L / 4)) {
    if (used.some(([a, b]) => t < b && t + L > a)) continue;
    const s = an.samples.filter((x) => x.t >= t && x.t <= t + L), cut = an.scenes.some((c) => c > t + 0.15 && c < t + L - 0.15);
    const v = (s.length ? s.reduce((acc, x) => acc + an.score[an.samples.indexOf(x)], 0) / s.length : 0) - (cut ? 0.5 : 0);
    if (v > bestV) { bestV = v; best = t; }
  }
  return best;
}

/** Parts where someone speaks (from the clip's own sound), merged and padded. [start, end] in media seconds. */
export async function speechParts(projectId: string, a: Asset, thrRel = 0.18, minGap = 0.45, pad = 0.12): Promise<[number, number][] | null> {
  const buf = await decodeAsset(projectId, a); if (!buf) return null;
  const env = rms(buf, 0.05), sorted = [...env].sort((x, y) => x - y);
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0, peak = sorted[Math.floor(sorted.length * 0.95)] ?? 0.1;
  const thr = floor + (peak - floor) * thrRel;
  const parts: [number, number][] = []; let s = -1;
  for (let i = 0; i <= env.length; i++) {
    const on = i < env.length && env[i] > thr;
    if (on && s < 0) s = i; else if (!on && s >= 0) { parts.push([s * 0.05, i * 0.05]); s = -1; }
  }
  const merged: [number, number][] = [];
  for (const p of parts) { const last = merged[merged.length - 1]; if (last && p[0] - last[1] < minGap) last[1] = p[1]; else merged.push([...p]); }
  return merged.filter(([x, y]) => y - x > 0.25).map(([x, y]) => [Math.max(0, x - pad), Math.min(buf.duration, y + pad)]);
}

/** Camera path of a stretch of video (translation per frame, in parts of the frame width), for stabilising. */
export async function shakePath(projectId: string, a: Asset, from: number, to: number, fps = 12, onProgress?: (p: number) => void): Promise<{ t: number; x: number; y: number }[] | null> {
  const ve = await videoEl(projectId, a); if (!ve) return null;
  const { v } = ve, W = 160, H = Math.max(40, Math.round((160 * (v.videoHeight || 9)) / (v.videoWidth || 16)));
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true })!;
  const n = Math.max(2, Math.min(600, Math.round((to - from) * fps)));
  let prev: Float32Array | null = null, cx = 0, cy = 0; const path: { t: number; x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const t = from + (i * (to - from)) / (n - 1);
    await seek(v, Math.min((v.duration || to) - 0.02, t)); g.drawImage(v, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data, L = new Float32Array(W * H);
    for (let p = 0, j = 0; p < L.length; p++, j += 4) L[p] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    if (prev) {
      // block matching on the middle of the frame, ±8 px
      let best = Infinity, bx = 0, by = 0; const R = 8, m = 14;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        let s = 0;
        for (let y = m; y < H - m; y += 2) for (let x = m; x < W - m; x += 2) s += Math.abs(L[y * W + x] - prev[(y + dy) * W + (x + dx)]);
        if (s < best) { best = s; bx = dx; by = dy; }
      }
      cx += bx; cy += by;
    }
    prev = L; path.push({ t, x: cx / W, y: cy / W });
    onProgress?.((i + 1) / n);
  }
  v.removeAttribute('src'); v.load(); URL.revokeObjectURL(ve.url);
  return path;
}
