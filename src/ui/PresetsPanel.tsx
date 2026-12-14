// Presets: recommendations for this photo, the built-in pack by group, the user's own and imported presets,
// an amount slider, and LUT / XMP import.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import { BUILTIN, type Preset, type PresetGroup } from '../presets/builtin';
import { recommend } from '../presets/recommend';
import { parseXmp } from '../presets/xmp';
import { DEFAULTS, PARAM_KEYS, IDENTITY_CURVE, isIdentityCurve, type Curve, type DevelopParams } from '../doc/params';
import * as storage from '../io/storage';
import type { Renderer } from '../engine/renderer';
import { Slider } from './Slider';
import { logError } from '../util/log';

type Tab = 'recommended' | PresetGroup;
const TABS: Tab[] = ['recommended', 'travel', 'film', 'portrait', 'city', 'nature', 'mono', 'user'];
export interface LookState { params: DevelopParams; curve?: Curve; }

interface Props {
  renderer: Renderer | null;
  current: LookState;
  lut?: { name: string; amount: number };
  onApply: (look: LookState, label: string, gestureKey?: string) => void;
  onEnd: () => void;
  onImportLut: (file: File) => void;
  onLutAmount: (v: number) => void;
  onRemoveLut: () => void;
  toast: (msg: string) => void;
}

export const presetName = (p: Preset, lang: 'hu' | 'en') => (typeof p.name === 'string' ? p.name : p.name[lang]);

function blendCurve(base: Curve | undefined, target: Curve | undefined, a: number): Curve | undefined {
  const b = base ?? IDENTITY_CURVE, tg = target ?? IDENTITY_CURVE;
  if (isIdentityCurve(b)) {
    const lerp = (pts: [number, number][]) => pts.map(([x, y]) => [x, x + (y - x) * a] as [number, number]);
    return { rgb: lerp(tg.rgb), r: lerp(tg.r), g: lerp(tg.g), b: lerp(tg.b) };
  }
  return a >= 0.5 ? tg : b;
}

export function applyPreset(base: LookState, p: Preset, amount: number): LookState {
  const target: DevelopParams = { ...DEFAULTS, ...p.params } as DevelopParams;
  const params = { ...base.params };
  for (const k of PARAM_KEYS) params[k] = k === 'bw' ? (amount >= 0.5 ? target.bw : base.params.bw) : base.params[k] + (target[k] - base.params[k]) * amount;
  return { params, curve: blendCurve(base.curve, p.curve, amount) };
}

