// FaceApp-style portrait tools working from the 478-point face mesh: reshaping (liquify driven by landmarks), skin
// retouch, blemishes, under-eye, teeth, eyes, makeup, hair colour, portrait light and glasses. Everything runs on the
// phone on a crop around the face; the result is placed on its own layer.
import { hex2rgb, hsl2rgb, rgb2hsl } from './pixels';

export const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const LIPS_OUT = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const LIPS_IN = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
const EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
const UPPER_R = [33, 246, 161, 160, 159, 158, 157, 173, 133], UPPER_L = [263, 466, 388, 387, 386, 385, 384, 398, 362];
const LOWER_R = [33, 7, 163, 144, 145, 153, 154, 155, 133], LOWER_L = [263, 249, 390, 373, 374, 380, 381, 382, 362];
const BROW_R = [46, 53, 52, 65, 55, 107, 66, 105, 63, 70], BROW_L = [276, 283, 282, 295, 285, 336, 296, 334, 293, 300];
const JAW_R = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148], JAW_L = [454, 323, 361, 288, 397, 365, 379, 378, 400, 377];

export type LightKind = 'none' | 'studio' | 'window' | 'dramatic' | 'golden' | 'cool';
export type GlassesKind = 'none' | 'round' | 'aviator' | 'wayfarer' | 'cateye';
export interface FaceParams {
  smooth: number; blemish: number; underEye: number; teeth: number; eyeBright: number;
  eyeColor: string | null; eyeAmt: number;
  lips: string; lipsAmt: number; gloss: number; blush: string; blushAmt: number; shadow: string; shadowAmt: number; liner: number; brows: number; contour: number;
  slim: number; chin: number; nose: number; eyes: number; lipsSize: number; smile: number; forehead: number;
  hair: string; hairAmt: number;
  light: LightKind; lightAmt: number;
  glasses: GlassesKind; glassesColor: string; glassesTint: number;
}
export const FACE_DEFAULTS: FaceParams = {
  smooth: 0, blemish: 0, underEye: 0, teeth: 0, eyeBright: 0, eyeColor: null, eyeAmt: 70,
  lips: '#b3243f', lipsAmt: 0, gloss: 0, blush: '#e8657a', blushAmt: 0, shadow: '#7a4a8a', shadowAmt: 0, liner: 0, brows: 0, contour: 0,
  slim: 0, chin: 0, nose: 0, eyes: 0, lipsSize: 0, smile: 0, forehead: 0,
  hair: '#8a3b1e', hairAmt: 0, light: 'none', lightAmt: 50, glasses: 'none', glassesColor: '#1a1a1a', glassesTint: 0
};
export const PERFECT: Partial<FaceParams> = { smooth: 45, blemish: 70, underEye: 40, teeth: 35, eyeBright: 30, light: 'studio', lightAmt: 30 };

type P = [number, number];
const pt = (pts: number[], i: number): P => [pts[i * 2], pts[i * 2 + 1]];
const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Face width (cheek to cheek) — the unit for every size here. */
export const faceWidth = (pts: number[]) => dist(pt(pts, 234), pt(pts, 454));

