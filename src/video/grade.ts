// Per-pixel colour work for video (Lumetri-like): basic correction, colour wheels, tone curve, 3D LUTs (.cube),
// vignette, film grain and sharpening; chroma key (green / blue screen) and mosaic. Runs on Canvas 2D image data, so
// the same code serves the preview and the export.
export interface GradeP {
  exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number;
  temp: number; tint: number; vibrance: number; sat: number; fade: number; vignette: number; grain: number; sharpen: number;
  wheels?: { sh: [number, number]; mid: [number, number]; hi: [number, number] } | null; // [hue°, amount 0…100]
  lut?: string | null; lutAmt?: number; curve?: [number, number][] | null;
}
export interface Lut3D { size: number; data: Float32Array } // r fastest, values 0…1

/** LUTs loaded for the session (asset id → table); built-in looks are added by id too. */
export const LUTS = new Map<string, Lut3D>();

/** Parses an Adobe / Resolve .cube 3D LUT. */
export function parseCube(text: string): Lut3D {
  let size = 0; const vals: number[] = [];
  let dmin = [0, 0, 0], dmax = [1, 1, 1];
  for (const raw of text.split(/\r?\n/)) {
    const ln = raw.trim(); if (!ln || ln.startsWith('#')) continue;
    const up = ln.toUpperCase();
    if (up.startsWith('LUT_3D_SIZE')) { size = parseInt(ln.split(/\s+/)[1], 10); continue; }
    if (up.startsWith('DOMAIN_MIN')) { dmin = ln.split(/\s+/).slice(1, 4).map(Number); continue; }
    if (up.startsWith('DOMAIN_MAX')) { dmax = ln.split(/\s+/).slice(1, 4).map(Number); continue; }
    if (/^[A-Z_]/.test(up)) continue;
    const p = ln.split(/\s+/).map(Number); if (p.length >= 3 && p.every((x) => Number.isFinite(x))) vals.push(p[0], p[1], p[2]);
  }
  if (size < 2 || size > 128 || vals.length < size * size * size * 3) throw new Error('lut');
  const data = new Float32Array(size * size * size * 3);
  for (let i = 0; i < data.length; i++) { const c = i % 3; data[i] = (vals[i] - dmin[c]) / Math.max(1e-6, dmax[c] - dmin[c]); }
  return { size, data };
}

const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
function hueRgb(h: number): [number, number, number] { const f = (n: number) => { const k = (n + h / 30) % 12; return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)]; }

/** Monotone cubic through curve points (0…255) → 256-entry table. */
export function curveTable(pts: [number, number][] | null | undefined): Uint8ClampedArray | null {
  if (!pts || pts.length < 2) return null;
  const p = [...pts].sort((a, b) => a[0] - b[0]), n = p.length, out = new Uint8ClampedArray(256);
  const m: number[] = []; const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  m.push(d[0]); for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2); m.push(d[n - 2]);
  for (let x = 0; x < 256; x++) {
    let i = 0; while (i < n - 2 && x > p[i + 1][0]) i++;
    const [x0, y0] = p[i], [x1, y1] = p[i + 1], h = Math.max(1e-6, x1 - x0), t = clamp((x - x0) / h);
    const t2 = t * t, t3 = t2 * t;
    out[x] = x < p[0][0] ? p[0][1] : x > p[n - 1][0] ? p[n - 1][1] : (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i + 1];
  }
  return out;
}

