// Presets, laid out like mobile photo editors: Recommended / Categories / Yours tabs, filter chips, large thumbnails,
// and an amount slider (named after the preset) once one is picked.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import { BUILTIN, type Preset, type PresetGroup } from '../presets/builtin';
import { recommend } from '../presets/recommend';
import { parseXmp } from '../presets/xmp';
import { DEFAULTS, PARAM_KEYS, SPECS, IDENTITY_CURVE, isIdentityCurve, type Curve, type DevelopParams } from '../doc/params';
import * as storage from '../io/storage';
import type { Geometry } from '../engine/geometry';
import type { Renderer } from '../engine/renderer';
import { Slider } from './Slider';
import { IconPlus } from './icons';
import { logError } from '../util/log';

export interface LookState { params: DevelopParams; curve?: Curve; geo?: Geometry; }
type Tab = 'recommended' | 'categories' | 'yours';
type Filter = 'all' | 'subtle' | 'strong' | 'bw' | 'cool' | 'warm';
const FILTERS: Filter[] = ['all', 'subtle', 'strong', 'bw', 'cool', 'warm'];
const GROUPS: PresetGroup[] = ['travel', 'film', 'portrait', 'city', 'nature', 'mono'];

export const presetName = (p: Preset, lang: 'hu' | 'en') => (typeof p.name === 'string' ? p.name : p.name[lang]);

function blendCurve(base: Curve | undefined, target: Curve | undefined, a: number): Curve | undefined {
  const b = base ?? IDENTITY_CURVE, tg = target ?? IDENTITY_CURVE;
  if (isIdentityCurve(b)) {
    const lerp = (pts: [number, number][]) => pts.map(([x, y]) => [x, Math.min(1, Math.max(0, x + (y - x) * a))] as [number, number]);
    return { rgb: lerp(tg.rgb), r: lerp(tg.r), g: lerp(tg.g), b: lerp(tg.b) };
  }
  return a >= 0.5 ? tg : b;
}

export function applyPreset(base: LookState, p: Preset, amount: number): LookState {
  const target: DevelopParams = { ...DEFAULTS, ...p.params } as DevelopParams;
  const params = { ...base.params };
  for (const k of PARAM_KEYS) params[k] = k === 'bw' ? (amount >= 0.5 ? target.bw : base.params.bw) : Math.min(SPECS[k].max, Math.max(SPECS[k].min, base.params[k] + (target[k] - base.params[k]) * amount));
  return { params, curve: blendCurve(base.curve, p.curve, amount), geo: base.geo };
}

/** How strongly a preset changes a photo, for the Subtle / Strong filters. */
const intensity = (p: Preset) => Object.entries(p.params).reduce((a, [k, v]) => {
  const sp = SPECS[k as keyof typeof SPECS]; return sp ? a + Math.abs((v as number) - sp.def) / (sp.max - sp.min) : a;
}, p.curve && !isIdentityCurve(p.curve) ? 0.15 : 0);
const MEDIAN = (() => { const v = BUILTIN.map(intensity).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; })();
const warmth = (p: Preset) => (p.params.temperature ?? 0) + ((p.params.gradeHighSat ?? 0) > 0 && (p.params.gradeHighHue ?? 200) < 70 ? 6 : 0);
function matches(p: Preset, f: Filter) {
  switch (f) {
    case 'all': return true;
    case 'subtle': return intensity(p) <= MEDIAN;
    case 'strong': return intensity(p) > MEDIAN;
    case 'bw': return (p.params.bw ?? 0) > 0.5;
    case 'cool': return (p.params.bw ?? 0) < 0.5 && warmth(p) < 0;
    case 'warm': return (p.params.bw ?? 0) < 0.5 && warmth(p) > 4;
  }
}

/** Saves the current look as a user preset; returns the new list, or null if cancelled. */
export async function saveLookAsPreset(look: LookState, name: string): Promise<Preset[]> {
  const params: Partial<DevelopParams> = {};
  for (const k of PARAM_KEYS) if (Math.abs(look.params[k] - DEFAULTS[k]) > 1e-6) params[k] = look.params[k];
  const p: Preset = { id: 'user-' + Date.now().toString(36), name, group: 'user', tags: ['any'], params, curve: isIdentityCurve(look.curve) ? undefined : look.curve };
  const next = [...(await storage.readUserPresets<Preset>()), p];
  await storage.saveUserPresets(next);
  return next;
}

