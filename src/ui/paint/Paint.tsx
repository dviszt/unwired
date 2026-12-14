// Compose workspace: Photoshop / Procreate-style painting and image editing with layers.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../commands/store';
import { logError } from '../../util/log';
import { PaintDoc, ctxOf, newCanvas, contentBounds, clampRect, renderText, textBox, type Cnv, type Rect } from '../../paint/doc';
import { BRUSHES, type BrushPreset, type PenSample, type Symmetry } from '../../paint/brush';
import { Painter, type PaintTool } from '../../paint/painter';
import { Liquify, gradientInto, type LiquifyMode } from '../../paint/liquify';
import { loadPaint, savePaint } from '../../paint/store';
import { combine, shapeSelection, floodMask, growMask, colorRangeMask, maskToSelection, refineSelection, invertSelection, rgb2hex, filterCanvas, type SelMode, type FilterKind, type FilterParams } from '../../paint/pixels';
import type { TextSpec } from '../../paint/types';
import { aiSelectPixels, aiInpaint } from '../../engine/aiClient';
import { CanvasView, type CanvasHandle, type ToolInput, type View } from './CanvasView';
import { VBar, HSlider } from './PaintWidgets';
import { LayersPanel, BrushPanel, ColorPanel, AdjustPanel, SelectBar, ActionsPanel, TextSheet, type SelTool } from './PaintPanels';
import { TransformBox, type TransformState } from './TransformBox';
import { FacePanel, type PanelHistory } from './FacePanel';
import { useS } from './strings';
import { IconBack, IconWrench, IconWand, IconSelect, IconMove, IconBrush, IconSmudge, IconEraser, IconLayers, IconUndo, IconRedo, IconPipette, IconSubject } from '../icons';
import './paint.css';

type Tool = PaintTool | 'select' | 'transform' | 'fill' | 'liquify' | 'gradient';
type Panel = null | 'layers' | 'brushes' | 'color' | 'adjust' | 'actions' | 'text' | 'face';
interface ToolCfg { brush: string; size: number; opacity: number }
const LS = 'unwired.paint.v1';
interface Prefs { cfg: Record<PaintTool, ToolCfg>; color: string; recent: string[]; pressureCurve: number; streamline: number | null; smudge: number; penOnly: boolean | null; tolerance: number; fuzz: number }
const DEFAULT_PREFS: Prefs = { cfg: { brush: { brush: 'studio', size: 18, opacity: 1 }, smudge: { brush: 'softair', size: 60, opacity: 1 }, eraser: { brush: 'softair', size: 80, opacity: 1 } }, color: '#1b1b22', recent: ['#1b1b22', '#ffffff', '#d6ff3f', '#7c4dff', '#ff4d6d', '#3cc7d6'], pressureCurve: 1, streamline: null, smudge: 0.6, penOnly: null, tolerance: 18, fuzz: 30 };
const loadPrefs = (): Prefs => { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(LS) ?? '{}') }; } catch { return DEFAULT_PREFS; } };