const tableCache = new Map<string, Uint8ClampedArray[]>();
/** Per-channel tone tables for the global part of the grade. */
function tables(p: GradeP): Uint8ClampedArray[] {
  const key = [p.exposure, p.contrast, p.highlights, p.shadows, p.whites, p.blacks, p.temp, p.tint, p.fade, JSON.stringify(p.curve ?? null)].join(',');
  const hit = tableCache.get(key); if (hit) return hit;
  const ev = Math.pow(2, (p.exposure / 100) * 5), cv = curveTable(p.curve);
  const gains = [1 + p.temp / 250 + p.tint / 500, 1 - p.tint / 300, 1 - p.temp / 250 + p.tint / 500];
  const k = (p.contrast / 100) * 0.9, wh = p.whites / 100, bl = p.blacks / 100, hi = p.highlights / 100, sh = p.shadows / 100, fd = p.fade / 100;
  const out = gains.map((gain) => {
    const t = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let v = toSrgb(clamp(toLin(i / 255) * ev * gain, 0, 4));
      // whites / blacks: move the end points
      v = v * (1 + wh * 0.25) + bl * 0.08 * (1 - v);
      // highlights / shadows: tone-weighted lift or pull
      const wH = clamp((v - 0.45) / 0.55), wS = clamp((0.55 - v) / 0.55);
      v += hi * 0.28 * wH * wH * (hi < 0 ? v : 1 - v) * 1.6 + sh * 0.3 * wS * wS * (sh > 0 ? 1 - v : v) * 1.4;
      // contrast: S-curve around mid grey
      v = clamp(v); v = v + k * (v - 0.5) * (1 - Math.abs(2 * v - 1) * 0.5) * 1.2;
      v = clamp(v);
      if (fd > 0) v = fd * 0.22 + v * (1 - fd * 0.3);
      let o = v * 255;
      if (cv) o = cv[Math.round(clamp(o, 0, 255))];
      t[i] = o;
    }
    return t;
  });
  if (tableCache.size > 64) tableCache.clear();
  tableCache.set(key, out);
  return out;
}

export const gradeIsOff = (p: GradeP) => !p.exposure && !p.contrast && !p.highlights && !p.shadows && !p.whites && !p.blacks && !p.temp && !p.tint && !p.vibrance && !p.sat && !p.fade && !p.vignette && !p.grain && !p.sharpen && !(p.lut && (p.lutAmt ?? 100) > 0) && !(p.curve && p.curve.length > 1) && !(p.wheels && (p.wheels.sh[1] || p.wheels.mid[1] || p.wheels.hi[1]));

