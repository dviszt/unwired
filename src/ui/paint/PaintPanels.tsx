// Panels of the paint workspace: layers, brushes, colour, adjustments, selection bar, actions (export) and text.
import { useEffect, useRef, useState } from 'react';
import { ctxOf, newCanvas, type PaintDoc } from '../../paint/doc';
import { BRUSHES, tipOf, type BrushPreset, type Symmetry } from '../../paint/brush';
import { BLENDS, type AdjustKind, type Blend, type PaintLayer, type TextSpec } from '../../paint/types';
import { GRADIENTS, rgb2hex, type FilterKind, type FilterParams, type SelMode } from '../../paint/pixels';
import type { PaintTool } from '../../paint/painter';
import { ColorDisc, HSlider, Sheet } from './PaintWidgets';
import { useS } from './strings';
import { IconPlus, IconLock, IconAlphaLock, IconClipMask, IconGroup, IconMerge, IconDuplicate, IconTrash, IconText, IconImage, IconMask, IconSymmetry, IconFill, IconDownload, IconLasso, IconRect, IconEllipse, IconWand, IconColorRange, IconSubject, IconSky, IconPeople, IconBackground, IconInvert, IconCut, IconCopy, IconFeather, IconSparkle, IconPipette, IconHelp, IconCheck } from '../icons';

// ---- layer thumbnail ----
function Thumb({ src, rev, mask }: { src: OffscreenCanvas; rev: number; mask?: boolean }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = c.current; if (!el) return;
    const k = Math.min(56 / src.width, 42 / src.height), w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
    el.width = w * 2; el.height = h * 2;
    const g = el.getContext('2d')!; g.clearRect(0, 0, el.width, el.height);
    if (mask) { g.fillStyle = '#000'; g.fillRect(0, 0, el.width, el.height); }
    g.drawImage(src, 0, 0, el.width, el.height);
  }, [src, rev, mask]);
  return <canvas ref={c} className={'pt-thumb' + (mask ? ' mask' : '')} />;
}