// ---- warping --------------------------------------------------------------------------------------------
type WarpOp = { k: 'move'; c: P; d: P; r: number } | { k: 'mag'; c: P; r: number; a: number };
function warpOps(pts: number[], p: FaceParams): WarpOp[] {
  const fw = faceWidth(pts), ops: WarpOp[] = [];
  const top = pt(pts, 10), chin = pt(pts, 152), up: P = [(top[0] - chin[0]) / dist(top, chin), (top[1] - chin[1]) / dist(top, chin)];
  const axis = (q: P): P => { const c = pt(pts, 168), t = (q[0] - c[0]) * up[0] + (q[1] - c[1]) * up[1]; return [c[0] + up[0] * t, c[1] + up[1] * t]; };
  if (p.slim) for (const i of [...JAW_R, ...JAW_L]) { const q = pt(pts, i), a = axis(q), L = dist(q, a) || 1, k = (p.slim / 100) * fw * 0.05 * (i === 234 || i === 454 ? 0.5 : 1); ops.push({ k: 'move', c: q, d: [((a[0] - q[0]) / L) * k, ((a[1] - q[1]) / L) * k], r: fw * 0.16 }); }
  if (p.chin) ops.push({ k: 'move', c: chin, d: [-up[0] * (p.chin / 100) * fw * 0.07, -up[1] * (p.chin / 100) * fw * 0.07], r: fw * 0.22 });
  if (p.forehead) ops.push({ k: 'move', c: top, d: [up[0] * (p.forehead / 100) * fw * 0.07, up[1] * (p.forehead / 100) * fw * 0.07], r: fw * 0.35 });
  if (p.nose) { const nc = pt(pts, 1); for (const i of [48, 278, 129, 358]) { const q = pt(pts, i), L = dist(q, nc) || 1, k = -(p.nose / 100) * fw * 0.03; ops.push({ k: 'move', c: q, d: [((q[0] - nc[0]) / L) * k, ((q[1] - nc[1]) / L) * k], r: fw * 0.08 }); } }
  if (p.eyes) for (const i of [468, 473]) ops.push({ k: 'mag', c: pt(pts, i), r: fw * 0.14, a: (p.eyes / 100) * 0.3 });
  if (p.lipsSize) ops.push({ k: 'mag', c: mid(pt(pts, 13), pt(pts, 14)), r: dist(pt(pts, 61), pt(pts, 291)) * 0.8, a: (p.lipsSize / 100) * 0.22 });
  if (p.smile) for (const [i, j] of [[61, 291], [291, 61]]) { const q = pt(pts, i), o = pt(pts, j), L = dist(q, o) || 1, k = (p.smile / 100) * fw * 0.025; ops.push({ k: 'move', c: q, d: [up[0] * k + ((q[0] - o[0]) / L) * k * 0.4, up[1] * k + ((q[1] - o[1]) / L) * k * 0.4], r: fw * 0.09 }); }
  return ops;
}
const fall = (d2: number, r: number) => { const u = d2 / (r * r); return u >= 1 ? 0 : (1 - u) * (1 - u); };
/** Where each output pixel samples from (inverse warp, approximate). */
function srcOf(x: number, y: number, ops: WarpOp[]): P {
  let sx = x, sy = y;
  for (const o of ops) {
    if (o.k === 'move') { const w = fall((x - o.c[0] - o.d[0]) ** 2 + (y - o.c[1] - o.d[1]) ** 2, o.r); sx -= o.d[0] * w; sy -= o.d[1] * w; }
    else { const dx = x - o.c[0], dy = y - o.c[1], w = fall(dx * dx + dy * dy, o.r); const s = 1 / (1 + o.a * w); sx += dx * (s - 1); sy += dy * (s - 1); }
  }
  return [sx, sy];
}
/** Moves the landmarks the same way the warp moves the picture. */
function warpPoints(pts: number[], ops: WarpOp[]): number[] {
  const out = pts.slice();
  for (let i = 0; i < out.length; i += 2) {
    let x = pts[i], y = pts[i + 1];
    for (const o of ops) {
      if (o.k === 'move') { const w = fall((x - o.c[0]) ** 2 + (y - o.c[1]) ** 2, o.r); x += o.d[0] * w; y += o.d[1] * w; }
      else { const dx = x - o.c[0], dy = y - o.c[1], w = fall(dx * dx + dy * dy, o.r); x += dx * o.a * w; y += dy * o.a * w; }
    }
    out[i] = x; out[i + 1] = y;
  }
  return out;
}
function warp(img: ImageData, ops: WarpOp[]): ImageData {
  if (!ops.length) return img;
  const { width: W, height: H, data: s } = img, out = new ImageData(W, H), d = out.data;
  // only pixels near an op move
  const R = ops.map((o) => ({ x0: Math.max(0, Math.floor(o.c[0] - o.r * 1.4)), y0: Math.max(0, Math.floor(o.c[1] - o.r * 1.4)), x1: Math.min(W, Math.ceil(o.c[0] + o.r * 1.4)), y1: Math.min(H, Math.ceil(o.c[1] + o.r * 1.4)) }));
  d.set(s);
  const x0 = Math.min(...R.map((r) => r.x0)), y0 = Math.min(...R.map((r) => r.y0)), x1 = Math.max(...R.map((r) => r.x1)), y1 = Math.max(...R.map((r) => r.y1));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const [sx0, sy0] = srcOf(x, y, ops);
    if (Math.abs(sx0 - x) < 0.01 && Math.abs(sy0 - y) < 0.01) continue;
    const sx = Math.max(0, Math.min(W - 1.001, sx0)), sy = Math.max(0, Math.min(H - 1.001, sy0)), xi = Math.floor(sx), yi = Math.floor(sy), fx = sx - xi, fy = sy - yi;
    const i00 = (yi * W + xi) * 4, i10 = i00 + 4, i01 = i00 + W * 4, i11 = i01 + 4, o = (y * W + x) * 4;
    for (let c = 0; c < 4; c++) d[o + c] = (s[i00 + c] * (1 - fx) + s[i10 + c] * fx) * (1 - fy) + (s[i01 + c] * (1 - fx) + s[i11 + c] * fx) * fy;
  }
  return out;
}

