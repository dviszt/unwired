// "Copy settings" with a choice of what to copy, grouped like the editor's tool categories.
// Each group has a tri-state checkbox and can be opened to pick single items. The last choice is remembered.
import { useMemo, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import { DEFAULTS, PARAM_KEYS, type ParamKey } from '../doc/params';
import { IconCheck, IconBack } from './icons';
import type { Geometry } from '../engine/geometry';

export type GeoPart = 'crop' | 'angle' | 'orient';
export interface CopyItem { id: string; label: MessageKey; keys: ParamKey[]; curve?: boolean; geo?: GeoPart; masks?: boolean; }
export interface CopyGroup { id: string; label: MessageKey; items: CopyItem[]; }
const k = (prefix: string) => PARAM_KEYS.filter((p) => p.startsWith(prefix));
export const COPY_GROUPS: CopyGroup[] = [
  { id: 'geometry', label: 'copy.group.geometry', items: [
    { id: 'geo.crop', label: 'copy.item.crop', keys: [], geo: 'crop' },
    { id: 'geo.angle', label: 'crop.straighten', keys: [], geo: 'angle' },
    { id: 'geo.orient', label: 'copy.item.orient', keys: [], geo: 'orient' }] },
  { id: 'light', label: 'develop.tab.light', items: [
    ...(['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] as ParamKey[]).map((p) => ({ id: p, label: `develop.param.${p}` as MessageKey, keys: [p] })),
    { id: 'curve', label: 'develop.sub.curve', keys: [], curve: true }] },
  { id: 'color', label: 'develop.tab.color', items: [
    { id: 'wb', label: 'copy.item.wb', keys: ['temperature', 'tint'] },
    ...(['vibrance', 'saturation'] as ParamKey[]).map((p) => ({ id: p, label: `develop.param.${p}` as MessageKey, keys: [p] })),
    { id: 'bw', label: 'develop.bw', keys: ['bw'] },
    { id: 'mix', label: 'develop.sub.mixer', keys: k('hsl_') },
    { id: 'grading', label: 'develop.sub.grading', keys: k('grade') }] },
  { id: 'effects', label: 'develop.tab.effects', items: [
    ...(['texture', 'clarity', 'dehaze'] as ParamKey[]).map((p) => ({ id: p, label: `develop.param.${p}` as MessageKey, keys: [p] })),
    { id: 'vignette', label: 'develop.sub.vignette', keys: ['vignette', 'vignetteMidpoint', 'vignetteFeather'] },
    { id: 'grain', label: 'develop.sub.grain', keys: ['grain', 'grainSize', 'grainRoughness'] }] },
  { id: 'detail', label: 'develop.tab.detail', items: [
    { id: 'sharpen', label: 'develop.sub.sharpen', keys: ['sharpen', 'sharpenRadius', 'sharpenMasking'] },
    { id: 'noise', label: 'develop.param.noise', keys: ['noise'] },
    { id: 'colorNoise', label: 'develop.param.colorNoise', keys: ['colorNoise'] }] },
  { id: 'masking', label: 'develop.mode.mask', items: [{ id: 'masks', label: 'copy.item.masks', keys: [], masks: true }] },
  { id: 'optics', label: 'develop.tab.optics', items: (['distortion', 'vignetteCorrection', 'chromatic'] as ParamKey[]).map((p) => ({ id: p, label: `develop.param.${p}` as MessageKey, keys: [p] })) }
];
const ALL_IDS = COPY_GROUPS.flatMap((g) => g.items.map((i) => i.id));
const SEL_KEY = 'unwired.copySelection';

function Box({ state }: { state: 'on' | 'off' | 'some' }) {
  return (
    <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: 4, flex: '0 0 22px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      background: state === 'off' ? 'none' : 'var(--volt)', boxShadow: state === 'off' ? 'inset 0 0 0 2px #8A8D93' : undefined, color: 'var(--on-volt)' }}>
      {state === 'on' && <IconCheck width={16} height={16} strokeWidth={3} />}
      {state === 'some' && <span style={{ width: 10, height: 2.5, background: 'var(--on-volt)', borderRadius: 1 }} />}
    </span>
  );
}

interface Props { isChanged: (item: CopyItem) => boolean; onCancel: () => void; onCopy: (items: CopyItem[]) => void; }

export function CopySheet({ isChanged, onCancel, onCopy }: Props) {
  const t = useT();
  const [sel, setSel] = useState<Set<string>>(() => {
    try { const v = JSON.parse(localStorage.getItem(SEL_KEY) ?? 'null'); if (Array.isArray(v)) return new Set(v.filter((x) => ALL_IDS.includes(x))); } catch { /* ignore */ }
    return new Set(ALL_IDS.filter((id) => !id.startsWith('geo.') && id !== 'masks')); // like Lightroom: geometry and masks are off unless chosen
  });
  const [open, setOpen] = useState<string | null>(null);
  const [selMenu, setSelMenu] = useState(false);
  const group = useMemo(() => COPY_GROUPS.find((g) => g.id === open), [open]);
  const stateOf = (g: CopyGroup) => { const n = g.items.filter((i) => sel.has(i.id)).length; return n === 0 ? 'off' : n === g.items.length ? 'on' : 'some'; };
  const toggleGroup = (g: CopyGroup) => setSel((s) => { const n = new Set(s); const on = stateOf(g) !== 'on'; g.items.forEach((i) => (on ? n.add(i.id) : n.delete(i.id))); return n; });
  const toggleItem = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const choose = (mode: 'all' | 'none' | 'changed') => {
    setSelMenu(false);
    setSel(new Set(mode === 'all' ? ALL_IDS : mode === 'none' ? [] : COPY_GROUPS.flatMap((g) => g.items.filter(isChanged).map((i) => i.id))));
  };
  const confirm = () => {
    try { localStorage.setItem(SEL_KEY, JSON.stringify([...sel])); } catch { /* ignore */ }
    onCopy(COPY_GROUPS.flatMap((g) => g.items.filter((i) => sel.has(i.id))));
  };
  const row: React.CSSProperties = { width: '100%', minHeight: 56, border: 0, background: 'none', color: 'var(--bone)', display: 'flex', alignItems: 'center', gap: 18, padding: '0 4px', fontSize: 17, textAlign: 'left' };

  return (
    <div role="dialog" aria-modal="true" aria-label={t('copy.title')} style={{ position: 'absolute', inset: 0, zIndex: 8, background: '#1C1D21', display: 'flex', flexDirection: 'column',
      paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <div style={{ display: 'flex', alignItems: 'center', height: 60, padding: '0 8px', gap: 8 }}>
        {group
          ? <button className="icon-btn" aria-label={t('common.back')} onClick={() => setOpen(null)}><IconBack /></button>
          : <button className="icon-btn" aria-label={t('common.cancel')} onClick={onCancel} style={{ fontSize: 26, lineHeight: 1 }}>×</button>}
        <h2 style={{ margin: 0, flex: 1, fontSize: 20, fontWeight: 500 }}>{group ? t(group.label) : t('copy.title')}</h2>
        <button className="icon-btn" aria-label={t('copy.confirm')} onClick={confirm} disabled={sel.size === 0} style={{ color: sel.size ? 'var(--volt)' : undefined }}><IconCheck /></button>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 20px' }}>
        {!group && (
          <div style={{ position: 'relative', marginBottom: 6 }}>
            <button onClick={() => setSelMenu((v) => !v)} aria-expanded={selMenu} style={{ ...row, minHeight: 48, fontWeight: 600, gap: 8 }}>{t('copy.select')} <span aria-hidden="true">▾</span></button>
            {selMenu && (
              <div className="menu" role="menu" style={{ left: 0, right: 'auto', top: 46, width: 240 }}>
                <button role="menuitem" className="menu-item" onClick={() => choose('all')}>{t('copy.selectAll')}</button>
                <button role="menuitem" className="menu-item" onClick={() => choose('changed')}>{t('copy.selectChanged')}</button>
                <button role="menuitem" className="menu-item" onClick={() => choose('none')}>{t('copy.selectNone')}</button>
              </div>
            )}
          </div>
        )}
        {group
          ? group.items.map((i) => (
            <button key={i.id} role="checkbox" aria-checked={sel.has(i.id)} style={row} onClick={() => toggleItem(i.id)}>
              <Box state={sel.has(i.id) ? 'on' : 'off'} /><span style={{ flex: 1 }}>{t(i.label)}</span>
              {isChanged(i) && <span aria-label={t('copy.changed')} style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--volt)' }} />}
            </button>
          ))
          : COPY_GROUPS.map((g) => {
            const st = stateOf(g);
            return (
              <div key={g.id} style={{ display: 'flex', alignItems: 'center' }}>
                <button role="checkbox" aria-checked={st === 'on' ? true : st === 'off' ? false : 'mixed'} style={{ ...row, flex: 1 }} onClick={() => toggleGroup(g)}>
                  <Box state={st} /><span>{t(g.label)}</span>
                </button>
                <button onClick={() => setOpen(g.id)} aria-label={`${t(g.label)}: ${t('copy.details')}`}
                  style={{ border: 0, background: 'none', color: 'var(--text-muted)', fontSize: 15, height: 56, display: 'flex', alignItems: 'center', gap: 14, padding: '0 4px' }}>
                  {g.items.filter((i) => sel.has(i.id)).length}/{g.items.length}<span style={{ color: 'var(--bone)', fontSize: 20 }} aria-hidden="true">›</span>
                </button>
              </div>
            );
          })}
        {!group && <p className="muted" style={{ fontSize: 13, lineHeight: 1.45, marginTop: 18 }}>{t('copy.note')}</p>}
      </div>
    </div>
  );
}

/** Builds the clipboard content from the chosen items. */
export function pickSettings(items: CopyItem[], params: Record<ParamKey, number>, curve: unknown, geo: Geometry, masks?: unknown[]) {
  const out: { params: Partial<Record<ParamKey, number>>; curve?: unknown; hasCurve: boolean; geo?: Partial<Geometry>; masks?: unknown[] } = { params: {}, hasCurve: false };
  for (const i of items) {
    for (const key of i.keys) out.params[key] = params[key];
    if (i.curve) { out.hasCurve = true; out.curve = curve ?? null; }
    if (i.geo === 'crop') out.geo = { ...out.geo, crop: geo.crop, aspect: geo.aspect };
    if (i.geo === 'angle') out.geo = { ...out.geo, angle: geo.angle };
    if (i.geo === 'orient') out.geo = { ...out.geo, orient: geo.orient };
    if (i.masks) out.masks = masks ?? [];
  }
  return out;
}
export function itemChanged(i: CopyItem, params: Record<ParamKey, number>, curveChanged: boolean, geo: Geometry, hasMasks = false) {
  if (i.masks) return hasMasks;
  if (i.geo === 'crop') return geo.crop.x > 1e-6 || geo.crop.y > 1e-6 || geo.crop.w < 1 - 1e-6 || geo.crop.h < 1 - 1e-6;
  if (i.geo === 'angle') return Math.abs(geo.angle) > 1e-4;
  if (i.geo === 'orient') return !(geo.orient[0] === 1 && geo.orient[3] === 1);
  return (i.curve ? curveChanged : false) || i.keys.some((key) => Math.abs(params[key] - DEFAULTS[key]) > 1e-6);
}
