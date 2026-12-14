import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../commands/store';
import { useT, formatSigned, type MessageKey } from '../i18n';
import { basicParamsOf, BASIC_DEFAULTS, type BasicParams } from '../doc/model';
import { Renderer, decodePreview } from '../engine/renderer';
import { autoFromBlob } from '../engine/auto';
import * as storage from '../io/storage';
import { budgetFor, type DeviceCaps } from '../util/caps';
import { logError } from '../util/log';
import { Preview } from './Preview';
import { Slider, type Track } from './Slider';
import { Histogram, type Hist } from './Histogram';
import { ExportSheet, type ExportRequest } from './ExportSheet';
import { IconBack, IconUndo, IconRedo, IconSun, IconLayers, IconPlay, IconAuto, IconCompare, IconClip, IconThermo, IconEffects, IconDetail, IconOptics, IconMask } from './icons';

type Tab = 'light' | 'color' | 'effects' | 'detail' | 'optics' | 'mask';
type SliderDef = { key: keyof BasicParams; min: number; max: number; step: number; digits: number; track?: Track };
const SLIDERS: Record<'light' | 'color', SliderDef[]> = {
  light: [
    { key: 'exposure', min: -5, max: 5, step: 0.01, digits: 2 },
    { key: 'contrast', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'highlights', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'shadows', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'whites', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'blacks', min: -100, max: 100, step: 1, digits: 0 }
  ],
  color: [
    { key: 'temperature', min: -100, max: 100, step: 1, digits: 0, track: 'temp' },
    { key: 'tint', min: -100, max: 100, step: 1, digits: 0, track: 'tint' },
    { key: 'vibrance', min: -100, max: 100, step: 1, digits: 0, track: 'sat' },
    { key: 'saturation', min: -100, max: 100, step: 1, digits: 0, track: 'sat' }
  ]
};
const SOON: Record<'effects' | 'detail' | 'optics' | 'mask', string> = { effects: 'M2', detail: 'M2', optics: 'M2', mask: 'M5' };
const CATS: { id: Tab; icon: (p: any) => JSX.Element }[] = [
  { id: 'light', icon: IconSun }, { id: 'color', icon: IconThermo }, { id: 'effects', icon: IconEffects },
  { id: 'detail', icon: IconDetail }, { id: 'optics', icon: IconOptics }, { id: 'mask', icon: IconMask }
];