export function Paint() {
  const S = useS();
  const { project, close, showToast } = useApp();
  const [doc, setDoc] = useState<PaintDoc | null>(null);
  const [rev, setRev] = useState(0);            // re-render on doc changes
  const [active, setActive] = useState<string>('');
  const [target, setTarget] = useState<'layer' | 'mask'>('layer');
  const [tool, setTool] = useState<Tool>('brush');
  const [panel, setPanel] = useState<Panel>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [penSeen, setPenSeen] = useState(false);
  const [symmetry, setSymmetry] = useState<Symmetry>('off');
  const [cursor, setCursor] = useState<{ x: number; y: number; r: number } | null>(null);
  const [selTool, setSelTool] = useState<SelTool>('lasso');
  const [selMode, setSelMode] = useState<SelMode>('replace');
  const [selKey, setSelKey] = useState(0);
  const [drag, setDrag] = useState<{ pts: [number, number][] } | null>(null);
  const [loupe, setLoupe] = useState<{ x: number; y: number; c: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<{ kind: FilterKind; p: FilterParams } | null>(null);
  const [pickFor, setPickFor] = useState<null | 'filter' | 'color'>(null);
  const [xf, setXf] = useState<TransformState | null>(null);
  const [view, setView] = useState<View | null>(null);
  const panelHistory = useRef<PanelHistory | null>(null);
  const [faceUi, setFaceUi] = useState({ hidden: false, sliding: false });   // face studio: tap the picture to hide the controls; they fade while a slider moves
  const tapAt = useRef<{ x: number; y: number; t: number } | null>(null);
  const undo = () => { if (panelHistory.current) panelHistory.current.undo(); else if (!painter.current?.active) doc?.undo(); };
  const redo = () => { if (panelHistory.current) panelHistory.current.redo(); else doc?.redo(); };
  const [textEdit, setTextEdit] = useState<{ id: string | null; spec: TextSpec } | null>(null);
  const [drop, setDrop] = useState<{ x: number; y: number } | null>(null);
  const cv = useRef<CanvasHandle>(null);
  const painter = useRef<Painter | null>(null);
  const liquify = useRef<Liquify | null>(null);
  const [liq, setLiq] = useState<{ mode: LiquifyMode; size: number; strength: number }>({ mode: 'push', size: 120, strength: 0.6 });
  const [grad, setGrad] = useState<{ kind: 'linear' | 'radial'; two: boolean }>({ kind: 'linear', two: false });
  const proj = useRef(project);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const saving = useRef<Promise<void> | null>(null);
  const lastColorSel = useRef<[number, number, number] | null>(null);
  const filterSrc = useRef<{ small: Cnv; k: number; rect: Rect } | null>(null);

  useEffect(() => { try { localStorage.setItem(LS, JSON.stringify(prefs)); } catch { /* ignore */ } }, [prefs]);
  // ---- load & save ----
  useEffect(() => {
    if (!project) return;
    proj.current = project;
    let gone = false;
    loadPaint(project).then((d) => {
      if (gone) return;
      painter.current = new Painter(d); liquify.current = new Liquify(d);
      setDoc(d);
      const top = [...d.meta.layers].reverse().find((l) => l.kind === 'raster') ?? d.meta.layers[d.meta.layers.length - 1];
      setActive(top?.id ?? '');
    }).catch((e) => { logError('paint-load', e); showToast(String(e)); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);
  const save = useCallback(async () => {
    const d = doc, p = proj.current; if (!d || !p) return;
    if (saving.current) await saving.current;
    saving.current = savePaint(p, d).then((np) => { proj.current = np; }).catch((e) => { logError('paint-save', e); }).finally(() => { saving.current = null; });
    await saving.current;
  }, [doc]);
  useEffect(() => {
    if (!doc) return;
    return doc.on((r) => {
      if (r === null) setRev((n) => n + 1);
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => { if (!painter.current?.active) void save(); }, 2500);
    });
  }, [doc, save]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') void save(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [save]);
  const saveRef = useRef(save); saveRef.current = save;
  useEffect(() => () => { clearTimeout(saveTimer.current); void saveRef.current(); }, []);
  const leave = async () => { clearTimeout(saveTimer.current); await save(); await close(); };

  const layer = doc?.layer(active) ?? null;
  const pt: PaintTool = tool === 'smudge' || tool === 'eraser' ? tool : 'brush';
  const cfg = prefs.cfg[pt];
  const brush: BrushPreset = BRUSHES.find((b) => b.id === cfg.brush) ?? BRUSHES[0];
  const penOnly = prefs.penOnly ?? penSeen;
  const setCfg = (patch: Partial<ToolCfg>) => setPrefs((p) => ({ ...p, cfg: { ...p.cfg, [pt]: { ...p.cfg[pt], ...patch } } }));
  const setColor = (c: string, commit = true) => setPrefs((p) => ({ ...p, color: c, recent: commit ? [c, ...p.recent.filter((x) => x !== c)].slice(0, 12) : p.recent }));
  const bumpSel = () => setSelKey((k) => k + 1);

  // ---- tool input ----
  const input: ToolInput | null = useMemo(() => {
    if (panel === 'face') return {
      down: (_s, e) => { tapAt.current = { x: e.clientX, y: e.clientY, t: e.timeStamp }; },
      move: (_p, e) => { const t = tapAt.current; if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10) tapAt.current = null; },
      up: (_s, e) => { const t = tapAt.current; tapAt.current = null; if (t && e.timeStamp - t.t < 350 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10) setFaceUi((u) => ({ ...u, hidden: !u.hidden })); },
      cancel: () => { tapAt.current = null; }
    };
    if (!doc || panel === 'text' || xf) return null;
    if (pickFor) return {
      down: (s) => { const [r, g, b] = doc.sample(s.x, s.y); const hex = rgb2hex(r, g, b); if (pickFor === 'filter' && filter) setFilter({ ...filter, p: { ...filter.p, target: [r, g, b] } }); else setColor(hex); setPickFor(null); return false; },
      move: () => {}, up: () => {}, cancel: () => {}
    };
    if (tool === 'brush' || tool === 'smudge' || tool === 'eraser') {
      let temp: PaintTool | null = null;
      return {
        down: (s, e) => {
          const l = doc.layer(active);
          if (!l) return false;
          if (l.locked) { showToast(S.locked); return false; }
          if (l.kind !== 'raster' && !(target === 'mask' && l.mask)) { showToast(S.notRaster); return false; }
          temp = e.pointerType === 'pen' && (e.buttons & 2 || e.buttons & 32) ? 'eraser' : null; // S-Pen side button
          const t = temp ?? pt, c = prefs.cfg[t], b = BRUSHES.find((x) => x.id === c.brush) ?? BRUSHES[0];
          return painter.current!.begin(active, { tool: t, brush: b, size: c.size, opacity: c.opacity, color: prefs.color, pressureCurve: prefs.pressureCurve, symmetry, streamline: prefs.streamline ?? b.smoothing, smudgeStrength: prefs.smudge, target }, s);
        },
        move: (pts) => painter.current!.add(pts),
        up: () => painter.current!.end(),
        cancel: () => painter.current!.end(true)
      };
    }
    if (tool === 'liquify') return {
      down: (s) => { if (!liquify.current!.begin(active, s.x, s.y)) { showToast(S.notRaster); return false; } },
      move: (pts) => { for (const q of pts) liquify.current!.step(q.x, q.y, liq.mode, liq.size, liq.strength, q.p); },
      up: () => liquify.current!.end(), cancel: () => liquify.current!.end(true)
    };
    if (tool === 'gradient') {
      let a: [number, number] | null = null;
      const paint = (b: [number, number], commit: boolean) => {
        const l = doc.layer(active); if (!l || l.kind !== 'raster' || !a) return;
        const c2 = grad.two ? prefs.recent.find((c) => c !== prefs.color) ?? '#ffffff' : null;
        if (commit) { doc.overrides.delete(active); doc.editPixels(active, 'layer', null, 'paint.gradient', (g, c) => { if (l.alphaLock) g.globalCompositeOperation = 'source-atop'; gradientInto(c, a!, b, prefs.color, c2, grad.kind, doc.selection); }); return; }
        const ov = newCanvas(doc.W, doc.H); ctxOf(ov).drawImage(doc.canvasOf(active), 0, 0); gradientInto(ov, a, b, prefs.color, c2, grad.kind, doc.selection);
        doc.overrides.set(active, ov); doc.invalidate();
      };
      return {
        down: (s) => { const l = doc.layer(active); if (!l || l.kind !== 'raster' || l.locked) { showToast(l?.locked ? S.locked : S.notRaster); return false; } a = [s.x, s.y]; },
        move: (pts) => { const q = pts[pts.length - 1]; paint([q.x, q.y], false); },
        up: (q) => paint([q.x, q.y], true), cancel: () => { doc.overrides.delete(active); doc.invalidate(); }
      };
    }
    if (tool === 'fill') return { down: (s) => { void fillAt(s.x, s.y); return false; }, move: () => {}, up: () => {}, cancel: () => {} };
    if (tool === 'select') {
      if (selTool === 'wand' || selTool === 'color') return { down: (s) => { void tapSelect(s); return false; }, move: () => {}, up: () => {}, cancel: () => {} };
      if (selTool === 'rect' || selTool === 'ellipse' || selTool === 'lasso') {
        let pts: [number, number][] = [];
        return {
          down: (s) => { pts = [[s.x, s.y]]; setDrag({ pts }); },
          move: (ps) => { for (const s of ps) pts.push([s.x, s.y]); setDrag({ pts: [...pts] }); },
          up: () => { finishShape(pts); setDrag(null); },
          cancel: () => setDrag(null)
        };
      }
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, tool, active, target, prefs, symmetry, selTool, selMode, panel, pickFor, filter, xf, liq, grad]);

  // ---- selections ----
  const finishShape = (pts: [number, number][]) => {
    if (!doc || pts.length < 2) return;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const shape = shapeSelection(doc.W, doc.H, (g) => {
      if (selTool === 'rect') g.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      else if (selTool === 'ellipse') g.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2 + 0.5, Math.abs(b[1] - a[1]) / 2 + 0.5, 0, 0, Math.PI * 2);
      else { g.moveTo(pts[0][0], pts[0][1]); for (const p of pts) g.lineTo(p[0], p[1]); g.closePath(); }
    });
    doc.setSelection(combine(doc.selection, shape, selMode, doc.W, doc.H)); bumpSel();
  };
  const sampleSource = () => ctxOf(doc!.composite).getImageData(0, 0, doc!.W, doc!.H);
  const tapSelect = async (s: PenSample) => {
    if (!doc) return;
    const img = sampleSource();
    let mask: Uint8Array;
    if (selTool === 'wand') mask = growMask(floodMask(img, s.x, s.y, prefs.tolerance), doc.W, doc.H, 1);
    else { const [r, g, b] = doc.sample(s.x, s.y); lastColorSel.current = [r, g, b]; mask = colorRangeMask(img, [r, g, b], prefs.fuzz); }
    doc.setSelection(combine(doc.selection, maskToSelection(mask, doc.W, doc.H), selMode, doc.W, doc.H)); bumpSel();
  };
  const redoColorRange = (fuzz: number) => {
    if (!doc || !lastColorSel.current) return;
    const mask = colorRangeMask(sampleSource(), lastColorSel.current, fuzz);
    doc.setSelection(maskToSelection(mask, doc.W, doc.H), 'select.color'); bumpSel();
  };
  /** AI mask of the whole picture (composite), at document size. */
  const aiMask = async (model: 'subject' | 'background' | 'sky' | 'people', src?: Cnv): Promise<Cnv | null> => {
    if (!doc) return null;
    setBusy(S.aiWorking);
    try {
      const base = src ?? doc.composite, k = Math.min(1, 1024 / Math.max(doc.W, doc.H)), w = Math.round(doc.W * k), h = Math.round(doc.H * k);
      const sm = newCanvas(w, h), g = ctxOf(sm); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(base, 0, 0, w, h);
      const data = new Uint8Array(g.getImageData(0, 0, w, h).data.buffer);
      const res = await aiSelectPixels(data, w, h, model);
      const bmp = await createImageBitmap(await (await fetch(res.image)).blob());
      const m = newCanvas(doc.W, doc.H), mg = ctxOf(m); mg.imageSmoothingQuality = 'high'; mg.drawImage(bmp, 0, 0, doc.W, doc.H); bmp.close();
      // grey → alpha
      const id = mg.getImageData(0, 0, doc.W, doc.H), dd = id.data;
      for (let i = 0; i < dd.length; i += 4) { dd[i + 3] = dd[i]; dd[i] = dd[i + 1] = dd[i + 2] = 255; }
      mg.putImageData(id, 0, 0);
      return m;
    } catch (e) { logError('paint-ai', e); showToast(String(e instanceof Error ? e.message : e)); return null; } finally { setBusy(null); }
  };
  const aiSelect = async (model: 'subject' | 'background' | 'sky' | 'people') => {
    const m = await aiMask(model); if (!m || !doc) return;
    doc.setSelection(combine(doc.selection, m, selMode, doc.W, doc.H), 'select.ai'); bumpSel();
  };
  const selAction = async (a: 'invert' | 'deselect' | 'all' | 'feather' | 'grow' | 'shrink' | 'copy' | 'cut' | 'clear' | 'fill' | 'removeBg' | 'contentFill', amount = 8) => {
    if (!doc) return;
    const sel = doc.selection;
    if (a === 'deselect') { doc.setSelection(null, 'select.none'); bumpSel(); return; }
    if (a === 'all') { doc.setSelection(shapeSelection(doc.W, doc.H, (g) => g.rect(0, 0, doc.W, doc.H)), 'select.all'); bumpSel(); return; }
    if (a === 'invert') { doc.setSelection(invertSelection(sel, doc.W, doc.H), 'select.invert'); bumpSel(); return; }
    if (a === 'removeBg') {
      // a layer mask from the AI subject mask of this layer: non-destructive, exports as transparent PNG
      const l = doc.layer(active); if (!l || l.kind !== 'raster') return;
      const m = await aiMask('subject', doc.canvasOf(active)); if (!m) return;
      const keep = doc.selection; doc.selection = m; doc.addMask(active); doc.selection = keep;
      setTarget('layer'); showToast(S.removedBg); return;
    }
    if (!sel) { showToast(S.noSelection); return; }
    if (a === 'feather' || a === 'grow' || a === 'shrink') { doc.setSelection(refineSelection(sel, a, amount), `select.${a}`); bumpSel(); return; }
    const l = doc.layer(active);
    const r = doc.selectionBounds(); if (!r || !l) return;
    if (a === 'copy' || a === 'cut') {
      const c = newCanvas(doc.W, doc.H), g = ctxOf(c);
      g.drawImage(l.kind === 'raster' ? doc.canvasOf(active) : doc.composite, 0, 0);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(sel, 0, 0);
      if (a === 'cut' && l.kind === 'raster') doc.editPixels(active, 'layer', r, 'select.cut', (lg) => { lg.globalCompositeOperation = 'destination-out'; lg.drawImage(sel, 0, 0); });
      const id = doc.addLayer({ name: `${l.name} ✂` }, active, c);
      if (id) setActive(id); else showToast(S.layerLimit);
      return;
    }
    if (l.kind !== 'raster') { showToast(S.notRaster); return; }
    if (a === 'clear') doc.editPixels(active, 'layer', r, 'select.clear', (g) => { g.globalCompositeOperation = 'destination-out'; g.drawImage(sel, 0, 0); });
    if (a === 'fill') doc.editPixels(active, 'layer', r, 'select.fill', (g) => { const t = newCanvas(doc.W, doc.H), tg = ctxOf(t); tg.drawImage(sel, 0, 0); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = prefs.color; tg.fillRect(0, 0, doc.W, doc.H); g.drawImage(t, 0, 0); });
    if (a === 'contentFill') await contentFill(r, sel);
  };
  /** Fills the selection from its surroundings with the on-device model (MI-GAN). */
  const contentFill = async (r: Rect, sel: Cnv) => {
    if (!doc) return;
    const D = Math.max(r.w, r.h), m = Math.max(24, D * 0.8);
    const cr = clampRect({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m }, doc.W, doc.H)!;
    const k = Math.min(1, 1024 / Math.max(cr.w, cr.h)), w = Math.round(cr.w * k), h = Math.round(cr.h * k);
    const src = newCanvas(w, h), sg = ctxOf(src); sg.drawImage(doc.canvasOf(active), cr.x, cr.y, cr.w, cr.h, 0, 0, w, h);
    const hm = newCanvas(w, h), hg = ctxOf(hm); hg.drawImage(sel, cr.x, cr.y, cr.w, cr.h, 0, 0, w, h);
    const hd = hg.getImageData(0, 0, w, h).data, hole = new Uint8Array(w * h);
    for (let i = 0; i < hole.length; i++) hole[i] = hd[i * 4 + 3] > 60 ? 255 : 0;
    setBusy(S.aiWorking);
    try {
      const res = await aiInpaint({ width: w, height: h, data: new Uint8Array(sg.getImageData(0, 0, w, h).data.buffer) }, hole);
      const bmp = await createImageBitmap(await (await fetch(res.image)).blob());
      doc.editPixels(active, 'layer', cr, 'select.contentFill', (g) => { g.imageSmoothingQuality = 'high'; g.drawImage(bmp, cr.x + res.x / k, cr.y + res.y / k, res.w / k, res.h / k); });
      bmp.close();
    } catch (e) { logError('paint-fill', e); showToast(String(e instanceof Error ? e.message : e)); } finally { setBusy(null); }
  };

  // ---- fill (ColorDrop) & eyedropper ----
  const fillAt = async (x: number, y: number, color = prefs.color) => {
    if (!doc) return;
    const l = doc.layer(active);
    if (!l || l.kind !== 'raster' || l.locked) { showToast(l?.locked ? S.locked : S.notRaster); return; }
    const img = sampleSource();
    const mask = growMask(floodMask(img, x, y, prefs.tolerance), doc.W, doc.H, 1);
    let sel = maskToSelection(mask, doc.W, doc.H);
    if (doc.selection) { const g = ctxOf(sel); g.globalCompositeOperation = 'destination-in'; g.drawImage(doc.selection, 0, 0); }
    const r = contentBounds(sel); if (!r) { showToast(S.nothingToFill); return; }
    doc.editPixels(active, 'layer', r, 'paint.fill', (g) => { const t = newCanvas(doc.W, doc.H), tg = ctxOf(t); tg.drawImage(sel, 0, 0); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = color; tg.fillRect(0, 0, doc.W, doc.H); if (l.alphaLock) g.globalCompositeOperation = 'source-atop'; g.drawImage(t, 0, 0); });
    sel = null as any;
  };
  const onEyedrop = (x: number, y: number, done: boolean) => {
    if (!doc) return;
    const [r, g, b] = doc.sample(x, y), hex = rgb2hex(r, g, b);
    if (done) { setLoupe(null); setColor(hex); showToast(S.eyedropTip); return; }
    const [sx, sy] = cv.current!.toScreen(x, y);
    setLoupe({ x: sx, y: sy, c: hex });
  };
  // drag the colour swatch onto the canvas
  const startColorDrag = (e: React.PointerEvent) => {
    const start = { x: e.clientX, y: e.clientY }; let moved = false;
    const mv = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 12) moved = true; if (moved) setDrop({ x: ev.clientX, y: ev.clientY }); };
    const upFn = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', upFn);
      setDrop(null);
      if (!moved) { setPanel((p) => (p === 'color' ? null : 'color')); return; }
      const el = cv.current?.el(); if (!el) return;
      const r = el.getBoundingClientRect();
      if (ev.clientX < r.left || ev.clientY < r.top || ev.clientX > r.right || ev.clientY > r.bottom) return;
      const [x, y] = cv.current!.toDoc(ev.clientX - r.left, ev.clientY - r.top);
      if (x >= 0 && y >= 0 && x < doc!.W && y < doc!.H) void fillAt(x, y);
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', upFn);
  };

  // ---- filters (preview on a small copy, apply at full size) ----
  const startFilter = (kind: FilterKind, p: FilterParams) => {
    if (!doc) return;
    const l = doc.layer(active);
    if (!l || l.kind !== 'raster') { showToast(S.notRaster); return; }
    const rect = (doc.selection ? doc.selectionBounds() : contentBounds(doc.canvasOf(active))) ?? doc.full;
    const k = Math.min(1, 1400 / Math.max(rect.w, rect.h)), w = Math.max(1, Math.round(rect.w * k)), h = Math.max(1, Math.round(rect.h * k));
    const small = newCanvas(w, h); ctxOf(small).drawImage(doc.canvasOf(active), rect.x, rect.y, rect.w, rect.h, 0, 0, w, h);
    filterSrc.current = { small, k, rect };
    setFilter({ kind, p }); setPanel(null);
  };
  useEffect(() => {
    if (!doc || !filter || !filterSrc.current) return;
    const id = requestAnimationFrame(() => {
      const { small, k, rect } = filterSrc.current!;
      let sel: Cnv | null = null;
      if (doc.selection) { sel = newCanvas(small.width, small.height); ctxOf(sel).drawImage(doc.selection, rect.x, rect.y, rect.w, rect.h, 0, 0, small.width, small.height); }
      const img = filterCanvas(small, { x: 0, y: 0, w: small.width, h: small.height }, filter.kind, filter.p, sel, k);
      const out = newCanvas(small.width, small.height); ctxOf(out).putImageData(img, 0, 0);
      const ov = newCanvas(doc.W, doc.H), og = ctxOf(ov);
      og.drawImage(doc.canvasOf(active), 0, 0);
      og.clearRect(rect.x, rect.y, rect.w, rect.h);
      og.imageSmoothingQuality = 'high'; og.drawImage(out, rect.x, rect.y, rect.w, rect.h);
      doc.overrides.set(active, ov); doc.invalidate(rect);
    });
    return () => cancelAnimationFrame(id);
  }, [filter, doc, active]);
  const endFilter = async (apply: boolean) => {
    if (!doc || !filter) return;
    const f = filter, src = filterSrc.current;
    doc.overrides.delete(active); setFilter(null); filterSrc.current = null; setPickFor(null);
    if (!apply || !src) { doc.invalidate(); return; }
    setBusy(S.filters[f.kind]);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const img = filterCanvas(doc.canvasOf(active), src.rect, f.kind, f.p, doc.selection, 1);
      doc.editPixels(active, 'layer', src.rect, `filter.${f.kind}`, (g) => g.putImageData(img, src.rect.x, src.rect.y));
    } finally { setBusy(null); }
  };

  // ---- transform ----
  const startTransform = () => {
    if (!doc || !layer) return;
    if (layer.kind === 'text' && layer.text) { const b = textBox(layer.text); setXf({ id: layer.id, kind: 'text', box: { x: -b.w / 2, y: -b.h / 2, w: b.w, h: b.h }, m: { tx: layer.text.x, ty: layer.text.y, s: 1, sx: 1, sy: 1, r: layer.text.rotation }, start: structuredClone(layer.text) }); setTool('transform'); return; }
    if (layer.kind !== 'raster') { showToast(S.notRaster); return; }
    const sel = doc.selection;
    const src = newCanvas(doc.W, doc.H), g = ctxOf(src);
    g.drawImage(doc.canvasOf(layer.id), 0, 0);
    if (sel) { g.globalCompositeOperation = 'destination-in'; g.drawImage(sel, 0, 0); }
    const b = contentBounds(src);
    if (!b) { setTool('transform'); return; }
    const rest = newCanvas(doc.W, doc.H), rg = ctxOf(rest);
    rg.drawImage(doc.canvasOf(layer.id), 0, 0);
    if (sel) { rg.globalCompositeOperation = 'destination-out'; rg.drawImage(sel, 0, 0); } else rg.clearRect(0, 0, doc.W, doc.H);
    setXf({ id: layer.id, kind: 'pixels', src, rest, box: { x: -b.w / 2, y: -b.h / 2, w: b.w, h: b.h }, srcBox: b, m: { tx: b.x + b.w / 2, ty: b.y + b.h / 2, s: 1, sx: 1, sy: 1, r: 0 } });
    setTool('transform');
  };
  useEffect(() => {
    if (!doc || !xf || xf.kind !== 'pixels') return;
    const id = requestAnimationFrame(() => {
      const ov = newCanvas(doc.W, doc.H), g = ctxOf(ov);
      g.drawImage(xf.rest!, 0, 0); drawXf(g, xf);
      doc.overrides.set(xf.id, ov); doc.invalidate();
    });
    return () => cancelAnimationFrame(id);
  }, [xf, doc]);
  useEffect(() => {
    if (!doc || !xf || xf.kind !== 'text') return;
    const l = doc.layer(xf.id); if (!l?.text) return;
    const ov = newCanvas(doc.W, doc.H);
    renderText(ov, { ...l.text, x: xf.m.tx, y: xf.m.ty, rotation: xf.m.r, size: xf.start!.size * xf.m.s });
    doc.overrides.set(xf.id, ov); doc.invalidate();
  }, [xf, doc]);
  const drawXf = (g: OffscreenCanvasRenderingContext2D, x: TransformState) => {
    const b = x.srcBox!, m = x.m;
    g.save(); g.imageSmoothingQuality = 'high';
    g.translate(m.tx, m.ty); g.rotate((m.r * Math.PI) / 180); g.scale(m.s * m.sx, m.s * m.sy);
    g.drawImage(x.src!, b.x, b.y, b.w, b.h, -b.w / 2, -b.h / 2, b.w, b.h);
    g.restore();
  };
  const endTransform = (apply: boolean) => {
    if (!doc || !xf) return;
    const x = xf; setXf(null); setTool('brush');
    doc.overrides.delete(x.id);
    if (!apply) { doc.invalidate(); return; }
    if (x.kind === 'text') { const l = doc.layer(x.id)!; doc.setLayer(x.id, { text: { ...l.text!, x: x.m.tx, y: x.m.ty, rotation: x.m.r, size: Math.max(4, x.start!.size * x.m.s) } }, 'text.transform'); return; }
    doc.editPixels(x.id, 'layer', null, 'transform', (g) => { g.clearRect(0, 0, doc.W, doc.H); g.drawImage(x.rest!, 0, 0); drawXf(g, x); });
    if (doc.selection) { doc.setSelection(null, 'select.none'); bumpSel(); }
  };

  // ---- insert ----
  const fileIn = useRef<HTMLInputElement>(null);
  const insertPhoto = async (f: File) => {
    if (!doc) return;
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, (doc.W * 0.9) / bmp.width, (doc.H * 0.9) / bmp.height), w = bmp.width * k, h = bmp.height * k;
    const c = newCanvas(doc.W, doc.H); ctxOf(c).drawImage(bmp, (doc.W - w) / 2, (doc.H - h) / 2, w, h); bmp.close();
    const id = doc.addLayer({ name: f.name.replace(/\.[^.]+$/, '').slice(0, 40) }, active, c);
    if (!id) { showToast(S.layerLimit); return; }
    setActive(id); setPanel(null);
    setTimeout(() => startTransformFor(id), 50);
  };
  const startTransformFor = (id: string) => { setActive(id); setTimeout(() => document.getElementById('pt-xf-btn')?.click(), 0); };
  const saveText = (id: string | null, spec: TextSpec) => {
    if (!doc) return;
    if (id) doc.setLayer(id, { text: spec, name: spec.text.split('\n')[0].slice(0, 30) || S.text }, 'text.edit');
    else { const nid = doc.addLayer({ kind: 'text', name: spec.text.split('\n')[0].slice(0, 30) || S.text, text: spec }, active); if (nid) setActive(nid); else showToast(S.layerLimit); }
    setTextEdit(null); setPanel(null);
  };
  const newTextSpec = (): TextSpec => ({ text: '', font: 'Inter, sans-serif', size: Math.round(Math.min(doc!.W, doc!.H) / 10), weight: 700, italic: false, color: prefs.color, align: 'center', lineHeight: 1.15, letterSpacing: 0, x: doc!.W / 2, y: doc!.H / 2, rotation: 0 });

  // ---- hover cursor (S-Pen hover shows the brush) ----
  const onHover = (p: { x: number; y: number } | null) => {
    if (!p || !(tool === 'brush' || tool === 'eraser' || tool === 'smudge' || tool === 'liquify')) { setCursor(null); return; }
    setCursor({ x: p.x, y: p.y, r: tool === 'liquify' ? liq.size : cfg.size / 2 });
  };

  if (!doc) return <div className="app pt-app"><div className="pt-loading">{S.loading}</div></div>;
  void rev;
  const toolBtn = (t: Tool, Icon: (p: any) => JSX.Element, label: string, onClick?: () => void) => (
    <button className="pt-tb" aria-label={label} aria-pressed={tool === t} onClick={onClick ?? (() => { if (tool === t && (t === 'brush' || t === 'smudge' || t === 'eraser')) setPanel((p) => (p === 'brushes' ? null : 'brushes')); else { setTool(t); if (panel === 'brushes') setPanel(null); } })}><Icon /></button>
  );
  const sizeMax = 600;

  return (
    <div className="app pt-app">
      <CanvasView ref={cv} doc={doc} input={input} penOnly={penOnly} onPen={() => { if (!penSeen) setPenSeen(true); }}
        onUndo={undo} onRedo={redo} onEyedrop={onEyedrop} onHover={onHover} onView={setView}
        cursor={cursor} symmetry={symmetry} selectionKey={selKey + rev} bottom={tool === 'select' ? 120 : 0}
        overlay={(v, toScreen) => <>
          {drag && <svg className="pt-ov" aria-hidden="true">{(() => {
            const pts = drag.pts.map(([x, y]) => toScreen(x, y)), a = pts[0], b = pts[pts.length - 1];
            if (selTool === 'rect') { const c = [toScreen(drag.pts[0][0], drag.pts[0][1]), toScreen(drag.pts[drag.pts.length - 1][0], drag.pts[0][1]), toScreen(drag.pts[drag.pts.length - 1][0], drag.pts[drag.pts.length - 1][1]), toScreen(drag.pts[0][0], drag.pts[drag.pts.length - 1][1])]; return <polygon points={c.map((q) => q.join(',')).join(' ')} className="pt-ants" />; }
            if (selTool === 'ellipse') { const [ax, ay] = drag.pts[0], [bx, by] = drag.pts[drag.pts.length - 1], n = 48, ps: string[] = []; for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; ps.push(toScreen((ax + bx) / 2 + Math.cos(t) * Math.abs(bx - ax) / 2, (ay + by) / 2 + Math.sin(t) * Math.abs(by - ay) / 2).join(',')); } return <polygon points={ps.join(' ')} className="pt-ants" />; }
            void a; void b;
            return <polyline points={pts.map((q) => q.join(',')).join(' ')} className="pt-ants" />;
          })()}</svg>}
          {xf && view && <TransformBox state={xf} view={v} toScreen={toScreen} toDoc={(x, y) => cv.current!.toDoc(x, y)} onChange={setXf} />}
        </>} />

      {/* top bar */}
      <div className={'pt-top' + (panel === 'face' && (faceUi.hidden || faceUi.sliding) ? ' away' : '')} data-ui>
        <button className="pt-tb" aria-label={S.back} onClick={() => void leave()}><IconBack /></button>
        <button className="pt-tb" aria-label={S.undo} disabled={panel !== 'face' && !doc.canUndo} onClick={undo}><IconUndo /></button>
        <button className="pt-tb" aria-label={S.redo} disabled={panel !== 'face' && !doc.canRedo} onClick={redo}><IconRedo /></button>
        <span className="pt-sep" />
        <button className="pt-tb" aria-label={S.actions} aria-pressed={panel === 'actions'} onClick={() => setPanel(panel === 'actions' ? null : 'actions')}><IconWrench /></button>
        <button className="pt-tb" aria-label={S.adjust} aria-pressed={panel === 'adjust' || !!filter} onClick={() => setPanel(panel === 'adjust' ? null : 'adjust')}><IconWand /></button>
        <button className="pt-tb" aria-label={S.face} aria-pressed={panel === 'face'} onClick={() => setPanel(panel === 'face' ? null : 'face')}><IconSubject /></button>
        {toolBtn('select', IconSelect, S.select)}
        <button id="pt-xf-btn" className="pt-tb" aria-label={S.transform} aria-pressed={tool === 'transform'} onClick={() => (xf ? endTransform(true) : startTransform())}><IconMove /></button>
        <span style={{ flex: 1 }} />
        {toolBtn('brush', IconBrush, S.brush)}
        {toolBtn('smudge', IconSmudge, S.smudge)}
        {toolBtn('eraser', IconEraser, S.eraser)}
        <button className="pt-tb" aria-label={S.layers} aria-pressed={panel === 'layers'} onClick={() => setPanel(panel === 'layers' ? null : 'layers')}><IconLayers /></button>
        <button className="pt-swatch" aria-label={S.color} aria-pressed={panel === 'color'} onPointerDown={startColorDrag} style={{ background: prefs.color }} />
      </div>

      {/* side bar: size, eyedropper, opacity, undo / redo */}
      {(tool === 'brush' || tool === 'smudge' || tool === 'eraser') && panel !== 'face' && (
        <div className="pt-side" data-ui>
          <VBar label={S.size} value={Math.sqrt(cfg.size / sizeMax) * 100} min={0.5} max={100} onChange={(v) => setCfg({ size: Math.max(1, Math.round((v / 100) ** 2 * sizeMax)) })} format={() => `${cfg.size} px`} />
          <button className="pt-side-btn" aria-label={S.eyedrop} aria-pressed={pickFor === 'color'} onClick={() => setPickFor(pickFor ? null : 'color')}><IconPipette /></button>
          <VBar label={S.opacity} value={cfg.opacity * 100} min={1} max={100} onChange={(v) => setCfg({ opacity: v / 100 })} format={(v) => `${Math.round(v)}%`} />
        </div>
      )}

      {tool === 'select' && <SelectBar tool={selTool} mode={selMode} tolerance={prefs.tolerance} fuzz={prefs.fuzz} hasSel={!!doc.selection}
        onTool={setSelTool} onMode={setSelMode} onTolerance={(v) => setPrefs((p) => ({ ...p, tolerance: v }))} onFuzz={(v) => setPrefs((p) => ({ ...p, fuzz: v }))} onFuzzEnd={(v) => redoColorRange(v)}
        onAi={(m) => void aiSelect(m)} onAction={(a, n) => void selAction(a, n)} />}

      {panel === 'layers' && <LayersPanel doc={doc} active={active} target={target} onActive={(id, t) => { setActive(id); setTarget(t); }} onClose={() => setPanel(null)}
        onEditText={(id) => { const l = doc.layer(id); if (l?.text) { setTextEdit({ id, spec: structuredClone(l.text) }); setPanel('text'); } }}
        onAddPhoto={() => fileIn.current?.click()} onToast={showToast} onSelectContents={(id) => { const c = newCanvas(doc.W, doc.H), g = ctxOf(c); g.drawImage(doc.canvasOf(id), 0, 0); doc.setSelection(c, 'select.layer'); bumpSel(); }} />}
      {panel === 'brushes' && <BrushPanel tool={pt} brush={brush} prefs={prefs} onBrush={(b) => setCfg({ brush: b.id, size: prefs.cfg[pt].brush === b.id ? cfg.size : b.size })}
        onPrefs={(p) => setPrefs((x) => ({ ...x, ...p }))} onClose={() => setPanel(null)} />}
      {panel === 'color' && <ColorPanel color={prefs.color} recent={prefs.recent} onColor={setColor} onPick={() => { setPickFor('color'); setPanel(null); }} onClose={() => setPanel(null)} />}
      {(panel === 'adjust' || filter) && <AdjustPanel filter={filter} picking={pickFor === 'filter'} onStart={startFilter} onChange={(p) => setFilter((f) => (f ? { ...f, p } : f))} onPick={() => setPickFor(pickFor === 'filter' ? null : 'filter')}
        onEnd={(a) => void endFilter(a)} onClose={() => setPanel(null)}
        onAdjustLayer={(kind) => { const id = doc.addLayer({ kind: 'adjust', name: S.adjustKinds[kind], adjust: { kind, a: kind === 'bw' || kind === 'invert' || kind === 'sepia' ? 100 : kind === 'blur' ? 6 : 0, b: 0, c: 0 } }, active); if (id) { setActive(id); setPanel('layers'); } }} />}
      {panel === 'actions' && <ActionsPanel symmetry={symmetry} penOnly={penOnly} background={doc.meta.background} doc={doc} projectName={project?.name ?? 'UnWired'} activeId={active}
        onSymmetry={setSymmetry} onPenOnly={(v) => setPrefs((p) => ({ ...p, penOnly: v }))} onAddPhoto={() => fileIn.current?.click()}
        onAddText={() => { setTextEdit({ id: null, spec: newTextSpec() }); setPanel('text'); }}
        onFill={() => { setTool('fill'); setPanel(null); }} onLiquify={() => { setTool('liquify'); setPanel(null); }} onGradient={() => { setTool('gradient'); setPanel(null); }} onClose={() => setPanel(null)} onToast={showToast} onBusy={setBusy} />}
      {panel === 'face' && <FacePanel doc={doc} history={panelHistory} hidden={faceUi.hidden} onSliding={(on) => setFaceUi((u) => ({ ...u, sliding: on }))} onFocus={(r, h, w) => { const side = matchMedia('(orientation: landscape) and (max-height: 620px)').matches; cv.current?.focus(r, side ? 0 : h, side ? w : 0); }} onClose={() => { setPanel(null); setFaceUi({ hidden: false, sliding: false }); requestAnimationFrame(() => cv.current?.fit()); }} onToast={showToast} onBusy={setBusy} onLayer={(id) => { setActive(id); setFaceUi({ hidden: false, sliding: false }); requestAnimationFrame(() => cv.current?.fit()); }} />}
      {panel === 'text' && textEdit && <TextSheet spec={textEdit.spec} isNew={!textEdit.id} onSave={(s) => saveText(textEdit.id, s)} onClose={() => { setTextEdit(null); setPanel(null); }} />}

      {xf && (
        <div className="pt-bottombar" data-ui>
          <button className="pt-chip" onClick={() => setXf({ ...xf, m: { ...xf.m, sx: -xf.m.sx } })}>{S.flipH}</button>
          <button className="pt-chip" onClick={() => setXf({ ...xf, m: { ...xf.m, sy: -xf.m.sy } })}>{S.flipV}</button>
          <button className="pt-chip" onClick={() => setXf({ ...xf, m: { ...xf.m, r: (xf.m.r + 90) % 360 } })}>{S.rotate90}</button>
          <button className="pt-chip" onClick={() => { const b = xf.box, s = Math.min(doc.W / b.w, doc.H / b.h); setXf({ ...xf, m: { ...xf.m, tx: doc.W / 2, ty: doc.H / 2, s, r: 0 } }); }}>{S.fitCanvas}</button>
          <span style={{ flex: 1 }} />
          <button className="pt-chip" onClick={() => endTransform(false)}>{S.cancel}</button>
          <button className="pt-chip primary" onClick={() => endTransform(true)}>{S.done}</button>
        </div>
      )}
      {tool === 'liquify' && (
        <div className="pt-bottombar" data-ui>
          {(['push', 'twirlR', 'twirlL', 'pinch', 'expand'] as LiquifyMode[]).map((m) => <button key={m} className="pt-chip" aria-pressed={liq.mode === m} onClick={() => setLiq({ ...liq, mode: m })}>{S.liquifyModes[m]}</button>)}
          <span className="pt-inl"><HSlider label={S.size} value={liq.size} min={10} max={600} onChange={(v) => setLiq({ ...liq, size: v })} /></span>
          <span className="pt-inl"><HSlider label={S.amount} value={Math.round(liq.strength * 100)} min={5} max={100} onChange={(v) => setLiq({ ...liq, strength: v / 100 })} /></span>
          <button className="pt-chip primary" onClick={() => setTool('brush')}>{S.done}</button>
        </div>
      )}
      {tool === 'gradient' && (
        <div className="pt-bottombar" data-ui>
          <button className="pt-chip" aria-pressed={grad.kind === 'linear'} onClick={() => setGrad({ ...grad, kind: 'linear' })}>{S.gradLinear}</button>
          <button className="pt-chip" aria-pressed={grad.kind === 'radial'} onClick={() => setGrad({ ...grad, kind: 'radial' })}>{S.gradRadial}</button>
          <button className="pt-chip" aria-pressed={grad.two} onClick={() => setGrad({ ...grad, two: !grad.two })}>{S.gradTwo}</button>
          <span className="pt-hint-inline">{S.gradHint}</span>
          <span style={{ flex: 1 }} />
          <button className="pt-chip primary" onClick={() => setTool('brush')}>{S.done}</button>
        </div>
      )}
      {tool === 'fill' && !xf && <div className="pt-hint" data-ui>{S.fill}: {S.tapToSelect} <button className="pt-chip" onClick={() => setTool('brush')}>{S.done}</button></div>}
      {pickFor && <div className="pt-hint" data-ui>{S.tapToPick}</div>}
      {loupe && <div className="pt-loupe" style={{ left: loupe.x - 44, top: loupe.y - 120, boxShadow: `inset 0 0 0 14px ${loupe.c}, 0 0 0 2px #fff, 0 6px 20px rgba(0,0,0,.5)` }} />}
      {drop && <div className="pt-drop" style={{ left: drop.x - 18, top: drop.y - 18, background: prefs.color }} />}
      {busy && <div className="ai-busy" role="status"><div className="ai-spin" /><div>{busy}</div></div>}
      <input ref={fileIn} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void insertPhoto(f); e.target.value = ''; }} />
    </div>
  );
}
