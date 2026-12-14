// Runs one brush / smudge / eraser stroke on the document: stroke buffer, live preview through the layer override,
// selection clipping, alpha lock, layer-mask painting, QuickShape and commit into the undo history.
import { Stroke, drawDabs, quickShape, shapePoints, type BrushPreset, type PenSample, type Symmetry, type Dab, tipOf } from './brush';
import { PaintDoc, ctxOf, newCanvas, clampRect, unionRect, type Cnv, type Rect } from './doc';

export type PaintTool = 'brush' | 'smudge' | 'eraser';
export interface PaintSettings {
  tool: PaintTool; brush: BrushPreset; size: number; opacity: number; color: string;
  pressureCurve: number; symmetry: Symmetry; streamline: number; smudgeStrength: number;
  target: 'layer' | 'mask';
}

export class Painter {
  private stroke: Stroke | null = null;
  private buf: Cnv | null = null;           // stroke buffer (doc size, reused)
  private base: Cnv | null = null;          // the target's pixels at stroke start
  private ov: Cnv | null = null;            // preview pixels shown instead of the target
  private dirty: Rect | null = null;
  private layerId = '';
  private s!: PaintSettings;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private lastMove = 0;
  shaped = false;
  onShape?: () => void;
  private smudgePrev: { x: number; y: number } | null = null;
  constructor(private doc: PaintDoc) {}

  get active() { return !!this.stroke; }

  begin(layerId: string, s: PaintSettings, p: PenSample): boolean {
    const l = this.doc.layer(layerId);
    if (!l || l.locked || !l.visible || (l.kind !== 'raster' && !(s.target === 'mask' && l.mask))) return false;
    this.layerId = layerId; this.s = s; this.shaped = false;
    const W = this.doc.W, H = this.doc.H;
    if (!this.buf || this.buf.width !== W || this.buf.height !== H) this.buf = newCanvas(W, H);
    ctxOf(this.buf).clearRect(0, 0, W, H);
    const target = this.targetCanvas();
    this.base = target;
    this.ov = newCanvas(W, H); ctxOf(this.ov).drawImage(target, 0, 0);
    this.doc.overrides.set(this.ovKey(), this.ov);
    this.dirty = null; this.smudgePrev = null;
    this.stroke = new Stroke({ brush: s.brush, size: s.size, opacity: s.opacity, color: s.color, pressureCurve: s.pressureCurve, symmetry: s.symmetry, W, H, streamline: s.streamline });
    this.add([p]);
    return true;
  }
  private ovKey() { return this.s.target === 'mask' ? this.layerId + '.mask' : this.layerId; }
  private targetCanvas() { return this.s.target === 'mask' ? this.doc.maskOf(this.layerId) : this.doc.canvasOf(this.layerId); }
  private paintColor() {
    if (this.s.target !== 'mask') return this.s.color;
    return this.s.tool === 'eraser' ? '#ffffff' : '#000000'; // on a mask: paint hides, eraser reveals
  }

