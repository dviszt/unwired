import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../commands/store';
import { useT, formatSigned, type MessageKey } from '../i18n';
import { basicParamsOf, basicDataOf, BASIC_DEFAULTS, uid, type BasicParams, type Asset } from '../doc/model';
import { SPECS, HSL_BANDS, HSL_HUES, parseCube, type ParamKey, type HslBand, type Lut3D } from '../doc/params';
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
import { PresetsPanel, type LookState } from './PresetsPanel';
import { IconBack, IconUndo, IconRedo, IconSun, IconLayers, IconPlay, IconAuto, IconCompare, IconClip, IconThermo, IconEffects, IconDetail, IconOptics, IconMask, IconPresets } from './icons';

type Cat = 'presets' | 'light' | 'color' | 'effects' | 'detail' | 'optics' | 'mask';
type Sub = { id: string; kind: 'sliders'; keys: ParamKey[] } | { id: string; kind: 'curve' | 'mixer' | 'grading' | 'presets' | 'soon' };
const SUBS: Record<Cat, Sub[]> = {
  presets: [{ id: 'presets', kind: 'presets' }],
  light: [{ id: 'basic', kind: 'sliders', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] }, { id: 'curve', kind: 'curve' }],
  color: [{ id: 'basic', kind: 'sliders', keys: ['temperature', 'tint', 'vibrance', 'saturation'] }, { id: 'mixer', kind: 'mixer' }, { id: 'grading', kind: 'grading' }],
  effects: [{ id: 'effects', kind: 'sliders', keys: ['texture', 'clarity', 'dehaze'] }, { id: 'vignette', kind: 'sliders', keys: ['vignette', 'vignetteMidpoint', 'vignetteFeather'] }, { id: 'grain', kind: 'sliders', keys: ['grain', 'grainSize', 'grainRoughness'] }],
  detail: [{ id: 'sharpen', kind: 'sliders', keys: ['sharpen', 'sharpenRadius', 'sharpenMasking'] }, { id: 'noise', kind: 'sliders', keys: ['noise', 'colorNoise'] }],
  optics: [{ id: 'optics', kind: 'sliders', keys: ['distortion', 'vignetteCorrection', 'chromatic'] }],
  mask: [{ id: 'soon', kind: 'soon' }]
};
const CATS: { id: Cat; icon: (p: any) => JSX.Element }[] = [
  { id: 'presets', icon: IconPresets }, { id: 'light', icon: IconSun }, { id: 'color', icon: IconThermo }, { id: 'effects', icon: IconEffects },
  { id: 'detail', icon: IconDetail }, { id: 'optics', icon: IconOptics }, { id: 'mask', icon: IconMask }
];
const TRACK: Partial<Record<ParamKey, Track>> = { temperature: 'temp', tint: 'tint', vibrance: 'sat', saturation: 'sat', gradeShadowHue: 'hue', gradeMidHue: 'hue', gradeHighHue: 'hue' };
const hsl = (h: number, s = 80, l = 55) => `hsl(${((h % 360) + 360) % 360} ${s}% ${l}%)`;
const BAND_SWATCH: Record<HslBand, string> = Object.fromEntries(HSL_BANDS.map((b) => [b, hsl(HSL_HUES[b])])) as Record<HslBand, string>;