export function Develop({ caps }: { caps: DeviceCaps | null }) {
  const t = useT();
  const { project, canUndo, canRedo, save, readOnly, setBasic, setBasicAll, endGesture, undo, redo, close, showToast } = useApp();
  const [tab, setTab] = useState<Tab>('light');
  const [hist, setHist] = useState<Hist | null>(null);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [compare, setCompare] = useState(false);
  const [clipping, setClipping] = useState(false);
  const [active, setActive] = useState<keyof BasicParams | null>(null);
  const [chrome, setChrome] = useState(true); // tap the photo to hide/show the editing controls
  const bottomRef = useRef<HTMLDivElement>(null);
  const [bottomH, setBottomH] = useState(125);
  useEffect(() => {
    const el = bottomRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setBottomH(el.getBoundingClientRect().height));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const [loading, setLoading] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<{ percent: number; phase: 'render' | 'encode' } | null>(null);
  const [exportResult, setExportResult] = useState<{ file: File } | null>(null);
  const renderer = useRef<Renderer | null>(null);
  const sourceBlob = useRef<Blob | null>(null);
  const thumbTimer = useRef<ReturnType<typeof setTimeout>>();

  const layer = project?.compositions[0].layers.find((l) => l.type === 'image');
  const asset = project?.assets.find((a) => a.id === layer?.asset);
  const params = useMemo(() => (layer ? basicParamsOf(layer) : { ...BASIC_DEFAULTS }), [layer]);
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
        const { bitmap } = await decodePreview(blob, budget.previewSide);
        r.load(bitmap);
        setLoading(false);
      } catch (err) {
        logError('open', err);
        showToast(t('error.noRenderer'));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => { clearTimeout(thumbTimer.current); renderer.current?.dispose(); }, []);

  useEffect(() => {
    renderer.current?.render(params, { original: holdOriginal || compare, clipping });
  }, [params, holdOriginal, compare, clipping, loading]);

  // Refresh the library thumbnail a few seconds after the last change.
  useEffect(() => {
    if (loading || !project) return;
    clearTimeout(thumbTimer.current);
    thumbTimer.current = setTimeout(async () => {
      try { const blob = await renderer.current?.thumb(512); if (blob) await storage.writeThumb(project.id, blob); } catch (err) { logError('thumb', err); }
    }, 2500);
  }, [params, loading, project]);

  if (!project || !layer) return null;

  const startExport = async (req: ExportRequest) => {
    if (!renderer.current || !sourceBlob.current) return;
    setExportResult(null);
    setExportBusy({ percent: 0, phase: 'render' });
    try {
      const fullMP = ((asset?.width ?? 0) * (asset?.height ?? 0)) / 1e6;
      const capSide = fullMP > budget.maxExportMP ? Math.floor(Math.sqrt((budget.maxExportMP * 1e6) * aspect)) : 0;
      const maxSide = req.maxSide && capSide ? Math.min(req.maxSide, capSide) : req.maxSide || capSide;
      const res = await renderer.current.export(sourceBlob.current, params, maxSide, req.format, req.quality,
        (d, total) => setExportBusy({ percent: Math.round((d / total) * 100), phase: d === total ? 'encode' : 'render' }));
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
    if (!sourceBlob.current) return;
    try { setBasicAll({ ...BASIC_DEFAULTS, ...(await autoFromBlob(sourceBlob.current)) }, 'basic.auto'); } catch (err) { logError('auto', err); }
  };

  // Write a fresh library thumbnail before leaving, so the last edit always shows in the Library.
  const leave = async () => {
    clearTimeout(thumbTimer.current);
    if (!loading) {
      try { const blob = await renderer.current?.thumb(512); if (blob) await storage.writeThumb(project.id, blob); } catch (err) { logError('thumb', err); }
    }
    await close();
  };

  const saveLabel = save === 'saving' || save === 'pending' ? t('saving') : save === 'error' ? t('error.generic') : t('saved');
  const hideAll = !chrome;
  const dim = active || hideAll ? { opacity: 0, pointerEvents: 'none' as const } : undefined;
  const fade = { transition: 'opacity .18s' };
  const activeDef = active ? [...SLIDERS.light, ...SLIDERS.color].find((d) => d.key === active) : undefined;
  const toggleStyle = (on: boolean) => (on ? { color: 'var(--volt)', background: 'var(--surface-2)' } : undefined);
  const top = 'calc(env(safe-area-inset-top) + var(--header-h))';
  const bottom = `calc(env(safe-area-inset-bottom) + ${bottomH}px)`;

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
        <button className="btn btn-primary" onClick={() => { setExportResult(null); setExportOpen(true); }} disabled={loading} style={{ padding: '0 12px' }}>{t('export.title')}</button>
      </header>

      {/* The photo fills everything between the header and the bottom bars; the slider panel floats over its lower part. */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: hideAll ? 0 : top, bottom: hideAll ? 0 : bottom, zIndex: 1 }}>
        <Preview onReady={onCanvas} aspect={aspect} onHoldOriginal={setHoldOriginal} onUndo={undo} onRedo={redo} onTap={() => setChrome((c) => !c)} bottomInset={hideAll ? 0 : 184}>
          <div style={{ position: 'absolute', left: 12, top: 12, display: 'flex', gap: 6, pointerEvents: 'none' }}>
            {!active && !hideAll && <span className="chip">{(asset?.mime.split('/')[1] || 'img').toUpperCase().replace('JPEG', 'JPG')}</span>}
            {(holdOriginal || compare) && <span className="chip" style={{ background: 'var(--volt)', color: 'var(--on-volt)' }}>{t('develop.holdForOriginal')}</span>}
            {readOnly && <span className="chip">read-only</span>}
          </div>
          <div style={{ position: 'absolute', right: 12, top: 12, pointerEvents: 'none', ...fade, ...dim }}><Histogram data={hist} label={t('develop.histogram')} /></div>
          {activeDef && (
            <div aria-live="polite" style={{ position: 'absolute', left: '50%', top: 12, transform: 'translateX(-50%)', padding: '6px 12px', borderRadius: 'var(--radius-md)', background: 'rgba(16,17,20,.86)', fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
              {t(`develop.param.${activeDef.key}` as MessageKey)}: <span className="mono" style={{ color: 'var(--volt)' }}>{formatSigned(t.lang, params[activeDef.key], activeDef.digits)}</span>
            </div>
          )}
          {loading && <div role="status" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>{t('develop.opening')}</div>}
        </Preview>
      </div>

      <div className="dev-panel" style={{ position: 'absolute', left: 0, right: 0, bottom, zIndex: 2,
        background: active ? 'linear-gradient(to bottom, transparent, rgba(0,0,0,.45))' : 'rgba(25,27,31,.74)',
        backdropFilter: active ? 'none' : 'blur(14px)', WebkitBackdropFilter: active ? 'none' : 'blur(14px)',
        transition: 'opacity .18s, background .18s', opacity: hideAll ? 0 : 1, pointerEvents: hideAll ? 'none' : undefined } as React.CSSProperties}>
        <span className="chip" aria-live="polite" style={{ position: 'absolute', right: 20, top: -34, color: 'var(--text-muted)', pointerEvents: 'none', ...fade, ...(active ? { opacity: 0 } : undefined) }}>{saveLabel}</span>
        {(tab === 'light' || tab === 'color') ? SLIDERS[tab].map((d) => (
          <Slider key={d.key} id={`s-${d.key}`} label={t(`develop.param.${d.key}` as MessageKey)} value={params[d.key]} min={d.min} max={d.max} step={d.step} digits={d.digits} track={d.track}
            hidden={!!active && active !== d.key} onActive={(on) => setActive(on ? d.key : null)} onChange={(v) => setBasic(d.key, v)} onEnd={endGesture} />
        )) : (
          <p className="muted" style={{ margin: 'auto', textAlign: 'center' }}>{t('develop.tabSoon', { version: SOON[tab] })}</p>
        )}
      </div>

      <div ref={bottomRef} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: 'env(safe-area-inset-bottom)', zIndex: 3, background: 'var(--surface-0)', ...fade, ...dim }}>
        <div className="cat-bar" role="tablist" aria-label={t('workspace.develop')}>
          <button className="cat" onClick={auto} disabled={loading || readOnly}><IconAuto />{t('develop.auto.short')}</button>
          <span aria-hidden="true" style={{ width: 1, alignSelf: 'stretch', margin: '10px 2px', background: 'var(--surface-2)', flex: '0 0 1px' }} />
          {CATS.map(({ id, icon: Icon }) => (
            <button key={id} role="tab" className="cat" aria-selected={tab === id} onClick={() => setTab(id)}><Icon />{t(`develop.tab.${id}` as MessageKey)}</button>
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
