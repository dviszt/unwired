// Masking panel: pick a mask type, list masks and their components, shape settings and the mask's local sliders.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT, type MessageKey } from '../i18n';
import { LOCAL_KEYS, LOCAL_SPEC, MAX_MASKS, MAX_COMPONENTS, type Mask, type Component, type Shape, type Op, type LocalKey } from '../doc/masks';
import { Slider, type Track } from './Slider';
import { IconBrush, IconLinear, IconRadial, IconLuma, IconColorRange, IconSubject, IconSky, IconPlus, IconMinus, IconIntersect, IconEye, IconEyeOff, IconMoreV, IconPipette } from './icons';

export interface BrushTool { size: number; feather: number; flow: number; erase: boolean; } // size 1…100, feather and flow 0…100
type Tab = 'shape' | 'light' | 'color' | 'effects' | 'detail';
const TABS: Record<Exclude<Tab, 'shape'>, LocalKey[]> = {
  light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  color: ['temperature', 'tint', 'vibrance', 'saturation'],
  effects: ['texture', 'clarity', 'dehaze'],
  detail: ['sharpen', 'noise']
};
const TRACK: Partial<Record<LocalKey, Track>> = { temperature: 'temp', tint: 'tint', vibrance: 'sat', saturation: 'sat' };
export const KIND_ICON: Record<Shape['kind'], (p: any) => JSX.Element> = { brush: IconBrush, linear: IconLinear, radial: IconRadial, luma: IconLuma, color: IconColorRange };

interface Props {
  masks: Mask[];
  maskId: string | null; compId: string | null;
  adding: Op | 'new' | null;
  overlay: boolean;
  brush: BrushTool;
  active: string | null;
  onActive: (key: string | null) => void;
  onSelect: (maskId: string, compId: string | null) => void;
  onAdding: (op: Op | 'new' | null) => void;
  onCreate: (kind: Shape['kind']) => void;
  onMaskChange: (m: Mask, label: string, gestureKey?: string) => void;
  onDeleteMask: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDeleteComp: (maskId: string, compId: string) => void;
  onOverlay: (on: boolean) => void;
  onBrush: (b: BrushTool) => void;
  onPickFromPhoto: () => void;
  picking: boolean;
  onEnd: () => void;
  soon: (what: MessageKey) => void;
}

export function maskName(t: ReturnType<typeof useT>, m: Mask, i: number) { return m.name || t('mask.name', { n: i + 1 }); }

