// Inspector panels of the video editor: edit (speed, reverse, freeze …), motion (transform, crop, keyframes), colour
// (looks, Lumetri-like correction, wheels, curve, LUT), audio (volume, fades, EQ, noise reduction, ducking, music,
// voice-over), text and captions, effects, transitions, AI tools and the media bin.
import { useRef, useState } from 'react';
import type { Asset } from '../../doc/model';
import { evalProp, setPropAt, toggleAnim } from '../../motion/anim';
import { effect } from '../../motion/build';
import type { EffectKind, Prop, TextAnim } from '../../motion/types';
import { Slider } from '../Slider';
import { closeGapAt, detachAudio, duplicateClip, end, freezeFrame, removeClip, setSpeed, splitAll, splitClip, onTrack, span } from '../../video/edit';
import { LOOKS, LUTS, parseCube, curveTable } from '../../video/grade';
import { GRADE0, TRANSITION_KINDS, type Grade, type TransKind, type VClip, type VSeq } from '../../video/types';
import type { VStrings } from './vstrings';
import { IconKeyframe, IconTrash, IconPlus, IconScissors } from '../icons';

export interface Ctx {
  S: VStrings; lang: 'hu' | 'en'; seq: VSeq; clip: VClip | null; t: number; assets: Asset[]; projectId: string;
  upd: (patch: Partial<VClip>, label: string, key?: string) => void;
  setSeq: (s: VSeq, label: string, key?: string) => void; end: () => void;
  onSliding: (on: boolean) => void; toast: (s: string) => void;
  run: (what: string, fn: () => Promise<void>) => void;   // long task with a busy note
  storeFile: (f: File) => Promise<Asset>;
  insertAsset: (a: Asset, mode: 'insert' | 'overwrite') => void;
  pickColor: (cb: (hex: string) => void) => void;
  ai: { scenes: () => void; silence: () => void; stabilize: (s: number) => void; reframe: () => void; captions: () => void; denoise: () => void; autoEdit: () => void; cutout: () => void };
  openMulticam: () => void; openMotion: () => void;
  record: () => void; recording: boolean; importSrt: () => void; exportSrt: () => void;
}
const lt = (c: VClip, t: number) => Math.max(0, Math.min(c.dur, t - c.start));
const fmt = (v: number, d = 0) => (Math.round(v * 10 ** d) / 10 ** d).toString();

/** A keyframable property row: slider + diamond (add / remove key at the playhead) + previous / next key. */
function KeyRow({ x, k, label, min, max, def, step = 1, digits = 0 }: { x: Ctx; k: string; label: string; min: number; max: number; def: number; step?: number; digits?: number }) {
  const c = x.clip!, at = lt(c, x.t), p = c.props[k], v = evalProp(p, at, def), keys = p?.k ?? [], onKey = keys.some((q) => Math.abs(q.t - at) < 1 / 60);
  const set = (nv: number) => x.upd({ props: { ...c.props, [k]: setPropAt(p, at, nv, def) } }, 'prop', `p.${c.id}.${k}`);
  return (
    <div className="vp-key">
      <div style={{ flex: 1, minWidth: 0 }}>
        <Slider id={`vp-${k}`} label={label} value={Math.round(v / step) * step} min={min} max={max} step={step} digits={digits} defaultValue={def} onChange={set} onEnd={x.end} onActive={x.onSliding} />
      </div>
      <button className={'vp-dia' + (keys.length ? ' anim' : '') + (onKey ? ' on' : '')} aria-label={x.S.key} aria-pressed={onKey}
        onClick={() => { const np = !keys.length ? toggleAnim(p, at, def) : onKey ? { ...p!, k: keys.filter((q) => Math.abs(q.t - at) >= 1 / 60) } : setPropAt(p, at, v, def); const fixed = np.k && !np.k.length ? { v } : np; x.upd({ props: { ...c.props, [k]: fixed } }, 'key'); x.end(); }}><IconKeyframe width={16} height={16} /></button>
    </div>
  );
}
function Plain({ x, id, label, value, min, max, def = 0, step = 1, digits = 0, on }: { x: Ctx; id: string; label: string; value: number; min: number; max: number; def?: number; step?: number; digits?: number; on: (v: number) => void }) {
  return <Slider id={id} label={label} value={value} min={min} max={max} step={step} digits={digits} defaultValue={def} onChange={on} onEnd={x.end} onActive={x.onSliding} />;
}
const Chips = ({ children }: { children: React.ReactNode }) => <div className="vp-chips">{children}</div>;
const Chip = ({ on, onClick, children, ai, label }: { on?: boolean; onClick: () => void; children: React.ReactNode; ai?: boolean; label?: string }) => <button className={'vp-chip' + (ai ? ' ai' : '')} aria-pressed={on} aria-label={label} onClick={onClick}>{children}</button>;
const H = ({ children }: { children: React.ReactNode }) => <h3 className="vp-h">{children}</h3>;