export function Develop({ caps }: { caps: DeviceCaps | null }) {
  const t = useT();
  const { project, canUndo, canRedo, save, readOnly, setBasic, setLook, addAsset, endGesture, undo, redo, close, showToast } = useApp();
  const [cat, setCat] = useState<Cat>('light');
  const [subIdx, setSubIdx] = useState<Record<Cat, number>>({ presets: 0, light: 0, color: 0, effects: 0, detail: 0, optics: 0, mask: 0 });
  const [band, setBand] = useState<HslBand>('red');
  const [region, setRegion] = useState<'Shadow' | 'Mid' | 'High'>('Shadow');
  const [hist, setHist] = useState<Hist | null>(null);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [compare, setCompare] = useState(false);
  const [clipping, setClipping] = useState(false);
  const [loading, setLoading] = useState<string | null>('develop.opening');
  const [active, setActive] = useState<string | null>(null);
  const [chrome, setChrome] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<{ percent: number; phase: 'render' | 'encode' | 'decode' } | null>(null);
  const [exportResult, setExportResult] = useState<{ file: File } | null>(null);
  const [rendererReady, setRendererReady] = useState<Renderer | null>(null);
  const renderer = useRef<Renderer | null>(null);
  const sourceBlob = useRef<Blob | null>(null);
  const thumbTimer = useRef<ReturnType<typeof setTimeout>>();
  const lutCache = useRef<{ asset: string; lut: Lut3D } | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [bottomH, setBottomH] = useState(125);
  useEffect(() => {
    const el = bottomRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setBottomH(el.getBoundingClientRect().height));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  const layer = project?.compositions[0].layers.find((l) => l.type === 'image');
  const asset = project?.assets.find((a) => a.id === layer?.asset);
  const isRaw = asset?.kind === 'raw';
  const params = useMemo(() => (layer ? basicParamsOf(layer) : { ...BASIC_DEFAULTS }), [layer]);
  const data = useMemo(() => (layer ? basicDataOf(layer) : {}), [layer]);
  const look: LookState = useMemo(() => ({ params, curve: data.curve }), [params, data.curve]);
  const aspect = asset?.width && asset?.height ? asset.width / asset.height : 1.5;
  const budget = budgetFor(caps?.tier ?? 'mid');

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

  useEffect(() => {
    renderer.current?.render(look, { original: holdOriginal || compare, clipping });
  }, [look, holdOriginal, compare, clipping, rendererReady]);

  // Keep the 3D LUT on the GPU in step with the project.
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

  // Auto: a starting point from scene statistics of the unedited photo.
  const auto = async () => {
    if (!renderer.current) return;
    try {
      const s = await renderer.current.stats();
      const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
      const exposure = Math.round(clamp(2.2 * Math.log2(0.46 / Math.max(s.meanL, 0.03)) * 0.75, -2.5, 2.5) * 100) / 100;
      setLook({
        ...BASIC_DEFAULTS, exposure,
        contrast: s.contrast < 0.16 ? 15 : s.contrast > 0.3 ? -8 : 6,
        highlights: s.highKey > 0.12 ? -35 : -10, shadows: s.lowKey > 0.25 ? 25 : 10,
        whites: s.highKey < 0.03 ? 12 : 0, blacks: s.lowKey < 0.03 ? -10 : 0,
        temperature: Math.round(clamp(-s.warmth * 60, -20, 20)), vibrance: s.sat < 0.2 ? 18 : 8, clarity: 5
      }, {}, 'basic.auto');
    } catch (err) { logError('auto', err); }
  };

  const importLut = async (file: File) => {
    try {
      const text = await file.text();
      const lut = parseCube(text);
      const a: Asset = { id: uid('a'), kind: 'lut', path: '', name: file.name, mime: 'text/plain', hash: await storage.sha256(file), size: file.size };
      a.path = `assets/${a.id}.cube`;
      await addAsset(a, file);
      lutCache.current = { asset: a.id, lut };
      setLook({}, { lut: { asset: a.id, amount: 1, name: lut.title || file.name.replace(/\.cube$/i, '') } }, 'lut.add');
    } catch (err) { logError('lut-import', err); showToast(t('presets.importError', { name: file.name })); }
  };

  const leave = async () => {
    clearTimeout(thumbTimer.current);
    if (!loading) {
      try { const blob = await renderer.current?.thumb(512); if (blob) await storage.writeThumb(project.id, blob); } catch (err) { logError('thumb', err); }
    }
    await close();
  };

  const labelOf = (key: string): string => {
    const m = /^hsl_(\w+)_(h|s|l)$/.exec(key);
    if (m) return `${t(`develop.band.${m[1]}` as MessageKey)} · ${t(`develop.mixer.${m[2]}` as MessageKey)}`;
    const g = /^grade(Shadow|Mid|High)(Hue|Sat)$/.exec(key);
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

  const subs = SUBS[cat];
  const sub = subs[Math.min(subIdx[cat], subs.length - 1)];
  const panelH = sub.kind === 'presets' ? 330 : sub.kind === 'curve' ? 290 : sub.kind === 'mixer' || sub.kind === 'grading' ? 262 : subs.length > 1 ? 224 : 184;

  const body = (() => {
    switch (sub.kind) {
      case 'sliders':
        return <>
          {cat === 'color' && (
            <button className="opt" aria-pressed={params.bw > 0.5} onClick={() => setLook({ bw: params.bw > 0.5 ? 0 : 1 }, {}, 'basic.bw')} style={{ minHeight: 34, flex: '0 0 auto', alignSelf: 'flex-start', padding: '0 12px', fontSize: 13, ...(params.bw > 0.5 ? {} : { background: 'var(--surface-2)' }) }}>{t('develop.bw')}</button>
          )}
          {sub.keys.map((k) => slider(k))}
        </>;
      case 'curve':
        return <CurveEditor curve={data.curve} onChange={(c) => setLook({}, { curve: c }, 'curve', 'curve')} onEnd={endGesture} />;
      case 'mixer': {
        const hh = HSL_HUES[band];
        return <>
          <div role="group" aria-label={t('develop.sub.mixer')} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0 4px', opacity: active ? 0 : 1 }}>
            {HSL_BANDS.map((b) => (
              <button key={b} aria-label={t(`develop.band.${b}` as MessageKey)} aria-pressed={band === b} onClick={() => setBand(b)}
                style={{ width: 30, height: 30, borderRadius: 15, border: 0, background: BAND_SWATCH[b], boxShadow: band === b ? '0 0 0 2px var(--surface-1), 0 0 0 4px var(--bone)' : undefined }} />
            ))}
          </div>
          {slider(`hsl_${band}_h` as ParamKey, { trackCss: `linear-gradient(90deg, ${hsl(hh - 30)}, ${hsl(hh)}, ${hsl(hh + 30)})` })}
          {slider(`hsl_${band}_s` as ParamKey, { trackCss: `linear-gradient(90deg, ${hsl(hh, 0)}, ${hsl(hh, 95)})` })}
          {slider(`hsl_${band}_l` as ParamKey, { trackCss: `linear-gradient(90deg, ${hsl(hh, 70, 15)}, ${hsl(hh, 70, 80)})` })}
        </>;
      }
      case 'grading': {
        const hueKey = `grade${region}Hue` as ParamKey, satKey = `grade${region}Sat` as ParamKey;
        return <>
          <div className="opt-row" role="group" aria-label={t('develop.sub.grading')} style={{ opacity: active ? 0 : 1 }}>
            {(['Shadow', 'Mid', 'High'] as const).map((r) => (
              <button key={r} className="opt" aria-pressed={region === r} onClick={() => setRegion(r)} style={{ minHeight: 32, fontSize: 12 }}>
                <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, marginRight: 6, background: hsl(params[`grade${r}Hue` as ParamKey], params[`grade${r}Sat` as ParamKey] > 0 ? 80 : 0) }} />
                {t(`develop.grade.${r.toLowerCase()}` as MessageKey)}
              </button>
            ))}
          </div>
          {slider(hueKey)}
          {slider(satKey, { trackCss: `linear-gradient(90deg, #8A8D93, ${hsl(params[hueKey])})` })}
          {slider('gradeBalance')}
        </>;
      }
      case 'presets':
        return <PresetsPanel renderer={rendererReady} current={look} lut={data.lut ? { name: data.lut.name, amount: data.lut.amount } : undefined}
          onApply={(l, label, gk) => setLook(l.params, { curve: l.curve }, label, gk)} onEnd={endGesture}
          onImportLut={(f) => void importLut(f)} onLutAmount={(v) => data.lut && setLook({}, { lut: { ...data.lut, amount: v } }, 'lut.amount', 'lut.amount')}
          onRemoveLut={() => setLook({}, { lut: undefined }, 'lut.remove')} toast={showToast} />;
      case 'soon':
        return <p className="muted" style={{ margin: 'auto', textAlign: 'center' }}>{t('develop.tabSoon', { version: 'M5' })}</p>;
    }
  })();

  const saveLabel = save === 'saving' || save === 'pending' ? t('saving') : save === 'error' ? t('error.generic') : t('saved');
  const hideAll = !chrome;
  const dim = active || hideAll ? { opacity: 0, pointerEvents: 'none' as const } : undefined;
  const fade = { transition: 'opacity .18s' };
  const toggleStyle = (on: boolean) => (on ? { color: 'var(--volt)', background: 'var(--surface-2)' } : undefined);
  const top = 'calc(env(safe-area-inset-top) + var(--header-h))';
  const bottom = `calc(env(safe-area-inset-bottom) + ${bottomH}px)`;
  const activeSpec = active && active in SPECS ? SPECS[active as ParamKey] : null;

  return (
    <div className="app" style={{ display: 'block', padding: 0 }}>
      <header className="hdr" style={{ position: 'absolute', left: 0, right: 0, top: 0, paddingTop: 'calc(6px + env(safe-area-inset-top))', height: top, zIndex: 3, background: 'var(--surface-0)', ...fade, ...dim }}>
        <button className="icon-btn" aria-label={t('common.back')} onClick={() => void leave()}><IconBack /></button>
        <h1 className="hdr-title" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{project.name}</h1>
        <span style={{ flex: 1 }} />
        <button className="icon-btn" aria-label={t('common.undo')} disabled={!canUndo} onClick={undo}><IconUndo /></button>
        <button className="icon-btn" aria-label={t('common.redo')} disabled={!canRedo} onClick={redo}><IconRedo /></button>
        <button className="icon-btn" aria-label={t('develop.beforeAfter')} aria-pressed={compare} onClick={() => setCompare((v) => !v)} style={toggleStyle(compare)}><IconCompare /></button>
        <button className="icon-btn" aria-label={t('develop.clipping')} aria-pressed={clipping} onClick={() => setClipping((v) => !v)} style={toggleStyle(clipping)}><IconClip /></button>
        <button className="btn btn-primary" onClick={() => { setExportResult(null); setExportOpen(true); }} disabled={!!loading} style={{ padding: '0 12px' }}>{t('export.title')}</button>
      </header>

      <div style={{ position: 'absolute', left: 0, right: 0, top: hideAll ? 0 : top, bottom: hideAll ? 0 : bottom, zIndex: 1 }}>
        <Preview onReady={onCanvas} aspect={aspect} onHoldOriginal={setHoldOriginal} onUndo={undo} onRedo={redo} onTap={() => setChrome((c) => !c)} bottomInset={hideAll ? 0 : panelH}>
          <div style={{ position: 'absolute', left: 12, top: 12, display: 'flex', gap: 6, pointerEvents: 'none' }}>
            {!active && !hideAll && <span className="chip">{isRaw ? 'RAW' : (asset?.mime.split('/')[1] || 'img').toUpperCase().replace('JPEG', 'JPG')}</span>}
            {(holdOriginal || compare) && <span className="chip" style={{ background: 'var(--volt)', color: 'var(--on-volt)' }}>{t('develop.holdForOriginal')}</span>}
            {readOnly && <span className="chip">read-only</span>}
          </div>
          <div style={{ position: 'absolute', right: 12, top: 12, pointerEvents: 'none', ...fade, ...dim }}><Histogram data={hist} label={t('develop.histogram')} /></div>
          {active && (
            <div aria-live="polite" style={{ position: 'absolute', left: '50%', top: 12, transform: 'translateX(-50%)', padding: '6px 12px', borderRadius: 'var(--radius-md)', background: 'rgba(16,17,20,.86)', fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
              {activeSpec ? <>{labelOf(active)}: <span className="mono" style={{ color: 'var(--volt)' }}>{activeSpec.min < 0 ? formatSigned(t.lang, params[active as ParamKey], activeSpec.digits) : new Intl.NumberFormat(t.lang, { minimumFractionDigits: activeSpec.digits, maximumFractionDigits: activeSpec.digits }).format(params[active as ParamKey])}</span></> : labelOf(active)}
            </div>
          )}
          {loading && <div role="status" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>{t(loading as MessageKey)}</div>}
        </Preview>
      </div>

      <div className="dev-panel" style={{ position: 'absolute', left: 0, right: 0, bottom, zIndex: 2, height: panelH,
        background: active ? 'linear-gradient(to bottom, transparent, rgba(0,0,0,.45))' : 'rgba(25,27,31,.74)',
        backdropFilter: active ? 'none' : 'blur(14px)', WebkitBackdropFilter: active ? 'none' : 'blur(14px)',
        transition: 'opacity .18s, background .18s', opacity: hideAll ? 0 : 1, pointerEvents: hideAll ? 'none' : undefined } as React.CSSProperties}>
        <span className="chip" aria-live="polite" style={{ position: 'absolute', right: 20, top: -34, color: 'var(--text-muted)', pointerEvents: 'none', ...fade, ...(active ? { opacity: 0 } : undefined) }}>{saveLabel}</span>
        {subs.length > 1 && (
          <div className="sub-tabs" role="tablist" style={{ ...fade, ...(active ? { opacity: 0, pointerEvents: 'none' as const } : undefined) }}>
            {subs.map((s, i) => <button key={s.id} role="tab" className="sub-tab" aria-selected={sub === s} onClick={() => setSubIdx((m) => ({ ...m, [cat]: i }))}>{t(`develop.sub.${s.id}` as MessageKey)}</button>)}
          </div>
        )}
        {body}
      </div>

      <div ref={bottomRef} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: 'env(safe-area-inset-bottom)', zIndex: 3, background: 'var(--surface-0)', ...fade, ...dim }}>
        <div className="cat-bar" role="tablist" aria-label={t('workspace.develop')}>
          <button className="cat" onClick={() => void auto()} disabled={!!loading || readOnly}><IconAuto />{t('develop.auto.short')}</button>
          <span aria-hidden="true" style={{ width: 1, alignSelf: 'stretch', margin: '10px 2px', background: 'var(--surface-2)', flex: '0 0 1px' }} />
          {CATS.map(({ id, icon: Icon }) => (
            <button key={id} role="tab" className="cat" aria-selected={cat === id} onClick={() => setCat(id)}><Icon />{t(`develop.tab.${id}` as MessageKey)}</button>
          ))}
        </div>
        <nav className="nav" aria-label={t('workspace.develop')} style={{ height: 'var(--nav-h)', display: 'grid' }}>
          <button className="nav-item" aria-current="page"><IconSun />{t('workspace.develop')}</button>
          <button className="nav-item" disabled title={t('library.soon', { version: 'M3' })}><IconLayers />{t('workspace.compose')}</button>
          <button className="nav-item" disabled title={t('library.soon', { version: 'M4' })}><IconPlay />{t('workspace.animate')}</button>
        </nav>
      </div>

      {exportOpen && <ExportSheet name={project.name} busy={exportBusy} result={exportResult} onStart={startExport} onClose={() => setExportOpen(false)} />}
    </div>
  );
}
