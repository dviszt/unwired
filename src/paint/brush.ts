// Brush engine: brush presets, procedural brush tips, pressure / tilt response, StreamLine smoothing, symmetry and
// QuickShape. A stroke stamps "dabs" (tinted tip images) into a stroke buffer, which is laid onto the layer when the
// stroke ends, so a stroke never darkens itself beyond the brush opacity (like Procreate).
import { ctxOf, newCanvas, type Cnv, type Rect } from './doc';

export type TipKind = 'round' | 'pencil' | 'chalk' | 'flat' | 'splatter' | 'bristle';
export interface BrushPreset {
  id: string; name: string; group: 'sketch' | 'ink' | 'paint' | 'air' | 'texture' | 'light';
  tip: TipKind; hardness: number;
  size: number; minSize: number;        // px at full pressure; fraction kept at zero pressure
  spacing: number;                      // fraction of the dab diameter
  flow: number; opacity: number;        // per dab, per stroke
  pressureSize: number; pressureOpacity: number; // 0…1 how much pressure drives size / dab opacity
  tiltSize?: number;                    // size multiplier when the pen lies flat (pencil shading)
  follow?: boolean;                     // tip turns with the stroke direction
  jitterSize?: number; jitterAngle?: number; scatter?: number; // 0…1
  taper?: number;                       // px of taper at the stroke start
  smoothing: number;                    // StreamLine 0…1
  glow?: boolean;                       // adds light (Procreate "Light Pen")
}

export const BRUSHES: BrushPreset[] = [
  { id: 'techpen', name: 'Technikai toll', group: 'ink', tip: 'round', hardness: 0.98, size: 10, minSize: 0.75, spacing: 0.08, flow: 1, opacity: 1, pressureSize: 0.25, pressureOpacity: 0, smoothing: 0.35 },
  { id: 'studio', name: 'Tinta', group: 'ink', tip: 'round', hardness: 0.95, size: 18, minSize: 0.08, spacing: 0.06, flow: 1, opacity: 1, pressureSize: 1, pressureOpacity: 0, taper: 26, smoothing: 0.5 },
  { id: 'gel', name: 'Zselés toll', group: 'ink', tip: 'round', hardness: 0.85, size: 14, minSize: 0.4, spacing: 0.07, flow: 1, opacity: 1, pressureSize: 0.6, pressureOpacity: 0.2, smoothing: 0.3 },
  { id: 'pencil', name: '6B ceruza', group: 'sketch', tip: 'pencil', hardness: 0.7, size: 9, minSize: 0.55, spacing: 0.12, flow: 0.55, opacity: 1, pressureSize: 0.35, pressureOpacity: 0.85, tiltSize: 3.2, smoothing: 0.1 },
  { id: 'hb', name: 'HB ceruza', group: 'sketch', tip: 'pencil', hardness: 0.85, size: 5, minSize: 0.7, spacing: 0.12, flow: 0.45, opacity: 0.9, pressureSize: 0.2, pressureOpacity: 0.9, tiltSize: 2.5, smoothing: 0.08 },
  { id: 'charcoal', name: 'Szén', group: 'sketch', tip: 'chalk', hardness: 0.5, size: 30, minSize: 0.45, spacing: 0.1, flow: 0.5, opacity: 1, pressureSize: 0.4, pressureOpacity: 0.8, jitterAngle: 1, tiltSize: 2, smoothing: 0.1 },
  { id: 'marker', name: 'Filctoll', group: 'paint', tip: 'round', hardness: 0.8, size: 26, minSize: 0.85, spacing: 0.05, flow: 0.9, opacity: 0.7, pressureSize: 0.15, pressureOpacity: 0.15, smoothing: 0.25 },
  { id: 'oil', name: 'Olajfesték', group: 'paint', tip: 'bristle', hardness: 0.6, size: 40, minSize: 0.5, spacing: 0.06, flow: 0.8, opacity: 1, pressureSize: 0.5, pressureOpacity: 0.4, follow: true, smoothing: 0.2 },
  { id: 'gouache', name: 'Gouache', group: 'paint', tip: 'flat', hardness: 0.7, size: 36, minSize: 0.4, spacing: 0.05, flow: 0.9, opacity: 1, pressureSize: 0.6, pressureOpacity: 0.3, follow: true, smoothing: 0.25 },
  { id: 'water', name: 'Akvarell', group: 'paint', tip: 'round', hardness: 0.15, size: 60, minSize: 0.5, spacing: 0.08, flow: 0.12, opacity: 0.85, pressureSize: 0.5, pressureOpacity: 0.6, jitterSize: 0.15, smoothing: 0.3 },
  { id: 'softair', name: 'Puha airbrush', group: 'air', tip: 'round', hardness: 0, size: 120, minSize: 1, spacing: 0.05, flow: 0.07, opacity: 1, pressureSize: 0, pressureOpacity: 1, smoothing: 0.1 },
  { id: 'hardair', name: 'Kemény airbrush', group: 'air', tip: 'round', hardness: 0.9, size: 40, minSize: 1, spacing: 0.05, flow: 0.3, opacity: 1, pressureSize: 0, pressureOpacity: 1, smoothing: 0.1 },
  { id: 'spray', name: 'Spray', group: 'texture', tip: 'splatter', hardness: 0.9, size: 80, minSize: 0.6, spacing: 0.25, flow: 0.6, opacity: 1, pressureSize: 0.4, pressureOpacity: 0.6, jitterAngle: 1, scatter: 0.2, smoothing: 0 },
  { id: 'chalk', name: 'Kréta', group: 'texture', tip: 'chalk', hardness: 0.8, size: 24, minSize: 0.6, spacing: 0.15, flow: 0.8, opacity: 1, pressureSize: 0.3, pressureOpacity: 0.5, jitterAngle: 1, scatter: 0.05, smoothing: 0.1 },
  { id: 'lightpen', name: 'Fénytoll', group: 'light', tip: 'round', hardness: 0.3, size: 22, minSize: 0.3, spacing: 0.05, flow: 0.35, opacity: 1, pressureSize: 0.8, pressureOpacity: 0.3, glow: true, smoothing: 0.45 }
];