// ---------------- edit ----------------
export function EditPanel({ x }: { x: Ctx }) {
  const { S, clip: c, seq, t } = x; if (!c) return <p className="vp-empty">{S.noClip}</p>;
  const media = c.kind === 'video' || c.kind === 'audio';
  const ramp = (kind: string) => {
    const d = c.dur, base = c.speed || 1, sp = span(c);
    const r: [number, number][] | undefined = kind === 'none' ? undefined : kind === 'slowMid' ? [[0, base], [d * 0.35, 0.3], [d * 0.65, 0.3], [d, base]] : kind === 'speedUp' ? [[0, 0.6], [d, 2.2]] : kind === 'slowDown' ? [[0, 2.2], [d, 0.6]] : [[0, 1.6], [d * 0.4, 1.6], [d * 0.45, 0.2], [d * 0.75, 0.2], [d * 0.8, 1.6], [d, 1.6]];
    const nc = { ...c, ramp: r }, used = r ? span(nc) : sp, room = (c.srcDur ?? 1e9) - c.src;
    if (r && used > room) { const k = room / used; nc.ramp = r.map(([tt, v]) => [tt, v * k]); }
    x.upd({ ramp: nc.ramp }, 'ramp'); x.end();
  };
  return (
    <div>
      <Chips>
        <Chip onClick={() => { x.setSeq(splitClip(seq, c.id, t), 'split'); x.end(); }}><IconScissors width={15} height={15} /> {S.split}</Chip>
        <Chip onClick={() => { x.setSeq(splitAll(seq, t), 'split'); x.end(); }}>{S.splitAll}</Chip>
        <Chip onClick={() => { x.setSeq(duplicateClip(seq, c.id), 'dup'); x.end(); }}>{S.dup}</Chip>
        <Chip onClick={() => { x.setSeq(removeClip(seq, c.id, true), 'rdel'); x.end(); }}>{S.rippleDel}</Chip>
        <Chip onClick={() => { x.setSeq(removeClip(seq, c.id), 'del'); x.end(); }}><IconTrash width={15} height={15} /> {S.del}</Chip>
        <Chip onClick={() => { x.setSeq(closeGapAt(seq, c.track, t), 'gap'); x.end(); }}>{S.closeGap}</Chip>
      </Chips>
      {media && <>
        <H>{S.speed}</H>
        <Chips>{[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map((v) => <Chip key={v} on={!c.ramp && c.speed === v} onClick={() => { x.setSeq(setSpeed(seq, c.id, v), 'speed'); x.end(); }}>{v}×</Chip>)}</Chips>
        <Plain x={x} id="vp-speed" label={S.speed} value={Math.round((c.speed || 1) * 100)} min={10} max={800} def={100} on={(v) => x.setSeq(setSpeed(seq, c.id, v / 100), 'speed', `sp.${c.id}`)} />
        <H>{S.ramp}</H>
        <Chips>{Object.keys(S.ramps).map((k) => <Chip key={k} on={k === 'none' ? !c.ramp : false} onClick={() => ramp(k)}>{S.ramps[k]}</Chip>)}</Chips>
        <Chips>
          <Chip on={c.keepPitch !== false} onClick={() => { x.upd({ keepPitch: c.keepPitch === false }, 'pitch'); x.end(); }}>{S.keepPitch}</Chip>
          {c.kind === 'video' && <Chip on={!!c.reverse} onClick={() => { x.upd({ reverse: !c.reverse }, 'reverse'); x.end(); }}>{S.reverse}</Chip>}
          {c.kind === 'video' && <Chip onClick={() => { x.setSeq(freezeFrame(seq, c.id, t), 'freeze'); x.end(); }}>{S.freeze}</Chip>}
          {c.kind === 'video' && !c.muted && <Chip onClick={() => { x.setSeq(detachAudio(seq, c.id), 'detach'); x.end(); }}>{S.detach}</Chip>}
        </Chips>
      </>}
      {(c.kind === 'video' || c.kind === 'image') && <><H>{S.fit}</H><Chips><Chip on={c.fit === 'cover'} onClick={() => { x.upd({ fit: 'cover' }, 'fit'); x.end(); }}>{S.cover}</Chip><Chip on={c.fit === 'contain'} onClick={() => { x.upd({ fit: 'contain' }, 'fit'); x.end(); }}>{S.contain}</Chip></Chips></>}
      {c.kind === 'solid' && <><H>{S.color}</H><input type="color" className="vp-color" value={c.color ?? '#000000'} onChange={(e) => x.upd({ color: e.target.value }, 'color', `col.${c.id}`)} onBlur={x.end} /></>}
      <H>{S.clipName}</H>
      <input className="vp-input" value={c.name} maxLength={60} onChange={(e) => x.upd({ name: e.target.value }, 'name', `n.${c.id}`)} onBlur={x.end} />
      <div className="vp-labels">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <button key={i} aria-label={`${i + 1}`} aria-pressed={c.label === i} style={{ background: ['#27445a', '#5a2742', '#5a4327', '#2c5a37', '#3a2f6b', '#5a2727', '#275a58', '#4f5a27'][i] }} onClick={() => { x.upd({ label: c.label === i ? undefined : i }, 'label'); x.end(); }} />)}</div>
    </div>
  );
}

