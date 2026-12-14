import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../commands/store';
import { useT, type MessageKey } from '../i18n';
import { basicParamsOf, BASIC_DEFAULTS, type BasicParams } from '../doc/model';
import { Renderer, decodePreview } from '../engine/renderer';
import { autoFromBlob } from '../engine/auto';
import * as storage from '../io/storage';
import { budgetFor, type DeviceCaps } from '../util/caps';
import { logError } from '../util/log';
import { Preview } from './Preview';
import { Slider } from './Slider';
import { Histogram, type Hist } from './Histogram';
import { ExportSheet, type ExportRequest } from './ExportSheet';
import { IconBack, IconUndo, IconRedo, IconSun, IconLayers, IconPlay, IconAuto, IconCompare, IconClip } from './icons';

type Tab = 'light' | 'color' | 'detail' | 'optics' | 'mask';
const SLIDERS: Record<'light' | 'color', { key: keyof BasicParams; min: number; max: number; step: number; digits: number }[]> = {
  light: [
    { key: 'exposure', min: -5, max: 5, step: 0.01, digits: 2 },
    { key: 'contrast', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'highlights', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'shadows', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'whites', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'blacks', min: -100, max: 100, step: 1, digits: 0 }
  ],
  color: [
    { key: 'temperature', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'tint', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'vibrance', min: -100, max: 100, step: 1, digits: 0 },
    { key: 'saturation', min: -100, max: 100, step: 1, digits: 0 }
  ]
};
const SOON: Record<'detail' | 'optics' | 'mask', string> = { detail: 'M2', optics: 'M2', mask: 'M5' };

export function Develop({ caps }: { caps: DeviceCaps | null }) {
  const t = useT();
  const { project, canUndo, canRedo, save, readOnly, setBasic, setBasicAll, endGesture, undo, redo, close, showToast } = useApp();
  const [tab, setTab] = useState<Tab>('light');
  const [hist, setHist] = useState<Hist | null>(null);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [compare, setCompare] = useState(false);
  const [clipping, setClipping] = useState(false);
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
  const tabs: Tab[] = ['light', 'color', 'detail', 'optics', 'mask'];

  return (
    <div className="app">
      <header className="hdr">
        <button className="icon-btn" aria-label={t('common.back')} onClick={() => void leave()}><IconBack /></button>
        <h1 className="hdr-title">{project.name}</h1>
        <button className="icon-btn" aria-label={t('common.undo')} disabled={!canUndo} onClick={undo}><IconUndo /></button>
        <button className="icon-btn" aria-label={t('common.redo')} disabled={!canRedo} onClick={redo}><IconRedo /></button>
        <button className="btn btn-primary" onClick={() => { setExportResult(null); setExportOpen(true); }} disabled={loading}>{t('export.title')}</button>
      </header>

      <Preview onReady={onCanvas} aspect={aspect} onHoldOriginal={setHoldOriginal} onUndo={undo} onRedo={redo}>
        <div style={{ position: 'absolute', left: 12, top: 12, display: 'flex', gap: 6, pointerEvents: 'none' }}>
          <span className="chip">{(asset?.mime.split('/')[1] || 'img').toUpperCase().replace('JPEG', 'JPG')}</span>
          {(holdOriginal || compare) && <span className="chip" style={{ background: 'var(--volt)', color: 'var(--on-volt)' }}>{t('develop.holdForOriginal')}</span>}
          {readOnly && <span className="chip">read-only</span>}
        </div>
        <div style={{ position: 'absolute', right: 12, top: 12, pointerEvents: 'none' }}><Histogram data={hist} label={t('develop.histogram')} /></div>
        <span className="chip" aria-live="polite" style={{ position: 'absolute', left: 12, bottom: 12, pointerEvents: 'none', color: 'var(--text-muted)' }}>{saveLabel}</span>
        {loading && <div role="status" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>{t('develop.opening')}</div>}
      </Preview>

      <div className="tabs" role="tablist">
        {tabs.map((k) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{t(`develop.tab.${k}` as MessageKey)}</button>)}
      </div>

      <div style={{ background: 'var(--surface-1)', padding: '10px 20px 4px', minHeight: 268, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {(tab === 'light' || tab === 'color') ? SLIDERS[tab].map((s) => (
          <Slider key={s.key} id={`s-${s.key}`} label={t(`develop.param.${s.key}` as MessageKey)} value={params[s.key]} min={s.min} max={s.max} step={s.step} digits={s.digits}
            onChange={(v) => setBasic(s.key, v)} onEnd={endGesture} />
        )) : (
          <p className="muted" style={{ margin: 'auto', textAlign: 'center' }}>{t('develop.tabSoon', { version: SOON[tab] })}</p>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, padding: '8px 20px 12px', background: 'var(--surface-1)' }}>
        <button className="btn btn-secondary" onClick={auto} disabled={loading || readOnly}><IconAuto width={18} height={18} />{t('develop.auto')}</button>
        <button className="btn btn-secondary" aria-pressed={compare} onClick={() => setCompare((v) => !v)}
          style={compare ? { borderColor: 'var(--volt)', color: 'var(--volt)' } : undefined}><IconCompare width={18} height={18} />{t('develop.beforeAfter')}</button>
        <button className="btn btn-secondary" aria-pressed={clipping} onClick={() => setClipping((v) => !v)}
          style={clipping ? { borderColor: 'var(--volt)', color: 'var(--volt)' } : undefined}><IconClip width={18} height={18} />{t('develop.clipping')}</button>
      </div>

      <nav className="nav" aria-label={t('workspace.develop')}>
        <button className="nav-item" aria-current="page"><IconSun />{t('workspace.develop')}</button>
        <button className="nav-item" disabled title={t('library.soon', { version: 'M3' })}><IconLayers />{t('workspace.compose')}</button>
        <button className="nav-item" disabled title={t('library.soon', { version: 'M4' })}><IconPlay />{t('workspace.animate')}</button>
      </nav>

      {exportOpen && <ExportSheet name={project.name} busy={exportBusy} result={exportResult} onStart={startExport} onClose={() => setExportOpen(false)} />}
    </div>
  );
}
