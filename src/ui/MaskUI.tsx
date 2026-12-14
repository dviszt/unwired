// Masking UI in the style of mobile Lightroom: nothing covers the photo by default. A slim rail on the right lists the
// masks (+ on top, tap the selected one for its options), a slim rail on the left holds the tool settings (brush size,
// feather, flow, paint / erase) with small vertical sliders, and the local sliders open only when a category is tapped.
import { useRef, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import { LOCAL_SPEC, MAX_MASKS, MAX_COMPONENTS, type Mask, type Component, type Shape, type Op, type LocalKey, type AiModel, type PersonPart, PERSON_PARTS } from '../doc/masks';
import { Slider, type Track } from './Slider';
import { IconBrush, IconLinear, IconRadial, IconLuma, IconColorRange, IconSubject, IconSky, IconBackground, IconPeople, IconPlus, IconMinus, IconIntersect, IconPipette, IconInvert, IconTrash, IconSettings, IconCheck } from './icons';

export interface BrushTool { size: number; feather: number; flow: number; erase: boolean; }
export type MaskCat = 'light' | 'color' | 'effects' | 'detail';
export const MASK_CATS: Record<MaskCat, LocalKey[]> = {
  light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  color: ['temperature', 'tint', 'vibrance', 'saturation'],
  effects: ['texture', 'clarity', 'dehaze'],
  detail: ['sharpen', 'noise']
};
const TRACK: Partial<Record<LocalKey, Track>> = { temperature: 'temp', tint: 'tint', vibrance: 'sat', saturation: 'sat' };
export const KIND_ICON: Record<Shape['kind'], (p: any) => JSX.Element> = { brush: IconBrush, linear: IconLinear, radial: IconRadial, luma: IconLuma, color: IconColorRange, ai: IconSubject };
const AI_ICON: Record<AiModel, (p: any) => JSX.Element> = { subject: IconSubject, sky: IconSky, background: IconBackground, people: IconPeople };
export const shapeIcon = (s: Shape) => (s.kind === 'ai' ? AI_ICON[s.model] : KIND_ICON[s.kind]);
export const shapeLabel = (s: Shape): MessageKey => (s.kind === 'ai' ? (s.model === 'people' && s.parts?.length === 1 ? `mask.part.${s.parts[0]}` : `mask.kind.${s.model}`) : `mask.kind.${s.kind}`) as MessageKey;
export const maskName = (t: ReturnType<typeof useT>, m: Mask, i: number) => m.name || t('mask.name', { n: i + 1 });

// ---- right rail: masks ----
export function MaskRail({ masks, selected, onSelect, onAdd, onOptions, bottom }: { masks: Mask[]; selected: string | null; onSelect: (id: string) => void; onAdd: () => void; onOptions: () => void; bottom: number }) {
  const t = useT();
  return (
    <div className="rail rail-right" style={{ bottom }} onPointerDown={(e) => e.stopPropagation()}>
      {masks.length < MAX_MASKS && <button className="rail-add" aria-label={t('mask.new')} onClick={onAdd}><IconPlus /></button>}
      <div className="rail-list">
        {masks.map((m, i) => {
          const I = shapeIcon(m.components[0].shape);
          return (
            <button key={m.id} className="rail-mask" aria-label={maskName(t, m, i)} aria-pressed={m.id === selected} style={{ opacity: m.hidden ? 0.45 : 1 }}
              onClick={() => (m.id === selected ? onOptions() : onSelect(m.id))}>
              <I width={20} height={20} />
              <span className="rail-n">{i + 1}</span>
              {m.invert && <span className="rail-inv" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---- vertical slider for the left rail ----
function VSlider({ value, min, max, onChange, onEnd, label }: { value: number; min: number; max: number; onChange: (v: number) => void; onEnd: () => void; label: string }) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; v: number } | null>(null);
  const H = 170, pct = (value - min) / (max - min);
  return (
    <div ref={track} role="slider" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-orientation="vertical" tabIndex={0}
      className="vslider" style={{ height: H }}
      onKeyDown={(e) => { const k = e.key === 'ArrowUp' ? 5 : e.key === 'ArrowDown' ? -5 : 0; if (k) { e.preventDefault(); onChange(Math.max(min, Math.min(max, value + k))); onEnd(); } }}
      onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { y: e.clientY, v: value }; }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; onChange(Math.round(Math.max(min, Math.min(max, d.v - ((e.clientY - d.y) / H) * (max - min))))); }}
      onPointerUp={() => { if (drag.current) { drag.current = null; onEnd(); } }} onPointerCancel={() => { drag.current = null; onEnd(); }}>
      <div style={{ position: 'absolute', left: 21, top: 10, bottom: 10, width: 2, background: '#4A4E56' }} />
      <div style={{ position: 'absolute', left: 21, bottom: 10, height: `calc((100% - 20px) * ${pct})`, width: 2, background: 'var(--bone)' }} />
      <div style={{ position: 'absolute', left: 11, bottom: `calc(10px + (100% - 20px) * ${pct} - 11px)`, width: 22, height: 22, borderRadius: '50%', boxShadow: 'inset 0 0 0 2px var(--bone)', background: 'rgba(0,0,0,.25)' }} />
    </div>
  );
}

// ---- left rail: tool settings of the selected part ----
export type ToolKey = 'size' | 'feather' | 'flow' | 'rfeather';
interface ToolRailProps {
  comp: Component; mask: Mask; brush: BrushTool; open: ToolKey | null; picking: boolean; bottom: number;
  onOpen: (k: ToolKey | null) => void; onBrush: (b: BrushTool) => void; onShape: (s: Shape, gk?: string) => void; onPill: (p: { label: string; value: string } | null) => void;
  onInvert: () => void; onDelete: () => void; onSettings: () => void; onPick: () => void; onEnd: () => void;
}
export function ToolRail(p: ToolRailProps) {
  const t = useT();
  const s = p.comp.shape;
  const vs = (k: ToolKey, label: string, value: number, min: number, max: number, set: (v: number) => void) => p.open === k && (
    <div className="rail-pop" onPointerDown={(e) => e.stopPropagation()}>
      <VSlider label={label} value={value} min={min} max={max} onChange={(v) => { set(v); p.onPill({ label, value: String(Math.round(v)) }); }} onEnd={() => { p.onPill(null); p.onEnd(); }} />
    </div>
  );
  const btn = (key: string, label: string, child: React.ReactNode, onClick: () => void, pressed?: boolean) => (
    <button key={key} className="rail-btn" aria-label={label} aria-pressed={pressed} onClick={onClick}>{child}</button>
  );
  const toggle = (k: ToolKey) => p.onOpen(p.open === k ? null : k);
  return (
    <div className="rail rail-left" style={{ bottom: p.bottom }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="rail-col">
        {s.kind === 'brush' && <>
          {btn('paint', t('mask.brush.paint'), <IconBrush width={20} height={20} />, () => p.onBrush({ ...p.brush, erase: false }), !p.brush.erase)}
          {btn('erase', t('mask.brush.erase'), <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round"><path d="m7 21-4-4 10-10 8 8-6 6z" /><path d="M7 21h13M9 11l6 6" /></svg>, () => p.onBrush({ ...p.brush, erase: true }), p.brush.erase)}
          <div className="rail-sep" />
          {btn('size', t('mask.brush.size'), <span className="rail-num">{p.brush.size}</span>, () => toggle('size'), p.open === 'size')}
          {btn('feather', t('mask.brush.feather'), <span className="rail-dot" style={{ boxShadow: `0 0 ${2 + p.brush.feather / 12}px ${p.brush.feather / 20}px #fff` }} />, () => toggle('feather'), p.open === 'feather')}
          {btn('flow', t('mask.brush.flow'), <span className="rail-dot" style={{ opacity: 0.25 + 0.75 * (p.brush.flow / 100) }} />, () => toggle('flow'), p.open === 'flow')}
        </>}
        {s.kind === 'radial' && btn('rf', t('mask.feather'), <span className="rail-dot" style={{ boxShadow: `0 0 ${2 + s.feather * 8}px ${s.feather * 5}px #fff` }} />, () => toggle('rfeather'), p.open === 'rfeather')}
        {(s.kind === 'luma' || s.kind === 'color') && <>
          {btn('pick', t('mask.pickFromPhoto'), <IconPipette width={20} height={20} />, p.onPick, p.picking)}
          {btn('set', t('mask.settings'), <IconSettings width={20} height={20} />, p.onSettings)}
        </>}
        {s.kind !== 'linear' && <div className="rail-sep" />}
        {btn('inv', t(p.mask.invert ? 'mask.uninvert' : 'mask.invert'), <IconInvert width={20} height={20} />, p.onInvert, p.mask.invert)}
        {btn('del', t(p.mask.components.length > 1 ? 'mask.deleteComp' : 'mask.delete'), <IconTrash width={20} height={20} />, p.onDelete)}
      </div>
      {s.kind === 'brush' && <>
        {vs('size', t('mask.brush.size'), p.brush.size, 1, 100, (v) => p.onBrush({ ...p.brush, size: v }))}
        {vs('feather', t('mask.brush.feather'), p.brush.feather, 0, 100, (v) => p.onBrush({ ...p.brush, feather: v }))}
        {vs('flow', t('mask.brush.flow'), p.brush.flow, 1, 100, (v) => p.onBrush({ ...p.brush, flow: v }))}
      </>}
      {s.kind === 'radial' && vs('rfeather', t('mask.feather'), Math.round(s.feather * 100), 0, 100, (v) => p.onShape({ ...s, feather: v / 100 }, `mask.${p.comp.id}.feather`))}
    </div>
  );
}

// ---- bottom sheet: choose a mask type ----
export function NewMaskSheet({ op, onCreate, onAi, onClose }: { op: Op | 'new'; onCreate: (k: Exclude<Shape['kind'], 'ai'>) => void; onAi: (m: AiModel) => void; onClose: () => void }) {
  const t = useT();
  const row = (kind: Exclude<Shape['kind'], 'ai'> | AiModel, Icon: (x: any) => JSX.Element, label: MessageKey, ai = false) => (
    <button key={kind} className="list-row" onClick={() => (ai ? onAi(kind as AiModel) : onCreate(kind as Exclude<Shape['kind'], 'ai'>))}>
      <Icon width={20} height={20} /><span style={{ flex: 1 }}>{t(label)}</span>{ai && <small className="ai-tag">AI</small>}
    </button>
  );
  return (
    <div className="bsheet" role="dialog" aria-label={t('mask.new')}>
      <div className="bsheet-head">
        <h2>{t(op === 'subtract' ? 'mask.subtract' : op === 'intersect' ? 'mask.intersect' : op === 'add' ? 'mask.addTo' : 'mask.create')}</h2>
        <button className="ed-done" onClick={onClose}>{t('common.cancel').toUpperCase()}</button>
      </div>
      <div className="bsheet-body">
        {row('subject', IconSubject, 'mask.kind.subject', true)}{row('sky', IconSky, 'mask.kind.sky', true)}
        {row('background', IconBackground, 'mask.kind.background', true)}{row('people', IconPeople, 'mask.kind.people', true)}
        <div className="menu-sep" />
        {row('brush', IconBrush, 'mask.kind.brush')}{row('linear', IconLinear, 'mask.kind.linear')}{row('radial', IconRadial, 'mask.kind.radial')}
        <div className="menu-sep" />
        {row('color', IconColorRange, 'mask.kind.color')}{row('luma', IconLuma, 'mask.kind.luma')}
      </div>
    </div>
  );
}

// ---- bottom sheet: the selected mask's parts and options ----
interface OptionsProps {
  mask: Mask; index: number; compId: string | null; picking: boolean;
  onSelectComp: (id: string) => void; onAdd: (op: Op) => void; onMask: (m: Mask, label: string, gk?: string) => void;
  onDeleteComp: (id: string) => void; onDelete: () => void; onDuplicate: () => void; onPick: () => void; onClose: () => void; onEnd: () => void; canDuplicate: boolean;
}
export function MaskOptionsSheet(p: OptionsProps) {
  const t = useT();
  const m = p.mask, comp = m.components.find((c) => c.id === p.compId) ?? m.components[0];
  const set = (patch: Partial<Mask>, label: string, gk?: string) => p.onMask({ ...m, ...patch }, label, gk);
  const setShape = (s: Shape, gk: string) => set({ components: m.components.map((c) => (c.id === comp.id ? { ...c, shape: s } : c)) }, 'mask.shape', gk);
  const sl = (id: string, label: string, value: number, min: number, max: number, def: number, on: (v: number) => void, trackCss?: string) => (
    <Slider key={id} id={id} label={label} value={value} min={min} max={max} defaultValue={def} trackCss={trackCss} onChange={on} onEnd={p.onEnd} />
  );
  const s = comp.shape;
  const opLabel = (op: Op) => t(op === 'subtract' ? 'mask.opSub' : op === 'intersect' ? 'mask.opInt' : 'mask.opAdd');
  return (
    <div className="bsheet" role="dialog" aria-label={maskName(t, m, p.index)}>
      <div className="bsheet-head">
        <h2>{maskName(t, m, p.index)}</h2>
        <button className="ed-done" onClick={p.onClose}>{t('common.done').toUpperCase()}</button>
      </div>
      <div className="bsheet-body">
        {m.components.map((c) => { const I = shapeIcon(c.shape); return (
          <div key={c.id} className="list-row" aria-current={c.id === comp.id} onClick={() => p.onSelectComp(c.id)} role="button" tabIndex={0}>
            <I width={20} height={20} /><span style={{ flex: 1 }}>{t(shapeLabel(c.shape))}</span>
            <span className="muted" style={{ fontSize: 13 }}>{opLabel(c.op)}</span>
            {m.components.length > 1 && <button className="icon-btn" aria-label={t('mask.deleteComp')} onClick={(e) => { e.stopPropagation(); p.onDeleteComp(c.id); }}><IconTrash width={18} height={18} /></button>}
          </div>
        ); })}
        {m.components.length < MAX_COMPONENTS && (
          <div className="ed-tools" style={{ margin: '6px 0' }}>
            <button className="ed-tool" onClick={() => p.onAdd('add')}><IconPlus width={16} height={16} />{t('mask.add')}</button>
            <button className="ed-tool" onClick={() => p.onAdd('subtract')}><IconMinus width={16} height={16} />{t('mask.sub')}</button>
            <button className="ed-tool" onClick={() => p.onAdd('intersect')}><IconIntersect width={16} height={16} />{t('mask.int')}</button>
          </div>
        )}
        {s.kind === 'luma' && <>
          <button className="ed-tool" aria-pressed={p.picking} onClick={p.onPick} style={{ alignSelf: 'flex-start', margin: '4px 0' }}><IconPipette width={16} height={16} />{t('mask.pickFromPhoto')}</button>
          {sl('ms-lo', t('mask.luma.lo'), Math.round(s.lo * 100), 0, 100, 60, (v) => setShape({ ...s, lo: Math.min(v / 100, s.hi) }, `mask.${comp.id}.lo`), 'linear-gradient(90deg,#000,#fff)')}
          {sl('ms-hi', t('mask.luma.hi'), Math.round(s.hi * 100), 0, 100, 100, (v) => setShape({ ...s, hi: Math.max(v / 100, s.lo) }, `mask.${comp.id}.hi`), 'linear-gradient(90deg,#000,#fff)')}
          {sl('ms-lf', t('mask.feather'), Math.round(s.feather * 100), 0, 100, 15, (v) => setShape({ ...s, feather: v / 100 }, `mask.${comp.id}.lf`))}
        </>}
        {s.kind === 'color' && <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '4px 0' }}>
            <button className="ed-tool" aria-pressed={p.picking} onClick={p.onPick}><IconPipette width={16} height={16} />{t('mask.pickFromPhoto')}</button>
            <span aria-hidden="true" style={{ width: 24, height: 24, borderRadius: 12, background: `hsl(${s.hue} 80% 55%)`, boxShadow: '0 0 0 2px #fff' }} />
          </div>
          {sl('ms-hue', t('develop.grade.hue'), Math.round(s.hue), 0, 360, 210, (v) => setShape({ ...s, hue: v }, `mask.${comp.id}.hue`), 'linear-gradient(90deg, #FF3B3B, #FFD23D 17%, #3BFF5A 33%, #3BFFF5 50%, #3B5AFF 67%, #E03BFF 83%, #FF3B3B)')}
          {sl('ms-range', t('mask.color.range'), Math.round(s.range), 5, 120, 30, (v) => setShape({ ...s, range: v }, `mask.${comp.id}.range`))}
          {sl('ms-sat', t('mask.color.minSat'), Math.round(s.minSat * 100), 0, 100, 15, (v) => setShape({ ...s, minSat: v / 100 }, `mask.${comp.id}.sat`))}
        </>}
        {s.kind === 'radial' && sl('ms-rf', t('mask.feather'), Math.round(s.feather * 100), 0, 100, 50, (v) => setShape({ ...s, feather: v / 100 }, `mask.${comp.id}.feather`))}
        {sl('m-amount', t('mask.amount'), Math.round(m.amount * 100), 0, 100, 100, (v) => set({ amount: v / 100 }, 'mask.amount', `mask.${m.id}.amount`))}
        <div className="menu-sep" style={{ margin: '6px 0' }} />
        <button className="list-row" onClick={() => set({ invert: !m.invert }, 'mask.invert')}><IconInvert width={20} height={20} /><span style={{ flex: 1 }}>{t('mask.invert')}</span>{m.invert && <IconCheck className="check" />}</button>
        <button className="list-row" onClick={() => set({ hidden: !m.hidden }, 'mask.hide')}><span style={{ width: 20 }} /><span style={{ flex: 1 }}>{t('mask.hide')}</span>{m.hidden && <IconCheck className="check" />}</button>
        <button className="list-row" disabled={!p.canDuplicate} onClick={p.onDuplicate}><span style={{ width: 20 }} /><span style={{ flex: 1 }}>{t('mask.duplicate')}</span></button>
        <button className="list-row" onClick={p.onDelete} style={{ color: 'var(--flare-text)' }}><IconTrash width={20} height={20} /><span style={{ flex: 1 }}>{t('mask.delete')}</span></button>
      </div>
    </div>
  );
}

// ---- local sliders of one category ----
export function MaskSliders({ mask, cat, active, onActive, onMask, onEnd }: { mask: Mask; cat: MaskCat; active: string | null; onActive: (k: string | null) => void; onMask: (m: Mask, label: string, gk?: string) => void; onEnd: () => void }) {
  const t = useT();
  return <>{MASK_CATS[cat].map((k) => {
    const sp = LOCAL_SPEC[k], id = `ls-${k}`;
    return <Slider key={k} id={id} label={t(`develop.param.${k}` as MessageKey)} value={mask.params[k] ?? 0} min={sp.min} max={sp.max} step={sp.step} digits={sp.digits} defaultValue={0}
      track={TRACK[k]} hidden={!!active && active !== id} onActive={(on) => onActive(on ? id : null)}
      onChange={(v) => onMask({ ...mask, params: { ...mask.params, [k]: v } }, `mask.${k}`, `mask.${mask.id}.${k}`)} onEnd={onEnd} />;
  })}</>;
}

// ---- bottom sheet: which parts of the people to select (like Lightroom's "Select People") ----
export function PeopleSheet({ onCreate, onClose, single, persons }: { onCreate: (persons: number[] | undefined, parts: PersonPart[], separate: boolean) => void; onClose: () => void; single: boolean; persons: { thumb: string }[] }) {
  const t = useT();
  const [parts, setParts] = useState<PersonPart[]>([...PERSON_PARTS]);
  const [who, setWho] = useState<number[]>([]); // empty = everyone
  const [separate, setSeparate] = useState(false);
  const all = parts.length === PERSON_PARTS.length;
  const toggle = (p: PersonPart) => setParts((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : PERSON_PARTS.filter((x) => x === p || cur.includes(x))));
  const pick = (i: number) => setWho((cur) => { const n = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort(); return n.length === persons.length ? [] : n; });
  const check = (on: boolean) => <span className={'cbox' + (on ? ' on' : '')} aria-hidden="true">{on && <IconCheck width={14} height={14} />}</span>;
  const nWho = who.length || persons.length;
  return (
    <div className="bsheet" role="dialog" aria-label={t('mask.kind.people')}>
      <div className="bsheet-head">
        <h2>{t('mask.kind.people')}</h2>
        <button className="ed-done" onClick={onClose}>{t('common.cancel').toUpperCase()}</button>
      </div>
      <div className="bsheet-body">
        {persons.length > 1 && (
          <div className="people-row" role="group" aria-label={t('mask.people.who')}>
            <button className="person" aria-pressed={!who.length} onClick={() => setWho([])}><span className="person-all"><IconPeople width={26} height={26} /></span><small>{t('mask.people.everyone')}</small></button>
            {persons.map((p, i) => (
              <button key={i} className="person" aria-pressed={who.includes(i + 1)} onClick={() => pick(i + 1)}>
                <img src={p.thumb} alt="" width={56} height={56} /><small>{t('mask.people.n', { n: i + 1 })}</small>
              </button>
            ))}
          </div>
        )}
        <button className="list-row" role="checkbox" aria-checked={all} onClick={() => setParts(all ? [] : [...PERSON_PARTS])}>{check(all)}<span style={{ flex: 1 }}>{t('mask.part.all')}</span></button>
        {PERSON_PARTS.map((p) => (
          <button key={p} className="list-row" role="checkbox" aria-checked={parts.includes(p)} onClick={() => toggle(p)} style={{ paddingLeft: 30 }}>{check(parts.includes(p))}<span style={{ flex: 1 }}>{t(`mask.part.${p}` as MessageKey)}</span></button>
        ))}
        {!single && <>
          <div className="menu-sep" />
          <button className="list-row" role="checkbox" aria-checked={separate} disabled={parts.length < 2 && nWho < 2} onClick={() => setSeparate((v) => !v)}>{check(separate)}<span style={{ flex: 1 }}>{t(nWho > 1 ? 'mask.people.separate' : 'mask.part.separate')}</span></button>
        </>}
        <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} disabled={!parts.length} onClick={() => onCreate(who.length ? who : undefined, parts, separate && (parts.length > 1 || nWho > 1))}>{t('mask.part.create')}</button>
      </div>
    </div>
  );
}