/** Applies the grade to image data in place. `seed` animates the grain. */
export function applyGrade(img: ImageData, p: GradeP, seed = 0) {
  const { width: W, height: H, data: d } = img;
  const [tr, tg, tb] = tables(p);
  const sat = 1 + p.sat / 100, vib = p.vibrance / 100;
  const lut = p.lut ? LUTS.get(p.lut) : null, la = clamp((p.lutAmt ?? 100) / 100);
  const wh = p.wheels;
  const cSh = wh && wh.sh[1] ? hueRgb(wh.sh[0]).map((c) => (c - 0.5) * wh.sh[1] / 100 * 0.35) : null;
  const cMid = wh && wh.mid[1] ? hueRgb(wh.mid[0]).map((c) => (c - 0.5) * wh.mid[1] / 100 * 0.3) : null;
  const cHi = wh && wh.hi[1] ? hueRgb(wh.hi[0]).map((c) => (c - 0.5) * wh.hi[1] / 100 * 0.3) : null;
  const vg = p.vignette / 100, gr = p.grain / 100, cx = W / 2, cy = H / 2, rr = 1 / Math.hypot(cx, cy);
  let s = (seed * 9301 + 49297) % 233280 || 1;
  for (let y = 0; y < H; y++) {
    const dy = (y - cy) * rr;
    for (let x = 0; x < W; x++) {
      const j = (y * W + x) * 4;
      if (d[j + 3] === 0) continue;
      let r = tr[d[j]], g = tg[d[j + 1]], b = tb[d[j + 2]];
      if (sat !== 1 || vib) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), cs = mx ? (mx - mn) / mx : 0;
        const k = sat * (1 + vib * (1 - cs) * (vib > 0 ? 1 : 0.6));
        r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k;
      }
      if (cSh || cMid || cHi) {
        const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255, ws = clamp(1 - l * 2.2), whi = clamp((l - 0.5) * 2.2), wm = clamp(1 - ws - whi);
        if (cSh) { r += cSh[0] * 255 * ws; g += cSh[1] * 255 * ws; b += cSh[2] * 255 * ws; }
        if (cMid) { r += cMid[0] * 255 * wm; g += cMid[1] * 255 * wm; b += cMid[2] * 255 * wm; }
        if (cHi) { r += cHi[0] * 255 * whi; g += cHi[1] * 255 * whi; b += cHi[2] * 255 * whi; }
      }
      if (lut && la > 0) {
        const N = lut.size - 1, fr = clamp(r / 255) * N, fg = clamp(g / 255) * N, fb = clamp(b / 255) * N;
        const r0 = Math.floor(fr), g0 = Math.floor(fg), b0 = Math.floor(fb), r1 = Math.min(N, r0 + 1), g1 = Math.min(N, g0 + 1), b1 = Math.min(N, b0 + 1);
        const ar = fr - r0, ag = fg - g0, ab = fb - b0, L = lut.data, S = lut.size;
        const at = (ri: number, gi: number, bi: number, c: number) => L[((bi * S + gi) * S + ri) * 3 + c];
        for (let c = 0; c < 3; c++) {
          const c00 = at(r0, g0, b0, c) * (1 - ar) + at(r1, g0, b0, c) * ar, c10 = at(r0, g1, b0, c) * (1 - ar) + at(r1, g1, b0, c) * ar;
          const c01 = at(r0, g0, b1, c) * (1 - ar) + at(r1, g0, b1, c) * ar, c11 = at(r0, g1, b1, c) * (1 - ar) + at(r1, g1, b1, c) * ar;
          const v = ((c00 * (1 - ag) + c10 * ag) * (1 - ab) + (c01 * (1 - ag) + c11 * ag) * ab) * 255;
          if (c === 0) r = r + (v - r) * la; else if (c === 1) g = g + (v - g) * la; else b = b + (v - b) * la;
        }
      }
      if (vg) { const dx = (x - cx) * rr, q = clamp((Math.sqrt(dx * dx + dy * dy) - 0.35) / 0.65), f = q * q * (3 - 2 * q); if (vg > 0) { const m = 1 - vg * 0.85 * f; r *= m; g *= m; b *= m; } else { const m = -vg * 0.6 * f; r += (255 - r) * m; g += (255 - g) * m; b += (255 - b) * m; } }
      if (gr) { s = (s * 16807) % 2147483647; const n = ((s / 2147483647) - 0.5) * gr * 70; r += n; g += n; b += n; }
      d[j] = r; d[j + 1] = g; d[j + 2] = b;
    }
  }
  if (p.sharpen > 0) sharpen(img, p.sharpen / 100);
}
function sharpen(img: ImageData, k: number) {
  const { width: W, height: H, data: d } = img, src = new Uint8ClampedArray(d), a = k * 0.9;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const j = (y * W + x) * 4; if (!d[j + 3]) continue;
    for (let c = 0; c < 3; c++) { const v = src[j + c]; d[j + c] = v + a * (4 * v - src[j - 4 + c] - src[j + 4 + c] - src[j - W * 4 + c] - src[j + W * 4 + c]); }
  }
}