// ---- tips ----------------------------------------------------------------------------------------------
const TIP = 128;
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const tips = new Map<string, Cnv>();
export function tipOf(kind: TipKind, hardness: number): Cnv {
  const key = `${kind}:${hardness.toFixed(2)}`;
  let c = tips.get(key);
  if (c) return c;
  c = newCanvas(TIP, TIP);
  const g = ctxOf(c), R = TIP / 2;
  seed = 7;
  const round = (alpha = 1) => {
    const gr = g.createRadialGradient(R, R, R * Math.min(0.97, hardness), R, R, R);
    gr.addColorStop(0, `rgba(255,255,255,${alpha})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(R, R, R, 0, Math.PI * 2); g.fill();
  };
  if (kind === 'round') round();
  else if (kind === 'pencil') {
    round();
    // graphite grain: knock out random speckles
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.6})`; g.fillRect(rnd() * TIP, rnd() * TIP, 1 + rnd() * 3, 1 + rnd() * 2); }
  } else if (kind === 'chalk') {
    for (let i = 0; i < 70; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * R * 0.85, x = R + Math.cos(a) * d, y = R + Math.sin(a) * d, r = 3 + rnd() * 10;
      g.fillStyle = `rgba(255,255,255,${0.35 + rnd() * 0.5})`; g.beginPath(); g.ellipse(x, y, r, r * (0.4 + rnd() * 0.6), rnd() * 3, 0, Math.PI * 2); g.fill();
    }
  } else if (kind === 'flat') {
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(R, R, R * 0.96, R * 0.3, 0, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(0,0,0,${0.2 + rnd() * 0.4})`; g.fillRect(0, R - R * 0.3 + rnd() * R * 0.6, TIP, 1 + rnd() * 2); }
  } else if (kind === 'bristle') {
    for (let i = 0; i < 40; i++) {
      const x = R + (rnd() - 0.5) * TIP * 0.9, w = 2 + rnd() * 5, h = R * (0.35 + rnd() * 0.5);
      g.fillStyle = `rgba(255,255,255,${0.4 + rnd() * 0.6})`; g.beginPath(); g.ellipse(x, R, w, h, 0, 0, Math.PI * 2); g.fill();
    }
  } else if (kind === 'splatter') {
    for (let i = 0; i < 140; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * R * 0.95, r = 0.6 + rnd() * rnd() * 5;
      g.fillStyle = '#fff'; g.beginPath(); g.arc(R + Math.cos(a) * d, R + Math.sin(a) * d, r, 0, Math.PI * 2); g.fill();
    }
  }
  tips.set(key, c);
  return c;
}
const tinted = new Map<string, Cnv>();
export function tintedTip(kind: TipKind, hardness: number, color: string): Cnv {
  const key = `${kind}:${hardness.toFixed(2)}:${color}`;
  let c = tinted.get(key);
  if (c) return c;
  if (tinted.size > 40) tinted.clear();
  c = newCanvas(TIP, TIP);
  const g = ctxOf(c);
  g.drawImage(tipOf(kind, hardness), 0, 0);
  g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, TIP, TIP);
  tinted.set(key, c);
  return c;
}

// ---- input → dabs ---------------------------------------------------------------------------------------
export interface PenSample { x: number; y: number; p: number; tilt: number; t: number } // doc px, pressure 0…1, tilt 0 (upright) … 1 (flat), ms
export interface Dab { x: number; y: number; r: number; a: number; angle: number }
export type Symmetry = 'off' | 'vertical' | 'horizontal' | 'quadrant' | 'radial';
export interface StrokeOpts { brush: BrushPreset; size: number; opacity: number; color: string; pressureCurve: number; symmetry: Symmetry; W: number; H: number; streamline?: number }

/** Pressure response: curve < 1 makes light touches stronger, > 1 softer. */
export const curvePressure = (p: number, k: number) => Math.pow(Math.max(0, Math.min(1, p)), k);

export class Stroke {
  raw: PenSample[] = [];
  private sm: PenSample | null = null;
  private last: { x: number; y: number; p: number; tilt: number } | null = null;
  private carry = 0; private dist = 0; private angle = 0;
  bounds: Rect | null = null;
  constructor(public o: StrokeOpts) {}
  private radius(p: number, tilt: number) {
    const b = this.o.brush, pr = curvePressure(p, this.o.pressureCurve);
    let r = (this.o.size / 2) * (1 - b.pressureSize * (1 - pr) * (1 - b.minSize));
    if (b.tiltSize) r *= 1 + (b.tiltSize - 1) * Math.pow(tilt, 1.5);
    if (b.taper) r *= Math.min(1, 0.15 + (this.dist / b.taper) * 0.85);
    return Math.max(0.35, r);
  }
  /** Adds a pen sample; returns the dabs to stamp (already mirrored for symmetry). */
  add(s: PenSample): Dab[] {
    this.raw.push(s);
    // StreamLine: follow the pen with lag
    const k = Math.min(0.92, (this.o.streamline ?? this.o.brush.smoothing) * 0.9);
    this.sm = this.sm ? { x: this.sm.x + (s.x - this.sm.x) * (1 - k), y: this.sm.y + (s.y - this.sm.y) * (1 - k), p: this.sm.p + (s.p - this.sm.p) * (1 - k * 0.6), tilt: s.tilt, t: s.t } : { ...s };
    return this.walk(this.sm);
  }
  /** Draws the rest of the lag to where the pen lifted. */
  finish(): Dab[] { const s = this.raw[this.raw.length - 1]; return s ? this.walk(s) : []; }
  private walk(to: { x: number; y: number; p: number; tilt: number }): Dab[] {
    const out: Dab[] = [], b = this.o.brush;
    if (!this.last) { this.last = { ...to }; out.push(...this.stamp(to.x, to.y, to.p, to.tilt)); this.carry = Math.max(0.5, this.radius(to.p, to.tilt) * 2 * b.spacing); return out; }
    const dx = to.x - this.last.x, dy = to.y - this.last.y, d = Math.hypot(dx, dy);
    if (d < 1e-3) return out;
    if (b.follow) { const a = Math.atan2(dy, dx); this.angle += Math.atan2(Math.sin(a - this.angle), Math.cos(a - this.angle)) * 0.5; }
    let t = this.carry;
    while (true) {
      const u = t / d;
      const p = this.last.p + (to.p - this.last.p) * Math.min(1, u), tl = this.last.tilt + (to.tilt - this.last.tilt) * Math.min(1, u);
      const step = Math.max(0.5, this.radius(p, tl) * 2 * b.spacing);
      if (t > d) { this.carry = t - d; break; }
      this.dist += step;
      out.push(...this.stamp(this.last.x + dx * u, this.last.y + dy * u, p, tl));
      t += step;
    }
    this.last = { ...to };
    return out;
  }
  private stamp(x: number, y: number, p: number, tilt: number): Dab[] {
    const b = this.o.brush, pr = curvePressure(p, this.o.pressureCurve);
    let r = this.radius(p, tilt);
    if (b.jitterSize) r *= 1 + (rnd() - 0.5) * 2 * b.jitterSize;
    let angle = b.follow ? this.angle + Math.PI / 2 : 0;
    if (b.jitterAngle) angle += (rnd() - 0.5) * Math.PI * 2 * b.jitterAngle;
    if (b.scatter) { const a = rnd() * Math.PI * 2, s = rnd() * b.scatter * r * 4; x += Math.cos(a) * s; y += Math.sin(a) * s; }
    const a = b.flow * (1 - b.pressureOpacity * (1 - pr));
    const base: Dab = { x, y, r, a, angle };
    const all = mirror(base, this.o.symmetry, this.o.W, this.o.H);
    for (const d of all) this.bounds = unionR(this.bounds, { x: d.x - d.r - 2, y: d.y - d.r - 2, w: d.r * 2 + 4, h: d.r * 2 + 4 });
    return all;
  }
}
const unionR = (a: Rect | null, b: Rect): Rect => { if (!a) return b; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
export function mirror(d: Dab, s: Symmetry, W: number, H: number): Dab[] {
  const cx = W / 2, cy = H / 2;
  switch (s) {
    case 'vertical': return [d, { ...d, x: 2 * cx - d.x, angle: -d.angle }];
    case 'horizontal': return [d, { ...d, y: 2 * cy - d.y, angle: -d.angle }];
    case 'quadrant': return [d, { ...d, x: 2 * cx - d.x }, { ...d, y: 2 * cy - d.y }, { ...d, x: 2 * cx - d.x, y: 2 * cy - d.y }];
    case 'radial': {
      const out: Dab[] = [], n = 8;
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), x = d.x - cx, y = d.y - cy; out.push({ ...d, x: cx + x * c - y * sn, y: cy + x * sn + y * c, angle: d.angle + a }); }
      return out;
    }
    default: return [d];
  }
}

/** Stamps dabs into a context (stroke buffer). */
export function drawDabs(g: OffscreenCanvasRenderingContext2D, dabs: Dab[], brush: BrushPreset, color: string) {
  const tip = tintedTip(brush.tip, brush.hardness, color);
  for (const d of dabs) {
    g.globalAlpha = Math.max(0, Math.min(1, d.a));
    if (d.angle) { g.setTransform(Math.cos(d.angle), Math.sin(d.angle), -Math.sin(d.angle), Math.cos(d.angle), d.x, d.y); g.drawImage(tip, -d.r, -d.r, d.r * 2, d.r * 2); g.setTransform(1, 0, 0, 1, 0, 0); }
    else g.drawImage(tip, d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
  }
  g.globalAlpha = 1;
}

// ---- QuickShape ---------------------------------------------------------------------------------------
export type QuickShape = { kind: 'line'; x0: number; y0: number; x1: number; y1: number } | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number } | { kind: 'rect'; x: number; y: number; w: number; h: number };
/** Recognises a held stroke as a line, an ellipse or a rectangle (like Procreate's QuickShape). */
export function quickShape(pts: PenSample[]): QuickShape | null {
  if (pts.length < 6) return null;
  const a = pts[0], b = pts[pts.length - 1], L = Math.hypot(b.x - a.x, b.y - a.y);
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (len < 20) return null;
  // line: every point near the chord
  if (L > len * 0.85) {
    let dev = 0;
    for (const p of pts) dev = Math.max(dev, Math.abs((b.y - a.y) * p.x - (b.x - a.x) * p.y + b.x * a.y - b.y * a.x) / (L || 1));
    if (dev < Math.max(6, L * 0.06)) return { kind: 'line', x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  }
  // closed shape
  if (L < len * 0.2) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    if (rx < 4 || ry < 4) return null;
    // how far points are from the ellipse vs from the box outline
    let eE = 0, eR = 0;
    for (const p of pts) {
      const u = (p.x - cx) / rx, v = (p.y - cy) / ry;
      eE += Math.abs(Math.hypot(u, v) - 1);
      eR += Math.min(Math.abs(Math.abs(u) - 1), Math.abs(Math.abs(v) - 1)) * (Math.max(Math.abs(u), Math.abs(v)) <= 1.15 ? 1 : 2);
    }
    eE /= pts.length; eR /= pts.length;
    if (eR < eE * 0.7 && eR < 0.12) return { kind: 'rect', x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    if (eE < 0.2) return { kind: 'ellipse', cx, cy, rx, ry };
  }
  return null;
}
/** Points along a QuickShape, for re-stamping the stroke. */
export function shapePoints(s: QuickShape, p: number): PenSample[] {
  const out: PenSample[] = [];
  const push = (x: number, y: number) => out.push({ x, y, p, tilt: 0, t: 0 });
  if (s.kind === 'line') { const n = Math.max(2, Math.ceil(Math.hypot(s.x1 - s.x0, s.y1 - s.y0) / 2)); for (let i = 0; i <= n; i++) push(s.x0 + ((s.x1 - s.x0) * i) / n, s.y0 + ((s.y1 - s.y0) * i) / n); }
  else if (s.kind === 'ellipse') { const n = Math.max(24, Math.ceil((Math.PI * (s.rx + s.ry)) / 2)); for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2; push(s.cx + Math.cos(a) * s.rx, s.cy + Math.sin(a) * s.ry); } }
  else { const c = [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h], [s.x, s.y]]; for (let k = 0; k < 4; k++) { const [ax, ay] = c[k], [bx, by] = c[k + 1], n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 2)); for (let i = k ? 1 : 0; i <= n; i++) push(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n); } }
  return out;
}
