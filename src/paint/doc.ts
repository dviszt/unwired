// Runtime of a paint document: layer canvases, the composite, the selection and the undo history.
import { blendOp, MAX_LAYERS, type Adjust, type PaintLayer, type PaintMeta, type TextSpec } from './types';

export interface Rect { x: number; y: number; w: number; h: number }
export type Cnv = OffscreenCanvas;
export const ctxOf = (c: Cnv) => c.getContext('2d') as OffscreenCanvasRenderingContext2D;
export const newCanvas = (w: number, h: number): Cnv => { const c = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); c.getContext('2d'); return c; };
export const uid = (p: string) => p + Math.random().toString(36).slice(2, 10);

export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b; if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
export function clampRect(r: Rect, W: number, H: number): Rect | null {
  const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(W, Math.ceil(r.x + r.w)), y1 = Math.min(H, Math.ceil(r.y + r.h));
  return x1 > x && y1 > y ? { x, y, w: x1 - x, h: y1 - y } : null;
}

/** Canvas filter string of an adjustment layer. */
export function filterOf(a: Adjust): string {
  switch (a.kind) {
    case 'hsb': return `hue-rotate(${a.a}deg) saturate(${Math.max(0, 1 + a.b / 100)}) brightness(${Math.max(0, 1 + a.c / 100)})`;
    case 'bc': return `brightness(${Math.max(0, 1 + a.a / 100)}) contrast(${Math.max(0, 1 + a.b / 100)})`;
    case 'bw': return `grayscale(${Math.max(0, Math.min(1, a.a / 100))})`;
    case 'invert': return `invert(${Math.max(0, Math.min(1, a.a / 100))})`;
    case 'sepia': return `sepia(${Math.max(0, Math.min(1, a.a / 100))})`;
    case 'blur': return `blur(${Math.max(0, a.a)}px)`;
  }
}

/** Draws a text layer's text into its canvas (cleared first). */
export function renderText(c: Cnv, t: TextSpec) {
  const g = ctxOf(c);
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  g.save();
  g.translate(t.x, t.y); g.rotate((t.rotation * Math.PI) / 180);
  g.font = `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px ${t.font}`;
  g.textAlign = t.align; g.textBaseline = 'alphabetic';
  (g as any).letterSpacing = `${t.letterSpacing}px`;
  const lines = t.text.split('\n'), lh = t.size * t.lineHeight;
  const y0 = -((lines.length - 1) * lh) / 2 + t.size * 0.35;
  if (t.shadow) { g.shadowColor = t.shadow.color; g.shadowBlur = t.shadow.blur; g.shadowOffsetX = t.shadow.dx; g.shadowOffsetY = t.shadow.dy; }
  lines.forEach((ln, i) => {
    if (t.stroke && t.stroke.width > 0) { g.lineJoin = 'round'; g.strokeStyle = t.stroke.color; g.lineWidth = t.stroke.width * 2; g.strokeText(ln, 0, y0 + i * lh); }
    g.fillStyle = t.color; g.fillText(ln, 0, y0 + i * lh);
  });
  g.restore();
}
/** Text bounds (doc px, unrotated box around the anchor) for hit testing and the transform box. */
export function textBox(t: TextSpec): { w: number; h: number } {
  const c = new OffscreenCanvas(1, 1), g = ctxOf(c);
  g.font = `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px ${t.font}`;
  const lines = t.text.split('\n');
  const w = Math.max(...lines.map((l) => g.measureText(l).width + l.length * t.letterSpacing), t.size * 0.5);
  return { w, h: lines.length * t.size * t.lineHeight };
}

interface Step { label: string; undo: () => void; redo: () => void; bytes: number }

/** One undoable change of one layer's (or mask's) pixels inside a rectangle. */
function pixelStep(doc: PaintDoc, target: Cnv, r: Rect, before: ImageData, label: string): Step {
  const after = ctxOf(target).getImageData(r.x, r.y, r.w, r.h);
  return {
    label, bytes: before.data.length * 2,
    undo: () => { ctxOf(target).putImageData(before, r.x, r.y); doc.invalidate(r); },
    redo: () => { ctxOf(target).putImageData(after, r.x, r.y); doc.invalidate(r); }
  };
}

