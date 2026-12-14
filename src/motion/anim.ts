// Keyframe evaluation: easing curves (incl. cubic bezier like After Effects' graph editor), wiggle and loops.
import { PROP_DEFAULTS, type Ease, type MLayer, type Prop } from './types';

/** Cubic bezier easing (CSS-style control points), solved for x by Newton iterations. */
export function bezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx, cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t: number) => ((ax * t + bx) * t + cx) * t, Y = (t: number) => ((ay * t + by) * t + cy) * t, dX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  let t = x;
  for (let i = 0; i < 8; i++) { const e = X(t) - x, d = dX(t); if (Math.abs(e) < 1e-5) break; if (Math.abs(d) < 1e-6) break; t -= e / d; }
  t = Math.max(0, Math.min(1, t));
  return Y(t);
}
export const EASE_BEZIER: Partial<Record<Ease, [number, number, number, number]>> = {
  in: [0.55, 0, 1, 0.45], out: [0, 0.55, 0.45, 1], inOut: [0.65, 0, 0.35, 1]
};
export function easeOf(e: Ease, u: number, bz?: [number, number, number, number]): number {
  switch (e) {
    case 'linear': return u;
    case 'hold': return 0;
    case 'back': { const c = 1.70158; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); }
    case 'elastic': return u === 0 || u === 1 ? u : Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    case 'bounce': { const n = 7.5625, d = 2.75; let x = u; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; }
    case 'bezier': return bz ? bezier(bz[0], bz[1], bz[2], bz[3], u) : u;
    default: { const b = EASE_BEZIER[e]!; return bezier(b[0], b[1], b[2], b[3], u); }
  }
}
// smooth value noise for wiggle()
const hash = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function noise1(x: number, seed: number) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return (hash(i + seed * 17.3) * (1 - u) + hash(i + 1 + seed * 17.3) * u) * 2 - 1;
}
/** Value of a property at time t (seconds). `seed` makes wiggles of different props / layers differ. */
export function evalProp(p: Prop | undefined, t: number, def = 0, seed = 0): number {
  if (!p) return def;
  let v = p.v;
  const k = p.k;
  if (k && k.length) {
    let tt = t;
    if (p.loop && k.length > 1 && t > k[k.length - 1].t) {
      const t0 = k[0].t, span = k[k.length - 1].t - t0;
      if (span > 0) { const n = Math.floor((t - t0) / span), r = (t - t0) - n * span; tt = p.loop === 'pingpong' && n % 2 === 1 ? t0 + span - r : t0 + r; }
    }
    if (tt <= k[0].t) v = k[0].v;
    else if (tt >= k[k.length - 1].t) v = k[k.length - 1].v;
    else {
      let i = 0; while (i < k.length - 2 && tt >= k[i + 1].t) i++;
      const a = k[i], b = k[i + 1], u = (tt - a.t) / Math.max(1e-6, b.t - a.t);
      v = a.v + (b.v - a.v) * easeOf(a.e, u, a.bz);
    }
  }
  if (p.wiggle && p.wiggle.a) v += (noise1(t * p.wiggle.f, seed) * 0.7 + noise1(t * p.wiggle.f * 2.1, seed + 3) * 0.3) * p.wiggle.a;
  return v;
}
export const val = (l: MLayer, key: string, t: number) => evalProp(l.props[key], t, PROP_DEFAULTS[key] ?? 0, l.id.charCodeAt(1) + key.length * 7);

/** Sets a value at time t: on an animated property it adds or moves the key at t; otherwise changes the constant. */
export function setPropAt(p: Prop | undefined, t: number, v: number, def = 0): Prop {
  const cur: Prop = p ? { ...p, k: p.k ? [...p.k] : undefined } : { v: def };
  if (!cur.k || !cur.k.length) return { ...cur, v };
  const i = cur.k.findIndex((x) => Math.abs(x.t - t) < 1 / 240);
  if (i >= 0) cur.k[i] = { ...cur.k[i], v };
  else { cur.k.push({ t, v, e: 'inOut' }); cur.k.sort((a, b) => a.t - b.t); }
  return cur;
}
/** Turns animation on (a key at t with the current value) or off (keeps the value at t). */
export function toggleAnim(p: Prop | undefined, t: number, def = 0): Prop {
  const now = evalProp(p, t, def);
  if (p?.k?.length) return { v: now, wiggle: p.wiggle };
  return { ...(p ?? { v: def }), v: now, k: [{ t, v: now, e: 'inOut' }] };
}
export const keyTimes = (l: MLayer): number[] => [...new Set(Object.values(l.props).flatMap((p) => (p.k ?? []).map((k) => k.t)))].sort((a, b) => a - b);