// ---------------- motion ----------------
export function MotionPanel({ x }: { x: Ctx }) {
  const { S, clip: c } = x; if (!c) return <p className="vp-empty">{S.noClip}</p>;
  if (c.kind === 'audio') return <p className="vp-empty">{S.noClip}</p>;
  const W = x.seq.width, Hh = x.seq.height;
  return (
    <div>
      <KeyRow x={x} k="x" label={S.props.x} min={-W} max={W} def={0} />
      <KeyRow x={x} k="y" label={S.props.y} min={-Hh} max={Hh} def={0} />
      <KeyRow x={x} k="scale" label={S.props.scale} min={5} max={400} def={100} />
      <KeyRow x={x} k="rotation" label={S.props.rotation} min={-180} max={180} def={0} />
      <KeyRow x={x} k="opacity" label={S.props.opacity} min={0} max={100} def={100} />
      {(c.kind === 'video' || c.kind === 'image') && <>
        <H>{S.pip}</H>
        <Chips>{([['tl', -1, -1], ['tr', 1, -1], ['bl', -1, 1], ['br', 1, 1]] as const).map(([n, sx, sy]) => <Chip key={n} onClick={() => { const s = 34, w = W * s / 100, h = Hh * s / 100; x.upd({ props: { ...c.props, scale: { v: s }, x: { v: sx * (W / 2 - w / 2 - W * 0.04) }, y: { v: sy * (Hh / 2 - h / 2 - Hh * 0.04) } }, fit: 'cover' }, 'pip'); x.end(); }}>{S.pipPos[n]}</Chip>)}
          <Chip onClick={() => { x.upd({ props: { ...c.props, scale: { v: 100 }, x: { v: -W / 4 }, cropL: { v: 25 }, cropR: { v: 25 } } }, 'split'); x.end(); }}>{S.splitL}</Chip>
          <Chip onClick={() => { x.upd({ props: { ...c.props, scale: { v: 100 }, x: { v: W / 4 }, cropL: { v: 25 }, cropR: { v: 25 } } }, 'split'); x.end(); }}>{S.splitR}</Chip>
          <Chip onClick={() => { const { x: _a, y: _b, scale: _c, cropL: _d, cropR: _e, cropT: _f, cropB: _g, rotation: _h, ...rest } = c.props; void _a; void _b; void _c; void _d; void _e; void _f; void _g; void _h; x.upd({ props: rest }, 'reset'); x.end(); }}>{S.resetGrade}</Chip>
        </Chips>
        <H>{S.crop}</H>
        {(['cropL', 'cropR', 'cropT', 'cropB'] as const).map((k) => <KeyRow key={k} x={x} k={k} label={S.props[k]} min={0} max={95} def={0} />)}
        <Chips>
          <Chip on={!!c.flipH} onClick={() => { x.upd({ flipH: !c.flipH }, 'flip'); x.end(); }}>{S.flipH}</Chip>
          <Chip on={!!c.flipV} onClick={() => { x.upd({ flipV: !c.flipV }, 'flip'); x.end(); }}>{S.flipV}</Chip>
          <Chip ai onClick={x.ai.reframe}>{S.reframe}</Chip>
        </Chips>
      </>}
      <H>{S.blend}</H>
      <Chips>{(['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'add', 'difference', 'color'] as const).map((b) => <Chip key={b} on={(c.blend ?? 'normal') === b} onClick={() => { x.upd({ blend: b as any }, 'blend'); x.end(); }}>{b}</Chip>)}</Chips>
    </div>
  );
}

// ---------------- colour ----------------
function CurveEdit({ pts, onChange, onEnd }: { pts: [number, number][]; onChange: (p: [number, number][]) => void; onEnd: () => void }) {
  const ref = useRef<HTMLDivElement>(null), drag = useRef<number | null>(null), last = useRef(0);
  const size = 220, tab = curveTable(pts);
  const toPt = (e: React.PointerEvent): [number, number] => { const b = ref.current!.getBoundingClientRect(); return [Math.max(0, Math.min(255, ((e.clientX - b.left) / b.width) * 255)), Math.max(0, Math.min(255, 255 - ((e.clientY - b.top) / b.height) * 255))]; };
  const path = tab ? [...tab].map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / 255) * size},${size - (v / 255) * size}`).join(' ') : `M0,${size} L${size},0`;
  return (
    <div ref={ref} className="vp-curve" style={{ width: size, height: size }} onPointerDown={(e) => {
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      const q = toPt(e); let i = pts.findIndex((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 18);
      if (i >= 0 && performance.now() - last.current < 300 && i > 0 && i < pts.length - 1) { onChange(pts.filter((_, j) => j !== i)); onEnd(); return; }
      last.current = performance.now();
      if (i < 0) { const np = [...pts, q].sort((a, b) => a[0] - b[0]) as [number, number][]; i = np.indexOf(q); onChange(np); }
      drag.current = i;
    }} onPointerMove={(e) => { if (drag.current == null) return; const q = toPt(e), i = drag.current; const np = pts.map((p, j) => (j === i ? [i === 0 ? 0 : i === pts.length - 1 ? 255 : Math.max(pts[i - 1][0] + 4, Math.min(pts[i + 1][0] - 4, q[0])), q[1]] : p)) as [number, number][]; onChange(np); }}
      onPointerUp={() => { drag.current = null; onEnd(); }}>
      <svg width={size} height={size} aria-hidden="true"><path d={`M${size / 4},0V${size}M${size / 2},0V${size}M${(3 * size) / 4},0V${size}M0,${size / 4}H${size}M0,${size / 2}H${size}M0,${(3 * size) / 4}H${size}`} stroke="#2a2d33" /><path d={path} stroke="#f4f1ea" strokeWidth="2" fill="none" />{pts.map((p, i) => <rect key={i} x={(p[0] / 255) * size - 5} y={size - (p[1] / 255) * size - 5} width="10" height="10" rx="2" fill="#d4ff3a" />)}</svg>
    </div>
  );
}
let gradeClipboard: Grade | null = null;
export function ColorPanel({ x }: { x: Ctx }) {
  const { S, clip: c, lang } = x; const file = useRef<HTMLInputElement>(null);
  const [sec, setSec] = useState<'looks' | 'basic' | 'wheels' | 'curve' | 'creative'>('looks');
  if (!c || c.kind === 'audio' || c.kind === 'text') return <p className="vp-empty">{S.noClip}<br /><span className="muted">{S.gradeNote}</span></p>;
  const g: Grade = { ...GRADE0, ...(c.grade ?? {}) };
  const setG = (patch: Partial<Grade>, key?: string) => x.upd({ grade: { ...g, ...patch } }, 'grade', key);
  const sl = (k: keyof Grade, min = -100, max = 100) => <Plain key={k} x={x} id={`g-${k}`} label={S.g[k as string] ?? String(k)} value={(g[k] as number) ?? 0} min={min} max={max} on={(v) => setG({ [k]: v } as Partial<Grade>, `g.${c.id}.${k}`)} />;
  const wh = (g as any).wheels ?? { sh: [200, 0], mid: [0, 0], hi: [40, 0] };
  const hueTrack = 'linear-gradient(90deg, #FF3B3B, #FFD23D 17%, #3BFF5A 33%, #3BFFF5 50%, #3B5AFF 67%, #E03BFF 83%, #FF3B3B)';
  return (
    <div>
      <div className="vp-seg">{(['looks', 'basic', 'wheels', 'curve', 'creative'] as const).map((k) => <button key={k} aria-pressed={sec === k} onClick={() => setSec(k)}>{k === 'looks' ? S.looks : k === 'basic' ? S.basic : k === 'wheels' ? S.wheels : k === 'curve' ? S.curve : S.creative}</button>)}</div>
      {sec === 'looks' && <div className="vp-looks">{LOOKS.map((l) => <button key={l.id} className="vp-look" onClick={() => { x.upd({ grade: { ...GRADE0, ...(l.g as any), lut: g.lut, lutAmt: g.lutAmt } }, 'look'); x.end(); }}>{l[lang]}</button>)}</div>}
      {sec === 'basic' && <>{sl('exposure')}{sl('contrast')}{sl('highlights')}{sl('shadows')}{sl('whites')}{sl('blacks')}{sl('temp')}{sl('tint')}{sl('vibrance')}{sl('sat')}</>}
      {sec === 'wheels' && (['sh', 'mid', 'hi'] as const).map((w) => (
        <div key={w} className="vp-wheel"><b>{S[w]}</b>
          <Slider id={`w-${w}-h`} label={S.hue} value={wh[w][0]} min={0} max={360} defaultValue={wh[w][0]} trackCss={hueTrack} onChange={(v) => setG({ wheels: { ...wh, [w]: [v, wh[w][1]] } } as any, `w.${c.id}.${w}h`)} onEnd={x.end} onActive={x.onSliding} />
          <Slider id={`w-${w}-a`} label={S.amount} value={wh[w][1]} min={0} max={100} defaultValue={0} onChange={(v) => setG({ wheels: { ...wh, [w]: [wh[w][0], v] } } as any, `w.${c.id}.${w}a`)} onEnd={x.end} onActive={x.onSliding} />
        </div>))}
      {sec === 'curve' && <><CurveEdit pts={g.curve ?? [[0, 0], [255, 255]]} onChange={(p) => setG({ curve: p }, `cv.${c.id}`)} onEnd={x.end} /><Chips><Chip onClick={() => { setG({ curve: null }); x.end(); }}>{S.resetCurve}</Chip></Chips></>}
      {sec === 'creative' && <>
        {sl('fade', 0, 100)}{sl('vignette')}{sl('grain', 0, 100)}{sl('sharpen', 0, 100)}
        <H>{S.lut}</H>
        <Chips>
          <Chip onClick={() => file.current?.click()}>{S.lutImport}</Chip>
          {g.lut && <Chip onClick={() => { setG({ lut: null }); x.end(); }}>{S.lutRemove}</Chip>}
        </Chips>
        {g.lut && <Plain x={x} id="g-lutAmt" label={S.lutAmt} value={g.lutAmt ?? 100} min={0} max={100} def={100} on={(v) => setG({ lutAmt: v }, `lut.${c.id}`)} />}
        <input ref={file} type="file" accept=".cube" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ''; if (!f || f.size > 30 * 1024 * 1024) return;
          try { const lut = parseCube(await f.text()); const a = await x.storeFile(new File([f], f.name, { type: 'text/plain' })); LUTS.set(a.id, lut); setG({ lut: a.id, lutAmt: 100 }); x.end(); } catch { x.toast('LUT?'); }
        }} />
      </>}
      <Chips>
        <Chip onClick={() => { gradeClipboard = g; x.toast(S.copyGrade + ' ✓'); }}>{S.copyGrade}</Chip>
        {gradeClipboard && <Chip onClick={() => { x.upd({ grade: { ...gradeClipboard! } }, 'paste'); x.end(); }}>{S.pasteGrade}</Chip>}
        <Chip onClick={() => { x.setSeq({ ...x.seq, clips: x.seq.clips.map((q) => (q.kind === 'video' || q.kind === 'image' ? { ...q, grade: { ...g } } : q)) }, 'gradeAll'); x.end(); }}>{S.gradeAll}</Chip>
        <Chip onClick={() => { x.upd({ grade: undefined }, 'reset'); x.end(); }}>{S.resetGrade}</Chip>
      </Chips>
    </div>
  );
}

// ---------------- audio ----------------
export function AudioPanel({ x }: { x: Ctx }) {
  const { S, clip: c, seq } = x;
  const tr = c ? seq.tracks.find((q) => q.id === c.track) : null;
  const sound = c && (c.kind === 'audio' || c.kind === 'video');
  const fx = { low: 0, mid: 0, high: 0, denoise: 0, voice: false, gain: 0, ...(c?.audio ?? {}) };
  const setFx = (p: Partial<typeof fx>, key?: string) => x.upd({ audio: { ...fx, ...p } }, 'audio', key);
  return (
    <div>
      {sound && c && <>
        {c.kind === 'video' && c.muted && <Chips><Chip on onClick={() => { x.upd({ muted: false }, 'unmute'); x.end(); }}>×♪ → ♪</Chip></Chips>}
        <KeyRow x={x} k="volume" label={S.vol} min={0} max={200} def={100} />
        <Plain x={x} id="a-gain" label={S.gain} value={fx.gain ?? 0} min={-12} max={12} on={(v) => setFx({ gain: v }, `ag.${c.id}`)} />
        <Plain x={x} id="a-fi" label={S.fadeIn} value={c.fadeIn ?? 0} min={0} max={Math.min(10, c.dur / 2)} step={0.1} digits={1} on={(v) => x.upd({ fadeIn: v }, 'fade', `fi.${c.id}`)} />
        <Plain x={x} id="a-fo" label={S.fadeOut} value={c.fadeOut ?? 0} min={0} max={Math.min(10, c.dur / 2)} step={0.1} digits={1} on={(v) => x.upd({ fadeOut: v }, 'fade', `fo.${c.id}`)} />
        <H>{S.role}</H>
        <Chips>{(['voice', 'music', 'sfx'] as const).map((r) => <Chip key={r} on={(c.role ?? (c.kind === 'video' ? 'voice' : 'music')) === r} onClick={() => { x.upd({ role: r }, 'role'); x.end(); }}>{S.roles[r]}</Chip>)}</Chips>
        <H>{S.eq}</H>
        <Plain x={x} id="a-low" label={S.low} value={fx.low} min={-12} max={12} on={(v) => setFx({ low: v }, `al.${c.id}`)} />
        <Plain x={x} id="a-mid" label={S.midF} value={fx.mid} min={-12} max={12} on={(v) => setFx({ mid: v }, `am.${c.id}`)} />
        <Plain x={x} id="a-high" label={S.high} value={fx.high} min={-12} max={12} on={(v) => setFx({ high: v }, `ah.${c.id}`)} />
        <Chips>
          <Chip on={fx.voice} onClick={() => { setFx({ voice: !fx.voice }); x.end(); }}>{S.voice}</Chip>
          {!c.clean ? <Chip ai onClick={x.ai.denoise}>{S.denoiseRun}</Chip> : <Chip on onClick={() => { x.upd({ clean: undefined }, 'clean'); x.end(); }}>{S.denoiseOff}</Chip>}
        </Chips>
        {tr && <Plain x={x} id="a-trk" label={`${S.trackVol} (${tr.name})`} value={tr.volume ?? 100} min={0} max={200} def={100} on={(v) => x.setSeq({ ...seq, tracks: seq.tracks.map((q) => (q.id === tr.id ? { ...q, volume: v } : q)) }, 'tvol', `tv.${tr.id}`)} />}
      </>}
      <H>{S.master}</H>
      <Plain x={x} id="a-master" label={S.master} value={seq.master ?? 100} min={0} max={150} def={100} on={(v) => x.setSeq({ ...seq, master: v }, 'master', 'master')} />
      <Chips><Chip on={!!seq.duck?.on} onClick={() => { x.setSeq({ ...seq, duck: { on: !seq.duck?.on, amount: seq.duck?.amount ?? 65 } }, 'duck'); x.end(); }}>{S.duck}</Chip></Chips>
      {seq.duck?.on && <Plain x={x} id="a-duck" label={S.duckAmt} value={seq.duck.amount} min={10} max={95} def={65} on={(v) => x.setSeq({ ...seq, duck: { on: true, amount: v } }, 'duck', 'duck')} />}
      <H>{S.music}</H>
      <Chips>
        <Chip on={!seq.music} onClick={() => { x.setSeq({ ...seq, music: null }, 'music'); x.end(); }}>{S.musicNone}</Chip>
        {Object.keys(S.styles).map((k) => <Chip key={k} on={seq.music?.style === k} onClick={() => { x.setSeq({ ...seq, music: { style: k, bpm: seq.music?.bpm ?? ({ pop: 118, house: 124, chill: 88, trap: 140, cinematic: 78 } as Record<string, number>)[k], volume: seq.music?.volume ?? 60 } }, 'music'); x.end(); }}>{S.styles[k]}</Chip>)}
      </Chips>
      {seq.music && <>
        <Plain x={x} id="m-bpm" label={S.bpm} value={seq.music.bpm} min={60} max={180} def={110} on={(v) => x.setSeq({ ...seq, music: { ...seq.music!, bpm: v } }, 'bpm', 'bpm')} />
        <Plain x={x} id="m-vol" label={S.vol} value={seq.music.volume} min={0} max={100} def={60} on={(v) => x.setSeq({ ...seq, music: { ...seq.music!, volume: v } }, 'mvol', 'mvol')} />
      </>}
      <Chips><Chip on={x.recording} onClick={x.record}>{x.recording ? S.recording : '● ' + S.record}</Chip></Chips>
    </div>
  );
}

// ---------------- text ----------------
const FONTS = [['Inter', 'Inter, sans-serif'], ['Unbounded', 'Unbounded, Inter, sans-serif'], ['Mono', 'JetBrains Mono, monospace'], ['Serif', 'Georgia, "Times New Roman", serif'], ['Impact', 'Impact, "Arial Black", sans-serif'], ['Kézírás', '"Segoe Script", "Comic Sans MS", cursive']];
export function TextPanel({ x, add }: { x: Ctx; add: (kind: 'text' | 'title' | 'lower') => void }) {
  const { S, clip: c } = x;
  const tx = c?.text;
  const setT = (p: Partial<NonNullable<VClip['text']>>, key?: string) => c && tx && x.upd({ text: { ...tx, ...p }, name: (p.text ?? tx.text).split('\n')[0].slice(0, 30) || c.name }, 'text', key);
  const caps = x.seq.clips.filter((q) => q.caption);
  return (
    <div>
      <Chips>
        <Chip onClick={() => add('text')}><IconPlus width={14} height={14} /> {S.addText}</Chip>
        <Chip onClick={() => add('title')}><IconPlus width={14} height={14} /> {S.addTitle}</Chip>
        <Chip onClick={() => add('lower')}><IconPlus width={14} height={14} /> {S.lowerThird}</Chip>
      </Chips>
      <H>{S.captions}</H>
      <Chips>
        <Chip ai onClick={x.ai.captions}>{S.autoCaptions}</Chip>
        <Chip onClick={x.importSrt}>{S.importSrt}</Chip>
        {caps.length > 0 && <Chip onClick={x.exportSrt}>{S.exportSrt}</Chip>}
      </Chips>
      {caps.length > 0 && <>
        <H>{S.captionStyle}</H>
        <Plain x={x} id="cap-size" label={S.props.size} value={caps[0].props.size?.v ?? 60} min={20} max={200} def={60} on={(v) => x.setSeq({ ...x.seq, clips: x.seq.clips.map((q) => (q.caption ? { ...q, props: { ...q.props, size: { v } } } : q)) }, 'capsize', 'capsize')} />
        <Plain x={x} id="cap-y" label={S.props.y} value={caps[0].props.y?.v ?? x.seq.height * 0.36} min={-x.seq.height / 2} max={x.seq.height / 2} def={x.seq.height * 0.36} on={(v) => x.setSeq({ ...x.seq, clips: x.seq.clips.map((q) => (q.caption ? { ...q, props: { ...q.props, y: { v } } } : q)) }, 'capy', 'capy')} />
        <Chips>{[['#ffffff', 'rgba(0,0,0,.55)'], ['#ffe14d', 'rgba(0,0,0,0)'], ['#0b0b0f', 'rgba(255,255,255,.9)'], ['#d4ff3a', 'rgba(11,11,15,.8)']].map(([col, box]) => <button key={col + box} className="vp-capstyle" style={{ color: col, background: box === 'rgba(0,0,0,0)' ? '#3a3e46' : box }} onClick={() => { x.setSeq({ ...x.seq, clips: x.seq.clips.map((q) => (q.caption && q.text ? { ...q, text: { ...q.text, color: col, box: box !== 'rgba(0,0,0,0)', boxColor: box, stroke: box === 'rgba(0,0,0,0)' ? '#000000' : undefined, strokeW: box === 'rgba(0,0,0,0)' ? 4 : 0 } } : q)) }, 'capstyle'); x.end(); }}>Aa</button>)}</Chips>
      </>}
      {c && tx && <>
        <H>{S.textContent}</H>
        <textarea className="vp-input" rows={3} value={tx.text} maxLength={500} onChange={(e) => setT({ text: e.target.value }, `tx.${c.id}`)} onBlur={x.end} />
        <KeyRow x={x} k="size" label={S.props.size} min={10} max={400} def={90} />
        <H>{S.font}</H>
        <Chips>{FONTS.map(([n, f]) => <Chip key={n} on={tx.font === f} onClick={() => { setT({ font: f }); x.end(); }}><span style={{ fontFamily: f }}>{n}</span></Chip>)}</Chips>
        <Chips>
          {[300, 500, 800, 900].map((w) => <Chip key={w} on={tx.weight === w} onClick={() => { setT({ weight: w }); x.end(); }}><span style={{ fontWeight: w }}>{w}</span></Chip>)}
          <Chip on={tx.italic} onClick={() => { setT({ italic: !tx.italic }); x.end(); }}><i>I</i></Chip>
          {(['left', 'center', 'right'] as const).map((a) => <Chip key={a} on={tx.align === a} onClick={() => { setT({ align: a }); x.end(); }}>{a === 'left' ? '⇤' : a === 'center' ? '↔' : '⇥'}</Chip>)}
        </Chips>
        <div className="vp-row"><label>{S.color}</label><input type="color" className="vp-color" value={tx.color} onChange={(e) => setT({ color: e.target.value }, `tc.${c.id}`)} onBlur={x.end} />
          <label>{S.stroke}</label><input type="color" className="vp-color" value={tx.stroke ?? '#000000'} onChange={(e) => setT({ stroke: e.target.value, strokeW: tx.strokeW || 4 }, `ts.${c.id}`)} onBlur={x.end} />
          <Chip on={!!tx.box} onClick={() => { setT({ box: !tx.box, boxColor: tx.boxColor ?? 'rgba(0,0,0,.55)' }); x.end(); }}>{S.box}</Chip></div>
        {(tx.strokeW ?? 0) > 0 && <Plain x={x} id="t-sw" label={S.stroke} value={tx.strokeW ?? 0} min={0} max={20} on={(v) => setT({ strokeW: v }, `tsw.${c.id}`)} />}
        <H>{S.anim}</H>
        <Chips>{(Object.keys(S.anims) as TextAnim[]).map((a) => <Chip key={a} on={tx.anim === a} onClick={() => { setT({ anim: a, animOut: a !== 'none' }); x.end(); }}>{S.anims[a]}</Chip>)}</Chips>
      </>}
    </div>
  );
}

// ---------------- effects ----------------
const FXP: Partial<Record<EffectKind, [string, number, number, number][]>> = {
  blur: [['amount', 10, 0, 100]], glow: [['radius', 30, 0, 120], ['amount', 80, 0, 200]], shadow: [['dx', 0, -100, 100], ['dy', 20, -100, 100], ['blur', 30, 0, 120]],
  key: [['tol', 35, 0, 100], ['soft', 20, 0, 100], ['spill', 50, 0, 100]], mosaic: [['size', 24, 2, 120]], mono: [['amount', 100, 0, 100]], invert: [['amount', 100, 0, 100]],
  tint: [['amount', 60, 0, 100]], chroma: [['amount', 12, 0, 80]], hsb: [['hue', 0, -180, 180], ['sat', 0, -100, 100], ['light', 0, -100, 100]], bc: [['bright', 0, -100, 100], ['contrast', 0, -100, 100]]
};
export function FxPanel({ x }: { x: Ctx }) {
  const { S, clip: c } = x; if (!c || c.kind === 'audio') return <p className="vp-empty">{S.noClip}</p>;
  const setFx = (id: string, p: Partial<VClip['effects'][number]>, key?: string) => x.upd({ effects: c.effects.map((e) => (e.id === id ? { ...e, ...p } : e)) }, 'fx', key);
  return (
    <div>
      {c.effects.map((e) => (
        <div key={e.id} className="vp-fx">
          <div className="vp-fx-head"><button className="vp-chip" aria-pressed={e.on} onClick={() => { setFx(e.id, { on: !e.on }); x.end(); }}>{e.on ? '●' : '○'}</button><b>{S.fx[e.kind] ?? e.kind}</b><span style={{ flex: 1 }} />
            {(e.kind === 'key' || e.kind === 'tint' || e.kind === 'shadow') && <><input type="color" className="vp-color" value={(e.color ?? (e.kind === 'key' ? '#00ff00' : '#7c4dff')).slice(0, 7)} onChange={(ev) => setFx(e.id, { color: ev.target.value }, `fc.${e.id}`)} onBlur={x.end} />{e.kind === 'key' && <button className="vp-chip" onClick={() => x.pickColor((hex) => { setFx(e.id, { color: hex }); x.end(); })}>{S.pick}</button>}</>}
            <button className="vp-chip" aria-label={S.del} onClick={() => { x.upd({ effects: c.effects.filter((f) => f.id !== e.id) }, 'fxdel'); x.end(); }}><IconTrash width={14} height={14} /></button></div>
          {(FXP[e.kind] ?? []).map(([k, d, lo, hi]) => <Plain key={k} x={x} id={`fx-${e.id}-${k}`} label={S.fxp[k] ?? k} value={evalProp(e.p[k], 0, d)} min={lo} max={hi} def={d} on={(v) => setFx(e.id, { p: { ...e.p, [k]: { v } as Prop } }, `fx.${e.id}.${k}`)} />)}
        </div>
      ))}
      <H>{S.fxAdd}</H>
      <Chips>{(Object.keys(FXP) as EffectKind[]).map((k) => <Chip key={k} onClick={() => { const e = effect(k, Object.fromEntries((FXP[k] ?? []).map(([n, d]) => [n, d])), k === 'key' ? '#00ff00' : k === 'tint' ? '#7c4dff' : k === 'shadow' ? 'rgba(0,0,0,.6)' : undefined); x.upd({ effects: [...c.effects, e] }, 'fxadd'); x.end(); }}>+ {S.fx[k]}</Chip>)}</Chips>
    </div>
  );
}

// ---------------- transitions ----------------
export function TransPanel({ x }: { x: Ctx }) {
  const { S, clip: c, seq } = x; if (!c || c.kind === 'audio') return <p className="vp-empty">{S.noClip}</p>;
  const set = (kind: TransKind | null, dur = c.trans?.dur ?? 0.6) => { x.upd({ trans: kind ? { kind, dur } : null }, 'trans'); x.end(); };
  return (
    <div>
      <H>{S.trans}</H>
      <div className="vp-looks">
        <button className="vp-look" aria-pressed={!c.trans} onClick={() => set(null)}>{S.transNone}</button>
        {TRANSITION_KINDS.map((k) => <button key={k} className="vp-look" aria-pressed={c.trans?.kind === k} onClick={() => set(k)}>{S.transK[k]}</button>)}
      </div>
      {c.trans && <Plain x={x} id="tr-dur" label={S.transDur} value={c.trans.dur} min={0.1} max={3} step={0.05} digits={2} def={0.6} on={(v) => x.upd({ trans: { ...c.trans!, dur: v } }, 'transdur', `td.${c.id}`)} />}
      {c.trans && <Chips><Chip onClick={() => { const list = onTrack(seq, c.track); x.setSeq({ ...seq, clips: seq.clips.map((q) => { const i = list.findIndex((y) => y.id === q.id); return i > 0 && Math.abs(end(list[i - 1]) - q.start) < 0.03 ? { ...q, trans: { ...c.trans! } } : q; }) }, 'transAll'); x.end(); }}>{S.transAll}</Chip></Chips>}
    </div>
  );
}

// ---------------- AI ----------------
export function AiPanel({ x }: { x: Ctx }) {
  const { S, clip: c } = x; const [st, setSt] = useState(70);
  const vid = c?.kind === 'video';
  return (
    <div>
      <Chips><Chip ai onClick={x.ai.autoEdit}>{S.aiAuto}</Chip><Chip ai onClick={x.ai.captions}>{S.autoCaptions}</Chip></Chips>
      {!c && <p className="vp-empty">{S.noClip}</p>}
      {c && <>
        <Chips>
          {vid && <Chip ai onClick={x.ai.scenes}>{S.aiScenes}</Chip>}
          {(vid || c.kind === 'audio') && <Chip ai onClick={x.ai.silence}>{S.aiSilence}</Chip>}
          {(vid || c.kind === 'image') && <Chip ai onClick={x.ai.reframe}>{S.aiReframe}</Chip>}
          {(vid || c.kind === 'audio') && !c.clean && <Chip ai onClick={x.ai.denoise}>{S.denoiseRun}</Chip>}
          {vid && !c.cutout && <Chip ai onClick={x.ai.cutout}>{S.cutout}</Chip>}
        </Chips>
        {vid && c.cutout && <>
          <H>{S.cutout}</H>
          <Chips>
            {(['none', 'blur', 'color'] as const).map((b) => <Chip key={b} on={c.cutout!.bg === b} onClick={() => { x.upd({ cutout: { ...c.cutout!, bg: b } }, 'cutbg'); x.end(); }}>{S.cutBg[b]}</Chip>)}
            {c.cutout.bg === 'color' && <input type="color" className="vp-color" value={c.cutout.color ?? '#00b140'} onChange={(e) => x.upd({ cutout: { ...c.cutout!, color: e.target.value } }, 'cutcol', `cc.${c.id}`)} onBlur={x.end} />}
            <Chip onClick={() => { x.upd({ cutout: null }, 'cutoff'); x.end(); }}>{S.cutOff}</Chip>
          </Chips>
          <p className="vp-empty">{S.cutNote}</p>
        </>}
        {vid && <><Slider id="ai-stab" label={S.aiStabAmt} value={st} min={10} max={100} defaultValue={70} onChange={setSt} onEnd={() => {}} /><Chips><Chip ai onClick={() => x.ai.stabilize(st)}>{S.aiStab}</Chip></Chips></>}
      </>}
    </div>
  );
}

// ---------------- media bin ----------------
export function MediaPanel({ x, onAdd }: { x: Ctx; onAdd: (kind: 'solid' | 'adjust') => void }) {
  const { S } = x; const file = useRef<HTMLInputElement>(null); const [mode, setMode] = useState<'insert' | 'overwrite'>('overwrite');
  const used = new Set(x.seq.clips.map((c) => c.asset));
  const list = x.assets.filter((a) => a.kind === 'video' || a.kind === 'photo' || a.kind === 'audio');
  return (
    <div>
      <Chips>
        <Chip onClick={() => file.current?.click()}><IconPlus width={14} height={14} /> {S.importMedia}</Chip>
        <Chip on={mode === 'overwrite'} onClick={() => setMode('overwrite')}>{S.overwrite}</Chip>
        <Chip on={mode === 'insert'} onClick={() => setMode('insert')}>{S.insert}</Chip>
      </Chips>
      <Chips><Chip onClick={x.openMulticam}>{S.multicam}</Chip><Chip onClick={x.openMotion}>+ {S.motionClip}</Chip></Chips>
      <Chips><Chip onClick={() => onAdd('solid')}>+ {S.solid}</Chip><Chip onClick={() => onAdd('adjust')}>+ {S.adjust}</Chip><Chip on={x.recording} onClick={x.record}>{x.recording ? S.recording : '● ' + S.record}</Chip></Chips>
      {!list.length && <p className="vp-empty">{S.noMedia}</p>}
      <div className="vp-bin">
        {list.map((a) => (
          <button key={a.id} className="vp-bin-item" onClick={() => x.insertAsset(a, mode)} aria-label={`${S.addAt}: ${a.name}`}>
            <span className={'vp-bin-kind ' + a.kind}>{a.kind === 'video' ? '▶' : a.kind === 'audio' ? '♪' : '▣'}</span>
            <span className="vp-bin-name">{a.name}</span>
            <span className="vp-bin-meta">{(a as any).duration ? fmt((a as any).duration, 1) + ' s' : a.width ? `${a.width}×${a.height}` : ''}{used.has(a.id) ? ' · ' + S.inUse : ''}</span>
          </button>
        ))}
      </div>
      <input ref={file} type="file" accept="video/*,image/*,audio/*" multiple hidden onChange={async (e) => {
        const fs = [...(e.target.files ?? [])]; e.target.value = '';
        x.run(S.loading, async () => { for (const f of fs) { const a = await x.storeFile(f); x.insertAsset(a, mode); } });
      }} />
    </div>
  );
}