  add(samples: PenSample[]) {
    if (!this.stroke) return;
    const dabs: Dab[] = [];
    for (const p of samples) dabs.push(...this.stroke.add(p));
    this.render(dabs);
    // QuickShape: holding still at the end turns the stroke into a clean line / ellipse / rectangle
    const last = samples[samples.length - 1];
    const prev = this.stroke.raw[this.stroke.raw.length - 1 - samples.length];
    if (!prev || Math.hypot(last.x - prev.x, last.y - prev.y) > 2) { this.lastMove = performance.now(); clearTimeout(this.holdTimer); this.holdTimer = setTimeout(() => this.tryShape(), 550); }
  }
  private render(dabs: Dab[]) {
    if (!dabs.length || !this.buf || !this.ov) return;
    let r: Rect | null = null;
    for (const d of dabs) r = unionRect(r, { x: d.x - d.r - 2, y: d.y - d.r - 2, w: d.r * 2 + 4, h: d.r * 2 + 4 });
    const rc = r && clampRect(r, this.doc.W, this.doc.H);
    if (!rc) return;
    this.dirty = unionRect(this.dirty, rc);
    if (this.s.tool === 'smudge') { this.smudge(dabs); this.doc.invalidate(rc); return; }
    drawDabs(ctxOf(this.buf), dabs, this.s.brush, this.paintColor());
    this.compose(rc);
  }
  /** Preview = base + stroke buffer (clipped by the selection), the way commit will lay it down. */
  private compose(rc: Rect) {
    const o = ctxOf(this.ov!);
    o.save();
    o.clearRect(rc.x, rc.y, rc.w, rc.h);
    o.drawImage(this.base!, rc.x, rc.y, rc.w, rc.h, rc.x, rc.y, rc.w, rc.h);
    this.layStroke(o, rc);
    o.restore();
    this.doc.invalidate(rc);
  }
  private layStroke(o: OffscreenCanvasRenderingContext2D, rc: Rect) {
    let src: Cnv = this.buf!;
    if (this.doc.selection) {
      const t = newCanvas(rc.w, rc.h), tg = ctxOf(t);
      tg.drawImage(this.buf!, rc.x, rc.y, rc.w, rc.h, 0, 0, rc.w, rc.h);
      tg.globalCompositeOperation = 'destination-in';
      tg.drawImage(this.doc.selection, rc.x, rc.y, rc.w, rc.h, 0, 0, rc.w, rc.h);
      src = t;
    }
    const l = this.doc.layer(this.layerId)!;
    const erase = this.s.tool === 'eraser' && this.s.target !== 'mask';
    o.globalAlpha = this.s.opacity;
    o.globalCompositeOperation = erase ? 'destination-out' : this.s.brush.glow ? 'lighter' : l.alphaLock && this.s.target !== 'mask' ? 'source-atop' : 'source-over';
    if (src === this.buf) o.drawImage(src, rc.x, rc.y, rc.w, rc.h, rc.x, rc.y, rc.w, rc.h);
    else o.drawImage(src, 0, 0, rc.w, rc.h, rc.x, rc.y, rc.w, rc.h);
    o.globalAlpha = 1; o.globalCompositeOperation = 'source-over';
  }
  /** Smudge: carries the pixels under the previous dab along to the next one. */
  private smudge(dabs: Dab[]) {
    const o = ctxOf(this.ov!), tip = tipOf(this.s.brush.tip, this.s.brush.hardness);
    for (const d of dabs) {
      if (this.smudgePrev) {
        const s = Math.ceil(d.r * 2), t = newCanvas(s, s), tg = ctxOf(t);
        tg.drawImage(this.ov!, this.smudgePrev.x - d.r, this.smudgePrev.y - d.r, s, s, 0, 0, s, s);
        tg.globalCompositeOperation = 'destination-in'; tg.drawImage(tip, 0, 0, s, s);
        if (this.doc.selection) { tg.drawImage(this.doc.selection, d.x - d.r, d.y - d.r, s, s, 0, 0, s, s); }
        o.globalAlpha = Math.min(1, this.s.smudgeStrength * (0.4 + d.a));
        const l = this.doc.layer(this.layerId)!;
        o.globalCompositeOperation = l.alphaLock ? 'source-atop' : 'source-over';
        o.drawImage(t, d.x - d.r, d.y - d.r);
        o.globalAlpha = 1; o.globalCompositeOperation = 'source-over';
      }
      this.smudgePrev = { x: d.x, y: d.y };
    }
  }
  private tryShape() {
    if (!this.stroke || this.s.tool === 'smudge' || performance.now() - this.lastMove < 500) return;
    const sh = quickShape(this.stroke.raw);
    if (!sh) return;
    const pr = this.stroke.raw.reduce((a, b) => a + b.p, 0) / this.stroke.raw.length;
    ctxOf(this.buf!).clearRect(0, 0, this.doc.W, this.doc.H);
    const st = new Stroke({ ...this.stroke.o, streamline: 0 });
    const dabs: Dab[] = [];
    for (const p of shapePoints(sh, pr)) dabs.push(...st.add(p));
    this.stroke = st; this.shaped = true;
    const old = this.dirty;
    drawDabs(ctxOf(this.buf!), dabs, this.s.brush, this.paintColor());
    const rc = unionRect(old, st.bounds && clampRect(st.bounds, this.doc.W, this.doc.H));
    if (rc) { this.dirty = rc; this.compose(rc); }
    this.onShape?.();
  }
  end(cancel = false) {
    clearTimeout(this.holdTimer);
    if (!this.stroke) return;
    if (!this.shaped && !cancel) this.render(this.stroke.finish());
    const key = this.ovKey(), rc = this.dirty;
    this.doc.overrides.delete(key);
    this.stroke = null;
    if (cancel || !rc) { this.doc.invalidate(rc); return; }
    const ov = this.ov!;
    this.doc.editPixels(this.layerId, this.s.target, rc, `paint.${this.s.tool}`, (g) => {
      g.clearRect(rc.x, rc.y, rc.w, rc.h);
      g.drawImage(ov, rc.x, rc.y, rc.w, rc.h, rc.x, rc.y, rc.w, rc.h);
    });
    this.ov = null; this.base = null;
  }
}
