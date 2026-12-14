// Pixel operations of the paint workspace: selections (shapes, magic wand, colour range), fills and filters
// (hue / saturation / brightness with colour targeting, replace colour, colour balance, levels, gradient map, blur,
// sharpen, noise, bloom). Filters work on ImageData so they run the same on a small preview and at full size.
import { ctxOf, newCanvas, type Cnv, type Rect } from './doc';

export function rgb2hsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hsl2rgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360 / 360;
  if (s <= 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t: number) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}
export const hex2rgb = (h: string): [number, number, number] => { const v = parseInt(h.replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
export const rgb2hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

// ---- selections ---------------------------------------------------------------------------------------
export type SelMode = 'replace' | 'add' | 'subtract' | 'intersect';
/** Combines a new selection shape with the current one. */
export function combine(cur: Cnv | null, shape: Cnv, mode: SelMode, W: number, H: number): Cnv | null {
  if (mode === 'replace' || !cur) return mode === 'subtract' ? cur : shape;
  const out = newCanvas(W, H), g = ctxOf(out);
  g.drawImage(cur, 0, 0);
  g.globalCompositeOperation = mode === 'add' ? 'source-over' : mode === 'subtract' ? 'destination-out' : 'destination-in';
  g.drawImage(shape, 0, 0);
  return out;
}
export function shapeSelection(W: number, H: number, draw: (g: OffscreenCanvasRenderingContext2D) => void, feather = 0): Cnv {
  const c = newCanvas(W, H), g = ctxOf(c);
  if (feather > 0) g.filter = `blur(${feather}px)`;
  g.fillStyle = '#fff'; g.beginPath(); draw(g); g.fill();
  return c;
}
/** Builds a selection canvas from a per-pixel 0…255 mask. */
export function maskToSelection(mask: Uint8Array | Uint8ClampedArray, W: number, H: number): Cnv {
  const c = newCanvas(W, H), img = new ImageData(W, H);
  for (let i = 0, j = 3; i < W * H; i++, j += 4) { img.data[j - 3] = img.data[j - 2] = img.data[j - 1] = 255; img.data[j] = mask[i]; }
  ctxOf(c).putImageData(img, 0, 0);
  return c;
}
const dist2 = (d: Uint8ClampedArray, i: number, r: number, g: number, b: number, a: number) => {
  const dr = d[i] - r, dg = d[i + 1] - g, db = d[i + 2] - b, da = d[i + 3] - a;
  return Math.sqrt((dr * dr + dg * dg + db * db + da * da) / 4);
};
/** Magic wand / ColorDrop: the connected area of similar colour around (x, y). tolerance 0…100. Returns a 0/255 mask. */
export function floodMask(img: ImageData, x: number, y: number, tolerance: number): Uint8Array {
  const { width: W, height: H, data: d } = img, out = new Uint8Array(W * H);
  x = Math.max(0, Math.min(W - 1, Math.round(x))); y = Math.max(0, Math.min(H - 1, Math.round(y)));
  const i0 = (y * W + x) * 4, r = d[i0], g = d[i0 + 1], b = d[i0 + 2], a = d[i0 + 3], tol = (tolerance / 100) * 255;
  const stack = [x, y];
  while (stack.length) {
    const sy = stack.pop()!, sx0 = stack.pop()!;
    let sx = sx0;
    while (sx >= 0 && !out[sy * W + sx] && dist2(d, (sy * W + sx) * 4, r, g, b, a) <= tol) sx--;
    sx++;
    let up = false, dn = false;
    while (sx < W && !out[sy * W + sx] && dist2(d, (sy * W + sx) * 4, r, g, b, a) <= tol) {
      out[sy * W + sx] = 255;
      if (sy > 0) { const ok = !out[(sy - 1) * W + sx] && dist2(d, ((sy - 1) * W + sx) * 4, r, g, b, a) <= tol; if (ok && !up) { stack.push(sx, sy - 1); up = true; } else if (!ok) up = false; }
      if (sy < H - 1) { const ok = !out[(sy + 1) * W + sx] && dist2(d, ((sy + 1) * W + sx) * 4, r, g, b, a) <= tol; if (ok && !dn) { stack.push(sx, sy + 1); dn = true; } else if (!ok) dn = false; }
      sx++;
    }
  }
  return out;
}
/** Grows a 0/255 mask by r px (so fills reach under anti-aliased line edges). */
export function growMask(m: Uint8Array, W: number, H: number, r: number): Uint8Array {
  if (r <= 0) return m;
  const t = new Uint8Array(W * H), o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { let last = -1e9; for (let x = 0; x < W; x++) { if (m[y * W + x]) last = x; if (x - last <= r) t[y * W + x] = 255; } last = 1e9; for (let x = W - 1; x >= 0; x--) { if (m[y * W + x]) last = x; if (last - x <= r) t[y * W + x] = 255; } }
  for (let x = 0; x < W; x++) { let last = -1e9; for (let y = 0; y < H; y++) { if (t[y * W + x]) last = y; if (y - last <= r) o[y * W + x] = 255; } last = 1e9; for (let y = H - 1; y >= 0; y--) { if (t[y * W + x]) last = y; if (last - y <= r) o[y * W + x] = 255; } }
  return o;
}
/** Colour range: every pixel (anywhere) whose colour is close to `rgb`; soft edge. fuzz 0…100. */
export function colorRangeMask(img: ImageData, rgb: [number, number, number], fuzz: number): Uint8Array {
  const { data: d } = img, n = d.length / 4, out = new Uint8Array(n);
  const [h0, s0, l0] = rgb2hsl(...rgb), F = 8 + fuzz * 1.6;
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    if (d[j + 3] < 8) continue;
    const [h, s, l] = rgb2hsl(d[j], d[j + 1], d[j + 2]);
    // compare in a perceptual-ish way: hue matters only when both are coloured
    const sat = Math.min(s, s0);
    const dh = Math.abs(((h - h0 + 540) % 360) - 180) / 180 * 255 * Math.min(1, sat * 3);
    const dist = Math.sqrt(dh * dh * 1.2 + ((s - s0) * 255) ** 2 * 0.5 + ((l - l0) * 255) ** 2 * 0.8);
    out[i] = dist <= F ? 255 : dist >= F * 1.6 ? 0 : Math.round(255 * (1 - (dist - F) / (F * 0.6)));
  }
  return out;
}
/** Expands (r > 0) or contracts (r < 0) a selection, or feathers it. */
export function refineSelection(sel: Cnv, op: 'grow' | 'shrink' | 'feather', px: number): Cnv {
  const W = sel.width, H = sel.height, out = newCanvas(W, H), g = ctxOf(out);
  g.filter = `blur(${Math.max(0.5, px)}px)`; g.drawImage(sel, 0, 0); g.filter = 'none';
  if (op === 'feather') return out;
  const img = g.getImageData(0, 0, W, H), d = img.data, cut = op === 'grow' ? 20 : 235;
  for (let j = 3; j < d.length; j += 4) d[j] = d[j] > cut ? 255 : 0;
  g.putImageData(img, 0, 0);
  return out;
}
export function invertSelection(sel: Cnv | null, W: number, H: number): Cnv {
  const out = newCanvas(W, H), g = ctxOf(out);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  if (sel) { g.globalCompositeOperation = 'destination-out'; g.drawImage(sel, 0, 0); }
  return out;
}

// ---- filters ------------------------------------------------------------------------------------------
export type FilterKind = 'hsb' | 'replace' | 'balance' | 'levels' | 'gradient' | 'blur' | 'sharpen' | 'noise' | 'bloom' | 'invert' | 'mono' | 'posterize';
export interface FilterParams {
  hue?: number; sat?: number; light?: number;            // hsb / replace: shifts; −180…180, −100…100
  colorize?: boolean;                                      // hsb: tint everything with `hue`
  target?: [number, number, number]; fuzz?: number;        // replace / hsb: limit to a colour range
  shadows?: [number, number, number]; mids?: [number, number, number]; highs?: [number, number, number]; // balance: −100…100 (cyan-red, magenta-green, yellow-blue)
  black?: number; white?: number; gamma?: number;          // levels: 0…255, 0.1…5
  stops?: string[];                                        // gradient map colours, dark → light
  radius?: number; amount?: number;                        // blur / sharpen / bloom / noise
  levels?: number;                                         // posterize
}
/** Applies a filter to ImageData in place. scale: size of this image relative to the document (for radii). */
export function applyFilter(img: ImageData, kind: FilterKind, p: FilterParams, scale = 1): void {
  const d = img.data, n = d.length / 4;
  const range = p.target ? colorRangeMask(img, p.target, p.fuzz ?? 30) : null;
  const mix = (i: number, r: number, g: number, b: number, k = 1) => {
    const w = (range ? range[i] / 255 : 1) * k, j = i * 4;
    d[j] += (r - d[j]) * w; d[j + 1] += (g - d[j + 1]) * w; d[j + 2] += (b - d[j + 2]) * w;
  };
  switch (kind) {
    case 'hsb': case 'replace': {
      const dh = p.hue ?? 0, ds = (p.sat ?? 0) / 100, dl = (p.light ?? 0) / 100;
      for (let i = 0; i < n; i++) {
        const j = i * 4; if (d[j + 3] === 0) continue;
        let [h, s, l] = rgb2hsl(d[j], d[j + 1], d[j + 2]);
        if (p.colorize) { h = dh; s = Math.max(0, Math.min(1, 0.5 + ds * 0.5)); } else { h += dh; s = ds >= 0 ? s + (1 - s) * ds * (s > 0.02 ? 1 : 0) : s * (1 + ds); }
        l = dl >= 0 ? l + (1 - l) * dl : l * (1 + dl);
        const [r, g, b] = hsl2rgb(h, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l)));
        mix(i, r, g, b);
      }
      break;
    }
    case 'balance': {
      const sh = p.shadows ?? [0, 0, 0], md = p.mids ?? [0, 0, 0], hi = p.highs ?? [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const j = i * 4, L = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255;
        const ws = Math.max(0, 1 - L * 2.2), wh = Math.max(0, L * 2.2 - 1.2), wm = Math.max(0, 1 - ws - wh);
        const c = [0, 1, 2].map((k) => d[j + k] + ((sh[k] * ws + md[k] * wm + hi[k] * wh) / 100) * 60);
        mix(i, c[0], c[1], c[2]);
      }
      break;
    }
    case 'levels': {
      const b0 = p.black ?? 0, w0 = p.white ?? 255, gm = p.gamma ?? 1, lut = new Uint8Array(256);
      for (let v = 0; v < 256; v++) lut[v] = Math.round(255 * Math.pow(Math.max(0, Math.min(1, (v - b0) / Math.max(1, w0 - b0))), 1 / gm));
      for (let i = 0; i < n; i++) { const j = i * 4; mix(i, lut[d[j]], lut[d[j + 1]], lut[d[j + 2]]); }
      break;
    }
    case 'gradient': {
      const st = (p.stops?.length ? p.stops : ['#000000', '#ffffff']).map(hex2rgb), lut: number[][] = [];
      for (let v = 0; v < 256; v++) { const u = (v / 255) * (st.length - 1), k = Math.min(st.length - 2, Math.floor(u)), f = u - k; lut.push([0, 1, 2].map((c) => st[k][c] + (st[k + 1][c] - st[k][c]) * f)); }
      const amt = (p.amount ?? 100) / 100;
      for (let i = 0; i < n; i++) { const j = i * 4, L = Math.round(0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]), c = lut[L]; mix(i, c[0], c[1], c[2], amt); }
      break;
    }
    case 'invert': for (let i = 0; i < n; i++) { const j = i * 4; mix(i, 255 - d[j], 255 - d[j + 1], 255 - d[j + 2]); } break;
    case 'mono': for (let i = 0; i < n; i++) { const j = i * 4, L = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]; mix(i, L, L, L); } break;
    case 'posterize': { const k = Math.max(2, p.levels ?? 5) - 1; for (let i = 0; i < n; i++) { const j = i * 4; mix(i, Math.round((d[j] / 255) * k) / k * 255, Math.round((d[j + 1] / 255) * k) / k * 255, Math.round((d[j + 2] / 255) * k) / k * 255); } break; }
    case 'noise': {
      const a = (p.amount ?? 20) * 1.2;
      for (let i = 0; i < n; i++) { const j = i * 4, v = (Math.random() - 0.5) * a; mix(i, d[j] + v, d[j + 1] + v, d[j + 2] + v); }
      break;
    }
    case 'blur': case 'sharpen': case 'bloom': {
      const r = Math.max(0.5, (p.radius ?? 6) * scale);
      const src = newCanvas(img.width, img.height); ctxOf(src).putImageData(img, 0, 0);
      const bl = newCanvas(img.width, img.height), bg = ctxOf(bl);
      if (kind === 'bloom') { bg.filter = `brightness(1.6) contrast(1.4) blur(${r}px)`; } else bg.filter = `blur(${r}px)`;
      bg.drawImage(src, 0, 0);
      const b = bg.getImageData(0, 0, img.width, img.height).data, amt = (p.amount ?? (kind === 'sharpen' ? 80 : 100)) / 100;
      for (let i = 0; i < n; i++) {
        const j = i * 4;
        if (kind === 'blur') { mix(i, b[j], b[j + 1], b[j + 2], amt); if (!range) d[j + 3] = d[j + 3] + (b[j + 3] - d[j + 3]) * amt; }
        else if (kind === 'sharpen') mix(i, d[j] + (d[j] - b[j]) * amt * 1.5, d[j + 1] + (d[j + 1] - b[j + 1]) * amt * 1.5, d[j + 2] + (d[j + 2] - b[j + 2]) * amt * 1.5);
        else mix(i, 255 - ((255 - d[j]) * (255 - b[j] * amt)) / 255, 255 - ((255 - d[j + 1]) * (255 - b[j + 1] * amt)) / 255, 255 - ((255 - d[j + 2]) * (255 - b[j + 2] * amt)) / 255);
      }
      break;
    }
  }
}
/** Filters a canvas region, limited by an optional selection (soft). Returns the new pixels for the region. */
export function filterCanvas(c: Cnv, r: Rect, kind: FilterKind, p: FilterParams, sel: Cnv | null, scale = 1): ImageData {
  const g = ctxOf(c), before = g.getImageData(r.x, r.y, r.w, r.h), img = new ImageData(new Uint8ClampedArray(before.data), r.w, r.h);
  applyFilter(img, kind, p, scale);
  if (sel) {
    const s = ctxOf(sel).getImageData(r.x, r.y, r.w, r.h).data, d = img.data, o = before.data;
    for (let j = 0; j < d.length; j += 4) { const w = s[j + 3] / 255; if (w >= 1) continue; for (let k = 0; k < 4; k++) d[j + k] = o[j + k] + (d[j + k] - o[j + k]) * w; }
  }
  return img;
}

export const GRADIENTS: { name: string; stops: string[] }[] = [
  { name: 'Noir', stops: ['#000000', '#ffffff'] },
  { name: 'Duotone', stops: ['#1b1464', '#ff5e8a'] },
  { name: 'Sunset', stops: ['#120024', '#7a1c5a', '#ff7b39', '#ffe9a8'] },
  { name: 'Ocean', stops: ['#001018', '#005a7a', '#3cc7d6', '#e6fffb'] },
  { name: 'Volt', stops: ['#0b0b10', '#3b2a7a', '#d6ff3f'] },
  { name: 'Sepia', stops: ['#1a0f06', '#7a5432', '#f2dfc0'] },
  { name: 'Infra', stops: ['#000033', '#cc0033', '#ffcc00', '#ffffff'] }
];