export function MaskPanel(p: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('light');
  const [menu, setMenu] = useState(false);
  const mask = p.masks.find((m) => m.id === p.maskId) ?? null;
  const comp = mask?.components.find((c) => c.id === p.compId) ?? mask?.components[0] ?? null;
  const fade = p.active ? { opacity: 0, pointerEvents: 'none' as const } : undefined;
  // a new part opens where it needs settings: brush and ranges on their settings, gradients on the light sliders
  useEffect(() => { const k = comp?.shape.kind; if (k) setTab(k === 'brush' || k === 'luma' || k === 'color' ? 'shape' : 'light'); }, [comp?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const hideOthers = (key: string) => !!p.active && p.active !== key;

  if (p.adding || !mask) {
    const op = p.adding && p.adding !== 'new' ? p.adding : null;
    const tile = (kind: Shape['kind'] | 'subject' | 'sky', Icon: (x: any) => JSX.Element, label: MessageKey, soon = false) => (
      <button key={kind} className={'mask-tile' + (soon ? ' soon' : '')} onClick={() => (soon ? p.soon(label) : p.onCreate(kind as Shape['kind']))}>
        <Icon /><span>{t(label)}</span>{soon && <small>{t('mask.soon')}</small>}
      </button>
    );
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="ed-subhead">
          <h2>{t(op === 'subtract' ? 'mask.subtract' : op === 'intersect' ? 'mask.intersect' : op === 'add' ? 'mask.addTo' : 'mask.new')}</h2>
          {p.masks.length > 0 && <button className="ed-done" onClick={() => p.onAdding(null)}>{t('common.cancel').toUpperCase()}</button>}
        </div>
        <div className="mask-grid">
          {tile('subject', IconSubject, 'mask.kind.subject', true)}
          {tile('sky', IconSky, 'mask.kind.sky', true)}
          {tile('brush', IconBrush, 'mask.kind.brush')}
          {tile('linear', IconLinear, 'mask.kind.linear')}
          {tile('radial', IconRadial, 'mask.kind.radial')}
          {tile('luma', IconLuma, 'mask.kind.luma')}
          {tile('color', IconColorRange, 'mask.kind.color')}
        </div>
      </div>
    );
  }

  const set = (patch: Partial<Mask>, label: string, gk?: string) => p.onMaskChange({ ...mask, ...patch }, label, gk);
  const setShape = (c: Component, s: Shape, label: string, gk?: string) => set({ components: mask.components.map((x) => (x.id === c.id ? { ...x, shape: s } : x)) }, label, gk);
  const tabs: Tab[] = ['shape', 'light', 'color', 'effects', 'detail'];
  const cur: Tab = tab;

  const shapeBody = () => {
    const s = comp?.shape; if (!comp || !s) return null;
    const sl = (id: string, label: string, value: number, min: number, max: number, def: number, on: (v: number) => void, digits = 0, step = 1, trackCss?: string) => (
      <Slider key={id} id={id} label={label} value={value} min={min} max={max} step={step} digits={digits} defaultValue={def} trackCss={trackCss}
        hidden={hideOthers(id)} onActive={(on2) => p.onActive(on2 ? id : null)} onChange={on} onEnd={p.onEnd} />
    );
    const rows: JSX.Element[] = [];
    if (s.kind === 'brush') {
      rows.push(
        <div key="mode" className="opt-row" style={fade}>
          <button className="opt" aria-pressed={!p.brush.erase} onClick={() => p.onBrush({ ...p.brush, erase: false })} style={{ minHeight: 34, fontSize: 13 }}>{t('mask.brush.paint')}</button>
          <button className="opt" aria-pressed={p.brush.erase} onClick={() => p.onBrush({ ...p.brush, erase: true })} style={{ minHeight: 34, fontSize: 13 }}>{t('mask.brush.erase')}</button>
        </div>,
        sl('mb-size', t('mask.brush.size'), p.brush.size, 1, 100, 25, (v) => p.onBrush({ ...p.brush, size: v })),
        sl('mb-feather', t('mask.brush.feather'), p.brush.feather, 0, 100, 60, (v) => p.onBrush({ ...p.brush, feather: v })),
        sl('mb-flow', t('mask.brush.flow'), p.brush.flow, 1, 100, 100, (v) => p.onBrush({ ...p.brush, flow: v }))
      );
    } else if (s.kind === 'radial') {
      rows.push(sl('ms-feather', t('mask.feather'), Math.round(s.feather * 100), 0, 100, 50, (v) => setShape(comp, { ...s, feather: v / 100 }, 'mask.feather', `mask.${comp.id}.feather`)));
    } else if (s.kind === 'luma') {
      rows.push(
        <button key="pick" className="ed-tool" aria-pressed={p.picking} onClick={p.onPickFromPhoto} style={{ alignSelf: 'flex-start', ...fade }}><IconPipette />{t('mask.pickFromPhoto')}</button>,
        sl('ms-lo', t('mask.luma.lo'), Math.round(s.lo * 100), 0, 100, 60, (v) => setShape(comp, { ...s, lo: Math.min(v / 100, s.hi) }, 'mask.luma', `mask.${comp.id}.lo`), 0, 1, 'linear-gradient(90deg,#000,#fff)'),
        sl('ms-hi', t('mask.luma.hi'), Math.round(s.hi * 100), 0, 100, 100, (v) => setShape(comp, { ...s, hi: Math.max(v / 100, s.lo) }, 'mask.luma', `mask.${comp.id}.hi`), 0, 1, 'linear-gradient(90deg,#000,#fff)'),
        sl('ms-lfeather', t('mask.feather'), Math.round(s.feather * 100), 0, 100, 15, (v) => setShape(comp, { ...s, feather: v / 100 }, 'mask.luma', `mask.${comp.id}.lf`))
      );
    } else if (s.kind === 'color') {
      rows.push(
        <div key="pick" style={{ display: 'flex', alignItems: 'center', gap: 10, ...fade }}>
          <button className="ed-tool" aria-pressed={p.picking} onClick={p.onPickFromPhoto}><IconPipette />{t('mask.pickFromPhoto')}</button>
          <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 13, background: `hsl(${s.hue} 80% 55%)`, boxShadow: '0 0 0 2px #fff' }} />
        </div>,
        sl('ms-hue', t('develop.grade.hue'), Math.round(s.hue), 0, 360, 210, (v) => setShape(comp, { ...s, hue: v }, 'mask.color', `mask.${comp.id}.hue`), 0, 1,
          'linear-gradient(90deg, #FF3B3B, #FFD23D 17%, #3BFF5A 33%, #3BFFF5 50%, #3B5AFF 67%, #E03BFF 83%, #FF3B3B)'),
        sl('ms-range', t('mask.color.range'), Math.round(s.range), 5, 120, 30, (v) => setShape(comp, { ...s, range: v }, 'mask.color', `mask.${comp.id}.range`)),
        sl('ms-sat', t('mask.color.minSat'), Math.round(s.minSat * 100), 0, 100, 15, (v) => setShape(comp, { ...s, minSat: v / 100 }, 'mask.color', `mask.${comp.id}.sat`))
      );
    } else rows.push(<p key="hint" className="muted" style={{ margin: '4px 0', fontSize: 13, lineHeight: 1.4, ...fade }}>{t('mask.linear.hint')}</p>);
    rows.push(sl('m-amount', t('mask.amount'), Math.round(mask.amount * 100), 0, 100, 100, (v) => set({ amount: v / 100 }, 'mask.amount', `mask.${mask.id}.amount`)));
    return rows;
  };

  const opIcon = (op: Op) => (op === 'subtract' ? <IconMinus width={12} height={12} /> : op === 'intersect' ? <IconIntersect width={12} height={12} /> : null);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {/* masks */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, ...fade }}>
        <div className="chips" style={{ flex: 1 }}>
          {p.masks.map((m, i) => (
            <button key={m.id} className="chip-btn mask-chip" aria-pressed={m.id === mask.id} onClick={() => p.onSelect(m.id, null)} style={{ opacity: m.hidden ? 0.5 : 1 }}>
              {(() => { const I = KIND_ICON[m.components[0].shape.kind]; return <I width={16} height={16} />; })()}{maskName(t, m, i)}
            </button>
          ))}
          {p.masks.length < MAX_MASKS && <button className="chip-btn" aria-label={t('mask.new')} onClick={() => p.onAdding('new')}><IconPlus width={16} height={16} /></button>}
        </div>
        <button className="icon-btn" aria-label={t('mask.overlay')} aria-pressed={p.overlay} onClick={() => p.onOverlay(!p.overlay)} style={{ color: p.overlay ? 'var(--volt)' : undefined }}>{p.overlay ? <IconEye /> : <IconEyeOff />}</button>
        <button className="icon-btn" aria-label={t('mask.menu')} aria-haspopup="menu" onClick={() => setMenu((v) => !v)}><IconMoreV /></button>
      </div>
      {/* components */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, ...fade }}>
        <div className="chips" style={{ flex: 1 }}>
          {mask.components.map((c) => { const I = KIND_ICON[c.shape.kind]; return (
            <button key={c.id} className="chip-btn comp-chip" aria-pressed={c.id === comp?.id} aria-label={t(`mask.kind.${c.shape.kind}` as MessageKey)} onClick={() => p.onSelect(mask.id, c.id)}>
              {opIcon(c.op)}<I width={18} height={18} />
            </button>
          ); })}
        </div>
        {mask.components.length < MAX_COMPONENTS && <>
          <button className="ed-tool" onClick={() => p.onAdding('add')} style={{ height: 32, padding: '0 10px', fontSize: 13 }}><IconPlus width={14} height={14} />{t('mask.add')}</button>
          <button className="ed-tool" onClick={() => p.onAdding('subtract')} style={{ height: 32, padding: '0 10px', fontSize: 13 }}><IconMinus width={14} height={14} />{t('mask.sub')}</button>
        </>}
      </div>
      {menu && createPortal(<>
        <div onClick={() => setMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 50 }} />
        <div className="menu" role="menu" style={{ position: 'fixed', right: 12, bottom: 'calc(env(safe-area-inset-bottom) + 130px)', zIndex: 51 }}>
          <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); set({ invert: !mask.invert }, 'mask.invert'); }}>{t(mask.invert ? 'mask.uninvert' : 'mask.invert')}</button>
          <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); set({ hidden: !mask.hidden }, 'mask.hide'); }}>{t(mask.hidden ? 'mask.show' : 'mask.hide')}</button>
          {mask.components.length < MAX_COMPONENTS && <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); p.onAdding('intersect'); }}>{t('mask.intersect')}</button>}
          <button role="menuitem" className="menu-item" disabled={p.masks.length >= MAX_MASKS} onClick={() => { setMenu(false); p.onDuplicate(mask.id); }}>{t('mask.duplicate')}</button>
          <div className="menu-sep" />
          {comp && mask.components.length > 1 && <button role="menuitem" className="menu-item" style={{ color: 'var(--flare-text)' }} onClick={() => { setMenu(false); p.onDeleteComp(mask.id, comp.id); }}>{t('mask.deleteComp')}</button>}
          <button role="menuitem" className="menu-item" style={{ color: 'var(--flare-text)' }} onClick={() => { setMenu(false); p.onDeleteMask(mask.id); }}>{t('mask.delete')}</button>
        </div>
      </>, document.body)}
      <div className="tabs-line" role="tablist" style={{ gap: 18, ...fade }}>
        {tabs.map((k) => <button key={k} role="tab" className="tab-line" aria-selected={cur === k} onClick={() => setTab(k)} style={{ fontSize: 14, height: 38 }}>
          {k === 'shape' ? t(comp?.shape.kind === 'brush' ? 'mask.tab.brush' : 'mask.tab.shape') : t(`develop.tab.${k}` as MessageKey)}</button>)}
      </div>
      {cur === 'shape' ? shapeBody() : TABS[cur].map((k) => {
        const sp = LOCAL_SPEC[k], id = `ls-${k}`;
        return <Slider key={k} id={id} label={t(`develop.param.${k}` as MessageKey)} value={mask.params[k] ?? 0} min={sp.min} max={sp.max} step={sp.step} digits={sp.digits} defaultValue={0}
          track={TRACK[k]} hidden={hideOthers(id)} onActive={(on) => p.onActive(on ? id : null)}
          onChange={(v) => set({ params: { ...mask.params, [k]: v } }, `mask.${k}`, `mask.${mask.id}.${k}`)} onEnd={p.onEnd} />;
      })}
    </div>
  );
}
export { LOCAL_KEYS };
