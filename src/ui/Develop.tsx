// Photo editor, laid out like mobile Lightroom: the photo fills the screen under a light overlay header, one tool panel
// at a time above an icon category bar and a mode bar. Curve, Colour mix and Colour grading open as their own panels
// with a Done button. While a slider is dragged everything else fades away.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../commands/store';
import { useT, formatSigned, type MessageKey } from '../i18n';
import { basicParamsOf, basicDataOf, BASIC_DEFAULTS, uid, type BasicParams, type Asset, type EffectData } from '../doc/model';
import { SPECS, HSL_BANDS, HSL_HUES, DEFAULTS, PARAM_KEYS, parseCube, isIdentityCurve, type ParamKey, type HslBand, type Lut3D, type Curve } from '../doc/params';
import { Renderer, decodePreview } from '../engine/renderer';
import { decodeRaw } from '../io/raw';
import { downscaleRgb16 } from '../engine/half';
import * as storage from '../io/storage';
import { budgetFor, type DeviceCaps } from '../util/caps';
import { logError } from '../util/log';
import { Preview } from './Preview';
import { Slider, type Track } from './Slider';
import { Histogram, type Hist } from './Histogram';
import { ExportSheet, type ExportRequest } from './ExportSheet';
import { CurveEditor } from './CurveEditor';
import { ColorWheel } from './ColorWheel';
import { PresetsPanel, saveLookAsPreset, type LookState } from './PresetsPanel';
import { CropView, type CanvasLayout } from './CropView';
import { WbPicker } from './WbPicker';
import { MaskRail, ToolRail, NewMaskSheet, PeopleSheet, MaskOptionsSheet, MaskSliders, type BrushTool, type MaskCat, type ToolKey } from './MaskUI';
import { MaskOverlay } from './MaskOverlay';
import { newMask, newShape, mid as maskUid, sanitizeMasks, type Mask, type Op, type Shape, type AiModel, type PersonPart } from '../doc/masks';
import { aiSelect, aiInpaint, aiHeal, type PeopleGroup } from '../engine/aiClient';
import { sanitizeRetouch, MAX_RETOUCH, type Retouch, type RetouchMode } from '../doc/retouch';
import { RemoveOverlay } from './RemoveOverlay';
import { MODELS, netOf, type NetModel } from '../engine/ai';
import { apply as applyAff, invert as invertAff, outputToSource } from '../engine/geometry';
import { wbFromNeutral, samplePatch, autoWhiteBalance, rawWbPresets, type WbPreset } from '../engine/whitebalance';
import { rawInfo } from '../io/raw';
import { IDENTITY_GEO, ASPECTS, sanitizeGeo, isIdentityGeo, fitCrop, cropForAspect, rotate90, flip, orientedSize, outputSize, type Geometry, type Aspect } from '../engine/geometry';
import { CopySheet, pickSettings, itemChanged } from './CopySheet';
import { EditorMenu, InfoSheet, HelpSheet, type ViewOptions } from './EditorMenu';
import { IconBack, IconUndo, IconRedo, IconAuto, IconSun, IconThermo, IconEffects, IconDetail, IconOptics, IconPresets, IconCrop, IconAdjust, IconMask, IconRemove,
  IconDownload, IconMoreV, IconCurve, IconGrading, IconMix, IconRotate, IconFlipH, IconFlipV, IconLevel, IconReset, IconCheck, IconPipette, IconEye, IconEyeOff, IconTrash } from './icons';

type Mode = 'presets' | 'crop' | 'adjust' | 'mask' | 'remove';
type Cat = 'light' | 'color' | 'effects' | 'detail' | 'optics';
type Sub = 'curve' | 'mix' | 'grading' | null;
type Region = 'all' | 'Shadow' | 'Mid' | 'High' | 'Global';

