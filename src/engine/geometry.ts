// Crop & geometry maths, shared by the UI and the render worker.
// Order of operations (as seen on screen): orientation (90° rotations and flips) → straighten (rotation about the centre)
// → crop. The crop rectangle is normalised to the oriented, un-straightened frame; straightening turns the image under
// that frame, and the crop is kept inside the turned image.
// Pixel coordinates have y pointing down; a positive angle turns the image clockwise.

export type Orient = [number, number, number, number]; // 2×2 matrix [a b; c d] with entries −1, 0, 1
export interface Rect { x: number; y: number; w: number; h: number; }
export type Aspect = 'free' | 'custom' | 'orig' | '1:1' | '4:5' | '5:4' | '2:3' | '3:2' | '3:4' | '4:3' | '9:16' | '16:9';
export interface Geometry { orient: Orient; angle: number; crop: Rect; aspect: Aspect; ratio?: number; } // ratio: pixel w÷h when aspect = 'custom' (locked)
export type Affine = [number, number, number, number, number, number]; // x' = a x + b y + c ; y' = d x + e y + f

export const ASPECTS: Aspect[] = ['orig', 'free', '1:1', '4:5', '5:4', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'];
export const IDENTITY_GEO: Geometry = { orient: [1, 0, 0, 1], angle: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: 'free' };
const EPS = 1e-6;

export const isIdentityGeo = (g?: Geometry | null): boolean => !g || (g.orient[0] === 1 && g.orient[1] === 0 && g.orient[2] === 0 && g.orient[3] === 1
  && Math.abs(g.angle) < 1e-4 && g.crop.x < EPS && g.crop.y < EPS && g.crop.w > 1 - EPS && g.crop.h > 1 - EPS);

/** Size of the image after 90° rotations. */
export const orientedSize = (W: number, H: number, o: Orient) => (o[0] === 0 ? { w: H, h: W } : { w: W, h: H });

/** Output size in pixels for a source of W×H (frame = true: the whole turned image, used while cropping). */
export function outputSize(W: number, H: number, g: Geometry, frame = false) {
  const { w, h } = orientedSize(W, H, g.orient);
  if (frame) { const b = frameBounds(W, H, g); return { w: Math.max(1, Math.round(b.w)), h: Math.max(1, Math.round(b.h)) }; }
  return { w: Math.max(1, Math.round(g.crop.w * w)), h: Math.max(1, Math.round(g.crop.h * h)) };
}

/** Maps oriented-frame pixels (W'×H', y down) to source pixels (W×H). */
export function frameToSource(W: number, H: number, g: Geometry): Affine {
  const { w: Wo, h: Ho } = orientedSize(W, H, g.orient);
  const t = (g.angle * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  // inverse straighten (rotate by −angle): [c s; −s c]; inverse orientation: transpose
  const [a, b, cc, d] = g.orient;
  const L = [a * c + cc * -s, a * s + cc * c, b * c + d * -s, b * s + d * c]; // Oᵀ · R⁻¹
  const ox = W / 2 - (L[0] * Wo / 2 + L[1] * Ho / 2), oy = H / 2 - (L[2] * Wo / 2 + L[3] * Ho / 2);
  return [L[0], L[1], ox, L[2], L[3], oy];
}
export const apply = (m: Affine, x: number, y: number): [number, number] => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
export const compose = (m: Affine, n: Affine): Affine => // m ∘ n
  [m[0] * n[0] + m[1] * n[3], m[0] * n[1] + m[1] * n[4], m[0] * n[2] + m[1] * n[5] + m[2], m[3] * n[0] + m[4] * n[3], m[3] * n[1] + m[4] * n[4], m[3] * n[2] + m[4] * n[5] + m[5]];

/** Maps output pixels (outW×outH) to source pixels. */
export function outputToSource(W: number, H: number, g: Geometry, outW: number, outH: number, frame = false): Affine {
  const { w: Wo, h: Ho } = orientedSize(W, H, g.orient);
  if (frame) {
    const b = frameBounds(W, H, g);
    return compose(frameToSource(W, H, g), [b.w / outW, 0, b.x, 0, b.h / outH, b.y]);
  }
  const r = g.crop;
  const S: Affine = [(r.w * Wo) / outW, 0, r.x * Wo, 0, (r.h * Ho) / outH, r.y * Ho];
  return compose(frameToSource(W, H, g), S);
}

/** True when every corner of the crop lies on the (turned) image. */
export function cropValid(W: number, H: number, g: Geometry, r: Rect = g.crop): boolean {
  if (r.x < -EPS || r.y < -EPS || r.x + r.w > 1 + EPS || r.y + r.h > 1 + EPS || r.w <= 0 || r.h <= 0) return false;
  const { w: Wo, h: Ho } = orientedSize(W, H, g.orient);
  const m = frameToSource(W, H, g);
  const tol = 1e-4 * Math.max(W, H);
  for (const [u, v] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
    const [sx, sy] = apply(m, u * Wo, v * Ho);
    if (sx < -tol || sy < -tol || sx > W + tol || sy > H + tol) return false;
  }
  return true;
}

/** Shrinks the crop about its centre (moving the centre inwards if needed) until it lies on the image. */
export function fitCrop(W: number, H: number, g: Geometry): Geometry {
  if (cropValid(W, H, g)) return g;
  let { x, y, w, h } = g.crop;
  let cx = x + w / 2, cy = y + h / 2;
  const at = (k: number, px: number, py: number): Rect => ({ x: px - (w * k) / 2, y: py - (h * k) / 2, w: w * k, h: h * k });
  if (!cropValid(W, H, g, at(1e-3, cx, cy))) { cx = 0.5; cy = 0.5; }
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (cropValid(W, H, g, at(mid, cx, cy))) lo = mid; else hi = mid; }
  return { ...g, crop: clampRect(at(lo, cx, cy)) };
}

/** Width ÷ height in pixels for an aspect choice (null = free). */
export function aspectRatio(a: Aspect, W: number, H: number, g: Geometry): number | null {
  if (a === 'free') return null;
  if (a === 'custom') return g.ratio && g.ratio > 0 ? g.ratio : null;
  if (a === 'orig') { const o = orientedSize(W, H, g.orient); return o.w / o.h; }
  const [p, q] = a.split(':').map(Number);
  return p / q;
}

/** Largest crop of the given pixel ratio, centred, that fits the turned image. */
export function cropForAspect(W: number, H: number, g: Geometry, aspect: Aspect): Geometry {
  const r = aspectRatio(aspect, W, H, g);
  const next = { ...g, aspect };
  if (r === null) return next;
  const { w: Wo, h: Ho } = orientedSize(W, H, g.orient);
  let w = 1, h = (Wo / r) / Ho;
  if (h > 1) { w = 1 / h; h = 1; }
  return fitCrop(W, H, { ...next, crop: clampRect({ x: (1 - w) / 2, y: (1 - h) / 2, w, h }) });
}

const mul = (m: Orient, o: Orient): Orient => [m[0] * o[0] + m[1] * o[2], m[0] * o[1] + m[1] * o[3], m[2] * o[0] + m[3] * o[2], m[2] * o[1] + m[3] * o[3]];
const SWAP: Partial<Record<Aspect, Aspect>> = { '4:5': '5:4', '5:4': '4:5', '2:3': '3:2', '3:2': '2:3', '3:4': '4:3', '4:3': '3:4', '9:16': '16:9', '16:9': '9:16' };

/** Turns the photo 90° clockwise (dir = 1) or anticlockwise (dir = −1); the crop turns with it. */
export function rotate90(g: Geometry, dir: 1 | -1 = 1): Geometry {
  const R: Orient = dir === 1 ? [0, -1, 1, 0] : [0, 1, -1, 0];
  const c = g.crop;
  const crop = dir === 1 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w };
  return { ...g, orient: mul(R, g.orient), crop, aspect: SWAP[g.aspect] ?? g.aspect, ratio: g.ratio ? 1 / g.ratio : g.ratio };
}

