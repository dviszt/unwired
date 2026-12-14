// Liquify (Procreate / Photoshop): push, twirl, pinch and expand the pixels of a layer with a brush.
import { PaintDoc, ctxOf, newCanvas, clampRect, unionRect, type Cnv, type Rect } from './doc';

export type LiquifyMode = 'push' | 'twirlR' | 'twirlL' | 'pinch' | 'expand';

export class Liquify {
  private img: ImageData | null = null;   // working pixels of the whole layer
  private ov: Cnv | null = null;
  private dirty: Rect | null = null;
  private last: { x: number; y: number } | null = null;
  private id = '';
  constructor(private doc: PaintDoc) {}
  get active() { return !!this.img; }
  begin(id: string, x: number, y: number) {
    const l = this.doc.layer(id);
    if (!l || l.kind !== 'raster' || l.locked) return false;
    this.id = id;
    this.img = ctxOf(this.doc.canvasOf(id)).getImageData(0, 0, this.doc.W, this.doc.H);
    this.ov = newCanvas(this.doc.W, this.doc.H); ctxOf(this.ov).putImageData(this.img, 0, 0);
    this.doc.overrides.set(id, this.ov);
    this.last = { x, y }; this.dirty = null;
    return true;
  }
  /** One brush step to (x, y). size: radius in px, strength 0…1, pressure 0…1. */
  step(x: number, y: number, mode: LiquifyMode, size: number, strength: number, pressure: number) {
    if (!this.img || !this.last) return;
    const dx = x - this.last.x, dy = y - this.last.y, dist = Math.hypot(dx, dy);
    const steps = mode === 'push' ? Math.max(1, Math.ceil(dist / Math.max(2, size * 0.15))) : 1;
    for (let s = 1; s <= steps; s++) {
      const cx = this.last.x + (dx * s) / steps, cy = this.last.y + (dy * s) / steps;
      this.dab(cx, cy, dx / steps, dy / steps, mode, size, strength * (0.35 + 0.65 * pressure));
    }
    this.last = { x, y };
  }
  private dab(cx: number, cy: number, mx: number, my: number, mode: LiquifyMode, r: number, k: number) {
    const W = this.doc.W, H = this.doc.H, rc = clampRect({ x: cx - r - 1, y: cy - r - 1, w: 2 * r + 2, h: 2 * r + 2 }, W, H);
    if (!rc) return;
    const d = this.img!.data, src = new Uint8ClampedArray(rc.w * rc.h * 4);
    for (let yy = 0; yy < rc.h; yy++) src.set(d.subarray(((rc.y + yy) * W + rc.x) * 4, ((rc.y + yy) * W + rc.x + rc.w) * 4), yy * rc.w * 4);
    const sample = (sx: number, sy: number, o: number) => {
      sx -= rc.x; sy -= rc.y;
      sx = Math.max(0, Math.min(rc.w - 1.001, sx)); sy = Math.max(0, Math.min(rc.h - 1.001, sy));
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, i00 = (y0 * rc.w + x0) * 4, i10 = i00 + 4, i01 = i00 + rc.w * 4, i11 = i01 + 4;
      for (let c = 0; c < 4; c++) d[o + c] = (src[i00 + c] * (1 - fx) + src[i10 + c] * fx) * (1 - fy) + (src[i01 + c] * (1 - fx) + src[i11 + c] * fx) * fy;
    };
    const tw = (mode === 'twirlR' ? 1 : -1) * 0.12 * k;
    for (let py = rc.y; py < rc.y + rc.h; py++) for (let px = rc.x; px < rc.x + rc.w; px++) {
      const ox = px - cx, oy = py - cy, dd = Math.hypot(ox, oy);
      if (dd >= r) continue;
      const f = Math.pow(1 - (dd / r) * (dd / r), 2) * k;
      let sx = px, sy = py;
      if (mode === 'push') { sx = px - mx * f * 1.4; sy = py - my * f * 1.4; }
      else if (mode === 'twirlR' || mode === 'twirlL') { const a = tw * f, c = Math.cos(a), s = Math.sin(a); sx = cx + ox * c + oy * s; sy = cy - ox * s + oy * c; }
      else if (mode === 'pinch') { const q = 1 + 0.18 * f; sx = cx + ox * q; sy = cy + oy * q; }
      else { const q = 1 - 0.18 * f; sx = cx + ox * q; sy = cy + oy * q; }
      sample(sx, sy, (py * W + px) * 4);
    }
    ctxOf(this.ov!).putImageData(this.img!, 0, 0, rc.x, rc.y, rc.w, rc.h);
    this.dirty = unionRect(this.dirty, rc);
    this.doc.invalidate(rc);
  }
  end(cancel = false) {
    if (!this.img) return;
    const ov = this.ov!, rc = this.dirty, id = this.id;
    this.doc.overrides.delete(id); this.img = null; this.ov = null; this.last = null;
    if (cancel || !rc) { this.doc.invalidate(rc); return; }
    this.doc.editPixels(id, 'layer', rc, 'paint.liquify', (g) => { g.clearRect(rc.x, rc.y, rc.w, rc.h); g.drawImage(ov, rc.x, rc.y, rc.w, rc.h, rc.x, rc.y, rc.w, rc.h); });
  }
}

/** Draws a gradient from a to b (colour → transparent, or two colours) into a canvas, clipped by the selection. */
export function gradientInto(c: Cnv, a: [number, number], b: [number, number], c1: string, c2: string | null, kind: 'linear' | 'radial', sel: Cnv | null) {
  const g = ctxOf(c), W = c.width, H = c.height;
  const t = newCanvas(W, H), tg = ctxOf(t);
  const gr = kind === 'linear' ? tg.createLinearGradient(a[0], a[1], b[0], b[1]) : tg.createRadialGradient(a[0], a[1], 0, a[0], a[1], Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1])));
  gr.addColorStop(0, c1); gr.addColorStop(1, c2 ?? c1 + '00');
  tg.fillStyle = gr; tg.fillRect(0, 0, W, H);
  if (sel) { tg.globalCompositeOperation = 'destination-in'; tg.drawImage(sel, 0, 0); }
  g.drawImage(t, 0, 0);
}