interface Props {
  renderer: Renderer | null;
  current: LookState;
  lut?: { name: string; amount: number };
  userVersion: number;
  /** Bumped by the editor after ✓ or ✕: forget the picked preset and start again from the current look. */
  session: number;
  onApply: (look: LookState, label: string, gestureKey?: string) => void;
  onEnd: () => void;
  onImportLut: (file: File) => void;
  onLutAmount: (v: number) => void;
  onRemoveLut: () => void;
  onCreatePreset: () => void;
  toast: (msg: string) => void;
}

export function PresetsPanel({ renderer, current, lut, userVersion, session, onApply, onEnd, onImportLut, onLutAmount, onRemoveLut, onCreatePreset, toast }: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('recommended');
  const [filter, setFilter] = useState<Filter>('all');
  const [group, setGroup] = useState<PresetGroup>('travel');
  const [user, setUser] = useState<Preset[]>([]);
  const [recs, setRecs] = useState<Preset[] | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [amount, setAmount] = useState(100);
  const [active, setActive] = useState(false);
  const base = useRef<LookState>(current);
  const firstSession = useRef(true);
  useEffect(() => {
    if (firstSession.current) { firstSession.current = false; return; }
    base.current = current; setSelected(null); setAmount(100);
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps
  const xmpInput = useRef<HTMLInputElement>(null);
  const lutInput = useRef<HTMLInputElement>(null);
  const queue = useRef<string[]>([]);
  const busy = useRef(false);

  const all = useMemo(() => [...BUILTIN, ...user], [user]);
  const list = tab === 'recommended' ? (recs ?? []).filter((p) => matches(p, filter))
    : tab === 'categories' ? BUILTIN.filter((p) => p.group === group) : user;
  const sel = all.find((p) => p.id === selected);

  useEffect(() => { void storage.readUserPresets<Preset>().then(setUser); }, [userVersion]);
  useEffect(() => {
    if (!renderer) return;
    renderer.stats().then((s) => setRecs(recommend(BUILTIN, s, 18, 4))).catch((err) => { logError('stats', err); setRecs(BUILTIN.slice()); });
  }, [renderer]);
  useEffect(() => () => { Object.values(thumbs).forEach((u) => URL.revokeObjectURL(u)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!renderer) return;
    queue.current = list.map((p) => p.id).filter((id) => !thumbs[id]);
    const pump = async () => {
      if (busy.current) return;
      busy.current = true;
      while (queue.current.length) {
        const id = queue.current.shift()!;
        const p = all.find((x) => x.id === id);
        if (!p) continue;
        try {
          const blob = await renderer.thumb(240, { ...applyPreset({ params: { ...DEFAULTS } }, p, 1), geo: base.current.geo });
          setThumbs((m) => ({ ...m, [id]: URL.createObjectURL(blob) }));
        } catch (err) { logError('preset-thumb', err); }
      }
      busy.current = false;
    };
    void pump();
  }, [renderer, tab, filter, group, recs, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (p: Preset) => {
    if (selected === p.id) return;
    setSelected(p.id); setAmount(100);
    onApply(applyPreset(base.current, p, 1), `preset.${p.id}`);
  };
  const changeAmount = (v: number) => {
    setAmount(v);
    if (sel) onApply(applyPreset(base.current, sel, v / 100), `preset.${sel.id}`, 'preset.amount');
  };

  const importXmp = async (files: FileList | null) => {
    if (!files) return;
    const added: Preset[] = [];
    for (const f of Array.from(files)) {
      try { added.push(parseXmp(await f.text(), f.name.replace(/\.[^.]+$/, '')).preset); }
      catch (err) { logError('xmp', err); toast(t('presets.importError', { name: f.name })); }
    }
    if (added.length) {
      const next = [...user, ...added];
      setUser(next); await storage.saveUserPresets(next);
      toast(t('presets.imported', { n: added.length }));
    }
    if (xmpInput.current) xmpInput.current.value = '';
  };
  const removeUser = async (id: string) => {
    const next = user.filter((p) => p.id !== id);
    setUser(next); await storage.saveUserPresets(next);
    if (selected === id) setSelected(null);
  };

  const hide = active ? { opacity: 0, pointerEvents: 'none' as const } : undefined;
  const tile = (p: Preset) => (
    <div key={p.id} style={{ position: 'relative', flex: '0 0 112px' }}>
      <button className="pthumb" aria-pressed={selected === p.id} onClick={() => pick(p)}>
        <span className="img">{thumbs[p.id] && <img src={thumbs[p.id]} alt="" />}</span>
        <span className="n">{presetName(p, t.lang)}</span>
      </button>
      {tab === 'yours' && (
        <button aria-label={t('common.delete')} onClick={() => void removeUser(p.id)} style={{ position: 'absolute', right: 4, top: 4, width: 26, height: 26, border: 0, borderRadius: 'var(--radius-sm)', background: 'rgba(16,17,20,.85)', color: 'var(--bone)', fontSize: 16, lineHeight: '26px', padding: 0 }}>×</button>
      )}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="tabs-line" role="tablist" style={hide}>
        {(['recommended', 'categories', 'yours'] as Tab[]).map((k) => (
          <button key={k} role="tab" className="tab-line" aria-selected={tab === k} onClick={() => setTab(k)}>{t(`presets.tab.${k}` as MessageKey)}</button>
        ))}
      </div>
      {tab !== 'yours' && (
        <div className="chips" role="group" style={hide}>
          {tab === 'recommended'
            ? FILTERS.map((f) => <button key={f} className="chip-btn" aria-pressed={filter === f} onClick={() => setFilter(f)}>{t(`presets.filter.${f}` as MessageKey)}</button>)
            : GROUPS.map((g) => <button key={g} className="chip-btn" aria-pressed={group === g} onClick={() => setGroup(g)}>{t(`presets.group.${g}` as MessageKey)}</button>)}
        </div>
      )}
      <div className="thumb-row" style={{ minHeight: 132, ...hide }}>
        {tab === 'yours' && (
          <button className="pthumb" onClick={onCreatePreset}>
            <span className="img" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'inset 0 0 0 1px #3A3E46', background: 'none' }}><IconPlus width={28} height={28} /></span>
            <span className="n">{t('presets.create')}</span>
          </button>
        )}
        {tab === 'recommended' && !recs && <p className="muted" style={{ margin: 'auto' }}>{t('presets.analyzing')}</p>}
        {tab === 'recommended' && recs && list.length === 0 && <p className="muted" style={{ margin: 'auto' }}>{t('presets.noMatch')}</p>}
        {list.map(tile)}
      </div>
      {tab === 'yours' && (
        <div className="ed-tools" style={hide}>
          <button className="ed-tool" onClick={() => xmpInput.current?.click()}>{t('presets.importXmp')}</button>
          <button className="ed-tool" onClick={() => lutInput.current?.click()}>{t('presets.importLut')}</button>
        </div>
      )}
      {sel && <Slider id="preset-amt" label={presetName(sel, t.lang)} value={amount} min={0} max={200} defaultValue={100} onChange={changeAmount} onEnd={onEnd} onActive={setActive} />}
      {lut && (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
          <div style={{ flex: 1 }}><Slider id="lut-amt" label={`LUT · ${lut.name}`} value={Math.round(lut.amount * 100)} min={0} max={100} defaultValue={100} onChange={(v) => onLutAmount(v / 100)} onEnd={onEnd} onActive={setActive} /></div>
          <button className="ed-tool" style={{ marginBottom: 4, ...hide }} onClick={onRemoveLut}>{t('presets.removeLut')}</button>
        </div>
      )}
      <input ref={xmpInput} type="file" accept=".xmp,application/rdf+xml,text/xml" multiple hidden onChange={(e) => void importXmp(e.target.files)} />
      <input ref={lutInput} type="file" accept=".cube" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportLut(f); e.target.value = ''; }} />
    </div>
  );
}