/** Chroma key: removes a colour (green screen) with tolerance, soft edge and spill suppression. */
export function chromaKey(img: ImageData, key: [number, number, number], tol: number, soft: number, spill: number) {
  const d = img.data, [kr, kg, kb] = key;
  const ky = 0.299 * kr + 0.587 * kg + 0.114 * kb, kcb = kb - ky, kcr = kr - ky, kl = Math.hypot(kcb, kcr) || 1;
  const t0 = (tol / 100) * 150, t1 = t0 + 4 + (soft / 100) * 140, dom = kg >= kr && kg >= kb ? 1 : kb >= kr ? 2 : 0;
  for (let j = 0; j < d.length; j += 4) {
    if (!d[j + 3]) continue;
    const r = d[j], g = d[j + 1], b = d[j + 2], y = 0.299 * r + 0.587 * g + 0.114 * b;
    const dist = Math.hypot(b - y - kcb, r - y - kcr) + Math.abs(y - ky) * 0.15;
    const a = dist <= t0 ? 0 : dist >= t1 ? 1 : (dist - t0) / (t1 - t0);
    d[j + 3] = d[j + 3] * a;
    if (spill > 0 && a > 0) {
      const ch = [r, g, b], o = ch.filter((_, i) => i !== dom), lim = Math.max(o[0], o[1]);
      if (ch[dom] > lim) d[j + dom] = ch[dom] - (ch[dom] - lim) * (spill / 100);
    }
    void kl;
  }
}
/** Pixelates in blocks of `size` px. */
export function mosaic(g: OffscreenCanvasRenderingContext2D, W: number, H: number, size: number) {
  const s = Math.max(2, Math.round(size)), w = Math.max(1, Math.round(W / s)), h = Math.max(1, Math.round(H / s));
  const t = new OffscreenCanvas(w, h), tg = t.getContext('2d')!;
  tg.imageSmoothingEnabled = true; tg.drawImage(g.canvas, 0, 0, w, h);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'copy'; g.imageSmoothingEnabled = false; g.drawImage(t, 0, 0, W, H); g.restore();
}

/** Built-in looks (our own settings, not copies of paid presets). */
export const LOOKS: { id: string; hu: string; en: string; g: Partial<GradeP> }[] = [
  { id: 'natural', hu: 'Természetes', en: 'Natural', g: { contrast: 8, vibrance: 15, highlights: -10, shadows: 8 } },
  { id: 'film', hu: 'Filmes', en: 'Cinematic', g: { contrast: 18, sat: -12, fade: 12, highlights: -20, wheels: { sh: [190, 45], mid: [0, 0], hi: [35, 40] } } },
  { id: 'tealorange', hu: 'Kékeszöld–narancs', en: 'Teal & orange', g: { contrast: 20, vibrance: 10, wheels: { sh: [185, 70], mid: [0, 0], hi: [30, 60] } } },
  { id: 'warm', hu: 'Meleg nyár', en: 'Warm summer', g: { temp: 35, vibrance: 20, exposure: 3, shadows: 10 } },
  { id: 'cool', hu: 'Hideg reggel', en: 'Cool morning', g: { temp: -30, tint: 5, contrast: 6, sat: -8 } },
  { id: 'vintage', hu: 'Vintage', en: 'Vintage', g: { fade: 35, sat: -25, temp: 18, contrast: -8, grain: 25, vignette: 25 } },
  { id: 'bw', hu: 'Fekete-fehér', en: 'Black & white', g: { sat: -100, contrast: 25, grain: 10 } },
  { id: 'noir', hu: 'Noir', en: 'Noir', g: { sat: -100, contrast: 55, blacks: -30, vignette: 45, grain: 18 } },
  { id: 'punchy', hu: 'Élénk', en: 'Punchy', g: { contrast: 28, vibrance: 35, sat: 8, sharpen: 25 } },
  { id: 'matte', hu: 'Matt', en: 'Matte', g: { fade: 40, contrast: -12, sat: -10 } },
  { id: 'night', hu: 'Éjszaka', en: 'Night', g: { temp: -40, exposure: -8, contrast: 20, sat: -20, wheels: { sh: [220, 50], mid: [0, 0], hi: [0, 0] } } },
  { id: 'vhs', hu: 'VHS', en: 'VHS', g: { sat: 20, fade: 22, temp: 10, grain: 45, sharpen: 0, contrast: -5, vignette: 30 } }
];