export function PresetsPanel({ renderer, current, lut, onApply, onEnd, onImportLut, onLutAmount, onRemoveLut, toast }: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('recommended');
  const [user, setUser] = useState<Preset[]>([]);
  const [recs, setRecs] = useState<Preset[] | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [amount, setAmount] = useState(100);
  const base = useRef<LookState>(current); // the look before any preset was tapped in this session
  const xmpInput = useRef<HTMLInputElement>(null);
  const lutInput = useRef<HTMLInputElement>(null);
  const queue = useRef<string[]>([]);
  const busy = useRef(false);

  const all = useMemo(() => [...BUILTIN, ...user], [user]);
  const list = tab === 'recommended' ? recs ?? [] : all.filter((p) => p.group === tab);

  useEffect(() => { void storage.readUserPresets<Preset>().then(setUser); }, []);
  useEffect(() => {
    if (!renderer) return;
    renderer.stats().then((s) => setRecs(recommend(BUILTIN, s))).catch((err) => { logError('stats', err); setRecs(BUILTIN.slice(0, 5)); });
  }, [renderer]);
  useEffect(() => () => { Object.values(thumbs).forEach((u) => URL.revokeObjectURL(u)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Render thumbnails for whatever is on screen, one at a time.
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
          const look = applyPreset({ params: { ...DEFAULTS }, curve: undefined }, p, 1);
          const blob = await renderer.thumb(160, look);
          setThumbs((m) => ({ ...m, [id]: URL.createObjectURL(blob) }));
        } catch (err) { logError('preset-thumb', err); }
      }
      busy.current = false;
    };
    void pump();
  }, [renderer, tab, recs, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (p: Preset) => {
    setSelected(p.id);
    onApply(applyPreset(base.current, p, amount / 100), `preset.${p.id}`);
  };
  const changeAmount = (v: number) => {
    setAmount(v);
    const p = all.find((x) => x.id === selected);
    if (p) onApply(applyPreset(base.current, p, v / 100), `preset.${p.id}`, 'preset.amount');
  };

  const saveCurrent = async () => {
    const name = window.prompt(t('presets.namePrompt'))?.trim();
    if (!name) return;
    const params: Partial<DevelopParams> = {};
    for (const k of PARAM_KEYS) if (Math.abs(current.params[k] - DEFAULTS[k]) > 1e-6) params[k] = current.params[k];
    const p: Preset = { id: 'user-' + Date.now().toString(36), name, group: 'user', tags: ['any'], params, curve: isIdentityCurve(current.curve) ? undefined : current.curve };
    const next = [...user, p];
    setUser(next); await storage.saveUserPresets(next);
    setTab('user'); toast(t('presets.saved', { name }));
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
      setTab('user'); toast(t('presets.imported', { n: added.length }));
    }
    if (xmpInput.current) xmpInput.current.value = '';
  };

  const removeUser = async (id: string) => {
    const next = user.filter((p) => p.id !== id);
    setUser(next); await storage.saveUserPresets(next);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="sub-tabs" role="tablist">
        {TABS.map((k) => <button key={k} role="tab" className="sub-tab" aria-selected={tab === k} onClick={() => setTab(k)}>{t(`presets.group.${k}` as MessageKey)}</button>)}
      </div>
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2, minHeight: 104, scrollbarWidth: 'none' }}>
        {tab === 'recommended' && !recs && <p className="muted" style={{ margin: 'auto' }}>{t('presets.analyzing')}</p>}
        {tab === 'user' && user.length === 0 && <p className="muted" style={{ margin: 'auto', fontSize: 13, textAlign: 'center' }}>{t('presets.userEmpty')}</p>}
        {list.map((p, i) => (
          <div key={p.id} style={{ flex: '0 0 76px', position: 'relative' }}>
            <button onClick={() => pick(p)} aria-pressed={selected === p.id} style={{ width: 76, padding: 0, border: 0, background: 'none', color: 'var(--bone)', display: 'flex', flexDirection: 'column', gap: 4, textAlign: 'left' }}>
              <span style={{ width: 76, height: 76, borderRadius: 'var(--radius-md)', background: 'var(--surface-2)', overflow: 'hidden', display: 'block', boxShadow: selected === p.id ? '0 0 0 2px var(--volt)' : undefined }}>
                {thumbs[p.id] && <img src={thumbs[p.id]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
              </span>
              <span style={{ fontSize: 11, fontWeight: 600, lineHeight: '14px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{presetName(p, t.lang)}</span>
              {tab === 'recommended' && i === 0 && <span className="chip" style={{ position: 'absolute', left: 4, top: 4, background: 'var(--ultraviolet)', color: '#fff', padding: '2px 5px', fontSize: 10 }}>AI</span>}
            </button>
            {p.group === 'user' && tab === 'user' && (
              <button aria-label={t('common.delete')} onClick={() => void removeUser(p.id)} style={{ position: 'absolute', right: 2, top: 2, width: 22, height: 22, border: 0, borderRadius: 'var(--radius-sm)', background: 'rgba(16,17,20,.85)', color: 'var(--flare-text)', fontSize: 14, lineHeight: '22px', padding: 0 }}>×</button>
            )}
          </div>
        ))}
      </div>
      {selected && <Slider id="preset-amt" label={t('presets.amount')} value={amount} min={0} max={100} defaultValue={100} onChange={changeAmount} onEnd={onEnd} />}
      {lut && (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}><Slider id="lut-amt" label={`LUT · ${lut.name}`} value={Math.round(lut.amount * 100)} min={0} max={100} defaultValue={100} onChange={(v) => onLutAmount(v / 100)} onEnd={onEnd} /></div>
          <button className="btn btn-danger" style={{ minHeight: 36, padding: '0 10px', marginBottom: 2 }} onClick={onRemoveLut}>{t('presets.removeLut')}</button>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        <button className="btn btn-secondary" style={{ minHeight: 40, fontSize: 12, padding: '0 6px' }} onClick={() => void saveCurrent()}>{t('presets.saveCurrent')}</button>
        <button className="btn btn-secondary" style={{ minHeight: 40, fontSize: 12, padding: '0 6px' }} onClick={() => xmpInput.current?.click()}>{t('presets.importXmp')}</button>
        <button className="btn btn-secondary" style={{ minHeight: 40, fontSize: 12, padding: '0 6px' }} onClick={() => lutInput.current?.click()}>{t('presets.importLut')}</button>
      </div>
      <input ref={xmpInput} type="file" accept=".xmp,application/rdf+xml,text/xml" multiple hidden onChange={(e) => void importXmp(e.target.files)} />
      <input ref={lutInput} type="file" accept=".cube" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportLut(f); e.target.value = ''; }} />
    </div>
  );
}