// ---- masks ----------------------------------------------------------------------------------------------
type Ctx = OffscreenCanvasRenderingContext2D;
function maskOf(W: number, H: number, draw: (g: Ctx) => void, blur = 0): Float32Array {
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true })!;
  if (blur > 0) g.filter = `blur(${blur}px)`;
  g.fillStyle = '#fff'; g.strokeStyle = '#fff'; draw(g);
  const d = g.getImageData(0, 0, W, H).data, m = new Float32Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] / 255;
  return m;
}
const poly = (g: Ctx, pts: number[], idx: number[]) => { g.moveTo(pts[idx[0] * 2], pts[idx[0] * 2 + 1]); for (const i of idx.slice(1)) g.lineTo(pts[i * 2], pts[i * 2 + 1]); g.closePath(); };
function blurred(img: ImageData, r: number): Uint8ClampedArray {
  const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d', { willReadFrequently: true })!;
  const s = new OffscreenCanvas(img.width, img.height); s.getContext('2d')!.putImageData(img, 0, 0);
  g.filter = `blur(${Math.max(0.5, r)}px)`; g.drawImage(s, 0, 0);
  return g.getImageData(0, 0, img.width, img.height).data;
}
const lum = (d: ArrayLike<number>, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/** Applies all face tools to a crop. pts: landmarks in crop px. hair: optional 0…1 hair mask of the crop. */
export function renderFace(src: ImageData, pts0: number[], p: FaceParams, hair?: Float32Array | null): ImageData {
  const W = src.width, H = src.height;
  const ops = warpOps(pts0, p);
  // always work on a copy: the caller keeps reusing `src` for every preview
  let img = ops.length ? warp(src, ops) : new ImageData(new Uint8ClampedArray(src.data), W, H);
  const pts = ops.length ? warpPoints(pts0, ops) : pts0;
  const fw = faceWidth(pts), d = img.data;
  const sel = (fn: (g: Ctx) => void, b: number) => maskOf(W, H, (g) => { g.beginPath(); fn(g); g.fill(); }, b);
  // skin: face oval minus eyes, brows and lips
  const needSkin = p.smooth || p.blemish || p.contour;
  let skin: Float32Array | null = null;
  if (needSkin) {
    skin = maskOf(W, H, (g) => {
      g.beginPath(); poly(g, pts, FACE_OVAL); g.fill();
      g.globalCompositeOperation = 'destination-out'; g.lineWidth = fw * 0.03; g.lineJoin = 'round';
      for (const ring of [EYE_R, EYE_L, BROW_R, BROW_L, LIPS_OUT]) { g.beginPath(); poly(g, pts, ring); g.fill(); g.stroke(); }
    }, fw * 0.02);
  }
  if (p.smooth && skin) {
    const b = blurred(img, fw * 0.012), k = p.smooth / 100;
    for (let i = 0; i < W * H; i++) {
      const w = skin[i] * k; if (w <= 0.003) continue;
      const j = i * 4, diff = Math.abs(lum(d, j) - lum(b, j)), keep = Math.max(0, Math.min(1, (diff - 10) / 25)); // keep real edges
      const ww = w * (1 - keep) * 0.92;
      for (let c = 0; c < 3; c++) d[j + c] += (b[j + c] - d[j + c]) * ww;
    }
  }
  if (p.blemish && skin) {
    const b = blurred(img, fw * 0.035), k = p.blemish / 100;
    const spot = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) { const j = i * 4, df = lum(b, j) - lum(d, j); spot[i] = skin[i] * Math.max(0, Math.min(1, (df - 5) / 14)); }
    // grow the spots a little so their rims go too
    const sc = new OffscreenCanvas(W, H), sg = sc.getContext('2d', { willReadFrequently: true })!, id = new ImageData(W, H);
    for (let i = 0; i < W * H; i++) id.data[i * 4 + 3] = Math.round(Math.min(1, spot[i] * 2) * 255);
    sg.putImageData(id, 0, 0); const g2 = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!; g2.filter = `blur(${Math.max(1, fw * 0.006)}px)`; g2.drawImage(sc, 0, 0);
    const m = g2.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) { const w = Math.min(1, (m[i * 4 + 3] / 255) * 1.6) * k; if (w < 0.01) continue; const j = i * 4; for (let c = 0; c < 3; c++) d[j + c] += (b[j + c] - d[j + c]) * w; }
  }
  if (p.underEye) {
    const off = (idx: number[]) => { const o: number[] = []; for (const i of idx) o.push(pts[i * 2], pts[i * 2 + 1] + fw * 0.07); return o; };
    const m = sel((g) => { for (const L of [LOWER_R, LOWER_L]) { const a = L.map((i) => [pts[i * 2], pts[i * 2 + 1] + fw * 0.012]), b2 = off(L); g.moveTo(a[0][0], a[0][1]); for (const q of a) g.lineTo(q[0], q[1]); for (let i = b2.length - 2; i >= 0; i -= 2) g.lineTo(b2[i], b2[i + 1]); g.closePath(); } }, fw * 0.03);
    // lift the dark band up to the brightness of the cheek just below it, instead of painting it lighter
    const cheek = sel((g) => { for (const L of [LOWER_R, LOWER_L]) { const a = L.map((i) => [pts[i * 2], pts[i * 2 + 1] + fw * 0.1]); g.moveTo(a[0][0], a[0][1]); for (const q of a) g.lineTo(q[0], q[1]); for (let i = a.length - 1; i >= 0; i--) g.lineTo(a[i][0], a[i][1] + fw * 0.06); g.closePath(); } }, 0);
    let sum = 0, n = 0; for (let i = 0; i < W * H; i++) if (cheek[i] > 0.5) { sum += lum(d, i * 4); n++; }
    const ref = n ? sum / n : 0, b = blurred(img, fw * 0.012), k = p.underEye / 100;
    if (n) for (let i = 0; i < W * H; i++) {
      const w = m[i] * k; if (w < 0.01) continue;
      const j = i * 4, lift = Math.max(0, ref - lum(b, j)) * w * 0.85;
      for (let c = 0; c < 3; c++) { const v = d[j + c] + (b[j + c] - d[j + c]) * w * 0.5; d[j + c] = v + lift; }
    }
  }
  if (p.contour && skin) {
    const k = p.contour / 100;
    const shade = maskOf(W, H, (g) => { g.lineCap = 'round'; g.lineWidth = fw * 0.09; for (const [a, b2] of [[234, 61], [454, 291]]) { const A = pt(pts, a), B = pt(pts, b2); g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(A[0] + (B[0] - A[0]) * 0.55, A[1] + (B[1] - A[1]) * 0.55); g.stroke(); } g.lineWidth = fw * 0.06; g.beginPath(); for (const i of [...JAW_R.slice(3), ...JAW_L.slice(3).reverse()]) g.lineTo(pts[i * 2], pts[i * 2 + 1]); g.stroke(); }, fw * 0.05);
    const hi = maskOf(W, H, (g) => { g.lineCap = 'round'; g.lineWidth = fw * 0.05; const a = pt(pts, 168), b2 = pt(pts, 4); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b2[0], b2[1]); g.stroke(); const f = pt(pts, 151); g.beginPath(); g.arc(f[0], f[1], fw * 0.06, 0, Math.PI * 2); g.fill(); }, fw * 0.04);
    for (let i = 0; i < W * H; i++) { const j = i * 4, s = shade[i] * (skin[i] || 0.6) * k * 0.22, h = hi[i] * k * 0.16; for (let c = 0; c < 3; c++) { let v = d[j + c] * (1 - s) * (c === 2 ? 0.98 : 1); v += (255 - v) * h; d[j + c] = v; } }
  }
  // teeth
  if (p.teeth) {
    const m = sel((g) => poly(g, pts, LIPS_IN), fw * 0.004), k = p.teeth / 100;
    for (let i = 0; i < W * H; i++) { if (m[i] < 0.02) continue; const j = i * 4; let [h, s, l] = rgb2hsl(d[j], d[j + 1], d[j + 2]); if (l < 0.3) continue; const w = m[i] * k * Math.min(1, (l - 0.3) * 4); s *= 1 - 0.7 * w; l = l + (1 - l) * 0.25 * w; const [r, g, b] = hsl2rgb(h, s, l); d[j] = r; d[j + 1] = g; d[j + 2] = b; }
  }
  // eyes: whites and iris colour
  if (p.eyeBright || p.eyeColor) {
    const eyes = sel((g) => { poly(g, pts, EYE_R); poly(g, pts, EYE_L); }, fw * 0.003);
    const irisR = (c: number, a: number) => dist(pt(pts, c), pt(pts, a)) * 1.05;
    const iris = maskOf(W, H, (g) => { for (const [c, a] of [[468, 469], [473, 474]]) { g.beginPath(); g.arc(pts[c * 2], pts[c * 2 + 1], irisR(c, a), 0, Math.PI * 2); g.fill(); } }, fw * 0.003);
    const pupil = maskOf(W, H, (g) => { for (const [c, a] of [[468, 469], [473, 474]]) { g.beginPath(); g.arc(pts[c * 2], pts[c * 2 + 1], irisR(c, a) * 0.38, 0, Math.PI * 2); g.fill(); } }, fw * 0.003);
    const tgt = p.eyeColor ? rgb2hsl(...hex2rgb(p.eyeColor)) : null, kb = p.eyeBright / 100, kc = p.eyeAmt / 100;
    for (let i = 0; i < W * H; i++) {
      const e = eyes[i]; if (e < 0.02) continue;
      const j = i * 4, ir = Math.min(e, iris[i]), white = e * (1 - iris[i]);
      let [h, s, l] = rgb2hsl(d[j], d[j + 1], d[j + 2]);
      if (kb && white > 0.02) { s *= 1 - 0.5 * kb * white; l = l + (1 - l) * 0.22 * kb * white; }
      if (kb && ir > 0.02) l = l + (1 - l) * 0.08 * kb * ir;
      if (tgt && ir > 0.02) { const w = ir * (1 - pupil[i]) * kc; h = tgt[0]; s = s + (Math.max(0.35, tgt[1]) - s) * w; l = l + (Math.min(0.7, l * 0.6 + tgt[2] * 0.5) - l) * w * 0.6; }
      const [r, g, b] = hsl2rgb(h, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l))); d[j] = r; d[j + 1] = g; d[j + 2] = b;
    }
  }
  // makeup
  const tintInto = (m: Float32Array, color: string, k: number, mode: 'color' | 'multiply' | 'soft') => {
    const [cr, cg, cb] = hex2rgb(color), [ch, cs, cl] = rgb2hsl(cr, cg, cb);
    for (let i = 0; i < W * H; i++) {
      const w = m[i] * k; if (w < 0.003) continue;
      const j = i * 4;
      let r: number, g: number, b: number;
      if (mode === 'multiply') { r = (d[j] * cr) / 255; g = (d[j + 1] * cg) / 255; b = (d[j + 2] * cb) / 255; }
      else if (mode === 'soft') { const f = (a: number, c: number) => { a /= 255; c /= 255; return 255 * (c < 0.5 ? a - (1 - 2 * c) * a * (1 - a) : a + (2 * c - 1) * ((a <= 0.25 ? ((16 * a - 12) * a + 4) * a : Math.sqrt(a)) - a)); }; r = f(d[j], cr); g = f(d[j + 1], cg); b = f(d[j + 2], cb); }
      else { const [, , l] = rgb2hsl(d[j], d[j + 1], d[j + 2]); [r, g, b] = hsl2rgb(ch, Math.max(cs, 0.25), Math.max(0, Math.min(1, l * 0.75 + cl * 0.25))); }
      d[j] += (r - d[j]) * w; d[j + 1] += (g - d[j + 1]) * w; d[j + 2] += (b - d[j + 2]) * w;
    }
  };
  if (p.lipsAmt || p.gloss) {
    const m = maskOf(W, H, (g) => { g.beginPath(); poly(g, pts, LIPS_OUT); g.fill(); g.globalCompositeOperation = 'destination-out'; g.beginPath(); poly(g, pts, LIPS_IN); g.fill(); }, fw * 0.006);
    if (p.lipsAmt) tintInto(m, p.lips, (p.lipsAmt / 100) * 0.85, 'color');
    if (p.gloss) for (let i = 0; i < W * H; i++) { if (m[i] < 0.05) continue; const j = i * 4, L = lum(d, j) / 255, s = Math.max(0, (L - 0.45) * 2.2) * m[i] * (p.gloss / 100) * 0.6; for (let c = 0; c < 3; c++) d[j + c] += (255 - d[j + c]) * s; }
  }
  if (p.blushAmt) {
    const m = maskOf(W, H, (g) => { for (const [c, o] of [[50, 234], [280, 454]]) { const q = mid(pt(pts, c), pt(pts, o)); g.beginPath(); g.ellipse(q[0], q[1] - fw * 0.02, fw * 0.11, fw * 0.075, 0, 0, Math.PI * 2); g.fill(); } }, fw * 0.06);
    tintInto(m, p.blush, (p.blushAmt / 100) * 0.55, 'soft');
  }
  if (p.shadowAmt) {
    const m = maskOf(W, H, (g) => { for (const [U, B] of [[UPPER_R, BROW_R], [UPPER_L, BROW_L]]) { g.beginPath(); for (const i of U) g.lineTo(pts[i * 2], pts[i * 2 + 1]); const lower = B.slice(5).reverse(); for (const i of lower) { const q = pt(pts, i), e = pt(pts, U[4]); g.lineTo(e[0] + (q[0] - e[0]) * 0.6, e[1] + (q[1] - e[1]) * 0.6); } g.closePath(); g.fill(); } g.globalCompositeOperation = 'destination-out'; g.beginPath(); poly(g, pts, EYE_R); poly(g, pts, EYE_L); g.fill(); }, fw * 0.02);
    tintInto(m, p.shadow, (p.shadowAmt / 100) * 0.6, 'multiply');
  }
  if (p.liner) {
    const m = maskOf(W, H, (g) => { g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = fw * 0.008; for (const [U, outer, dir] of [[UPPER_R, 33, -1], [UPPER_L, 263, 1]] as [number[], number, number][]) { g.beginPath(); for (const i of U) g.lineTo(pts[i * 2], pts[i * 2 + 1] - fw * 0.002); g.stroke(); const o = pt(pts, outer); g.beginPath(); g.moveTo(o[0], o[1]); g.lineTo(o[0] + dir * fw * 0.04, o[1] - fw * 0.02); g.stroke(); } }, fw * 0.002);
    tintInto(m, '#141014', (p.liner / 100) * 0.9, 'multiply');
  }
  if (p.brows) {
    const m = sel((g) => { poly(g, pts, BROW_R); poly(g, pts, BROW_L); }, fw * 0.008);
    tintInto(m, '#3a2a22', (p.brows / 100) * 0.5, 'multiply');
  }
  if (hair && p.hairAmt) {
    const [ch, cs] = rgb2hsl(...hex2rgb(p.hair)), k = p.hairAmt / 100;
    for (let i = 0; i < W * H; i++) { const w = hair[i] * k; if (w < 0.01) continue; const j = i * 4; const [, , l] = rgb2hsl(d[j], d[j + 1], d[j + 2]); const [r, g, b] = hsl2rgb(ch, cs, Math.min(1, l * 1.1 + 0.04)); d[j] += (r - d[j]) * w; d[j + 1] += (g - d[j + 1]) * w; d[j + 2] += (b - d[j + 2]) * w; }
  }
  if (p.light !== 'none' && p.lightAmt) relight(img, pts, p.light, p.lightAmt / 100);
  if (p.glasses !== 'none') img = glasses(img, pts, p.glasses, p.glassesColor, p.glassesTint / 100);
  return img;
}