export function LayersPanel({ doc, active, target, onActive, onClose, onEditText, onAddPhoto, onToast, onSelectContents }: {
  doc: PaintDoc; active: string; target: 'layer' | 'mask'; onActive: (id: string, t: 'layer' | 'mask') => void; onClose: () => void;
  onEditText: (id: string) => void; onAddPhoto: () => void; onToast: (s: string) => void; onSelectContents: (id: string) => void;
}) {
  const S = useS();
  const [opts, setOpts] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [dragging, setDragging] = useState<{ id: string; y: number; over: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => doc.on(() => setRev((n) => n + 1)), [doc]);
  // visible rows, top first; children of collapsed groups hidden
  const rows = [...doc.meta.layers].reverse().filter((l) => !l.parent || !doc.layer(l.parent)?.collapsed);
  const L = opts ? doc.layer(opts) : null;
  const add = () => { const id = doc.addLayer({}, active); if (id) onActive(id, 'layer'); else onToast(S.layerLimit); };
  const set = (id: string, patch: Partial<PaintLayer>, label: string, merge = false) => doc.setLayer(id, patch, label, merge);
  const dropAt = (id: string, rowIdx: number) => {
    const target = rows[Math.max(0, Math.min(rows.length - 1, rowIdx))];
    if (!target || target.id === id) return;
    const me = doc.layer(id)!;
    const flat = doc.meta.layers.filter((l) => l.id !== id && l.parent !== (me.kind === 'group' ? id : '__'));
    const ti = flat.findIndex((l) => l.id === target.id);
    const intoGroup = target.kind === 'group' && me.kind !== 'group';
    // rows are top-first: dropping on a row puts the layer just above it
    doc.move(id, intoGroup ? ti : ti + 1, me.kind === 'group' ? undefined : intoGroup ? target.id : target.parent ?? null);
  };
  void rev;
  return (
    <div className="pt-pop pt-layers" data-ui>
      <div className="pt-pop-head">
        <h2>{S.layers}</h2>
        <span style={{ flex: 1 }} />
        <button className="icon-btn" aria-label={S.addPhoto} onClick={onAddPhoto}><IconImage /></button>
        <button className="icon-btn" aria-label={S.group} onClick={() => { const g = doc.group([active]); if (g) onActive(active, 'layer'); }}><IconGroup /></button>
        <button className="icon-btn" aria-label={S.newLayer} onClick={add}><IconPlus /></button>
      </div>
      <div className="pt-layer-list" ref={list}>
        {rows.map((l, i) => {
          const on = l.id === active;
          const blendTag = l.blend === 'normal' ? 'N' : (S.blends[l.blend] ?? l.blend).slice(0, 2);
          return (
            <div key={l.id} className={'pt-layer' + (on ? ' on' : '') + (l.parent ? ' child' : '') + (dragging?.over === i && dragging.id !== l.id ? ' drop' : '')}
              onClick={() => { if (on && target === 'layer') setOpts(opts === l.id ? null : l.id); else onActive(l.id, 'layer'); }}>
              <span className="pt-grip" aria-hidden="true"
                onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDragging({ id: l.id, y: e.clientY, over: i }); }}
                onPointerMove={(e) => { if (!dragging || !list.current) return; const rowsEl = [...list.current.querySelectorAll('.pt-layer')]; const over = rowsEl.findIndex((r) => { const b = r.getBoundingClientRect(); return e.clientY >= b.top && e.clientY < b.bottom; }); if (over >= 0 && over !== dragging.over) setDragging({ ...dragging, over }); }}
                onPointerUp={() => { if (dragging) { if (dragging.over !== i) dropAt(dragging.id, dragging.over); setDragging(null); } }}>⋮⋮</span>
              {l.clip && <span className="pt-clipmark" aria-label={S.clip}>↳</span>}
              {l.kind === 'group' ? <span className="pt-thumb group" onClick={(e) => { e.stopPropagation(); set(l.id, { collapsed: !l.collapsed }, 'layer.collapse'); }}><IconGroup width={20} height={20} /></span>
                : l.kind === 'adjust' ? <span className="pt-thumb group"><IconSparkle width={20} height={20} /></span>
                : <Thumb src={doc.canvasOf(l.id)} rev={rev} />}
              {l.mask && <span onClick={(e) => { e.stopPropagation(); onActive(l.id, 'mask'); }} className={on && target === 'mask' ? 'pt-masksel' : ''}><Thumb src={doc.maskOf(l.id)} rev={rev} mask /></span>}
              <span className="pt-layer-name">{l.kind === 'text' && <IconText width={13} height={13} />} {l.name}{l.locked && ' 🔒'}{l.alphaLock && ' ◪'}</span>
              <span className="pt-blendtag">{blendTag}</span>
              <button className="pt-vis" aria-label={l.visible ? S.hide : S.show} aria-pressed={l.visible} onClick={(e) => { e.stopPropagation(); set(l.id, { visible: !l.visible }, 'layer.visible'); }}>{l.visible ? <IconCheck width={16} height={16} /> : null}</button>
            </div>
          );
        })}
        <div className="pt-layer bg" onClick={() => { const next = doc.meta.background ? null : '#ffffff'; doc.editMeta('layer.background', (m) => ({ ...m, background: next })); }}>
          <span className="pt-grip" />
          <span className="pt-thumb" style={{ background: doc.meta.background ?? 'repeating-conic-gradient(#ccc 0 25%, #fff 0 50%) 0 0 / 12px 12px' }} />
          <span className="pt-layer-name">{S.background}{doc.meta.background ? '' : ` · ${S.transparent}`}</span>
          {doc.meta.background && <input type="color" value={doc.meta.background} onClick={(e) => e.stopPropagation()} onChange={(e) => { const v = e.target.value; doc.editMeta('layer.background', (m) => ({ ...m, background: v })); }} aria-label={S.background} />}
          <button className="pt-vis" aria-pressed={!!doc.meta.background} onClick={(e) => { e.stopPropagation(); doc.editMeta('layer.background', (m) => ({ ...m, background: m.background ? null : '#ffffff' })); }}>{doc.meta.background ? <IconCheck width={16} height={16} /> : null}</button>
        </div>
      </div>
      {L && (
        <div className="pt-layer-opts">
          <input className="pt-name" value={L.name} aria-label={S.rename} onChange={(e) => set(L.id, { name: e.target.value.slice(0, 60) }, 'layer.rename', true)} />
          <HSlider label={S.opacity} value={Math.round(L.opacity * 100)} min={0} max={100} onChange={(v) => set(L.id, { opacity: v / 100 }, 'layer.opacity', true)} format={(v) => `${v}%`} />
          {L.kind === 'adjust' && L.adjust && <AdjustLayerSliders l={L} onChange={(a) => set(L.id, { adjust: a }, 'layer.adjust', true)} />}
          <div className="pt-blends">
            {BLENDS.map((b) => <button key={b} className="pt-chip" aria-pressed={L.blend === b} onClick={() => set(L.id, { blend: b as Blend }, 'layer.blend')}>{S.blends[b]}</button>)}
          </div>
          <div className="pt-opt-grid">
            <Opt icon={<IconLock />} label={S.lock} on={L.locked} onClick={() => set(L.id, { locked: !L.locked }, 'layer.lock')} />
            {L.kind === 'raster' && <Opt icon={<IconAlphaLock />} label={S.alphaLock} on={L.alphaLock} onClick={() => set(L.id, { alphaLock: !L.alphaLock }, 'layer.alphaLock')} />}
            <Opt icon={<IconClipMask />} label={S.clip} on={L.clip} onClick={() => set(L.id, { clip: !L.clip }, 'layer.clip')} />
            {L.kind !== 'group' && !L.mask && <Opt icon={<IconMask />} label={S.addMask} onClick={() => { doc.addMask(L.id); onActive(L.id, 'mask'); }} />}
            {L.mask && <Opt icon={<IconMask />} label={S.applyMask} onClick={() => { doc.deleteMask(L.id, true); onActive(L.id, 'layer'); }} />}
            {L.mask && <Opt icon={<IconTrash />} label={S.deleteMask} onClick={() => { doc.deleteMask(L.id, false); onActive(L.id, 'layer'); }} />}
            {L.kind === 'text' && <Opt icon={<IconText />} label={S.editText} onClick={() => onEditText(L.id)} />}
            {L.kind !== 'group' && L.kind !== 'adjust' && <Opt icon={<IconLasso />} label={S.selectContents} onClick={() => onSelectContents(L.id)} />}
            {L.kind === 'raster' && <Opt icon={<IconFill />} label={S.clearLayer} onClick={() => doc.editPixels(L.id, 'layer', null, 'layer.clear', (g) => g.clearRect(0, 0, doc.W, doc.H))} />}
            {L.kind === 'raster' && <Opt icon={<IconInvert />} label={S.invertLayer} onClick={() => doc.editPixels(L.id, 'layer', null, 'layer.invert', (g, c) => { const t = newCanvas(doc.W, doc.H), tg = ctxOf(t); tg.filter = 'invert(1)'; tg.drawImage(c, 0, 0); g.clearRect(0, 0, doc.W, doc.H); g.drawImage(t, 0, 0); })} />}
            {L.kind === 'group' && <Opt icon={<IconGroup />} label={S.ungroup} onClick={() => { doc.ungroup(L.id); setOpts(null); }} />}
            <Opt icon={<IconDuplicate />} label={S.duplicate} onClick={() => { const id = doc.duplicate(L.id); if (id) { onActive(id, 'layer'); setOpts(null); } else onToast(S.layerLimit); }} />
            <Opt icon={<IconMerge />} label={S.mergeDown} onClick={() => { doc.mergeDown(L.id); setOpts(null); }} />
            <Opt icon={<IconTrash />} label={S.delete} onClick={() => { const below = [...doc.meta.layers].reverse().find((x) => x.id !== L.id && x.parent !== L.id); doc.remove(L.id); setOpts(null); if (below) onActive(below.id, 'layer'); }} />
          </div>
          <button className="pt-chip" style={{ width: '100%', marginTop: 6 }} onClick={() => { const id = doc.flattenAll(); onActive(id, 'layer'); setOpts(null); }}>{S.flatten}</button>
        </div>
      )}
      <button className="pt-close" onClick={onClose} aria-label="OK">OK</button>
    </div>
  );
}
function Opt({ icon, label, on, onClick }: { icon: React.ReactNode; label: string; on?: boolean; onClick: () => void }) {
  return <button className="pt-opt" aria-pressed={on} onClick={onClick}>{icon}<span>{label}</span></button>;
}
function AdjustLayerSliders({ l, onChange }: { l: PaintLayer; onChange: (a: NonNullable<PaintLayer['adjust']>) => void }) {
  const S = useS(), a = l.adjust!;
  if (a.kind === 'hsb') return <><HSlider label={S.hue} value={a.a} min={-180} max={180} onChange={(v) => onChange({ ...a, a: v })} /><HSlider label={S.sat} value={a.b} min={-100} max={100} onChange={(v) => onChange({ ...a, b: v })} /><HSlider label={S.light} value={a.c} min={-100} max={100} onChange={(v) => onChange({ ...a, c: v })} /></>;
  if (a.kind === 'bc') return <><HSlider label={S.light} value={a.a} min={-100} max={100} onChange={(v) => onChange({ ...a, a: v })} /><HSlider label="Kontraszt" value={a.b} min={-100} max={100} onChange={(v) => onChange({ ...a, b: v })} /></>;
  if (a.kind === 'blur') return <HSlider label={S.radius} value={a.a} min={0} max={80} onChange={(v) => onChange({ ...a, a: v })} />;
  return <HSlider label={S.amount} value={a.a} min={0} max={100} onChange={(v) => onChange({ ...a, a: v })} />;
}