const CAT_KEYS: Record<Cat, ParamKey[]> = {
  light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  color: ['temperature', 'tint', 'vibrance', 'saturation'],
  effects: ['texture', 'clarity', 'dehaze', 'vignette', 'vignetteMidpoint', 'vignetteFeather', 'grain', 'grainSize', 'grainRoughness'],
  detail: ['sharpen', 'sharpenRadius', 'sharpenMasking', 'noise', 'colorNoise'],
  optics: ['distortion', 'vignetteCorrection', 'chromatic']
};
const COLOR_EXTRA = PARAM_KEYS.filter((k) => k.startsWith('hsl_') || k.startsWith('grade') || k === 'bw');
const CATS: { id: Cat; icon: (p: any) => JSX.Element }[] = [
  { id: 'light', icon: IconSun }, { id: 'color', icon: IconThermo }, { id: 'effects', icon: IconEffects }, { id: 'detail', icon: IconDetail }, { id: 'optics', icon: IconOptics }
];
const TRACK: Partial<Record<ParamKey, Track>> = { temperature: 'temp', tint: 'tint', vibrance: 'sat', saturation: 'sat' };
const hsl = (h: number, s = 80, l = 55) => `hsl(${((h % 360) + 360) % 360} ${s}% ${l}%)`;
const LS = { view: 'unwired.view', clip: 'unwired.clipboard', prev: 'unwired.previous' };
const lsGet = <T,>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : null; } catch { return null; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const fmt = (lang: 'hu' | 'en', key: ParamKey, v: number) => {
  const sp = SPECS[key];
  return sp.min < 0 ? formatSigned(lang, v, sp.digits) : new Intl.NumberFormat(lang, { minimumFractionDigits: sp.digits, maximumFractionDigits: sp.digits }).format(v);
};
const isChanged = (p: BasicParams, keys: ParamKey[]) => keys.some((k) => Math.abs(p[k] - DEFAULTS[k]) > 1e-6);

const LAND = '(orientation: landscape) and (max-height: 620px)', SIDE = 'min(360px, 42vw)';
export function Develop({ caps }: { caps: DeviceCaps | null }) {
  const t = useT();
  const { project, canUndo, canRedo, save, readOnly, setBasic, setLook, addAsset, endGesture, undo, redo, close, showToast } = useApp();
  const [mode, setMode] = useState<Mode>('adjust');
  const [cat, setCat] = useState<Cat>('light');
  const [sub, setSub] = useState<Sub>(null);
  const [band, setBand] = useState<HslBand>('red');
  const [region, setRegion] = useState<Region>('all');
  const [gradeSliders, setGradeSliders] = useState(false); // precise hue/sat sliders under the wheel
  const [hist, setHist] = useState<Hist | null>(null);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [view, setView] = useState<ViewOptions>(() => ({ histogram: false, clipping: false, ...lsGet<Partial<ViewOptions>>(LS.view), compare: false }));
  const [loading, setLoading] = useState<string | null>('develop.opening');
  const [active, setActive] = useState<string | null>(null);
  const [chrome, setChrome] = useState(true);
  const [land, setLand] = useState(() => matchMedia(LAND).matches); // phone held sideways: panel on the right
  useEffect(() => { const m = matchMedia(LAND); const f = () => setLand(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState<'export' | 'info' | 'help' | 'copy' | null>(null);
  const [userPresetsVersion, setUserPresetsVersion] = useState(0);
  const [exportBusy, setExportBusy] = useState<{ percent: number; phase: 'render' | 'encode' | 'decode' } | null>(null);
  const [exportResult, setExportResult] = useState<{ file: File } | null>(null);
  const [rendererReady, setRendererReady] = useState<Renderer | null>(null);
  const renderer = useRef<Renderer | null>(null);
  const sourceBlob = useRef<Blob | null>(null);
  const thumbTimer = useRef<ReturnType<typeof setTimeout>>();
  const lutCache = useRef<{ asset: string; lut: Lut3D } | null>(null);
  const [barsH, setBarsH] = useState(118);
  const barsObs = useRef<ResizeObserver | null>(null);
  // Callback ref: the bars unmount while a sub-panel is open, so observe whichever element is current.
  const barsRef = useCallback((el: HTMLDivElement | null) => {
    barsObs.current?.disconnect();
    if (!el) return;
    const ro = new ResizeObserver(() => setBarsH(el.getBoundingClientRect().height));
    ro.observe(el); barsObs.current = ro;
  }, []);
  useEffect(() => () => barsObs.current?.disconnect(), []);
  useEffect(() => { lsSet(LS.view, { histogram: view.histogram, clipping: view.clipping }); }, [view.histogram, view.clipping]);

  const layer = project?.compositions[0].layers.find((l) => l.type === 'image');
  const asset = project?.assets.find((a) => a.id === layer?.asset);
  const isRaw = asset?.kind === 'raw';
  useEffect(() => {
    if (!isRaw || !asset || !project) { setRawWb(null); return; }
    if (asset.wb) { setRawWb(asset.wb); return; }
    let gone = false;
    (async () => { const b = await storage.readAsset(project.id, asset.path); if (!b || gone) return; const i = await rawInfo(b); if (!gone && i.daylight) setRawWb(i.daylight); })().catch(() => {});
    return () => { gone = true; };
  }, [isRaw, asset?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const params = useMemo(() => (layer ? basicParamsOf(layer) : { ...BASIC_DEFAULTS }), [layer]);
  const data = useMemo(() => (layer ? basicDataOf(layer) : {}), [layer]);
  const geo: Geometry = useMemo(() => (data.geo ? sanitizeGeo(data.geo) : IDENTITY_GEO), [data.geo]);
  const masks: Mask[] = data.masks ?? [];
  const retouch: Retouch[] = useMemo(() => sanitizeRetouch(data.retouch), [data.retouch]);
  const look: LookState = useMemo(() => ({ params, curve: data.curve, geo: isIdentityGeo(geo) ? undefined : geo, masks: data.masks?.length ? data.masks : undefined, retouch: retouch.length ? retouch : undefined }), [params, data.curve, geo, data.masks, retouch]);
  const srcW = asset?.width ?? 3000, srcH = asset?.height ?? 2000;
  const aspect = (() => {
    const o = mode === 'crop' ? orientedSize(srcW, srcH, geo.orient) : outputSize(srcW, srcH, geo);
    return o.w / o.h;
  })();
  const geoStart = useRef<Geometry | null>(null);
  const geoNow = useRef<Geometry>(geo); geoNow.current = geo; // latest geometry, for async results
  const [presetSession, setPresetSession] = useState(0);
  const presetEntry = useRef<LookState | null>(null); // look before the first preset of this round, for ✕
  const [collapsed, setCollapsed] = useState(false);
  // masks
  const [maskId, setMaskId] = useState<string | null>(null);
  const [compId, setCompId] = useState<string | null>(null);
  const [maskAdding, setMaskAdding] = useState<Op | 'new' | null>(null);
  const [peopleFor, setPeopleFor] = useState<{ op: Op | 'new'; token: string; persons: { thumb: string }[] } | null>(null);
  const [aiBusy, setAiBusy] = useState<{ what: MessageKey; net: NetModel | 'heal'; phase: 'download' | 'run'; pct: number } | null>(null);
  const [maskCat, setMaskCat] = useState<MaskCat | null>(null);   // local sliders open only for a tapped category
  const [maskSheet, setMaskSheet] = useState(false);              // the selected mask's options
  const [toolOpen, setToolOpen] = useState<ToolKey | null>(null);
  const [pill, setPill] = useState<{ label: string; value: string } | null>(null);
  const maskEntry = useRef<Mask[] | undefined>(undefined);
  const [maskOverlay, setMaskOverlay] = useState(true);
  const [brush, setBrush] = useState<BrushTool>({ size: 25, feather: 60, flow: 100, erase: false });
  const [maskPick, setMaskPick] = useState(false);
  const [cursor, setCursor] = useState<{ x: number; y: number; r: number; erase: boolean } | null>(null);
  const stroke = useRef<{ base: number[]; last: [number, number] | null; key: string } | null>(null);
  const pickImg = useRef<{ width: number; height: number; data: Uint8Array } | null>(null);
  const [pick, setPick] = useState<null | { img: { width: number; height: number; data: Uint8Array }; x: number; y: number; start: { temperature: number; tint: number }; clipped: boolean; rgb: [number, number, number] }>(null);
  const [wbMenu, setWbMenu] = useState(false);
  const [rawWb, setRawWb] = useState<{ temperature: number; tint: number } | null>(null);
  const autoWb = useRef<{ temperature: number; tint: number } | null>(null);
  const [cropTab, setCropTab] = useState<'aspect' | 'geometry'>('aspect');
  const [cropMore, setCropMore] = useState(false);
  const [cropLayout, setCropLayout] = useState<CanvasLayout | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelKey = `${mode}-${cat}-${sub ?? ''}-${mode === 'crop' ? cropTab : ''}`;
  useLayoutEffect(() => { if (panelRef.current) panelRef.current.scrollTop = 0; }, [panelKey]);
  // remove tool
  const removeEntry = useRef<Retouch[] | undefined>(undefined);
  const [rmSize, setRmSize] = useState(30);
  const [rmMode, setRmMode] = useState<RetouchMode>('remove');
  const [rmStroke, setRmStroke] = useState<{ pts: number[]; r: number } | null>(null);
  const [rmSel, setRmSel] = useState<string | null>(null);
  const [rmPins, setRmPins] = useState(true);
  const cropEntry = useRef<Geometry>(IDENTITY_GEO); // geometry when crop mode was opened, for ✕
  const setGeo = (g: Geometry, label: string, gestureKey?: string) => setLook({}, { geo: isIdentityGeo(g) ? undefined : g }, label, gestureKey);
  const budget = budgetFor(caps?.tier ?? 'mid');
  const clip = useMemo(() => lsGet<{ params: Partial<BasicParams>; curve?: Curve | null; hasCurve?: boolean; geo?: Partial<Geometry>; masks?: unknown[] }>(LS.clip), [menu]); // eslint-disable-line react-hooks/exhaustive-deps
  const prev = useMemo(() => lsGet<LookState & { project: string }>(LS.prev), []);

  const onCanvas = useCallback((canvas: HTMLCanvasElement) => {
    const r = new Renderer(canvas);
    renderer.current = r;
    r.onHistogram = setHist;
    r.onError = (m) => { logError('renderer', m); showToast(t('error.generic')); };
    (async () => {
      try {
        await r.ready;
        if (!project || !asset) return;
        const blob = await storage.readAsset(project.id, asset.path);
        if (!blob) throw new Error('asset missing');
        sourceBlob.current = blob;
        if (asset.kind === 'raw') {
          setLoading('develop.decodingRaw');
          let frame = await decodeRaw(blob, true);
          const long = Math.max(frame.width, frame.height);
          if (long > budget.previewSide * 1.3) { const f = Math.ceil(long / budget.previewSide); const d = downscaleRgb16(frame.data, frame.width, frame.height, f); frame = { width: d.width, height: d.height, data: d.data }; }
          r.loadRaw(frame, asset.width ?? frame.width * 2, asset.height ?? frame.height * 2);
        } else {
          const { bitmap, fullW, fullH } = await decodePreview(blob, budget.previewSide);
          r.loadBitmap(bitmap, fullW, fullH);
        }
        setLoading(null);
        setRendererReady(r);
      } catch (err) {
        logError('open', err);
        setLoading(null);
        showToast(asset?.kind === 'raw' ? t('error.rawFailed', { name: asset.name }) : t('error.noRenderer'));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => { clearTimeout(thumbTimer.current); renderer.current?.dispose(); }, []);
  // red overlay: the selected mask, while working on masks (index among the visible masks, as the worker packs them)
  const selMask = masks.find((m) => m.id === maskId) ?? masks[masks.length - 1] ?? null;
  const showMask = mode === 'mask' && maskOverlay && !active && !maskAdding && selMask && !selMask.hidden
    ? masks.filter((m) => !m.hidden).indexOf(selMask) : -1;
  useEffect(() => {
    renderer.current?.render(look, { original: holdOriginal || view.compare, clipping: view.clipping, frame: mode === 'crop', showMask });
  }, [look, holdOriginal, view.compare, view.clipping, rendererReady, mode, showMask]);

  useEffect(() => {
    const r = renderer.current; if (!r || !project) return;
    const l = data.lut;
    if (!l) { r.setLut(null, 0); return; }
    if (lutCache.current?.asset === l.asset) { r.setLut(lutCache.current.lut, l.amount); return; }
    const a = project.assets.find((x) => x.id === l.asset);
    if (!a) return;
    void storage.readAsset(project.id, a.path).then(async (b) => {
      if (!b) return;
      try { const lut = parseCube(await b.text()); lutCache.current = { asset: l.asset, lut }; r.setLut(lut, l.amount); } catch (err) { logError('lut', err); }
    });
  }, [data.lut, rendererReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loading || !project) return;
    clearTimeout(thumbTimer.current);
    thumbTimer.current = setTimeout(async () => {
      try { const blob = await renderer.current?.thumb(512); if (blob) await storage.writeThumb(project.id, blob); } catch (err) { logError('thumb', err); }
    }, 2500);
  }, [look, loading, project]);

  if (!project || !layer) return null;

  const autoStraighten = async () => {
    if (!renderer.current) return;
    try {
      const r = await renderer.current.autoStraighten();
      if (Math.abs(r.angle) < 0.05 || r.confidence < 0.15) { showToast(t('crop.autoNone')); return; }
      const g = geoNow.current;
      const base: Geometry = { ...g, angle: g.orient[0] * g.orient[3] - g.orient[1] * g.orient[2] < 0 ? -r.angle : r.angle };
      setGeo(fitCrop(srcW, srcH, base), 'geo.auto');
      showToast(t('crop.autoDone', { angle: new Intl.NumberFormat(t.lang, { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(base.angle) }));
    } catch (err) { logError('straighten', err); }
  };
  const toggleLock = () => {
    const { w: Wo, h: Ho } = orientedSize(srcW, srcH, geo.orient);
    if (geo.aspect === 'free') setGeo({ ...geo, aspect: 'custom', ratio: (geo.crop.w * Wo) / (geo.crop.h * Ho) }, 'geo.lock');
    else setGeo({ ...geo, aspect: 'free', ratio: undefined }, 'geo.lock');
  };
  /** ✕ discards the changes made since crop opened and stays in crop; ✓ keeps them and returns to Adjust. */
  /** Presets ✕ goes back to the look from before the first preset was tapped; ✓ keeps the new look. Both stay in Presets. */
  const endPresets = (keep: boolean) => {
    const e = presetEntry.current;
    if (!keep && e) setLook({ ...e.params }, { curve: e.curve }, 'preset.cancel');
    presetEntry.current = null; setPresetSession((n) => n + 1);
  };
  const leaveCrop = (keep: boolean) => {
    setActive(null); setCropMore(false);
    if (!keep) { const g = cropEntry.current; if (JSON.stringify(g) !== JSON.stringify(geo)) setGeo(g, 'geo.cancel'); }
    setCropLayout(null); setMode('adjust');
  };
  const aspectLabel = geo.aspect === 'free' || geo.aspect === 'orig' || geo.aspect === 'custom' ? t(`crop.aspect.${geo.aspect}` as MessageKey) : geo.aspect;

  // ---- masks: display (0…1 over the photo as shown) ↔ image units (source px ÷ long side) ----
  const Lside = Math.max(srcW, srcH);
  const outSz = outputSize(srcW, srcH, geo);
  const o2s = outputToSource(srcW, srcH, geo, outSz.w, outSz.h), s2o = invertAff(o2s);
  const toImg = (dx: number, dy: number): [number, number] => { const [x, y] = applyAff(o2s, dx * outSz.w, dy * outSz.h); return [x / Lside, y / Lside]; };
  const toDisp = (x: number, y: number): [number, number] => { const [a, b] = applyAff(s2o, x * Lside, y * Lside); return [a / outSz.w, b / outSz.h]; };
  const setMasks = (next: Mask[], label: string, gk?: string) => setLook({}, { masks: next.length ? next : undefined }, label, gk);
  const curMask = masks.find((m) => m.id === maskId) ?? null;
  const curComp = curMask?.components.find((c) => c.id === compId) ?? curMask?.components[0] ?? null;
  const createMask = (kind: Exclude<Shape['kind'], 'ai'> | Shape, adding = maskAdding) => {
    const shape = typeof kind === 'string' ? newShape(kind, srcW, srcH) : kind;
    if (adding && adding !== 'new' && curMask) {
      const c = { id: maskUid('c'), op: adding, shape };
      setMasks(masks.map((m) => (m.id === curMask.id ? { ...m, components: [...m.components, c] } : m)), 'mask.addPart');
      setCompId(c.id);
    } else {
      const m = newMask(shape, srcW, srcH);
      setMasks([...masks, m], 'mask.new'); setMaskId(m.id); setCompId(m.components[0].id);
    }
    setMaskAdding(null); setMaskPick(false); setMaskCat(null); setToolOpen(null);
    if (kind === 'luma' || kind === 'color') void ensurePickImg();
  };
  const createAi = async (model: AiModel, adding = maskAdding) => {
    const r = renderer.current;
    if (!r || aiBusy) return;
    const what = `mask.kind.${model}` as MessageKey;
    setMaskAdding(null);
    setAiBusy({ what, net: netOf(model), phase: 'run', pct: -1 });
    try {
      const token = model === 'people' ? maskUid('p') : undefined;
      const res = await aiSelect(r, model, (p) => setAiBusy({ what, net: p.net ?? netOf(model), phase: p.phase, pct: p.total ? p.done / p.total : -1 }), undefined, token);
      if (res.coverage < 0.002 || res.coverage > 0.998) { showToast(t('ai.empty', { what: t(what) })); if (!masks.length) setMaskAdding('new'); return; }
      // people: first show who was found, then the person picks people and parts
      if (model === 'people') { setPeopleFor({ op: adding ?? 'new', token: token!, persons: res.persons ?? [] }); return; }
      createMask({ kind: 'ai', model, image: res.image }, adding);
    } catch (e) { aiError(e); } finally { setAiBusy(null); }
  };
  const aiError = (e: unknown) => {
    logError('ai', e);
    const msg = e instanceof Error ? e.message : String(e);
    showToast(!navigator.onLine || /fetch|network|model \d/i.test(msg) ? t('ai.offline') : t('ai.failed', { msg }));
    if (!masks.length) setMaskAdding('new');
  };
  const createPeople = async (persons: number[] | undefined, parts: PersonPart[], separate: boolean) => {
    const r = renderer.current, pf = peopleFor;
    if (!r || aiBusy || !pf) return;
    const what = 'mask.kind.people' as MessageKey;
    setPeopleFor(null);
    setAiBusy({ what, net: 'people', phase: 'run', pct: -1 });
    try {
      const groups: PeopleGroup[] = !separate ? [{ parts, persons }]
        : persons && persons.length > 1 ? persons.map((p) => ({ parts, persons: [p] }))
        : parts.map((p) => ({ parts: [p], persons }));
      const res = await aiSelect(r, 'people', (p) => setAiBusy({ what, net: p.net ?? 'people', phase: p.phase, pct: p.total ? p.done / p.total : -1 }), groups, pf.token);
      const found = res.images.map((im, i) => ({ ...im, g: groups[i] })).filter((im) => im.coverage >= 0.0005);
      if (!found.length) { showToast(t('ai.empty', { what: t(what) })); if (!masks.length) setMaskAdding('new'); return; }
      const shapeOf = (im: (typeof found)[number]): Shape => ({ kind: 'ai', model: 'people', image: im.image, parts: im.g.parts, ...(im.g.persons ? { persons: im.g.persons } : {}) });
      if (found.length === 1 || pf.op !== 'new') createMask(shapeOf(found[0]), pf.op);
      else {
        const made = found.slice(0, 8 - masks.length).map((im) => newMask(shapeOf(im), srcW, srcH));
        setMasks([...masks, ...made], 'mask.new');
        const last = made[made.length - 1]; setMaskId(last.id); setCompId(last.components[0].id);
        setMaskPick(false); setMaskCat(null); setToolOpen(null);
      }
    } catch (e) { aiError(e); } finally { setAiBusy(null); }
  };
  const pasteWithAi = async (params: Partial<BasicParams>, patch: Partial<EffectData>) => {
    const r = renderer.current;
    if (!r || aiBusy) return;
    try {
      const out: Mask[] = [];
      for (const m of patch.masks ?? []) {
        const comps = [];
        for (const c of m.components) {
          if (c.shape.kind !== 'ai') { comps.push(c); continue; }
          const what = `mask.kind.${c.shape.model}` as MessageKey, model = c.shape.model;
          setAiBusy({ what, net: netOf(model), phase: 'run', pct: -1 });
          const { parts, persons } = c.shape;
          const res = await aiSelect(r, model, (p) => setAiBusy({ what, net: p.net ?? netOf(model), phase: p.phase, pct: p.total ? p.done / p.total : -1 }), parts ? [{ parts, persons }] : undefined);
          comps.push({ ...c, shape: { kind: 'ai' as const, model, image: res.image, ...(parts ? { parts } : {}), ...(persons ? { persons } : {}) } });
        }
        out.push({ ...m, components: comps });
      }
      setLook(params, { ...patch, masks: out.length ? out : undefined }, 'paste');
      showToast(t('menu.pasted'));
    } catch (e) {
      logError('ai', e);
      showToast(t('ai.failed', { msg: e instanceof Error ? e.message : String(e) }));
    } finally { setAiBusy(null); }
  };
  const ensurePickImg = async () => { if (!pickImg.current && renderer.current) pickImg.current = await renderer.current.pickSource(480, look.geo); return pickImg.current; };
  const brushRadius = 0.01 + Math.pow(brush.size / 100, 1.6) * 0.24; // image units
  const paintHandlers = mode === 'mask' && !maskAdding && !maskSheet && curMask && curComp && (maskPick || curComp.shape.kind === 'brush') ? {
    down: (x: number, y: number) => {
      if (maskPick) { void pickFromPhoto(x, y); return; }
      if (curComp.shape.kind !== 'brush') return;
      stroke.current = { base: curComp.shape.dabs, last: null, key: `brush.${maskUid('s')}` };
      addDabs(x, y);
    },
    move: (x: number, y: number) => { if (stroke.current) addDabs(x, y); },
    up: () => { if (stroke.current) { stroke.current = null; endGesture(); } setCursor(null); },
    cancel: () => { const st = stroke.current; if (st && curMask && curComp?.shape.kind === 'brush') { stroke.current = null; updateComp({ kind: 'brush', dabs: st.base }, 'brush.cancel'); endGesture(); } setCursor(null); }
  } : null;
  const updateComp = (shape: Shape, label: string, gk?: string) => {
    if (!curMask || !curComp) return;
    setMasks(masks.map((m) => (m.id === curMask.id ? { ...m, components: m.components.map((c) => (c.id === curComp.id ? { ...c, shape } : c)) } : m)), label, gk);
  };
  const addDabs = (dx: number, dy: number) => {
    const st = stroke.current; if (!st || !curComp || curComp.shape.kind !== 'brush') return;
    const [x, y] = toImg(dx, dy), r = brushRadius, step = r * 0.3;
    const pts: [number, number][] = [];
    if (!st.last) pts.push([x, y]);
    else {
      const d = Math.hypot(x - st.last[0], y - st.last[1]);
      if (d < step) { updateCursor(dx, dy); return; }
      const n = Math.floor(d / step);
      for (let i = 1; i <= n; i++) pts.push([st.last[0] + ((x - st.last[0]) * i * step) / d, st.last[1] + ((y - st.last[1]) * i * step) / d]);
    }
    st.last = pts[pts.length - 1];
    const add: number[] = [];
    for (const [px, py] of pts) add.push(px, py, r, 1 - brush.feather / 100, brush.flow / 100, brush.erase ? 1 : 0);
    updateComp({ kind: 'brush', dabs: [...curComp.shape.dabs, ...add] }, 'mask.brush', st.key);
    updateCursor(dx, dy);
  };
  // brush cursor: radius as a fraction of the photo's displayed width
  const updateCursor = (dx: number, dy: number) => setCursor({ x: dx, y: dy, r: (brushRadius * Lside) / outSz.w, erase: brush.erase });
  const pickFromPhoto = async (dx: number, dy: number) => {
    const img = await ensurePickImg(); setMaskPick(false);
    if (!img || !curComp) return;
    const sm = samplePatch(img, dx * (img.width - 1), dy * (img.height - 1), 3);
    const s = curComp.shape;
    if (s.kind === 'luma') {
      const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      const L = Math.pow(0.2126 * lin(sm.r) + 0.7152 * lin(sm.g) + 0.0722 * lin(sm.b), 1 / 2.2);
      updateComp({ ...s, lo: Math.max(0, L - 0.12), hi: Math.min(1, L + 0.12) }, 'mask.pickLuma');
    } else if (s.kind === 'color') {
      const r = sm.r / 255, g = sm.g / 255, b = sm.b / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      let h = 0;
      if (d > 1e-4) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      updateComp({ ...s, hue: Math.round(((h * 60) + 360) % 360), minSat: Math.min(0.6, Math.max(0.05, (mx ? d / mx : 0) * 0.5)) }, 'mask.pickColor');
    }
  };

  // ---- remove: paint over something, it is filled from its surroundings on the phone ----
  const rmRadius = 0.004 + Math.pow(rmSize / 100, 1.5) * 0.09; // image units
  const setRetouch = (next: Retouch[], label: string) => setLook({}, { retouch: next.length ? next : undefined }, label);
  /** Builds one fix from a stroke: Remove fills it with the on-device model, Heal / Clone copy from a source spot
   *  (found automatically, or `offset` in image units). `until`: compute on the photo as it was before that fix. */
  const computeRetouch = async (pts: number[], r: number, mode: RetouchMode, offset?: [number, number], until?: string): Promise<Omit<Retouch, 'id'>> => {
    const rd = renderer.current!;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    x0 -= r; y0 -= r; x1 += r; y1 += r;
    const W = srcW / Lside, H = srcH / Lside, D = Math.max(x1 - x0, y1 - y0);
    if (D > 0.75) throw new Error('tooBig');
    // context: Remove needs the surroundings; Heal / Clone need room for the source spot
    let cx0: number, cy0: number, cx1: number, cy1: number;
    if (mode === 'remove' || !offset) { const m = mode === 'remove' ? Math.max(0.03, D * 0.9) : Math.max(0.02, D * 2.6); cx0 = x0 - m; cy0 = y0 - m; cx1 = x1 + m; cy1 = y1 + m; }
    else { const m = Math.max(0.01, D * 0.3); cx0 = Math.min(x0, x0 + offset[0]) - m; cy0 = Math.min(y0, y0 + offset[1]) - m; cx1 = Math.max(x1, x1 + offset[0]) + m; cy1 = Math.max(y1, y1 + offset[1]) + m; }
    cx0 = Math.max(0, cx0); cy0 = Math.max(0, cy0); cx1 = Math.min(W, cx1); cy1 = Math.min(H, cy1);
    const crop = await rd.sourceCrop(cx0, cy0, cx1 - cx0, cy1 - cy0, mode === 'remove' ? 1024 : 2048, until);
    const L = Math.max(crop.srcW, crop.srcH), u = crop.px.w / L / crop.width; // image units per crop pixel
    const ox = crop.px.x / L, oy = crop.px.y / L;
    const cv = new OffscreenCanvas(crop.width, crop.height), cx = cv.getContext('2d')!;
    cx.strokeStyle = cx.fillStyle = '#fff'; cx.lineCap = cx.lineJoin = 'round'; cx.lineWidth = (2 * r) / u;
    cx.beginPath();
    for (let i = 0; i < pts.length; i += 2) { const a = (pts[i] - ox) / u, b = (pts[i + 1] - oy) / u; if (i) cx.lineTo(a, b); else cx.moveTo(a, b); }
    if (pts.length === 2) { cx.arc((pts[0] - ox) / u, (pts[1] - oy) / u, r / u, 0, Math.PI * 2); cx.fill(); } else cx.stroke();
    const id = cx.getImageData(0, 0, crop.width, crop.height).data, hole = new Uint8Array(crop.width * crop.height);
    for (let i = 0; i < hole.length; i++) hole[i] = id[i * 4 + 3] > 96 ? 255 : 0;
    const what = 'remove.title' as MessageKey;
    const res = mode === 'remove'
      ? await aiInpaint(crop, hole, (p) => setAiBusy({ what, net: 'remove', phase: p.phase, pct: p.total ? p.done / p.total : -1 }))
      : await aiHeal(crop, hole, mode, offset ? [offset[0] / u, offset[1] / u] : undefined);
    const q = (v: number) => Math.round(v * 1e5) / 1e5;
    return { x: ox + res.x * u, y: oy + res.y * u, w: res.w * u, h: res.h * u, image: res.image, mode, pts: pts.map(q), r: q(r),
      ...(res.dx !== undefined ? { dx: q(res.dx * u), dy: q(res.dy! * u) } : {}) };
  };
  const retouchError = (e: unknown) => {
    logError('remove', e);
    const msg = e instanceof Error ? e.message : String(e);
    showToast(msg === 'tooBig' ? t('remove.tooBig') : !navigator.onLine || /fetch|network|model \d/i.test(msg) ? t('ai.offline') : t('ai.failed', { msg }));
  };
  const runRemove = async (pts: number[], r: number) => {
    if (!renderer.current || aiBusy || pts.length < 2) return;
    if (retouch.length >= MAX_RETOUCH) { showToast(t('remove.tooBig')); return; }
    setAiBusy({ what: 'remove.title', net: rmMode === 'remove' ? 'remove' : 'heal', phase: 'run', pct: -1 });
    try {
      const item: Retouch = { id: maskUid('r'), ...(await computeRetouch(pts, r, rmMode)) };
      setRetouch([...retouch, item], `remove.${rmMode}`);
      setRmSel(rmMode === 'remove' ? null : item.id);
    } catch (e) { retouchError(e); } finally { setAiBusy(null); setRmStroke(null); }
  };
  const moveSource = async (item: Retouch, dx: number, dy: number) => {
    if (!renderer.current || aiBusy || !item.pts || !item.r || (item.mode !== 'heal' && item.mode !== 'clone')) return;
    setAiBusy({ what: 'remove.title', net: 'heal', phase: 'run', pct: -1 });
    try {
      const next = { ...item, ...(await computeRetouch(item.pts, item.r, item.mode, [dx, dy], item.id)) };
      setRetouch(retouch.map((x) => (x.id === item.id ? next : x)), 'remove.source');
    } catch (e) { retouchError(e); } finally { setAiBusy(null); }
  };
  const rmStrokeRef = useRef<{ pts: number[]; last: [number, number] | null } | null>(null);
  const removeHandlers = mode === 'remove' && !aiBusy && !loading ? {
    down: (x: number, y: number) => { const p = toImg(x, y); rmStrokeRef.current = { pts: [p[0], p[1]], last: p }; setRmStroke({ pts: [p[0], p[1]], r: rmRadius }); setRmSel(null); },
    move: (x: number, y: number) => {
      const st = rmStrokeRef.current; if (!st) return;
      const p = toImg(x, y);
      if (st.last && Math.hypot(p[0] - st.last[0], p[1] - st.last[1]) < rmRadius * 0.25) return;
      st.pts.push(p[0], p[1]); st.last = p; setRmStroke({ pts: [...st.pts], r: rmRadius });
    },
    up: () => { const st = rmStrokeRef.current; rmStrokeRef.current = null; if (st) void runRemove(st.pts, rmRadius); },
    cancel: () => { rmStrokeRef.current = null; setRmStroke(null); }
  } : null;
  const leaveRemove = (keep: boolean) => {
    if (!keep && JSON.stringify(removeEntry.current ?? []) !== JSON.stringify(data.retouch ?? [])) setLook({}, { retouch: removeEntry.current }, 'remove.cancel');
    setRmStroke(null); setRmSel(null); setActive(null); setMode('adjust');
  };
  const leaveMask = (keep: boolean) => {
    if (!keep && JSON.stringify(maskEntry.current ?? []) !== JSON.stringify(data.masks ?? [])) setLook({}, { masks: maskEntry.current }, 'mask.cancel');
    setMaskAdding(null); setPeopleFor(null); setMaskSheet(false); setMaskCat(null); setToolOpen(null); setMaskPick(false); setActive(null); setMode('adjust');
  };
  const deleteMask = (id: string) => {
    const next = masks.filter((m) => m.id !== id); setMasks(next, 'mask.delete');
    const last = next[next.length - 1]; setMaskId(last?.id ?? null); setCompId(null); setMaskSheet(false); if (!next.length) setMaskAdding('new');
  };
  const deleteComp = (mId: string, cId: string) => { setMasks(masks.map((m) => (m.id === mId ? { ...m, components: m.components.filter((c) => c.id !== cId) } : m)), 'mask.deletePart'); setCompId(null); };
  const toggleMode = (m: Mode) => {
    if (mode === m) { setCollapsed((c) => !c); setSub(null); return; }
    setCollapsed(false); setMode(m);
    if (m === 'mask') { setSub(null); setMaskCat(null); setMaskSheet(false); setToolOpen(null); maskEntry.current = data.masks; if (!masks.length) setMaskAdding('new'); else if (!curMask) { const last = masks[masks.length - 1]; setMaskId(last.id); setCompId(last.components[0].id); } }
  };
  // ---- white balance ----
  const presets = rawWb ? rawWbPresets(rawWb) : null;
  const presetHit = presets ? (Object.entries(presets) as [WbPreset, { temperature: number; tint: number }][]).find(([, v]) => v.temperature === params.temperature && v.tint === params.tint)?.[0] : undefined;
  const wbLabel = params.temperature === 0 && params.tint === 0 ? t('wb.asShot')
    : autoWb.current && autoWb.current.temperature === params.temperature && autoWb.current.tint === params.tint ? t('wb.auto') : presetHit ? t(`wb.${presetHit}` as MessageKey) : t('wb.custom');
  const setWbPreset = async (kind: 'asShot' | 'auto') => {
    setWbMenu(false);
    if (kind === 'asShot') { setLook({ temperature: 0, tint: 0 }, {}, 'wb.asShot'); return; }
    if (!renderer.current) return;
    try {
      const w = autoWhiteBalance(await renderer.current.pickSource(400, look.geo));
      autoWb.current = w; setLook(w, {}, 'wb.auto');
    } catch (err) { logError('wb-auto', err); }
  };
  const pickAt = (p: NonNullable<typeof pick>, x: number, y: number) => {
    const sm = samplePatch(p.img, x * (p.img.width - 1), y * (p.img.height - 1), 4);
    const w = wbFromNeutral(sm.r, sm.g, sm.b);
    setLook({ temperature: w.temperature, tint: w.tint }, {}, 'wb.pick', 'wb.pick');
    setPick({ ...p, x, y, clipped: sm.clipped, rgb: [sm.r, sm.g, sm.b] });
  };
  const startPick = async () => {
    if (!renderer.current) return;
    try {
      const img = await renderer.current.pickSource(640, look.geo);
      const p = { img, x: 0.5, y: 0.5, start: { temperature: params.temperature, tint: params.tint }, clipped: false, rgb: [128, 128, 128] as [number, number, number] };
      setActive(null); pickAt(p, 0.5, 0.5);
    } catch (err) { logError('wb-pick', err); }
  };
  const endPick = (keep: boolean) => {
    if (!pick) return;
    if (!keep) setLook({ ...pick.start }, {}, 'wb.cancel');
    endGesture(); setPick(null);
  };

  const startExport = async (req: ExportRequest) => {
    if (!renderer.current || !sourceBlob.current) return;
    setExportResult(null);
    try {
      const fullMP = ((asset?.width ?? 0) * (asset?.height ?? 0)) / 1e6;
      const capSide = fullMP > budget.maxExportMP ? Math.floor(Math.sqrt((budget.maxExportMP * 1e6) * aspect)) : 0;
      const maxSide = req.maxSide && capSide ? Math.min(req.maxSide, capSide) : req.maxSide || capSide;
      const onProg = (d: number, total: number) => setExportBusy({ percent: Math.round((d / total) * 100), phase: d === total ? 'encode' : 'render' });
      let res;
      if (isRaw) {
        setExportBusy({ percent: 0, phase: 'decode' });
        const frame = await decodeRaw(sourceBlob.current, false);
        setExportBusy({ percent: 0, phase: 'render' });
        res = await renderer.current.exportRaw(frame, look, maxSide, req.format, req.quality, onProg);
      } else {
        setExportBusy({ percent: 0, phase: 'render' });
        res = await renderer.current.exportBlob(sourceBlob.current, look, maxSide, req.format, req.quality, onProg);
      }
      const ext = req.format === 'jpeg' ? 'jpg' : req.format;
      const base = project.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'UnWired';
      setExportResult({ file: new File([res.blob], `${base}.${ext}`, { type: res.blob.type }) });
    } catch (err) {
      logError('export', err);
      showToast(t('error.generic'));
    } finally {
      setExportBusy(null);
    }
  };

  const auto = async () => {
    if (!renderer.current) return;
    try {
      const s = await renderer.current.stats();
      const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
      const exposure = Math.round(clamp(2.2 * Math.log2(0.46 / Math.max(s.meanL, 0.03)) * 0.75, -2.5, 2.5) * 100) / 100;
      setLook({
        exposure,
        contrast: s.contrast < 0.16 ? 15 : s.contrast > 0.3 ? -8 : 6,
        highlights: s.highKey > 0.12 ? -35 : -10, shadows: s.lowKey > 0.25 ? 25 : 10,
        whites: s.highKey < 0.03 ? 12 : 0, blacks: s.lowKey < 0.03 ? -10 : 0,
        temperature: Math.round(clamp(-s.warmth * 60, -20, 20)), vibrance: s.sat < 0.2 ? 18 : 8, clarity: 5
      }, {}, 'basic.auto');
    } catch (err) { logError('auto', err); }
  };

  const importLut = async (file: File) => {
    try {
      const lut = parseCube(await file.text());
      const a: Asset = { id: uid('a'), kind: 'lut', path: '', name: file.name, mime: 'text/plain', hash: await storage.sha256(file), size: file.size };
      a.path = `assets/${a.id}.cube`;
      await addAsset(a, file);
      lutCache.current = { asset: a.id, lut };
      setLook({}, { lut: { asset: a.id, amount: 1, name: lut.title || file.name.replace(/\.cube$/i, '') } }, 'lut.add');
    } catch (err) { logError('lut-import', err); showToast(t('presets.importError', { name: file.name })); }
  };

  const createPreset = async () => {
    const name = window.prompt(t('presets.namePrompt'))?.trim();
    if (!name) return;
    try { await saveLookAsPreset(look, name); setUserPresetsVersion((v) => v + 1); showToast(t('presets.saved', { name })); }
    catch (err) { logError('preset-save', err); showToast(t('error.generic')); }
  };

  const applyLook = (l: LookState, label: string) => setLook({ ...DEFAULTS, ...l.params }, { curve: isIdentityCurve(l.curve) ? undefined : l.curve }, label);

  const menuAction = (a: Parameters<React.ComponentProps<typeof EditorMenu>['onAction']>[0]) => {
    switch (a) {
      case 'export': setExportResult(null); setSheet('export'); break;
      case 'info': setSheet('info'); break;
      case 'help': setSheet('help'); break;
      case 'preset': void createPreset(); break;
      case 'copy': setSheet('copy'); break;
      case 'paste':
        if (clip) {
          if (clip.hasCurve === undefined) applyLook(clip as LookState, 'paste'); // older clipboard: a full look
          else {
            const patch: Partial<EffectData> = clip.hasCurve ? { curve: clip.curve && !isIdentityCurve(clip.curve) ? clip.curve : undefined } : {};
            if (clip.geo) { const g = fitCrop(srcW, srcH, sanitizeGeo({ ...geo, ...clip.geo })); patch.geo = isIdentityGeo(g) ? undefined : g; }
            if (clip.masks) { const mk = sanitizeMasks(clip.masks).map((m) => ({ ...m, id: maskUid('m'), components: m.components.map((c) => ({ ...c, id: maskUid('c') })) })); patch.masks = mk.length ? mk : undefined; }
            // AI selections belong to the photo they were made on: detect them again on this one, like Lightroom
            if (patch.masks?.some((m) => m.components.some((c) => c.shape.kind === 'ai'))) { void pasteWithAi(clip.params, patch); break; }
            setLook(clip.params, patch, 'paste');
          }
          showToast(t('menu.pasted'));
        }
        break;
      case 'previous': if (prev) { applyLook(prev, 'previous'); showToast(t('menu.previousApplied')); } break;
      case 'reset': setLook({ ...DEFAULTS }, { curve: undefined, lut: undefined, geo: undefined, masks: undefined, retouch: undefined }, 'reset'); break;
    }
  };

  const leave = async () => {
    clearTimeout(thumbTimer.current);
    if (isChanged(params, PARAM_KEYS) || !isIdentityCurve(data.curve)) lsSet(LS.prev, { ...look, project: project.id });
    if (!loading) {
      try { const blob = await renderer.current?.thumb(512); if (blob) await storage.writeThumb(project.id, blob); } catch (err) { logError('thumb', err); }
    }
    await close();
  };

  const labelOf = (key: string): string => {
    const m = /^hsl_(\w+)_(h|s|l)$/.exec(key);
    if (m) return `${t(`develop.band.${m[1]}` as MessageKey)} · ${t(`develop.mixer.${m[2]}` as MessageKey)}`;
    const g = /^grade(Shadow|Mid|High|Global)(Hue|Sat|Lum)$/.exec(key);
    if (g) return `${t(`develop.grade.${g[1].toLowerCase()}` as MessageKey)} · ${t(`develop.grade.${g[2].toLowerCase()}` as MessageKey)}`;
    return t(`develop.param.${key}` as MessageKey);
  };

  const slider = (key: ParamKey, opts: { label?: string; trackCss?: string } = {}) => {
    const sp = SPECS[key];
    return (
      <Slider key={key} id={`s-${key}`} label={opts.label ?? labelOf(key)} value={params[key]} min={sp.min} max={sp.max} step={sp.step} digits={sp.digits} defaultValue={sp.def}
        track={TRACK[key]} trackCss={opts.trackCss} hidden={!!active && active !== key}
        onActive={(on) => setActive(on ? key : null)} onChange={(v) => setBasic(key as keyof BasicParams, v)} onEnd={endGesture} />
    );
  };

  const fadeOut = active ? { opacity: 0, pointerEvents: 'none' as const } : undefined;
  const openSub = (s: Sub) => { setSub(s); setActive(null); };
  const subHead = (title: MessageKey) => (
    <div className="ed-subhead" style={fadeOut}>
      <h2>{t(title)}</h2>
      <button className="ed-done" onClick={() => setSub(null)}>{t('common.done').toUpperCase()}</button>
    </div>
  );

  let panelH = 212;
  let body: JSX.Element;
  if (mode === 'crop') {
    panelH = cropTab === 'aspect' ? 112 : 150;
    body = <>
      <div className="tabs-line" role="tablist" style={{ justifyContent: 'center', gap: 40, ...fadeOut }}>
        {(['aspect', 'geometry'] as const).map((k) => <button key={k} role="tab" className="tab-line" aria-selected={cropTab === k} onClick={() => setCropTab(k)} style={{ fontSize: 15 }}>{t(`crop.tab.${k}` as MessageKey)}</button>)}
      </div>
      {cropTab === 'aspect' ? (
        <div className="chips" role="group" aria-label={t('crop.aspect')} style={{ margin: '8px 0 4px' }}>
          {ASPECTS.map((a) => (
            <button key={a} className="chip-btn" style={{ height: 36, padding: '0 14px', fontSize: 14 }} aria-pressed={geo.aspect === a}
              onClick={() => setGeo(a === 'free' ? { ...geo, aspect: 'free', ratio: undefined } : cropForAspect(srcW, srcH, { ...geo, ratio: undefined }, a as Aspect), 'geo.aspect')}>
              {a === 'free' || a === 'orig' ? t(`crop.aspect.${a}` as MessageKey) : a}
            </button>
          ))}
        </div>
      ) : <>
        <div className="ed-tools" style={{ justifyContent: 'space-between', margin: '8px 0 2px', ...fadeOut }}>
          <button className="ed-tool" onClick={() => void autoStraighten()} disabled={readOnly}><IconLevel />{t('crop.auto')}</button>
          <span style={{ display: 'flex', gap: 2 }}>
            <button className="icon-btn" aria-label={t('crop.flipH')} onClick={() => setGeo(flip(geo, 'h'), 'geo.flipH')}><IconFlipH /></button>
            <button className="icon-btn" aria-label={t('crop.flipV')} onClick={() => setGeo(flip(geo, 'v'), 'geo.flipV')}><IconFlipV /></button>
            <button className="icon-btn" aria-label={t('crop.reset')} disabled={isIdentityGeo(geo)} onClick={() => setGeo(IDENTITY_GEO, 'geo.reset')}><IconReset /></button>
          </span>
        </div>
        <Slider id="s-angle" label={t('crop.straighten')} value={Math.round(geo.angle * 10) / 10} min={-45} max={45} step={0.1} digits={1} defaultValue={0}
          hidden={!!active && active !== 'angle'} onActive={(on) => setActive(on ? 'angle' : null)}
          onChange={(v) => { const st = geoStart.current ?? (geoStart.current = geo); setGeo(fitCrop(srcW, srcH, { ...st, angle: v }), 'geo.angle', 'geo.angle'); }}
          onEnd={() => { geoStart.current = null; endGesture(); }} />
      </>}
    </>;
  } else if (mode === 'remove') {
    panelH = 180;
    const sel = retouch.find((r) => r.id === rmSel);
    body = <>
      <div className="rm-tabs" role="tablist" style={active ? { opacity: 0 } : undefined}>
        {(['remove', 'heal', 'clone'] as RetouchMode[]).map((m) => (
          <button key={m} role="tab" aria-pressed={rmMode === m} onClick={() => { setRmMode(m); setRmSel(null); }}>{t(`remove.mode.${m}` as MessageKey)}</button>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, padding: '0 4px', color: 'var(--text-muted)', fontSize: 14, ...(active ? { opacity: 0 } : null) }}>
        <span style={{ flex: 1 }}>{sel && (sel.mode === 'heal' || sel.mode === 'clone') ? t('remove.dragSource') : retouch.length ? t('remove.count', { n: retouch.length }) : t(`remove.hint.${rmMode}` as MessageKey)}</span>
        {sel && <button className="icon-btn" aria-label={t('remove.delete')} onClick={() => { setRetouch(retouch.filter((r) => r.id !== sel.id), 'remove.delete'); setRmSel(null); }}><IconTrash /></button>}
      </div>
      <Slider id="rm-size" label={t('remove.size')} value={rmSize} min={1} max={100} step={1} digits={0} defaultValue={30}
        hidden={!!active && active !== 'rm-size'} onActive={(on) => { setActive(on ? 'rm-size' : null); if (!on) setRmStroke(null); }}
        onChange={(v) => { setRmSize(v); const c = toImg(0.5, 0.5); setRmStroke({ pts: [c[0], c[1]], r: 0.004 + Math.pow(v / 100, 1.5) * 0.09 }); }}
        onEnd={() => setRmStroke(null)} />
    </>;
  } else if (mode === 'mask') {
    panelH = maskCat === 'detail' ? 140 : 196;
    body = curMask && maskCat ? <MaskSliders mask={curMask} cat={maskCat} active={active} onActive={setActive} onEnd={endGesture}
      onMask={(m, label, gk) => setMasks(masks.map((x) => (x.id === m.id ? m : x)), label, gk)} /> : <></>;
  } else if (mode === 'presets') {
    panelH = 320;
    body = <PresetsPanel renderer={rendererReady} current={look} userVersion={userPresetsVersion} session={presetSession} lut={data.lut ? { name: data.lut.name, amount: data.lut.amount } : undefined}
      onApply={(l, label, gk) => { if (!presetEntry.current) presetEntry.current = look; setLook(l.params, { curve: l.curve }, label, gk); }} onEnd={endGesture}
      onImportLut={(f) => void importLut(f)} onLutAmount={(v) => data.lut && setLook({}, { lut: { ...data.lut, amount: v } }, 'lut.amount', 'lut.amount')}
      onRemoveLut={() => setLook({}, { lut: undefined }, 'lut.remove')} onCreatePreset={() => void createPreset()} toast={showToast} />;
  } else if (sub === 'curve') {
    panelH = 352;
    body = <>{subHead('develop.sub.curve')}<CurveEditor curve={data.curve} onChange={(c: Curve) => setLook({}, { curve: c }, 'curve', 'curve')} onEnd={endGesture} /></>;
  } else if (sub === 'mix') {
    panelH = 316;
    const hh = HSL_HUES[band];
    body = <>
      {subHead('develop.sub.mixer')}
      <div className="ring-row" role="group" aria-label={t('develop.sub.mixer')} style={fadeOut}>
        {HSL_BANDS.map((b) => (
          <button key={b} className="ring" aria-label={t(`develop.band.${b}` as MessageKey)} aria-pressed={band === b} onClick={() => setBand(b)}
            style={{ boxShadow: `inset 0 0 0 3px ${hsl(HSL_HUES[b])}`, background: band === b ? hsl(HSL_HUES[b]) : 'none' }} />
        ))}
      </div>
      {slider(`hsl_${band}_h` as ParamKey, { label: t('develop.mixer.h'), trackCss: `linear-gradient(90deg, ${hsl(hh - 40)}, ${hsl(hh)}, ${hsl(hh + 40)})` })}
      {slider(`hsl_${band}_s` as ParamKey, { label: t('develop.mixer.s'), trackCss: `linear-gradient(90deg, ${hsl(hh, 0)}, ${hsl(hh, 95)})` })}
      {slider(`hsl_${band}_l` as ParamKey, { label: t('develop.mixer.l'), trackCss: `linear-gradient(90deg, ${hsl(hh, 60, 12)}, ${hsl(hh, 70, 82)})` })}
    </>;
  } else if (sub === 'grading') {
    panelH = 430;
    type One = Exclude<Region, 'all'>;
    const tone: Record<One, React.CSSProperties> = {
      Shadow: { background: '#1A1B1E' }, Mid: { background: '#6A6D73' }, High: { background: '#E8E8E8' },
      Global: { background: 'linear-gradient(90deg, #1A1B1E 50%, #E8E8E8 50%)' }
    };
    const key = (r: One, k: 'Hue' | 'Sat' | 'Lum') => `grade${r}${k}` as ParamKey;
    const wheel = (r: One, size: number) => (
      <ColorWheel key={r} size={size} hue={params[key(r, 'Hue')]} sat={params[key(r, 'Sat')]} label={labelOf(key(r, 'Hue'))}
        onChange={(h, sv) => setLook({ [key(r, 'Hue')]: h, [key(r, 'Sat')]: sv } as Partial<BasicParams>, {}, `grade.${r}`, `grade.${r}`)} onEnd={endGesture} />
    );
    const regionBtn = (r: One) => (
      <button key={r} className="ring" aria-label={t(`develop.grade.${r.toLowerCase()}` as MessageKey)} aria-pressed={region === r} onClick={() => setRegion(r)}
        style={{ ...tone[r], boxShadow: region === r ? '0 0 0 3px #fff' : 'inset 0 0 0 2px #8A8D93' }} />
    );
    body = <>
      {subHead('develop.sub.grading')}
      <div role="group" aria-label={t('develop.sub.grading')} style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 22, padding: '2px 0 8px', ...fadeOut }}>
        <button className="ring" aria-label={t('develop.grade.all')} aria-pressed={region === 'all'} onClick={() => setRegion('all')}
          style={{ color: '#C9CCD1', boxShadow: region === 'all' ? '0 0 0 3px #fff' : undefined }}><IconGrading width={30} height={30} /></button>
        <span style={{ width: 1, height: 26, background: '#3A3E46' }} />
        {regionBtn('Shadow')}{regionBtn('Mid')}{regionBtn('High')}
        <span style={{ width: 1, height: 26, background: '#3A3E46' }} />
        {regionBtn('Global')}
      </div>
      {region === 'all' ? (
        <div style={{ display: 'flex', justifyContent: 'space-around', alignItems: 'flex-start', padding: '2px 0 8px', ...fadeOut }}>
          {(['Shadow', 'Mid', 'High'] as const).map((r) => (
            <div key={r} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
              {wheel(r, 96)}
              <span style={{ fontSize: 12 }} className="muted">{t(`develop.grade.${r.toLowerCase()}` as MessageKey)}</span>
            </div>
          ))}
        </div>
      ) : <>
        <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 0', ...fadeOut }}>{wheel(region, 168)}</div>
        <div style={{ display: 'flex', gap: 14, fontSize: 15, alignItems: 'center', minHeight: 36, ...fadeOut }}>
          <span style={{ flex: 1 }}>{t(`develop.grade.${region.toLowerCase()}` as MessageKey)}</span>
          <span className="muted">{t('develop.grade.hue')}</span><span>{Math.round(params[key(region, 'Hue')])}</span>
          <span className="muted">{t('develop.grade.sat')}</span><span style={{ color: params[key(region, 'Sat')] > 0 ? 'var(--volt)' : undefined }}>{Math.round(params[key(region, 'Sat')])}</span>
          <button className="icon-btn" aria-label={t('develop.grade.sliders')} aria-expanded={gradeSliders} onClick={() => setGradeSliders((v) => !v)}
            style={{ width: 36, height: 36, transform: gradeSliders ? 'rotate(-90deg)' : 'none', transition: 'transform .2s' }}>‹</button>
        </div>
        {gradeSliders && <>
          {slider(key(region, 'Hue'), { label: t('develop.grade.hue'), trackCss: 'linear-gradient(90deg, #FF3B3B, #FFD23D 17%, #3BFF5A 33%, #3BFFF5 50%, #3B5AFF 67%, #E03BFF 83%, #FF3B3B)' })}
          {slider(key(region, 'Sat'), { label: t('develop.grade.sat'), trackCss: `linear-gradient(90deg, #8A8D93, ${hsl(params[key(region, 'Hue')])})` })}
        </>}
        {slider(key(region, 'Lum'), { label: t('develop.grade.lum') })}
      </>}
      <div style={{ height: 1, background: '#2A2D33', margin: '4px 0', ...fadeOut }} />
      {slider('gradeBlending')}
      {slider('gradeBalance')}
    </>;
  } else {
    panelH = cat === 'color' ? 278 : cat === 'light' ? 240 : 212;
    const tools = cat === 'light' ? (
      <div className="ed-tools" style={{ justifyContent: 'flex-end', ...fadeOut }}>
        <button className="ed-tool" onClick={() => openSub('curve')} aria-pressed={!isIdentityCurve(data.curve)}><IconCurve />{t('develop.sub.curve')}</button>
      </div>
    ) : cat === 'color' ? (
      <div className="ed-tools" style={fadeOut}>
        <button className="ed-tool" aria-pressed={params.bw > 0.5} onClick={() => setLook({ bw: params.bw > 0.5 ? 0 : 1 }, {}, 'basic.bw')}>{t('develop.bwShort')}</button>
        <span style={{ flex: 1 }} />
        <button className="ed-tool" onClick={() => openSub('grading')} aria-pressed={isChanged(params, PARAM_KEYS.filter((k) => k.startsWith('grade')))}><IconGrading />{t('develop.sub.grading')}</button>
        <button className="ed-tool" onClick={() => openSub('mix')} aria-pressed={isChanged(params, PARAM_KEYS.filter((k) => k.startsWith('hsl_')))}><IconMix width={18} height={18} />{t('develop.sub.mixerShort')}</button>
      </div>
    ) : null;
    const wbRow = cat === 'color' ? (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 40, ...fadeOut }}>
        <span style={{ fontSize: 14, flex: 1 }}>{t('wb.title')}</span>
        <button className="wb-select" aria-haspopup="menu" aria-expanded={wbMenu} onClick={() => setWbMenu((v) => !v)}>{wbLabel} <span aria-hidden="true">▾</span></button>
        <button className="icon-btn" aria-label={t('wb.picker')} onClick={() => void startPick()} disabled={!!loading || readOnly}><IconPipette /></button>
      </div>
    ) : null;
    body = <>{tools}{wbRow}{CAT_KEYS[cat].map((k) => slider(k))}</>;
  }

  const hideAll = !chrome;
  const inSub = mode === 'adjust' && sub !== null;
  const panelAway = (collapsed && mode !== 'crop' && mode !== 'mask' && mode !== 'remove') || !!pick || (mode === 'mask' && (!maskCat || !curMask));
  const maskOverlayEl = mode === 'mask' && !maskAdding && curComp && !active ? ({ zoom }: { zoom: number; pinching: boolean }) => (
    <MaskOverlay shape={curComp.shape.kind === 'linear' || curComp.shape.kind === 'radial' ? curComp.shape : null} zoom={zoom} toDisp={toDisp} toImg={toImg} cursor={cursor}
      onChange={(sh) => updateComp(sh, 'mask.shape', `mask.${curComp.id}.shape`)} onEnd={endGesture} />
  ) : undefined;
  const removeOverlayEl = mode === 'remove' ? ({ zoom }: { zoom: number; pinching: boolean }) => (
    <RemoveOverlay zoom={zoom} toDisp={toDisp} toImg={toImg} onSource={(r, dx, dy) => void moveSource(r, dx, dy)} stroke={rmStroke} rToDisp={(r) => (r * Lside) / outSz.w} pins={rmPins && !rmStroke && !aiBusy ? retouch : null} selected={rmSel} onSelect={setRmSel} />
  ) : undefined;
  const pickerOverlay = ({ zoom }: { zoom: number; pinching: boolean }) => pick && (
    <WbPicker x={pick.x} y={pick.y} zoom={zoom} rgb={pick.rgb} clipped={pick.clipped} labels={{ accept: t('wb.accept'), warn: t('wb.tooBright'), hint: t('wb.hint') }}
      onMove={(x, y) => pickAt(pick, x, y)} onAccept={() => endPick(true)} />
  );
  const cropView = mode === 'crop' && !loading ? (
    <CropView geo={geo} W={srcW} H={srcH} top={64} bottom={land ? 8 : panelH} grid={active === 'angle' || active === 'dial' ? 'fine' : 'thirds'} locked={geo.aspect !== 'free'}
      labels={{ frame: t('develop.mode.crop'), dial: t('crop.straighten'), auto: t('crop.auto'), lock: t('crop.lock'), unlock: t('crop.unlock'), rotate: t('crop.rotate'), more: t('menu.title'), level: t('crop.level') }}
      instant={active === 'angle'}
      onChange={(g, k) => setGeo(g, k, k)} onEnd={endGesture} onLayout={setCropLayout} onDial={(on) => setActive(on ? 'dial' : null)}
      onAuto={() => void autoStraighten()} onLock={toggleLock} onRotate={() => setGeo(fitCrop(srcW, srcH, rotate90(geo)), 'geo.rotate')} onMore={() => setCropMore((v) => !v)} />
  ) : null;
  const showBars = !inSub;
  const barsSpace = showBars ? `${barsH}px` : 'env(safe-area-inset-bottom)';
  const fade = { transition: 'opacity .18s' };
  const dim = active || hideAll ? { opacity: 0, pointerEvents: 'none' as const } : undefined;
  const top = 'env(safe-area-inset-top)';
  const activeKey = active && active in SPECS ? (active as ParamKey) : null;
  const catChanged = (c: Cat) => isChanged(params, CAT_KEYS[c]) || (c === 'light' && !isIdentityCurve(data.curve)) || (c === 'color' && isChanged(params, COLOR_EXTRA));

  return (
    <div className={'app' + (land ? ' ed-land' : '')} style={{ display: 'block', padding: 0, background: '#000' }}>
      <div style={{ position: 'absolute', left: 0, right: land && !hideAll ? SIDE : 0, top: hideAll ? 0 : land ? 52 : top, bottom: hideAll ? 0 : land ? 0 : barsSpace, zIndex: 1 }}>
        <Preview onReady={onCanvas} aspect={aspect} onHoldOriginal={setHoldOriginal} onUndo={undo} onRedo={redo} onTap={() => { setMenu(false); setChrome((c) => !c); }} bottomInset={hideAll || panelAway || land ? 0 : panelH} layout={mode === 'crop' ? cropLayout : null} contentKey={mode === 'crop' ? 'frame' : 'out'} overlay={pick ? pickerOverlay : mode === 'remove' ? removeOverlayEl : maskOverlayEl} paint={paintHandlers ?? removeHandlers}>
          {cropView}
          {mode === 'mask' && !loading && !active && !maskAdding && !maskSheet && !hideAll && <>
            <MaskRail masks={masks} selected={curMask?.id ?? null} bottom={(maskCat && curMask ? panelH : 0) + 14}
              onSelect={(id) => { setMaskId(id); setCompId(null); setToolOpen(null); setMaskPick(false); }} onAdd={() => setMaskAdding('new')} onOptions={() => setMaskSheet(true)} />
            {curMask && curComp && <ToolRail comp={curComp} mask={curMask} brush={brush} open={toolOpen} picking={maskPick} bottom={(maskCat ? panelH : 0) + 14}
              onOpen={setToolOpen} onBrush={setBrush} onShape={(sh, gk) => updateComp(sh, 'mask.shape', gk)} onPill={setPill}
              onInvert={() => setMasks(masks.map((m) => (m.id === curMask.id ? { ...m, invert: !m.invert } : m)), 'mask.invert')}
              onDelete={() => (curMask.components.length > 1 ? deleteComp(curMask.id, curComp.id) : deleteMask(curMask.id))}
              onSettings={() => setMaskSheet(true)} onPick={() => { void ensurePickImg(); setMaskPick((v) => !v); }} onEnd={endGesture} />}
          </>}
          <div style={{ position: 'absolute', left: 0, right: 0, top: 64, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
            {maskPick && mode === 'mask' && <span className="chip" style={{ background: 'rgba(16,17,20,.86)', color: 'var(--volt)' }}>{t('mask.tapToPick')}</span>}
            {(holdOriginal || view.compare) && !active && <span className="chip" style={{ background: 'rgba(16,17,20,.86)', color: 'var(--bone)' }}>{t('develop.holdForOriginal')}</span>}
            {pill && (
              <div aria-live="polite" style={{ padding: '7px 14px', borderRadius: 'var(--radius-md)', background: 'rgba(16,17,20,.86)', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap' }}>
                {pill.label}: <span style={{ color: 'var(--volt)' }}>{pill.value}</span>
              </div>
            )}
            {active?.startsWith('ls-') && curMask && (() => { const k = active.slice(3) as keyof Mask['params']; const v = curMask.params[k] ?? 0; return (
              <div aria-live="polite" style={{ padding: '7px 14px', borderRadius: 'var(--radius-md)', background: 'rgba(16,17,20,.86)', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap' }}>
                {t(`develop.param.${k}` as MessageKey)}: <span style={{ color: 'var(--volt)' }}>{k === 'exposure' ? formatSigned(t.lang, v, 2) : formatSigned(t.lang, v, 0)}</span>
              </div>
            ); })()}
            {activeKey && (
              <div aria-live="polite" style={{ padding: '7px 14px', borderRadius: 'var(--radius-md)', background: 'rgba(16,17,20,.86)', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap' }}>
                {labelOf(activeKey)}: <span style={{ color: 'var(--volt)' }}>{fmt(t.lang, activeKey, params[activeKey])}</span>
              </div>
            )}
          </div>
          {view.histogram && <div style={{ position: 'absolute', right: 12, top: 64, pointerEvents: 'none', ...fade, ...dim }}><Histogram data={hist} label={t('develop.histogram')} /></div>}
          {loading && <div role="status" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>{t(loading as MessageKey)}</div>}
        </Preview>
        {aiBusy && (
          <div className="ai-busy" role="status" aria-live="polite">
            <div className="ai-spin" aria-hidden="true" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div>{aiBusy.phase === 'download' ? t('ai.download', { mb: (MODELS[aiBusy.net === 'heal' ? 'remove' : aiBusy.net].bytes / 1e6).toFixed(1) }) : aiBusy.net === 'remove' || aiBusy.net === 'heal' ? t(rmMode === 'clone' ? 'remove.cloning' : rmMode === 'heal' ? 'remove.healing' : 'remove.running') : t('ai.running', { what: t.lang === 'en' ? t(aiBusy.what).toLowerCase() : t(aiBusy.what) })}</div>
              {aiBusy.phase === 'download' && <div className="ai-bar"><i style={{ width: `${Math.round(Math.max(0, aiBusy.pct) * 100)}%` }} /></div>}
              <small>{t('ai.note')}</small>
            </div>
          </div>
        )}
      </div>

      <header className="ed-top" style={{ ...fade, ...dim }}>
        {mode === 'crop' || mode === 'mask' || mode === 'remove'
          ? <span style={{ width: 44 }} />
          : <button className="icon-btn" aria-label={t('common.back')} onClick={() => void leave()}><IconBack /></button>}
        <h1 style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{project.name}</h1>
        <span style={{ flex: 1 }} />
        {mode === 'crop' && <button className="chip-btn" onClick={() => setCropTab('aspect')} style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', height: 32, padding: '0 14px', fontSize: 14, background: 'rgba(16,17,20,.7)', border: 0 }}>{aspectLabel}</button>}
        {readOnly && <span className="chip">read-only</span>}
        {save === 'error' && <span className="chip" style={{ color: 'var(--flare-text)' }}>{t('error.generic')}</span>}
        <button className="icon-btn" aria-label={t('common.undo')} disabled={!canUndo} onClick={undo}><IconUndo /></button>
        {canRedo && <button className="icon-btn" aria-label={t('common.redo')} onClick={redo}><IconRedo /></button>}
        {mode === 'remove' ? (
          <button className="icon-btn" aria-label={t('remove.pins')} aria-pressed={rmPins} onClick={() => setRmPins((v) => !v)} style={{ color: rmPins ? 'var(--volt)' : undefined }}>{rmPins ? <IconEye /> : <IconEyeOff />}</button>
        ) : mode === 'mask' ? (
          <button className="icon-btn" aria-label={t('mask.overlay')} aria-pressed={maskOverlay} onClick={() => setMaskOverlay((v) => !v)} style={{ color: maskOverlay ? 'var(--volt)' : undefined }}>{maskOverlay ? <IconEye /> : <IconEyeOff />}</button>
        ) : mode === 'crop' ? null : <>
          <button className="icon-btn export" aria-label={t('export.title')} disabled={!!loading} onClick={() => { setExportResult(null); setSheet('export'); }}><IconDownload /></button>
          <button className="icon-btn" aria-label={t('menu.title')} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><IconMoreV /></button>
        </>}
      </header>

      <div ref={panelRef} className={'ed-panel' + (active ? ' focus' : '')} aria-hidden={panelAway || undefined}
        style={{ bottom: barsSpace, height: panelH, zIndex: 2, opacity: hideAll || panelAway ? 0 : 1, pointerEvents: hideAll || panelAway ? 'none' : undefined,
          transform: panelAway ? 'translateY(40%)' : 'none' }}>
        <div key={panelKey} className="ed-panel-body">{body}</div>
      </div>

      {showBars && (
        <div ref={barsRef} className="ed-bars" style={{ ...fade, ...dim }}>
          {mode === 'mask' && (
            <div className="ed-cats" role="tablist" aria-label={t('develop.mode.maskTitle')}>
              {(['light', 'color', 'effects', 'detail'] as MaskCat[]).map((id) => {
                const Icon = id === 'light' ? IconSun : id === 'color' ? IconThermo : id === 'effects' ? IconEffects : IconDetail;
                const changed = !!curMask && (id === 'light' ? ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] : id === 'color' ? ['temperature', 'tint', 'vibrance', 'saturation'] : id === 'effects' ? ['texture', 'clarity', 'dehaze'] : ['sharpen', 'noise']).some((k) => (curMask.params as Record<string, number | undefined>)[k]);
                return <button key={id} role="tab" className="ed-cat" aria-selected={maskCat === id} disabled={!curMask} onClick={() => { setToolOpen(null); setMaskCat((c) => (c === id ? null : id)); }}>
                  <Icon />{t(`develop.tab.${id}` as MessageKey)}{changed && <span className="dot" aria-hidden="true" />}</button>;
              })}
            </div>
          )}
          {mode === 'adjust' && !pick && (
            <div className="ed-cats" role="tablist" aria-label={t('develop.mode.adjust')} data-collapsed={collapsed}>
              <button className="ed-cat" onClick={() => void auto()} disabled={!!loading || readOnly}><IconAuto />{t('develop.auto.short')}</button>
              <span className="ed-sep" aria-hidden="true" />
              {CATS.map(({ id, icon: Icon }) => (
                <button key={id} role="tab" className="ed-cat" aria-selected={cat === id} onClick={() => setCat(id)}>
                  <Icon />{t(`develop.tab.${id}` as MessageKey)}{catChanged(id) && <span className="dot" aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
          {pick ? (
            <div className="ed-modes" style={{ alignItems: 'center', justifyContent: 'space-between', padding: '6px 12px 8px' }}>
              <button className="icon-btn" aria-label={t('wb.cancel')} onClick={() => endPick(false)} style={{ fontSize: 28, lineHeight: 1 }}>×</button>
              <span style={{ fontSize: 16, fontWeight: 500 }}>{t('wb.title')}</span>
              <button className="icon-btn" aria-label={t('wb.accept')} onClick={() => endPick(true)} style={{ color: 'var(--volt)' }}><IconCheck /></button>
            </div>
          ) : mode === 'remove' ? (
            <div className="ed-modes" style={{ alignItems: 'center', justifyContent: 'space-between', padding: '6px 12px 8px' }}>
              <button className="icon-btn" aria-label={t('remove.cancel')} onClick={() => leaveRemove(false)} style={{ fontSize: 28, lineHeight: 1 }}>×</button>
              <span style={{ fontSize: 16, fontWeight: 500 }}>{t('remove.title')}</span>
              <button className="icon-btn" aria-label={t('remove.accept')} onClick={() => leaveRemove(true)} style={{ color: 'var(--volt)' }}><IconCheck /></button>
            </div>
          ) : mode === 'mask' ? (
            <div className="ed-modes" style={{ alignItems: 'center', justifyContent: 'space-between', padding: '6px 12px 8px' }}>
              <button className="icon-btn" aria-label={t('mask.cancel')} onClick={() => leaveMask(false)} style={{ fontSize: 28, lineHeight: 1 }}>×</button>
              <span style={{ fontSize: 16, fontWeight: 500 }}>{t('develop.mode.maskTitle')}</span>
              <button className="icon-btn" aria-label={t('mask.accept')} onClick={() => leaveMask(true)} style={{ color: 'var(--volt)' }}><IconCheck /></button>
            </div>
          ) : mode === 'crop' || (mode === 'presets' && presetEntry.current) ? (
            <div className="ed-modes" style={{ alignItems: 'center', justifyContent: 'space-between', padding: '6px 12px 8px' }}>
              <button className="icon-btn" aria-label={t(mode === 'crop' ? 'crop.cancel' : 'presets.cancel')} onClick={() => (mode === 'crop' ? leaveCrop(false) : endPresets(false))} style={{ fontSize: 28, lineHeight: 1 }}>×</button>
              <span style={{ fontSize: 16, fontWeight: 500 }}>{t(mode === 'crop' ? 'develop.mode.crop' : 'develop.mode.presets')}</span>
              <button className="icon-btn" aria-label={t(mode === 'crop' ? 'crop.accept' : 'presets.accept')} onClick={() => (mode === 'crop' ? leaveCrop(true) : endPresets(true))} style={{ color: 'var(--volt)' }}><IconCheck /></button>
            </div>
          ) : (
          <nav className={'ed-modes' + (collapsed ? ' labelled' : '')} aria-label={t('workspace.develop')}>
            {/* tapping the open tool again folds its panel away, leaving just this row; tapping again brings it back */}
            <button className="ed-mode" aria-label={t('develop.mode.presets')} aria-pressed={mode === 'presets' && !collapsed} data-current={mode === 'presets'} onClick={() => toggleMode('presets')}><IconPresets /><span className="lbl">{t('develop.mode.presets')}</span></button>
            <button className="ed-mode" aria-label={t('develop.mode.crop')} aria-pressed={false} onClick={() => { setCollapsed(false); cropEntry.current = geo; setCropTab('aspect'); setMode('crop'); setSub(null); }}><IconCrop /><span className="lbl">{t('develop.mode.cropShort')}</span></button>
            <button className="ed-mode" aria-label={t('develop.mode.adjust')} aria-pressed={mode === 'adjust' && !collapsed} data-current={mode === 'adjust'} onClick={() => toggleMode('adjust')}><IconAdjust /><span className="lbl">{t('develop.mode.adjust')}</span></button>
            <button className="ed-mode" aria-label={t('develop.mode.mask')} aria-pressed={false} onClick={() => toggleMode('mask')}><IconMask /><span className="lbl">{t('develop.mode.maskShort')}</span></button>
            <button className="ed-mode" aria-label={t('develop.mode.remove')} aria-pressed={false} onClick={() => { setCollapsed(false); setSub(null); removeEntry.current = data.retouch; setRmSel(null); setMode('remove'); }}><IconRemove /><span className="lbl">{t('develop.mode.remove')}</span></button>
          </nav>
          )}
        </div>
      )}

      {mode === 'mask' && peopleFor && <PeopleSheet single={peopleFor.op !== 'new'} persons={peopleFor.persons} onCreate={(who, parts, sep) => void createPeople(who, parts, sep)}
        onClose={() => { setPeopleFor(null); if (!masks.length) setMaskAdding('new'); }} />}
      {mode === 'mask' && maskAdding && <NewMaskSheet op={maskAdding} onCreate={(k) => createMask(k)} onAi={(m) => void createAi(m)}
        onClose={() => { setMaskAdding(null); if (!masks.length) leaveMask(true); }} />}
      {mode === 'mask' && maskSheet && curMask && <MaskOptionsSheet mask={curMask} index={masks.indexOf(curMask)} compId={curComp?.id ?? null} picking={maskPick}
        canDuplicate={masks.length < 8} onClose={() => setMaskSheet(false)} onEnd={endGesture}
        onSelectComp={(id) => setCompId(id)} onAdd={(op) => { setMaskSheet(false); setMaskAdding(op); }}
        onMask={(m, label, gk) => setMasks(masks.map((x) => (x.id === m.id ? m : x)), label, gk)}
        onDeleteComp={(id) => deleteComp(curMask.id, id)} onDelete={() => deleteMask(curMask.id)}
        onDuplicate={() => { const copy: Mask = { ...JSON.parse(JSON.stringify(curMask)), id: maskUid('m'), name: '' }; copy.components = copy.components.map((c: Mask['components'][number]) => ({ ...c, id: maskUid('c') })); setMasks([...masks, copy], 'mask.duplicate'); setMaskId(copy.id); setCompId(null); setMaskSheet(false); }}
        onPick={() => { void ensurePickImg(); setMaskSheet(false); setMaskPick(true); }} />}
      {wbMenu && <>
        <div onClick={() => setWbMenu(false)} style={{ position: 'absolute', inset: 0, zIndex: 5 }} />
        <div className="menu" role="menu" style={{ bottom: `calc(${barsH}px + ${panelH}px - 96px)`, right: 56, width: 220, maxHeight: '60vh', overflowY: 'auto' }}>
          <button role="menuitemradio" aria-checked={wbLabel === t('wb.asShot')} className="menu-item" onClick={() => void setWbPreset('asShot')}>{t('wb.asShot')}{wbLabel === t('wb.asShot') && <IconCheck className="check" />}</button>
          <button role="menuitemradio" aria-checked={wbLabel === t('wb.auto')} className="menu-item" onClick={() => void setWbPreset('auto')}>{t('wb.auto')}{wbLabel === t('wb.auto') && <IconCheck className="check" />}</button>
          {presets && (Object.keys(presets) as WbPreset[]).map((k) => <button key={k} role="menuitemradio" aria-checked={presetHit === k} className="menu-item" onClick={() => { setWbMenu(false); setLook(presets[k], {}, `wb.${k}`); }}>{t(`wb.${k}` as MessageKey)}{presetHit === k && <IconCheck className="check" />}</button>)}
          <button role="menuitemradio" aria-checked={wbLabel === t('wb.custom')} className="menu-item" disabled>{t('wb.custom')}{wbLabel === t('wb.custom') && <IconCheck className="check" />}</button>
        </div>
      </>}
      {cropMore && mode === 'crop' && <>
        <div onClick={() => setCropMore(false)} style={{ position: 'absolute', inset: 0, zIndex: 5 }} />
        <div className="menu" role="menu" style={{ bottom: `calc(${barsH}px + ${panelH}px + 60px)`, right: 12 }}>
          <button role="menuitem" className="menu-item" onClick={() => { setCropMore(false); setGeo(fitCrop(srcW, srcH, rotate90(geo, -1)), 'geo.rotate'); }}><IconRotate style={{ transform: 'scaleX(-1)' }} />{t('crop.rotateLeft')}</button>
          <button role="menuitem" className="menu-item" onClick={() => { setCropMore(false); setGeo(flip(geo, 'h'), 'geo.flipH'); }}><IconFlipH />{t('crop.flipH')}</button>
          <button role="menuitem" className="menu-item" onClick={() => { setCropMore(false); setGeo(flip(geo, 'v'), 'geo.flipV'); }}><IconFlipV />{t('crop.flipV')}</button>
          <div className="menu-sep" />
          <button role="menuitem" className="menu-item" disabled={isIdentityGeo(geo)} onClick={() => { setCropMore(false); setGeo(IDENTITY_GEO, 'geo.reset'); }}><IconReset />{t('crop.reset')}</button>
        </div>
      </>}
      {menu && <EditorMenu top="calc(env(safe-area-inset-top) + 56px)" view={view} canPaste={!!clip} canPrevious={!!prev && prev.project !== project.id} readOnly={readOnly}
        onClose={() => setMenu(false)} onAction={menuAction} onView={setView} />}
      {sheet === 'export' && <ExportSheet name={project.name} busy={exportBusy} result={exportResult} onStart={startExport} onClose={() => setSheet(null)} />}
      {sheet === 'info' && asset && <InfoSheet output={isIdentityGeo(geo) ? undefined : outputSize(srcW, srcH, geo)} name={project.name} file={asset.name} mime={asset.mime} raw={!!isRaw} width={asset.width} height={asset.height} size={asset.size} created={project.created} onClose={() => setSheet(null)} />}
      {sheet === 'help' && <HelpSheet onClose={() => setSheet(null)} />}
      {sheet === 'copy' && <CopySheet isChanged={(i) => itemChanged(i, params, !isIdentityCurve(data.curve), geo, masks.length > 0)} onCancel={() => setSheet(null)}
        onCopy={(items) => { lsSet(LS.clip, pickSettings(items, params, data.curve, geo, masks)); setSheet(null); showToast(t('menu.copied')); }} />}
    </div>
  );
}