function relight(img: ImageData, pts: number[], kind: LightKind, k: number) {
  const W = img.width, H = img.height, d = img.data, fw = faceWidth(pts), c = pt(pts, 168);
  const dir: P = kind === 'window' || kind === 'dramatic' ? [-1, -0.2] : [-0.6, -0.8];
  const warm = kind === 'golden' ? [1.08, 1.0, 0.86] : kind === 'cool' ? [0.92, 0.98, 1.08] : [1, 1, 1];
  const face = maskOf(W, H, (g) => { g.beginPath(); poly(g, pts, FACE_OVAL); g.fill(); }, fw * 0.12);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, j = i * 4, u = ((x - c[0]) * dir[0] + (y - c[1]) * dir[1]) / fw; // + towards the light
    const lit = Math.max(-1, Math.min(1, u * 1.6)), f = face[i];
    let gain = 1;
    if (kind === 'studio') gain = 1 + 0.12 * k * f + 0.06 * k * lit * f;
    else if (kind === 'window') gain = 1 + 0.3 * k * lit * (0.4 + 0.6 * f);
    else if (kind === 'dramatic') gain = (1 + 0.35 * k * lit * f) * (1 - 0.45 * k * (1 - f));
    else gain = 1 + 0.08 * k * f;
    for (let ch = 0; ch < 3; ch++) d[j + ch] = Math.max(0, Math.min(255, d[j + ch] * gain * (1 + (warm[ch] - 1) * k)));
  }
}
function glasses(img: ImageData, pts: number[], kind: GlassesKind, color: string, tint: number): ImageData {
  const W = img.width, H = img.height, c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true })!;
  g.putImageData(img, 0, 0);
  const r = pt(pts, 468), l = pt(pts, 473), e = dist(r, l), ang = Math.atan2(l[1] - r[1], l[0] - r[0]), m = mid(r, l);
  const lw = e * 0.042, rx = e * (kind === 'round' ? 0.34 : kind === 'aviator' ? 0.41 : 0.42), ry = e * (kind === 'round' ? 0.34 : kind === 'aviator' ? 0.36 : 0.27);
  g.save(); g.translate(m[0], m[1] + e * 0.04); g.rotate(ang);
  // lens outlines in lens units: u from the nose side (-1) to the temple side (+1), v from top (-1) to bottom (+1)
  const SHAPES: Record<string, number[][]> = {
    aviator: [[-0.95, -0.72], [-0.3, -0.86], [0.5, -0.88], [0.98, -0.7], [1.02, -0.1], [0.82, 0.55], [0.4, 0.92], [-0.2, 0.9], [-0.7, 0.5], [-0.96, -0.1]],
    wayfarer: [[-0.98, -0.82], [0.1, -0.95], [1.04, -1.02], [1.0, -0.2], [0.82, 0.62], [0.35, 0.92], [-0.55, 0.88], [-0.92, 0.35]],
    cateye: [[-0.95, -0.5], [-0.25, -0.82], [0.6, -0.98], [1.16, -1.16], [1.02, -0.1], [0.7, 0.72], [-0.1, 0.95], [-0.8, 0.55]]
  };
  const lens = (cx: number, side: number) => {
    g.beginPath();
    if (kind === 'round') { g.ellipse(cx, 0, rx, ry, 0, 0, Math.PI * 2); return; }
    const q = SHAPES[kind].map(([u, v]) => [cx + side * u * rx, v * ry]), n = q.length;
    // closed Catmull-Rom curve through the points
    g.moveTo(q[0][0], q[0][1]);
    for (let i = 0; i < n; i++) {
      const p0 = q[(i - 1 + n) % n], p1 = q[i], p2 = q[(i + 1) % n], p3 = q[(i + 2) % n];
      g.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
    g.closePath();
  };
  for (const [cx, side] of [[-e / 2, -1], [e / 2, 1]]) {
    lens(cx, side);
    if (tint > 0) { const gr = g.createLinearGradient(0, -ry, 0, ry); gr.addColorStop(0, `rgba(10,10,14,${0.88 * tint})`); gr.addColorStop(1, `rgba(40,40,50,${0.5 * tint})`); g.fillStyle = gr; g.fill(); }
    // a faint reflection, so the lens reads as glass
    g.save(); g.clip(); g.fillStyle = `rgba(255,255,255,${0.06 + 0.1 * tint})`; g.beginPath(); g.moveTo(cx - rx, -ry * 0.2); g.lineTo(cx - rx * 0.2, -ry); g.lineTo(cx + rx * 0.15, -ry); g.lineTo(cx - rx, ry * 0.3); g.fill(); g.restore();
    lens(cx, side); g.lineWidth = kind === 'aviator' ? lw * 0.6 : lw; g.strokeStyle = color; g.lineJoin = 'round'; g.stroke();
  }
  g.lineCap = 'round';
  const bx = e / 2 - rx * 0.93;
  g.beginPath(); g.moveTo(-bx, -ry * 0.45); g.quadraticCurveTo(0, -ry * 0.8, bx, -ry * 0.45); g.lineWidth = lw * 0.7; g.stroke();
  if (kind === 'aviator') { g.beginPath(); g.moveTo(-bx - rx * 0.05, -ry * 0.82); g.lineTo(bx + rx * 0.05, -ry * 0.82); g.lineWidth = lw * 0.45; g.stroke(); }
  g.restore();
  // temples to the sides of the face
  g.lineWidth = lw * 0.6; g.strokeStyle = color; g.lineCap = 'round';
  for (const [i, side] of [[234, -1], [454, 1]] as [number, number][]) { const q = pt(pts, i), s: P = [m[0] + Math.cos(ang) * (side * (e / 2 + rx)) + Math.sin(ang) * ry * 0.5, m[1] + Math.sin(ang) * (side * (e / 2 + rx)) - Math.cos(ang) * ry * 0.5]; g.beginPath(); g.moveTo(s[0], s[1]); g.lineTo(q[0], q[1] - e * 0.12); g.stroke(); }
  return g.getImageData(0, 0, W, H);
}

/** Crop rectangle (doc px) around a face, wide enough for hair and reshaping. */
export function faceCrop(box: [number, number, number, number], W: number, H: number, k = 1.9) {
  const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2 - box[3] * 0.12, s = Math.max(box[2], box[3]) * k;
  const x = Math.max(0, Math.floor(cx - s / 2)), y = Math.max(0, Math.floor(cy - s / 2));
  return { x, y, w: Math.min(W, Math.ceil(cx + s / 2)) - x, h: Math.min(H, Math.ceil(cy + s / 2)) - y };
}