// ---- brushes ----
function BrushPreview({ b }: { b: BrushPreset }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = c.current!; el.width = 240; el.height = 56;
    const g = el.getContext('2d')!, tip = tipOf(b.tip, b.hardness);
    const t = new OffscreenCanvas(128, 128), tg = t.getContext('2d')!; tg.drawImage(tip, 0, 0); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = '#e8e8ea'; tg.fillRect(0, 0, 128, 128);
    for (let i = 0; i <= 120; i++) {
      const u = i / 120, x = 14 + u * 212, y = 28 + Math.sin(u * Math.PI * 2) * 12, p = Math.sin(u * Math.PI);
      const r = Math.max(0.6, 7 * (1 - b.pressureSize * (1 - p) * (1 - b.minSize)) * (b.size > 50 ? 1.6 : 1));
      g.globalAlpha = Math.min(1, b.flow * (1 - b.pressureOpacity * (1 - p)) * (b.flow < 0.3 ? 3 : 1));
      g.drawImage(t, x - r, y - r, r * 2, r * 2);
    }
  }, [b]);
  return <canvas ref={c} className="pt-brush-prev" />;
}
export function BrushPanel({ tool, brush, prefs, onBrush, onPrefs, onClose }: { tool: PaintTool; brush: BrushPreset; prefs: { pressureCurve: number; streamline: number | null; smudge: number }; onBrush: (b: BrushPreset) => void; onPrefs: (p: Partial<{ pressureCurve: number; streamline: number | null; smudge: number }>) => void; onClose: () => void }) {
  const S = useS();
  const groups = [...new Set(BRUSHES.map((b) => b.group))];
  return (
    <div className="pt-pop pt-brushes" data-ui>
      <div className="pt-pop-head"><h2>{tool === 'eraser' ? S.eraser : tool === 'smudge' ? S.smudge : S.brush}</h2><span style={{ flex: 1 }} /><button className="pt-close inline" onClick={onClose}>OK</button></div>
      <div className="pt-brush-scroll">
        {groups.map((g) => (
          <div key={g}>
            <h3 className="pt-sub">{S.brushGroups[g]}</h3>
            {BRUSHES.filter((b) => b.group === g).map((b) => (
              <button key={b.id} className="pt-brush" aria-pressed={b.id === brush.id} onClick={() => onBrush(b)}><span>{b.name}</span><BrushPreview b={b} /></button>
            ))}
          </div>
        ))}
        <h3 className="pt-sub">{S.brushSettings}</h3>
        <HSlider label={S.streamline} value={Math.round((prefs.streamline ?? brush.smoothing) * 100)} min={0} max={100} onChange={(v) => onPrefs({ streamline: v / 100 })} format={(v) => `${v}%`} />
        <HSlider label={`${S.pressureCurve} (${S.pressureSoft} ↔ ${S.pressureHard})`} value={prefs.pressureCurve} min={0.4} max={2.5} step={0.05} onChange={(v) => onPrefs({ pressureCurve: v })} />
        {tool === 'smudge' && <HSlider label={S.smudgeStrength} value={Math.round(prefs.smudge * 100)} min={5} max={100} onChange={(v) => onPrefs({ smudge: v / 100 })} format={(v) => `${v}%`} />}
      </div>
    </div>
  );
}