export class PaintDoc {
  meta: PaintMeta;
  canvases = new Map<string, Cnv>();
  masks = new Map<string, Cnv>();
  composite: Cnv;
  selection: Cnv | null = null;           // alpha = selected amount
  /** While a stroke or a preview is shown: replaces a layer's pixels in the composite (same size as the layer). */
  overrides = new Map<string, Cnv>();
  dirty = new Set<string>();              // layer / mask keys whose pixels changed since the last save
  private undoStack: Step[] = []; private redoStack: Step[] = [];
  private listeners = new Set<(r: Rect | null) => void>();
  private tmp: Cnv[] = [];

  constructor(meta: PaintMeta) {
    this.meta = meta;
    this.composite = newCanvas(meta.width, meta.height);
  }
  get W() { return this.meta.width; } get H() { return this.meta.height; }
  get full(): Rect { return { x: 0, y: 0, w: this.W, h: this.H }; }
  on(fn: (r: Rect | null) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  emit(r: Rect | null) { for (const f of this.listeners) f(r); }

  layer(id: string) { return this.meta.layers.find((l) => l.id === id) ?? null; }
  canvasOf(id: string): Cnv {
    let c = this.canvases.get(id);
    if (!c) { c = newCanvas(this.W, this.H); this.canvases.set(id, c); }
    return c;
  }
  maskOf(id: string): Cnv {
    let c = this.masks.get(id);
    if (!c) { c = newCanvas(this.W, this.H); const g = ctxOf(c); g.fillStyle = '#fff'; g.fillRect(0, 0, this.W, this.H); this.masks.set(id, c); }
    return c;
  }
  /** Children of a group (or the top level for undefined), bottom first. */
  children(parent?: string) { return this.meta.layers.filter((l) => l.parent === parent); }

  // ---- compositing --------------------------------------------------------------------------------------
  private tmpCanvas(i: number, r: Rect) {
    let c = this.tmp[i];
    if (!c || c.width < r.w || c.height < r.h) { c = this.tmp[i] = newCanvas(Math.max(r.w, c?.width ?? 0), Math.max(r.h, c?.height ?? 0)); }
    const g = ctxOf(c); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.filter = 'none'; g.clearRect(0, 0, r.w, r.h);
    return c;
  }
  /** Pixels of one layer for the rect drawn into tmp level `lvl` (mask and clipped layers applied). Returns the canvas holding them at (0,0). */
  private layerPixels(l: PaintLayer, r: Rect, lvl: number, clips: PaintLayer[]): Cnv {
    const t = this.tmpCanvas(lvl, r), g = ctxOf(t);
    if (l.kind === 'group') this.renderStack(g, this.children(l.id), r, lvl + 10);
    else g.drawImage(this.overrides.get(l.id) ?? this.canvasOf(l.id), r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    if (l.mask) { g.globalCompositeOperation = 'destination-in'; g.drawImage(this.overrides.get(l.id + '.mask') ?? this.maskOf(l.id), r.x, r.y, r.w, r.h, 0, 0, r.w, r.h); }
    if (clips.length) {
      // clipped layers paint only where the base has pixels
      const base = this.tmpCanvas(lvl + 4, r), bg = ctxOf(base);
      bg.drawImage(t, 0, 0, r.w, r.h, 0, 0, r.w, r.h);
      for (const c of clips) {
        if (!c.visible) continue;
        const cp = this.layerPixels(c, r, lvl + 5, []);
        g.globalCompositeOperation = blendOp(c.blend); g.globalAlpha = c.opacity;
        g.drawImage(cp, 0, 0, r.w, r.h, 0, 0, r.w, r.h);
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in';
      g.drawImage(base, 0, 0, r.w, r.h, 0, 0, r.w, r.h);
    }
    g.globalCompositeOperation = 'source-over';
    return t;
  }
  private renderStack(g: OffscreenCanvasRenderingContext2D, list: PaintLayer[], r: Rect, lvl: number) {
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (l.clip && i > 0) continue; // drawn with its base
      const clips: PaintLayer[] = [];
      for (let j = i + 1; j < list.length && list[j].clip; j++) clips.push(list[j]);
      if (!l.visible) continue;
      if (l.kind === 'adjust' && l.adjust) {
        // adjustment: filter everything below inside this stack, blended back by opacity (and mask)
        const t = this.tmpCanvas(lvl, r), tg = ctxOf(t);
        tg.filter = filterOf(l.adjust);
        tg.drawImage(g.canvas, r.x - (g.canvas === this.composite ? 0 : r.x), r.y - (g.canvas === this.composite ? 0 : r.y), r.w, r.h, 0, 0, r.w, r.h);
        tg.filter = 'none';
        if (l.mask) { tg.globalCompositeOperation = 'destination-in'; tg.drawImage(this.maskOf(l.id), r.x, r.y, r.w, r.h, 0, 0, r.w, r.h); tg.globalCompositeOperation = 'source-over'; }
        const dx = g.canvas === this.composite ? r.x : 0, dy = g.canvas === this.composite ? r.y : 0;
        g.globalAlpha = l.opacity; g.globalCompositeOperation = 'source-atop';
        g.drawImage(t, 0, 0, r.w, r.h, dx, dy, r.w, r.h);
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
        continue;
      }
      const px = this.layerPixels(l, r, lvl, clips);
      const dx = g.canvas === this.composite ? r.x : 0, dy = g.canvas === this.composite ? r.y : 0;
      g.globalAlpha = l.opacity; g.globalCompositeOperation = blendOp(l.blend);
      g.drawImage(px, 0, 0, r.w, r.h, dx, dy, r.w, r.h);
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
  }
  /** Recomposites a region (or everything) and tells the view. */
  invalidate(r?: Rect | null) {
    const rc = r ? clampRect(r, this.W, this.H) : this.full;
    if (!rc) return;
    const g = ctxOf(this.composite);
    g.save();
    g.beginPath(); g.rect(rc.x, rc.y, rc.w, rc.h); g.clip();
    g.clearRect(rc.x, rc.y, rc.w, rc.h);
    if (this.meta.background) { g.fillStyle = this.meta.background; g.fillRect(rc.x, rc.y, rc.w, rc.h); }
    this.renderStack(g, this.children(undefined), rc, 0);
    g.restore();
    this.emit(rc);
  }
  /** The flattened image (with or without the background colour). */
  flatten(withBackground = true): Cnv {
    const c = newCanvas(this.W, this.H), g = ctxOf(c);
    if (withBackground) g.drawImage(this.composite, 0, 0);
    else {
      const keep = this.meta.background; this.meta.background = null;
      this.invalidate(); g.drawImage(this.composite, 0, 0);
      this.meta.background = keep; this.invalidate();
    }
    return c;
  }
  /** Colour of the composite at a doc pixel. */
  sample(x: number, y: number): [number, number, number, number] {
    const d = ctxOf(this.composite).getImageData(Math.max(0, Math.min(this.W - 1, Math.round(x))), Math.max(0, Math.min(this.H - 1, Math.round(y))), 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  }

  // ---- history -------------------------------------------------------------------------------------------
  get canUndo() { return this.undoStack.length > 0; } get canRedo() { return this.redoStack.length > 0; }
  push(s: Step) {
    this.undoStack.push(s); this.redoStack = [];
    let total = this.undoStack.reduce((a, b) => a + b.bytes, 0);
    while ((this.undoStack.length > 80 || total > 400e6) && this.undoStack.length > 1) total -= this.undoStack.shift()!.bytes;
    this.emit(null);
  }
  undo() { const s = this.undoStack.pop(); if (!s) return; s.undo(); this.redoStack.push(s); this.emit(null); }
  redo() { const s = this.redoStack.pop(); if (!s) return; s.redo(); this.undoStack.push(s); this.emit(null); }
  /** Runs `change` on a layer (or its mask) inside `r`, recording it for undo. */
  editPixels(id: string, target: 'layer' | 'mask', r: Rect | null, label: string, change: (g: OffscreenCanvasRenderingContext2D, c: Cnv) => void) {
    const rc = r ? clampRect(r, this.W, this.H) : this.full;
    if (!rc) return;
    const c = target === 'mask' ? this.maskOf(id) : this.canvasOf(id);
    const before = ctxOf(c).getImageData(rc.x, rc.y, rc.w, rc.h);
    const g = ctxOf(c); g.save(); change(g, c); g.restore();
    this.dirty.add(target === 'mask' ? id + '.mask' : id);
    const st = pixelStep(this, c, rc, before, label);
    const mark = () => this.dirty.add(target === 'mask' ? id + '.mask' : id);
    this.push({ ...st, undo: () => { st.undo(); mark(); }, redo: () => { st.redo(); mark(); } });
    this.invalidate(rc);
  }
  /** A structural change of the layer list (meta), with the canvases it adds or removes kept for undo. */
  editMeta(label: string, change: (m: PaintMeta) => PaintMeta, keep?: { canvases?: [string, Cnv][]; masks?: [string, Cnv][] }) {
    const before = structuredClone(this.meta), after = structuredClone(change(structuredClone(this.meta)));
    const apply = (m: PaintMeta) => {
      this.meta = structuredClone(m);
      for (const [k, c] of keep?.canvases ?? []) if (m.layers.some((l) => l.id === k)) this.canvases.set(k, c);
      for (const [k, c] of keep?.masks ?? []) if (m.layers.some((l) => l.id === k && l.mask)) this.masks.set(k, c);
      for (const l of m.layers) { if (l.kind === 'raster' || l.kind === 'text') this.dirty.add(l.id); if (l.mask) this.dirty.add(l.id + '.mask'); }
      this.invalidate();
    };
    apply(after);
    this.push({ label, bytes: 4096, undo: () => apply(before), redo: () => apply(after) });
  }
  /** Changes layer settings that do not touch pixels (opacity, blend …); `merge` folds repeated slider steps into one undo step. */
  setLayer(id: string, patch: Partial<PaintLayer>, label: string, merge = false) {
    const last = this.undoStack[this.undoStack.length - 1] as (Step & { key?: string }) | undefined;
    const key = `${id}:${label}`;
    const before = structuredClone(this.meta);
    this.meta = { ...this.meta, layers: this.meta.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) };
    const l = this.layer(id);
    if (l?.kind === 'text' && l.text && patch.text) { renderText(this.canvasOf(id), l.text); this.dirty.add(id); }
    const after = structuredClone(this.meta);
    if (merge && last?.key === key) {
      const first = (last as any).before as PaintMeta;
      const apply = (m: PaintMeta) => { this.meta = structuredClone(m); for (const x of m.layers) if (x.kind === 'text' && x.text) { renderText(this.canvasOf(x.id), x.text); this.dirty.add(x.id); } this.invalidate(); };
      Object.assign(last, { undo: () => apply(first), redo: () => apply(after) });
      this.invalidate(); this.emit(null); return;
    }
    const apply = (m: PaintMeta) => { this.meta = structuredClone(m); for (const x of m.layers) if (x.kind === 'text' && x.text) { renderText(this.canvasOf(x.id), x.text); this.dirty.add(x.id); } this.invalidate(); };
    this.push(Object.assign({ label, bytes: 1024, undo: () => apply(before), redo: () => apply(after) }, { key, before }));
    this.invalidate();
  }

  // ---- layer operations ----------------------------------------------------------------------------------
  addLayer(init: Partial<PaintLayer> & { kind?: PaintLayer['kind'] }, above?: string, pixels?: Cnv): string | null {
    if (this.meta.layers.length >= MAX_LAYERS) return null;
    const id = uid('L');
    const n = this.meta.layers.filter((l) => l.kind !== 'group').length + 1;
    const layer: PaintLayer = { id, name: init.name ?? `Réteg ${n}`, kind: init.kind ?? 'raster', visible: true, opacity: 1, blend: 'normal', locked: false, alphaLock: false, clip: false, mask: false, ...init };
    const c = newCanvas(this.W, this.H);
    if (pixels) ctxOf(c).drawImage(pixels, 0, 0);
    if (layer.kind === 'text' && layer.text) renderText(c, layer.text);
    this.editMeta('layer.add', (m) => {
      const ref = above ? m.layers.findIndex((l) => l.id === above) : -1;
      if (ref >= 0) { layer.parent = m.layers[ref].kind === 'group' && !m.layers[ref].collapsed ? m.layers[ref].id : m.layers[ref].parent; m.layers.splice(ref + 1, 0, layer); }
      else m.layers.push(layer);
      return m;
    }, { canvases: [[id, c]] });
    return id;
  }
  duplicate(id: string): string | null {
    const l = this.layer(id); if (!l || l.kind === 'group') return null;
    const nid = uid('L'), c = newCanvas(this.W, this.H);
    ctxOf(c).drawImage(this.canvasOf(id), 0, 0);
    const masks: [string, Cnv][] = [];
    if (l.mask) { const m = newCanvas(this.W, this.H); ctxOf(m).drawImage(this.maskOf(id), 0, 0); masks.push([nid, m]); }
    this.editMeta('layer.duplicate', (m) => { const i = m.layers.findIndex((x) => x.id === id); m.layers.splice(i + 1, 0, { ...structuredClone(l), id: nid, name: l.name + ' másolat' }); return m; }, { canvases: [[nid, c]], masks });
    return nid;
  }
  remove(id: string) {
    const l = this.layer(id); if (!l) return;
    const keepC: [string, Cnv][] = [], keepM: [string, Cnv][] = [];
    const ids = [id, ...this.meta.layers.filter((x) => x.parent === id).map((x) => x.id)];
    for (const k of ids) { if (this.canvases.has(k)) keepC.push([k, this.canvases.get(k)!]); if (this.masks.has(k)) keepM.push([k, this.masks.get(k)!]); }
    this.editMeta('layer.delete', (m) => ({ ...m, layers: m.layers.filter((x) => !ids.includes(x.id)) }), { canvases: keepC, masks: keepM });
  }
  /** Moves a layer to index `to` in the flat list (bottom first), joining the group of the layer it lands next to. */
  move(id: string, to: number, parent?: string | null) {
    this.editMeta('layer.move', (m) => {
      const from = m.layers.findIndex((l) => l.id === id); if (from < 0) return m;
      const group = m.layers[from].kind === 'group' ? m.layers.filter((l) => l.parent === id) : [];
      const moving = [m.layers[from], ...group];
      const rest = m.layers.filter((l) => !moving.includes(l));
      const at = Math.max(0, Math.min(rest.length, to));
      if (parent !== undefined && moving[0].kind !== 'group') moving[0] = { ...moving[0], parent: parent ?? undefined };
      rest.splice(at, 0, ...moving);
      return { ...m, layers: rest };
    });
  }
  /** Merges a layer into the one below (same group), keeping the look. */
  mergeDown(id: string) {
    const list = this.meta.layers, i = list.findIndex((l) => l.id === id);
    const l = list[i]; if (!l || l.kind === 'group') return;
    let j = i - 1; while (j >= 0 && list[j].parent !== l.parent) j--;
    const below = list[j]; if (!below || below.kind === 'group' || below.kind === 'adjust') return;
    const out = newCanvas(this.W, this.H), g = ctxOf(out);
    // render the two as their own small stack
    const pair: PaintLayer[] = [{ ...below, clip: false }, { ...l }];
    const save = this.meta;
    this.meta = { ...save, background: null, layers: pair.map((x) => ({ ...x, parent: undefined })) };
    this.renderStack(g, this.meta.layers, this.full, 0);
    this.meta = save;
    const keepC: [string, Cnv][] = [[below.id, out], [l.id, this.canvasOf(l.id)]];
    const oldBelow = this.canvasOf(below.id);
    this.editMeta('layer.merge', (m) => ({ ...m, layers: m.layers.filter((x) => x.id !== id).map((x) => (x.id === below.id ? { ...x, kind: 'raster' as const, text: undefined, mask: false, opacity: 1, blend: below.blend, alphaLock: false } : x)) }), { canvases: keepC });
    // undo must bring the old pixels back
    const top = this.undoStack[this.undoStack.length - 1], u = top.undo, r = top.redo;
    top.undo = () => { this.canvases.set(below.id, oldBelow); u(); };
    top.redo = () => { this.canvases.set(below.id, out); r(); };
    this.canvases.set(below.id, out); this.dirty.add(below.id); this.invalidate();
  }
  flattenAll() {
    const out = newCanvas(this.W, this.H); ctxOf(out).drawImage(this.flatten(false), 0, 0);
    const keep: [string, Cnv][] = [...this.canvases.entries()], keepM: [string, Cnv][] = [...this.masks.entries()];
    const id = uid('L');
    this.editMeta('layer.flatten', (m) => ({ ...m, layers: [{ id, name: 'Réteg 1', kind: 'raster', visible: true, opacity: 1, blend: 'normal', locked: false, alphaLock: false, clip: false, mask: false }] }), { canvases: [...keep, [id, out]], masks: keepM });
    return id;
  }
  group(ids: string[]): string | null {
    if (!ids.length) return null;
    const gid = uid('G');
    this.editMeta('layer.group', (m) => {
      const first = Math.max(...ids.map((i) => m.layers.findIndex((l) => l.id === i)));
      const parent = m.layers[first].parent;
      const g: PaintLayer = { id: gid, name: 'Csoport', kind: 'group', visible: true, opacity: 1, blend: 'normal', locked: false, alphaLock: false, clip: false, mask: false, parent: undefined };
      const layers = m.layers.map((l) => (ids.includes(l.id) && l.kind !== 'group' ? { ...l, parent: gid } : l));
      const at = layers.findIndex((l) => l.id === m.layers[first].id);
      layers.splice(at + 1, 0, { ...g, parent: parent && !ids.includes(parent) ? undefined : undefined });
      return { ...m, layers };
    });
    return gid;
  }
  ungroup(gid: string) {
    this.editMeta('layer.ungroup', (m) => ({ ...m, layers: m.layers.filter((l) => l.id !== gid).map((l) => (l.parent === gid ? { ...l, parent: undefined } : l)) }));
  }
  addMask(id: string) {
    const m = newCanvas(this.W, this.H), g = ctxOf(m); g.fillStyle = '#fff'; g.fillRect(0, 0, this.W, this.H);
    if (this.selection) { g.globalCompositeOperation = 'destination-in'; g.drawImage(this.selection, 0, 0); }
    this.editMeta('mask.add', (mm) => ({ ...mm, layers: mm.layers.map((l) => (l.id === id ? { ...l, mask: true } : l)) }), { masks: [[id, m]] });
  }
  deleteMask(id: string, apply: boolean) {
    const l = this.layer(id); if (!l?.mask) return;
    if (apply) this.editPixels(id, 'layer', null, 'mask.apply', (g) => { g.globalCompositeOperation = 'destination-in'; g.drawImage(this.maskOf(id), 0, 0); });
    const old = this.maskOf(id);
    this.editMeta('mask.delete', (mm) => ({ ...mm, layers: mm.layers.map((x) => (x.id === id ? { ...x, mask: false } : x)) }), { masks: [[id, old]] });
  }

  // ---- selection -----------------------------------------------------------------------------------------
  setSelection(sel: Cnv | null, label = 'select') {
    const before = this.selection, after = sel;
    this.selection = sel;
    this.push({ label, bytes: (sel ? this.W * this.H * 4 : 0) + 1024, undo: () => { this.selection = before; this.emit(null); }, redo: () => { this.selection = after; this.emit(null); } });
  }
  /** Selection bounds or null. */
  selectionBounds(): Rect | null {
    if (!this.selection) return null;
    const s = 4, w = Math.ceil(this.W / s), h = Math.ceil(this.H / s), small = newCanvas(w, h), g = ctxOf(small);
    g.drawImage(this.selection, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : clampRect({ x: x0 * s - s, y: y0 * s - s, w: (x1 - x0 + 3) * s, h: (y1 - y0 + 3) * s }, this.W, this.H);
  }
}

/** Bounds of the non-transparent pixels of a canvas (coarse, 4 px). */
export function contentBounds(c: Cnv): Rect | null {
  const s = 4, w = Math.ceil(c.width / s), h = Math.ceil(c.height / s), small = newCanvas(w, h), g = ctxOf(small);
  g.drawImage(c, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : clampRect({ x: x0 * s - s, y: y0 * s - s, w: (x1 - x0 + 3) * s, h: (y1 - y0 + 3) * s }, c.width, c.height);
}