/** Mirrors the photo left–right ('h') or top–bottom ('v') as seen on screen. */
export function flip(g: Geometry, axis: 'h' | 'v'): Geometry {
  const F: Orient = axis === 'h' ? [-1, 0, 0, 1] : [1, 0, 0, -1];
  const c = g.crop;
  const crop = axis === 'h' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h };
  return { ...g, orient: mul(F, g.orient), angle: -g.angle, crop };
}

/** Axis-aligned bounding box (source pixels) of an output rectangle. */
export function sourceBounds(m: Affine, x: number, y: number, w: number, h: number): Rect {
  const pts = [apply(m, x, y), apply(m, x + w, y), apply(m, x, y + h), apply(m, x + w, y + h)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}

/** Accepts geometry read from a project file only if every field is sane; otherwise returns the identity. */
export function sanitizeGeo(g: unknown): Geometry {
  const v = g as Partial<Geometry> | null;
  if (!v || typeof v !== 'object') return IDENTITY_GEO;
  const o = v.orient, c = v.crop;
  const okO = Array.isArray(o) && o.length === 4 && o.every((x) => x === -1 || x === 0 || x === 1) && Math.abs(o[0] * o[3] - o[1] * o[2]) === 1;
  const num = (x: unknown, lo: number, hi: number) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
  const T = 1e-3; // tolerate rounding at the edges, then clamp
  const okC = !!c && num(c.x, -T, 1) && num(c.y, -T, 1) && num(c.w, 0.0005, 1 + T) && num(c.h, 0.0005, 1 + T) && c.x + c.w <= 1 + T && c.y + c.h <= 1 + T;
  if (!okO || !okC || !num(v.angle, -45, 45)) return IDENTITY_GEO;
  const aspect: Aspect = v.aspect === 'custom' && num(v.ratio, 0.05, 20) ? 'custom' : ASPECTS.includes(v.aspect as Aspect) ? (v.aspect as Aspect) : 'free';
  return { orient: [...o] as Orient, angle: v.angle!, crop: clampRect(c!), aspect, ...(aspect === 'custom' ? { ratio: v.ratio } : {}) };
}

export function invert(m: Affine): Affine {
  const det = m[0] * m[4] - m[1] * m[3];
  const a = m[4] / det, b = -m[1] / det, d = -m[3] / det, e = m[0] / det;
  return [a, b, -(a * m[2] + b * m[5]), d, e, -(d * m[2] + e * m[5])];
}
/** Bounding box, in oriented-frame pixels, of the whole turned image (larger than the frame when straightened). */
export function frameBounds(W: number, H: number, g: Geometry): Rect {
  const inv = invert(frameToSource(W, H, g));
  return sourceBounds(inv, 0, 0, W, H);
}

/** Grows the crop about its centre (keeping its shape) as far as the frame and the turned image allow. */
export function maximizeCrop(W: number, H: number, g: Geometry, maxScale = Infinity): Geometry {
  const c = g.crop, cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  const at = (k: number): Rect => ({ x: cx - (c.w * k) / 2, y: cy - (c.h * k) / 2, w: c.w * k, h: c.h * k });
  const ok = (k: number) => { const r = at(k); return r.x >= -EPS && r.y >= -EPS && r.x + r.w <= 1 + EPS && r.y + r.h <= 1 + EPS && cropValid(W, H, g, r); };
  let lo = 1, hi = Math.min(maxScale, 1 / Math.max(c.w, c.h) + 1e-3);
  if (hi <= 1) return g;
  if (!ok(lo)) return fitCrop(W, H, g);
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return { ...g, crop: clampRect(at(lo)) };
}

/** Removes floating-point overshoot so a rectangle lies within 0…1. */
export function clampRect(r: Rect): Rect {
  const x = Math.min(1, Math.max(0, r.x)), y = Math.min(1, Math.max(0, r.y));
  return { x, y, w: Math.max(0.001, Math.min(1 - x, r.w)), h: Math.max(0.001, Math.min(1 - y, r.h)) };
}