// ---- colour ----
const PALETTE = ['#000000', '#3a3a40', '#7a7a82', '#c8c8cc', '#ffffff', '#5b2a86', '#7c4dff', '#3b82f6', '#06b6d4', '#10b981', '#84cc16', '#d6ff3f', '#facc15', '#f97316', '#ef4444', '#ec4899', '#7f1d1d', '#78350f', '#f5d0b0', '#c08a5b'];
export function ColorPanel({ color, recent, onColor, onPick, onClose }: { color: string; recent: string[]; onColor: (c: string, commit?: boolean) => void; onPick: () => void; onClose: () => void }) {
  const S = useS();
  const [hex, setHex] = useState(color);
  useEffect(() => setHex(color), [color]);
  return (
    <div className="pt-pop pt-color" data-ui>
      <div className="pt-pop-head"><h2>{S.color}</h2><span style={{ flex: 1 }} /><button className="icon-btn" aria-label={S.eyedrop} onClick={onPick}><IconPipette /></button><button className="pt-close inline" onClick={onClose}>OK</button></div>
      <div style={{ display: 'flex', justifyContent: 'center', padding: '6px 0 10px' }}><ColorDisc color={color} onChange={(c, done) => onColor(c, done)} /></div>
      <div className="pt-hexrow">
        <span className="pt-cur" style={{ background: color }} />
        <input className="pt-name" value={hex} aria-label={S.hex} onChange={(e) => { setHex(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onColor(e.target.value.toLowerCase()); }} />
        <input type="color" value={color} aria-label={S.color} onChange={(e) => onColor(e.target.value)} />
      </div>
      <h3 className="pt-sub">{S.recent}</h3>
      <div className="pt-swatches">{recent.map((c) => <button key={c} style={{ background: c }} aria-label={c} onClick={() => onColor(c)} />)}</div>
      <h3 className="pt-sub">{S.palette}</h3>
      <div className="pt-swatches">{PALETTE.map((c) => <button key={c} style={{ background: c }} aria-label={c} onClick={() => onColor(c)} />)}</div>
    </div>
  );
}

// ---- adjustments ----
const FILTERS: FilterKind[] = ['hsb', 'replace', 'balance', 'levels', 'gradient', 'blur', 'sharpen', 'noise', 'bloom', 'mono', 'invert', 'posterize'];
const DEF: Record<FilterKind, FilterParams> = {
  hsb: { hue: 0, sat: 0, light: 0 }, replace: { hue: 0, sat: 0, light: 0, fuzz: 30 }, balance: { shadows: [0, 0, 0], mids: [0, 0, 0], highs: [0, 0, 0] },
  levels: { black: 0, white: 255, gamma: 1 }, gradient: { stops: GRADIENTS[1].stops, amount: 100 }, blur: { radius: 8, amount: 100 }, sharpen: { radius: 2, amount: 80 },
  noise: { amount: 20 }, bloom: { radius: 18, amount: 70 }, mono: {}, invert: {}, posterize: { levels: 5 }
};
export function AdjustPanel({ filter, picking, onStart, onChange, onPick, onEnd, onClose, onAdjustLayer }: { filter: { kind: FilterKind; p: FilterParams } | null; picking: boolean; onStart: (k: FilterKind, p: FilterParams) => void; onChange: (p: FilterParams) => void; onPick: () => void; onEnd: (apply: boolean) => void; onClose: () => void; onAdjustLayer: (k: AdjustKind) => void }) {
  const S = useS();
  if (!filter) return (
    <div className="pt-pop pt-adjust" data-ui>
      <div className="pt-pop-head"><h2>{S.adjust}</h2><span style={{ flex: 1 }} /><button className="pt-close inline" onClick={onClose}>OK</button></div>
      <div className="pt-list">
        {FILTERS.map((k) => <button key={k} className="list-row" onClick={() => onStart(k, structuredClone(DEF[k]))}>{S.filters[k]}</button>)}
        <h3 className="pt-sub">{S.adjustLayers}</h3>
        {(['hsb', 'bc', 'bw', 'sepia', 'invert', 'blur'] as AdjustKind[]).map((k) => <button key={k} className="list-row" onClick={() => onAdjustLayer(k)}><IconSparkle width={16} height={16} /> {S.adjustKinds[k]}</button>)}
      </div>
    </div>
  );
  const p = filter.p, k = filter.kind, set = (q: Partial<FilterParams>) => onChange({ ...p, ...q });
  const tri = (key: 'shadows' | 'mids' | 'highs') => (
    <div key={key}><h3 className="pt-sub">{S[key]}</h3>
      {[S.cyanRed, S.magentaGreen, S.yellowBlue].map((lab, i) => <HSlider key={i} label={lab} value={p[key]![i]} min={-100} max={100} onChange={(v) => { const a = [...p[key]!] as [number, number, number]; a[i] = v; set({ [key]: a }); }} />)}
    </div>
  );
  return (
    <div className="pt-filter" data-ui>
      <div className="pt-pop-head"><h2>{S.filters[k]}</h2><span style={{ flex: 1 }} /><button className="pt-chip" onClick={() => onEnd(false)}>{S.cancel}</button><button className="pt-chip primary" onClick={() => onEnd(true)}>{S.apply}</button></div>
      <div className="pt-filter-body">
        {(k === 'hsb' || k === 'replace') && <>
          {k === 'replace' || p.target ? (
            <div className="pt-target">
              <button className="pt-chip" aria-pressed={picking} onClick={onPick}><IconPipette width={16} height={16} /> {S.pickTarget}</button>
              {p.target && <span className="pt-cur" style={{ background: rgb2hex(...p.target) }} />}
              {k === 'hsb' && <button className="pt-chip" onClick={() => set({ target: undefined })}>{S.anyColor}</button>}
            </div>
          ) : <button className="pt-chip" onClick={onPick}><IconPipette width={16} height={16} /> {S.targetColor}</button>}
          {(k === 'replace' || p.target) && <HSlider label={S.fuzz} value={p.fuzz ?? 30} min={0} max={100} onChange={(v) => set({ fuzz: v })} />}
          <HSlider label={S.hue} value={p.hue ?? 0} min={-180} max={180} onChange={(v) => set({ hue: v })} track="linear-gradient(90deg,#0ff,#00f,#f0f,#f00,#ff0,#0f0,#0ff)" />
          <HSlider label={S.sat} value={p.sat ?? 0} min={-100} max={100} onChange={(v) => set({ sat: v })} />
          <HSlider label={S.light} value={p.light ?? 0} min={-100} max={100} onChange={(v) => set({ light: v })} />
          {k === 'hsb' && <button className="pt-chip" aria-pressed={!!p.colorize} onClick={() => set({ colorize: !p.colorize })}>{S.colorize}</button>}
        </>}
        {k === 'balance' && <>{tri('shadows')}{tri('mids')}{tri('highs')}</>}
        {k === 'levels' && <>
          <HSlider label={S.black} value={p.black ?? 0} min={0} max={250} onChange={(v) => set({ black: Math.min(v, (p.white ?? 255) - 5) })} />
          <HSlider label={S.gamma} value={p.gamma ?? 1} min={0.2} max={3} step={0.01} onChange={(v) => set({ gamma: v })} />
          <HSlider label={S.white} value={p.white ?? 255} min={5} max={255} onChange={(v) => set({ white: Math.max(v, (p.black ?? 0) + 5) })} />
        </>}
        {k === 'gradient' && <>
          <div className="pt-gradients">{GRADIENTS.map((g) => <button key={g.name} aria-pressed={JSON.stringify(g.stops) === JSON.stringify(p.stops)} style={{ background: `linear-gradient(90deg, ${g.stops.join(',')})` }} onClick={() => set({ stops: g.stops })}><span>{g.name}</span></button>)}</div>
          <HSlider label={S.amount} value={p.amount ?? 100} min={0} max={100} onChange={(v) => set({ amount: v })} />
        </>}
        {(k === 'blur' || k === 'sharpen' || k === 'bloom') && <>
          <HSlider label={S.radius} value={p.radius ?? 6} min={0.5} max={k === 'sharpen' ? 10 : 120} step={0.5} onChange={(v) => set({ radius: v })} />
          <HSlider label={S.amount} value={p.amount ?? 100} min={0} max={100} onChange={(v) => set({ amount: v })} />
        </>}
        {k === 'noise' && <HSlider label={S.amount} value={p.amount ?? 20} min={0} max={100} onChange={(v) => set({ amount: v })} />}
        {k === 'posterize' && <HSlider label={S.levelsN} value={p.levels ?? 5} min={2} max={16} onChange={(v) => set({ levels: v })} />}
        <p className="muted" style={{ fontSize: 12, margin: '6px 2px 0' }}>{S.previewNote}</p>
      </div>
    </div>
  );
}

// ---- selection bar ----
export type SelTool = 'rect' | 'ellipse' | 'lasso' | 'wand' | 'color';
type SelAct = 'invert' | 'deselect' | 'all' | 'feather' | 'grow' | 'shrink' | 'copy' | 'cut' | 'clear' | 'fill' | 'removeBg' | 'contentFill';
export function SelectBar({ tool, mode, tolerance, fuzz, hasSel, onTool, onMode, onTolerance, onFuzz, onFuzzEnd, onAi, onAction }: { tool: SelTool; mode: SelMode; tolerance: number; fuzz: number; hasSel: boolean; onTool: (t: SelTool) => void; onMode: (m: SelMode) => void; onTolerance: (v: number) => void; onFuzz: (v: number) => void; onFuzzEnd: (v: number) => void; onAi: (m: 'subject' | 'background' | 'sky' | 'people') => void; onAction: (a: SelAct, n?: number) => void }) {
  const S = useS();
  const [amt, setAmt] = useState(8);
  const T = (t: SelTool, I: (p: any) => JSX.Element, l: string) => <button className="pt-seltool" aria-pressed={tool === t} onClick={() => onTool(t)}><I width={20} height={20} /><span>{l}</span></button>;
  const A = (a: SelAct, I: (p: any) => JSX.Element, l: string, dis = false) => <button className="pt-seltool" disabled={dis} onClick={() => onAction(a, amt)}><I width={20} height={20} /><span>{l}</span></button>;
  return (
    <div className="pt-selbar" data-ui>
      <div className="pt-selrow">
        {T('lasso', IconLasso, S.selLasso)}{T('rect', IconRect, S.selRect)}{T('ellipse', IconEllipse, S.selEllipse)}{T('wand', IconWand, S.selWand)}{T('color', IconColorRange, S.selColor)}
        <span className="pt-vsep" />
        <button className="pt-seltool ai" onClick={() => onAi('subject')}><IconSubject width={20} height={20} /><span>{S.selSubject}</span></button>
        <button className="pt-seltool ai" onClick={() => onAi('background')}><IconBackground width={20} height={20} /><span>{S.selBackground}</span></button>
        <button className="pt-seltool ai" onClick={() => onAi('sky')}><IconSky width={20} height={20} /><span>{S.selSky}</span></button>
        <button className="pt-seltool ai" onClick={() => onAi('people')}><IconPeople width={20} height={20} /><span>{S.selPeople}</span></button>
      </div>
      <div className="pt-selrow small">
        {(['replace', 'add', 'subtract', 'intersect'] as SelMode[]).map((m) => <button key={m} className="pt-chip" aria-pressed={mode === m} onClick={() => onMode(m)}>{m === 'replace' ? S.modeReplace : m === 'add' ? S.modeAdd : m === 'subtract' ? S.modeSub : S.modeInt}</button>)}
        {tool === 'wand' && <span className="pt-inl"><HSlider label={S.tolerance} value={tolerance} min={0} max={100} onChange={onTolerance} /></span>}
        {tool === 'color' && <span className="pt-inl"><HSlider label={S.fuzz} value={fuzz} min={0} max={100} onChange={onFuzz} onEnd={() => onFuzzEnd(fuzz)} /></span>}
      </div>
      <div className="pt-selrow">
        {A('all', IconSelectAllIcon, S.selectAll)}{A('invert', IconInvert, S.invert, !hasSel)}{A('deselect', IconXIcon, S.deselect, !hasSel)}
        {A('feather', IconFeather, S.feather, !hasSel)}{A('grow', IconPlus, S.grow, !hasSel)}{A('shrink', IconMinusIcon, S.shrink, !hasSel)}
        <span className="pt-inl narrow"><HSlider label="px" value={amt} min={1} max={80} onChange={setAmt} /></span>
        <span className="pt-vsep" />
        {A('copy', IconCopy, S.copyPaste, !hasSel)}{A('cut', IconCut, S.cut, !hasSel)}{A('clear', IconTrash, S.clear, !hasSel)}{A('fill', IconFill, S.fillSel, !hasSel)}
        <button className="pt-seltool ai" disabled={!hasSel} onClick={() => onAction('contentFill')}><IconSparkle width={20} height={20} /><span>{S.contentFill}</span></button>
        <button className="pt-seltool ai" onClick={() => onAction('removeBg')}><IconSubject width={20} height={20} /><span>{S.removeBg}</span></button>
      </div>
    </div>
  );
}
const IconSmudgeIcon = (p: any) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" {...p}><path d="M3 12c3-6 6 6 9 0s6 6 9 0" /><path d="M3 18c3-6 6 6 9 0s6 6 9 0" opacity=".5" /></svg>;
const IconXIcon = (p: any) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" {...p}><path d="M6 6l12 12M18 6 6 18" /></svg>;
const IconMinusIcon = (p: any) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" {...p}><path d="M5 12h14" /></svg>;
const IconSelectAllIcon = (p: any) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" {...p}><rect x="4" y="4" width="16" height="16" rx="1.5" strokeDasharray="3 2.5" /><rect x="8" y="8" width="8" height="8" fill="currentColor" stroke="none" /></svg>;

// ---- actions & export ----
async function deliver(blob: Blob, name: string, onToast: (s: string) => void, S: ReturnType<typeof useS>) {
  const file = new File([blob], name, { type: blob.type });
  try { if ((navigator as any).canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } } catch (e) { if ((e as Error).name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  onToast(S.exported);
}
export async function exportPsd(doc: PaintDoc): Promise<Blob> {
  const { writePsd } = await import('ag-psd');
  const toHtml = (c: OffscreenCanvas) => { const h = document.createElement('canvas'); h.width = c.width; h.height = c.height; h.getContext('2d')!.drawImage(c, 0, 0); return h; };
  const blendMap: Record<string, string> = { normal: 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'color-dodge': 'color dodge', 'color-burn': 'color burn', 'hard-light': 'hard light', 'soft-light': 'soft light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity', add: 'linear dodge' };
  const node = (l: PaintLayer): any => {
    const base: any = { name: l.name, hidden: !l.visible, opacity: l.opacity, blendMode: blendMap[l.blend] ?? 'normal', clipping: l.clip, protected: l.alphaLock ? { transparency: true } : undefined };
    if (l.kind === 'group') return { ...base, opened: !l.collapsed, children: [...doc.children(l.id)].map(node) };
    if (l.kind === 'adjust') return { ...base, canvas: toHtml(newCanvas(doc.W, doc.H)) };
    const out: any = { ...base, canvas: toHtml(doc.canvasOf(l.id)), left: 0, top: 0 };
    if (l.mask) out.mask = { canvas: toHtml(doc.maskOf(l.id)), left: 0, top: 0, defaultColor: 255 };
    return out;
  };
  const psd = { width: doc.W, height: doc.H, children: doc.children(undefined).map(node), canvas: toHtml(doc.flatten(false)) };
  const buf = writePsd(psd as any, { generateThumbnail: true });
  return new Blob([buf], { type: 'image/vnd.adobe.photoshop' });
}
export function ActionsPanel({ symmetry, penOnly, background, doc, projectName, activeId, onSymmetry, onPenOnly, onAddPhoto, onAddText, onFill, onLiquify, onGradient, onClose, onToast, onBusy }: {
  symmetry: Symmetry; penOnly: boolean; background: string | null; doc: PaintDoc; projectName: string; activeId: string;
  onSymmetry: (s: Symmetry) => void; onPenOnly: (v: boolean) => void; onAddPhoto: () => void; onAddText: () => void; onFill: () => void; onLiquify: () => void; onGradient: () => void; onClose: () => void; onToast: (s: string) => void; onBusy: (s: string | null) => void;
}) {
  const S = useS();
  const [help, setHelp] = useState(false);
  const safe = projectName.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'UnWired';
  const exp = async (kind: 'png' | 'jpeg' | 'webp' | 'psd' | 'layer') => {
    onBusy(S.exporting);
    try {
      if (kind === 'psd') { await deliver(await exportPsd(doc), `${safe}.psd`, onToast, S); return; }
      const c = kind === 'layer' ? doc.canvasOf(activeId) : doc.flatten(kind !== 'png' || !!background);
      let src = c;
      if (kind === 'jpeg' && !background) { src = newCanvas(doc.W, doc.H); const g = ctxOf(src); g.fillStyle = '#fff'; g.fillRect(0, 0, doc.W, doc.H); g.drawImage(c, 0, 0); }
      const type = kind === 'jpeg' ? 'image/jpeg' : kind === 'webp' ? 'image/webp' : 'image/png';
      await deliver(await src.convertToBlob({ type, quality: 0.95 }), `${safe}.${kind === 'jpeg' ? 'jpg' : kind === 'layer' ? 'png' : kind}`, onToast, S);
    } catch (e) { onToast(String(e instanceof Error ? e.message : e)); } finally { onBusy(null); }
  };
  const flip = (h: boolean) => {
    for (const l of doc.meta.layers) if (l.kind === 'raster') doc.editPixels(l.id, 'layer', null, 'canvas.flip', (g, c) => { const t = newCanvas(doc.W, doc.H); ctxOf(t).drawImage(c, 0, 0); g.clearRect(0, 0, doc.W, doc.H); g.translate(h ? doc.W : 0, h ? 0 : doc.H); g.scale(h ? -1 : 1, h ? 1 : -1); g.drawImage(t, 0, 0); });
  };
  return (
    <div className="pt-pop pt-actions" data-ui>
      <div className="pt-pop-head"><h2>{S.actions}</h2><span style={{ flex: 1 }} /><button className="icon-btn" aria-label={S.help} onClick={() => setHelp((v) => !v)}><IconHelp /></button><button className="pt-close inline" onClick={onClose}>OK</button></div>
      {help && <p className="pt-help">{S.helpText}</p>}
      <div className="pt-list">
        <button className="list-row" onClick={onAddPhoto}><IconImage width={18} height={18} /> {S.addPhoto}</button>
        <button className="list-row" onClick={onAddText}><IconText width={18} height={18} /> {S.addText}</button>
        <button className="list-row" onClick={onFill}><IconFill width={18} height={18} /> {S.fill}</button>
        <button className="list-row" onClick={onGradient}><IconFill width={18} height={18} /> {S.gradient}</button>
        <button className="list-row" onClick={onLiquify}><IconSmudgeIcon width={18} height={18} /> {S.liquify}</button>
        <h3 className="pt-sub">{S.canvas}</h3>
        <div className="pt-opt-row"><IconSymmetry width={18} height={18} /> {S.symmetry}:
          {(['off', 'vertical', 'horizontal', 'quadrant', 'radial'] as Symmetry[]).map((s) => <button key={s} className="pt-chip" aria-pressed={symmetry === s} onClick={() => onSymmetry(s)}>{s === 'off' ? S.symOff : s === 'vertical' ? S.symV : s === 'horizontal' ? S.symH : s === 'quadrant' ? S.symQ : S.symR}</button>)}
        </div>
        <button className="list-row" role="switch" aria-checked={penOnly} onClick={() => onPenOnly(!penOnly)}><span className={'cbox' + (penOnly ? ' on' : '')}>{penOnly && <IconCheck width={14} height={14} />}</span> {S.penOnly}</button>
        <button className="list-row" onClick={() => flip(true)}>{S.flipCanvasH}</button>
        <button className="list-row" onClick={() => flip(false)}>{S.flipCanvasV}</button>
        <h3 className="pt-sub">{S.export}</h3>
        <button className="list-row" onClick={() => void exp('png')}><IconDownload width={18} height={18} /> {S.exportPng}</button>
        <button className="list-row" onClick={() => void exp('jpeg')}><IconDownload width={18} height={18} /> {S.exportJpg}</button>
        <button className="list-row" onClick={() => void exp('webp')}><IconDownload width={18} height={18} /> {S.exportWebp}</button>
        <button className="list-row" onClick={() => void exp('psd')}><IconDownload width={18} height={18} /> {S.exportPsd}</button>
        <button className="list-row" onClick={() => void exp('layer')}><IconDownload width={18} height={18} /> {S.exportLayer}</button>
      </div>
    </div>
  );
}

// ---- text ----
const FONTS = ['Inter, sans-serif', 'Unbounded, sans-serif', 'JetBrains Mono, monospace', 'Georgia, serif', 'Times New Roman, serif', 'Arial Black, sans-serif', 'Impact, sans-serif', 'Courier New, monospace', 'cursive', 'fantasy'];
export function TextSheet({ spec, isNew, onSave, onClose }: { spec: TextSpec; isNew: boolean; onSave: (s: TextSpec) => void; onClose: () => void }) {
  const S = useS();
  const [t, setT] = useState(spec);
  const set = (p: Partial<TextSpec>) => setT((x) => ({ ...x, ...p }));
  return (
    <Sheet title={S.text} onClose={() => (t.text.trim() ? onSave(t) : onClose())} className="pt-textsheet">
      <textarea className="pt-textarea" autoFocus={isNew} value={t.text} placeholder={S.typeHere} onChange={(e) => set({ text: e.target.value.slice(0, 2000) })} style={{ fontFamily: t.font, fontWeight: t.weight, fontStyle: t.italic ? 'italic' : 'normal', color: t.color }} />
      <div className="pt-fonts">{FONTS.map((f) => <button key={f} className="pt-chip" aria-pressed={t.font === f} style={{ fontFamily: f }} onClick={() => set({ font: f })}>{f.split(',')[0]}</button>)}</div>
      <HSlider label={S.size} value={t.size} min={6} max={800} onChange={(v) => set({ size: v })} />
      <HSlider label={S.weight} value={t.weight} min={100} max={900} step={100} onChange={(v) => set({ weight: v })} />
      <div className="pt-opt-row">
        <input type="color" value={t.color} aria-label={S.color} onChange={(e) => set({ color: e.target.value })} />
        <button className="pt-chip" aria-pressed={t.italic} onClick={() => set({ italic: !t.italic })}><i>{S.italic}</i></button>
        {(['left', 'center', 'right'] as const).map((a) => <button key={a} className="pt-chip" aria-pressed={t.align === a} onClick={() => set({ align: a })}>{a === 'left' ? '⟸' : a === 'center' ? '≡' : '⟹'}</button>)}
      </div>
      <HSlider label={S.lineHeight} value={t.lineHeight} min={0.7} max={2.5} step={0.05} onChange={(v) => set({ lineHeight: v })} />
      <HSlider label={S.letterSpacing} value={t.letterSpacing} min={-20} max={80} onChange={(v) => set({ letterSpacing: v })} />
      <div className="pt-opt-row">
        <button className="pt-chip" aria-pressed={!!t.stroke} onClick={() => set({ stroke: t.stroke ? undefined : { color: '#000000', width: Math.max(1, t.size / 20) } })}>{S.outline}</button>
        {t.stroke && <><input type="color" value={t.stroke.color} onChange={(e) => set({ stroke: { ...t.stroke!, color: e.target.value } })} aria-label={S.outline} /><span className="pt-inl narrow"><HSlider label="px" value={t.stroke.width} min={0.5} max={60} step={0.5} onChange={(v) => set({ stroke: { ...t.stroke!, width: v } })} /></span></>}
        <button className="pt-chip" aria-pressed={!!t.shadow} onClick={() => set({ shadow: t.shadow ? undefined : { color: 'rgba(0,0,0,0.6)', blur: t.size / 8, dx: 0, dy: t.size / 20 } })}>{S.shadow}</button>
      </div>
    </Sheet>
  );
}
