// Inspector of the selected layer: transform, content (text / shape / media), effects, animation presets and the
// selected keyframe's easing (with a cubic-bezier graph editor like After Effects).
import { useRef } from 'react';
import { evalProp, setPropAt, toggleAnim, easeOf } from '../../motion/anim';
import { applyPreset, effect, transition, IN_PRESETS, LOOP_PRESETS, TRANSITIONS, type AnimPreset, type Transition } from '../../motion/build';
import { PROP_DEFAULTS, type Ease, type EffectKind, type MComp, type MLayer, type Prop, type TextAnim } from '../../motion/types';
import { BLENDS, type Blend } from '../../paint/types';
import { HSlider } from '../paint/PaintWidgets';
import { useS } from '../paint/strings';
import { useM } from './mstrings';
import type { KeySel } from './Timeline';
import { IconTrash, IconDuplicate, IconScissors, IconSubject } from '../icons';

export type Tab = 'layer' | 'content' | 'fx' | 'anim' | 'key';
interface Props {
  comp: MComp; l: MLayer; t: number; tab: Tab; keySel: KeySel | null;
  onTab: (t: Tab) => void; onLayer: (patch: Partial<MLayer>, label: string, gk?: string) => void; onEnd: () => void;
  onComp: (c: MComp, label: string) => void; onAction: (a: 'duplicate' | 'delete' | 'split' | 'up' | 'down' | 'cutout') => void; onKey: (k: KeySel | null) => void;
}
const RANGE: Record<string, [number, number, number]> = {
  x: [-2000, 2000, 1], y: [-2000, 2000, 1], scale: [0, 400, 0.5], scaleX: [-200, 400, 0.5], scaleY: [-200, 400, 0.5], rotation: [-720, 720, 0.5], opacity: [0, 100, 1], anchorX: [-1000, 1000, 1], anchorY: [-1000, 1000, 1], volume: [0, 200, 1],
  w: [1, 4000, 1], h: [1, 4000, 1], radius: [0, 500, 1], points: [3, 24, 1], inner: [5, 100, 1], strokeW: [0, 120, 0.5], trimStart: [0, 100, 0.5], trimEnd: [0, 100, 0.5], size: [6, 600, 1], tracking: [-20, 120, 1], animAmount: [0, 100, 1],
  amount: [0, 200, 1], hue: [-180, 180, 1], sat: [-100, 100, 1], light: [-100, 100, 1], bright: [-100, 100, 1], contrast: [-100, 100, 1], blur: [0, 200, 1], radiusFx: [0, 200, 1], dx: [-200, 200, 1], dy: [-200, 200, 1]
};
const FX_PROPS: Partial<Record<EffectKind, [string, number][]>> = {
  blur: [['amount', 10]], glow: [['radius', 30], ['amount', 100]], shadow: [['dx', 0], ['dy', 20], ['blur', 30]], hsb: [['hue', 0], ['sat', 0], ['light', 0]],
  bc: [['bright', 0], ['contrast', 0]], tint: [['amount', 100]], chroma: [['amount', 12]], mono: [['amount', 100]], invert: [['amount', 100]]
};

function PropRow({ label, p, def, t, range, onChange, onEnd, id }: { label: string; p: Prop | undefined; def: number; t: number; range: [number, number, number]; onChange: (p: Prop, gk?: string) => void; onEnd: () => void; id: string }) {
  const M = useM();
  const v = evalProp(p, t, def), anim = !!p?.k?.length;
  const onKey = anim && p!.k!.some((k) => Math.abs(k.t - t) < 1 / 120);
  return (
    <div className="mo-prop">
      <button className={'mo-watch' + (anim ? ' on' : '')} aria-label={`${label}: ${M.addKey}`} aria-pressed={anim} onClick={() => { onChange(toggleAnim(p, t, def)); onEnd(); }}>⏱</button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <HSlider label={label} value={Math.round(v * 100) / 100} min={range[0]} max={range[1]} step={range[2]} onChange={(nv) => onChange(setPropAt(p, t, nv, def), id)} onEnd={onEnd} format={(x) => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1))} />
      </div>
      {anim && <button className={'mo-kbtn' + (onKey ? ' on' : '')} aria-label={M.addKey} onClick={() => { const k = p!.k!; const i = k.findIndex((x) => Math.abs(x.t - t) < 1 / 120); onChange(i >= 0 ? (k.length > 1 ? { ...p!, k: k.filter((_, j) => j !== i) } : { v, wiggle: p!.wiggle }) : setPropAt(p, t, v, def)); onEnd(); }}>◆</button>}
    </div>
  );
}

/** Cubic-bezier editor of one easing segment. */
function BezierEditor({ bz, onChange, onEnd }: { bz: [number, number, number, number]; onChange: (b: [number, number, number, number]) => void; onEnd: () => void }) {
  const W = 240, H = 160, pad = 26, el = useRef<SVGSVGElement>(null), drag = useRef<0 | 1 | null>(null);
  const X = (x: number) => pad + x * (W - 2 * pad), Y = (y: number) => H - pad - y * (H - 2 * pad);
  const pts: string[] = []; for (let i = 0; i <= 40; i++) { const u = i / 40; pts.push(`${X(u)},${Y(easeOf('bezier', u, bz))}`); }
  const move = (e: React.PointerEvent) => {
    if (drag.current === null) return; const r = el.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left - pad) / (W - 2 * pad))), y = Math.max(-0.5, Math.min(1.5, (H - pad - (e.clientY - r.top)) / (H - 2 * pad)));
    const n = [...bz] as [number, number, number, number]; if (drag.current === 0) { n[0] = x; n[1] = y; } else { n[2] = x; n[3] = y; } onChange(n);
  };
  return (
    <svg ref={el} width={W} height={H} className="mo-bezier" onPointerMove={move} onPointerUp={() => { drag.current = null; onEnd(); }}>
      <rect x={pad} y={pad} width={W - 2 * pad} height={H - 2 * pad} fill="none" stroke="#3a3e46" />
      <line x1={X(0)} y1={Y(0)} x2={X(bz[0])} y2={Y(bz[1])} stroke="#7c4dff" /><line x1={X(1)} y1={Y(1)} x2={X(bz[2])} y2={Y(bz[3])} stroke="#7c4dff" />
      <polyline points={pts.join(' ')} fill="none" stroke="#d6ff3f" strokeWidth={2.5} />
      {[0, 1].map((i) => <circle key={i} cx={X(bz[i * 2])} cy={Y(bz[i * 2 + 1])} r={9} fill="#7c4dff" stroke="#fff" strokeWidth={2} style={{ touchAction: 'none' }} onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = i as 0 | 1; }} />)}
    </svg>
  );
}

export function Inspector({ comp, l, t, tab, keySel, onTab, onLayer, onEnd, onComp, onAction, onKey }: Props) {
  const M = useM(), PS = useS();
  const prop = (k: string, label = M.props[k] ?? k) => <PropRow key={k} id={`${l.id}.${k}`} label={label} p={l.props[k]} def={PROP_DEFAULTS[k] ?? 0} t={t} range={RANGE[k] ?? [-1000, 1000, 1]} onChange={(p, gk) => onLayer({ props: { ...l.props, [k]: p } }, `prop.${k}`, gk)} onEnd={onEnd} />;
  const tabs: Tab[] = ['layer', 'content', 'fx', 'anim', ...(keySel?.layer === l.id ? ['key' as Tab] : [])];
  const others = comp.layers.filter((x) => x.id !== l.id && x.parent !== l.id);
  const setText = (patch: Partial<NonNullable<MLayer['text']>>) => onLayer({ text: { ...l.text!, ...patch } }, 'text');
  const below = comp.layers[comp.layers.indexOf(l) + 1];
  const withComp = (fn: (c: MComp, me: MLayer) => void, label: string) => { const c = structuredClone(comp); const me = c.layers.find((x) => x.id === l.id)!; fn(c, me); onComp(c, label); };
  // selected keyframe
  const kp: Prop | undefined = keySel ? (keySel.fx ? l.effects.find((f) => f.id === keySel.fx)?.p[keySel.prop] : l.props[keySel.prop]) : undefined;
  const ki = kp?.k?.findIndex((k) => Math.abs(k.t - (keySel?.t ?? -1)) < 1e-4) ?? -1;
  const key = ki >= 0 ? kp!.k![ki] : null;
  const setKey = (patch: Partial<NonNullable<typeof key>>, gk?: string) => {
    if (!keySel || !kp || ki < 0) return;
    const np: Prop = { ...kp, k: kp.k!.map((k, i) => (i === ki ? { ...k, ...patch } : k)) };
    if (keySel.fx) onLayer({ effects: l.effects.map((f) => (f.id === keySel.fx ? { ...f, p: { ...f.p, [keySel.prop]: np } } : f)) }, 'key.edit', gk);
    else onLayer({ props: { ...l.props, [keySel.prop]: np } }, 'key.edit', gk);
  };
  return (
    <div className="mo-insp">
      <div className="mo-tabs">{tabs.map((x) => <button key={x} aria-pressed={tab === x} onClick={() => onTab(x)}>{M.tabs[x]}</button>)}</div>
      <div className="mo-insp-body">
        {tab === 'layer' && <>
          <input className="pt-name" aria-label={M.layerName} value={l.name} onChange={(e) => onLayer({ name: e.target.value.slice(0, 60) }, 'layer.name', `name.${l.id}`)} onBlur={onEnd} />
          {l.kind !== 'audio' && <>{prop('x')}{prop('y')}{prop('scale')}{prop('rotation')}{prop('opacity')}
            <details className="mo-more"><summary>{M.props.anchorX} · {M.props.scaleX} · {M.motionBlur}</summary>{prop('anchorX')}{prop('anchorY')}{prop('scaleX')}{prop('scaleY')}
              <label className="mo-check"><input type="checkbox" checked={!!l.motionBlur} onChange={(e) => { onLayer({ motionBlur: e.target.checked }, 'layer.mb'); onEnd(); }} /> {M.motionBlur}</label>
              <div className="mo-wig"><b>{M.wiggle}</b>
                <HSlider label={M.freq} value={l.props.x?.wiggle?.f ?? 0} min={0} max={20} step={0.1} onChange={(f) => onLayer({ props: { ...l.props, x: { ...(l.props.x ?? { v: 0 }), wiggle: { f, a: l.props.x?.wiggle?.a ?? 20 } }, y: { ...(l.props.y ?? { v: 0 }), wiggle: { f, a: l.props.y?.wiggle?.a ?? 20 } } } }, 'wiggle', `wig.${l.id}`)} onEnd={onEnd} />
                <HSlider label={M.amp} value={l.props.x?.wiggle?.a ?? 0} min={0} max={300} onChange={(a) => onLayer({ props: { ...l.props, x: { ...(l.props.x ?? { v: 0 }), wiggle: { f: l.props.x?.wiggle?.f || 3, a } }, y: { ...(l.props.y ?? { v: 0 }), wiggle: { f: l.props.y?.wiggle?.f || 3, a } } } }, 'wiggle', `wig.${l.id}`)} onEnd={onEnd} />
              </div>
            </details>
            <div className="mo-sel-row"><span>{M.blend}</span><select value={l.blend} onChange={(e) => { onLayer({ blend: e.target.value as Blend }, 'layer.blend'); onEnd(); }}>{BLENDS.map((b) => <option key={b} value={b}>{PS.blends[b]}</option>)}</select></div>
            <div className="mo-sel-row"><span>{M.matte}</span><select value={l.matte} onChange={(e) => { onLayer({ matte: e.target.value as MLayer['matte'] }, 'layer.matte'); onEnd(); }}>{(['none', 'alpha', 'alphaInv', 'luma'] as const).map((m) => <option key={m} value={m}>{M.mattes[m]}</option>)}</select></div>
            <div className="mo-sel-row"><span>{M.parent}</span><select value={l.parent ?? ''} onChange={(e) => { onLayer({ parent: e.target.value || undefined }, 'layer.parent'); onEnd(); }}><option value="">{M.none}</option>{others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></div>
          </>}
          {(l.kind === 'video' || l.kind === 'audio') && prop('volume')}
          <div className="mo-actions">
            <button className="pt-chip" onClick={() => onAction('duplicate')}><IconDuplicate width={16} height={16} /> {M.duplicate}</button>
            <button className="pt-chip" onClick={() => onAction('split')}><IconScissors width={16} height={16} /> {M.split}</button>
            <button className="pt-chip" onClick={() => onAction('up')}>↑ {M.up}</button>
            <button className="pt-chip" onClick={() => onAction('down')}>↓ {M.down}</button>
            <button className="pt-chip" aria-pressed={!!l.solo} onClick={() => { onLayer({ solo: !l.solo }, 'layer.solo'); onEnd(); }}>{M.solo}</button>
            <button className="pt-chip" aria-pressed={l.locked} onClick={() => { onLayer({ locked: !l.locked }, 'layer.lock'); onEnd(); }}>{M.lock}</button>
            {l.kind === 'image' && <button className="pt-chip" onClick={() => onAction('cutout')}><IconSubject width={16} height={16} /> {M.cutout}</button>}
            <button className="pt-chip" onClick={() => onAction('delete')}><IconTrash width={16} height={16} /> {M.delete}</button>
          </div>
        </>}
        {tab === 'content' && <>
          {l.kind === 'text' && l.text && <>
            <textarea className="pt-textarea" style={{ fontSize: 18, minHeight: 70 }} value={l.text.text} onChange={(e) => onLayer({ text: { ...l.text!, text: e.target.value.slice(0, 1000) }, name: e.target.value.split('\n')[0].slice(0, 30) || M.text }, 'text', `text.${l.id}`)} onBlur={onEnd} />
            <div className="pt-fonts">{['Inter, sans-serif', 'Unbounded, sans-serif', 'JetBrains Mono, monospace', 'Georgia, serif', 'Impact, sans-serif', 'Arial Black, sans-serif', 'cursive'].map((f) => <button key={f} className="pt-chip" aria-pressed={l.text!.font === f} style={{ fontFamily: f }} onClick={() => { setText({ font: f }); onEnd(); }}>{f.split(',')[0]}</button>)}</div>
            {prop('size')}{prop('tracking')}
            <HSlider label={M.weight} value={l.text.weight} min={100} max={900} step={100} onChange={(w) => setText({ weight: w })} onEnd={onEnd} />
            <div className="pt-opt-row"><input type="color" value={l.text.color} onChange={(e) => setText({ color: e.target.value })} onBlur={onEnd} aria-label={M.color} />
              <button className="pt-chip" aria-pressed={l.text.italic} onClick={() => { setText({ italic: !l.text!.italic }); onEnd(); }}><i>{M.italic}</i></button>
              {(['left', 'center', 'right'] as const).map((a) => <button key={a} className="pt-chip" aria-pressed={l.text!.align === a} onClick={() => { setText({ align: a }); onEnd(); }}>{a === 'left' ? '⟸' : a === 'center' ? '≡' : '⟹'}</button>)}
              <button className="pt-chip" aria-pressed={!!l.text.box} onClick={() => { setText({ box: !l.text!.box }); onEnd(); }}>{M.box}</button>
              {l.text.box && <input type="color" value={l.text.boxColor ?? '#000000'} onChange={(e) => setText({ boxColor: e.target.value })} onBlur={onEnd} />}
              <button className="pt-chip" aria-pressed={!!l.text.stroke} onClick={() => { setText({ stroke: l.text!.stroke ? undefined : '#000000', strokeW: 3 }); onEnd(); }}>{M.stroke}</button>
            </div>
            <h3 className="pt-sub">{M.animator}</h3>
            <div className="pt-blends">{(['none', 'typewriter', 'fadeChars', 'slideChars', 'scaleChars', 'blurChars', 'wave'] as TextAnim[]).map((a) => <button key={a} className="pt-chip" aria-pressed={l.text!.anim === a} onClick={() => { setText({ anim: a }); onEnd(); }}>{M.anims[a]}</button>)}</div>
            {l.text.anim !== 'none' && <>
              <div className="pt-opt-row">{M.by}: {(['char', 'word', 'line'] as const).map((b) => <button key={b} className="pt-chip" aria-pressed={l.text!.animBy === b} onClick={() => { setText({ animBy: b }); onEnd(); }}>{b === 'char' ? M.byChar : b === 'word' ? M.byWord : M.byLine}</button>)}
                <button className="pt-chip" aria-pressed={!!l.text.animOut} onClick={() => { setText({ animOut: !l.text!.animOut }); onEnd(); }}>{M.animOut}</button></div>
              <HSlider label={`${M.spread} (s)`} value={l.text.animSpread} min={0} max={0.5} step={0.005} onChange={(v) => setText({ animSpread: v })} onEnd={onEnd} />
              <HSlider label={`${M.dur} (s)`} value={l.text.animDur} min={0.05} max={3} step={0.05} onChange={(v) => setText({ animDur: v })} onEnd={onEnd} />
              {prop('animAmount')}
            </>}
          </>}
          {l.kind === 'shape' && l.shape && <>
            <div className="pt-blends">{(['rect', 'ellipse', 'star', 'polygon', 'line'] as const).map((k) => <button key={k} className="pt-chip" aria-pressed={l.shape!.kind === k} onClick={() => { onLayer({ shape: { ...l.shape!, kind: k } }, 'shape.kind'); onEnd(); }}>{M.shapes[k]}</button>)}</div>
            <div className="pt-opt-row">{M.fill}: <input type="checkbox" checked={!!l.shape.fill} onChange={(e) => { onLayer({ shape: { ...l.shape!, fill: e.target.checked ? '#d6ff3f' : null } }, 'shape.fill'); onEnd(); }} />
              {l.shape.fill && <input type="color" value={l.shape.fill} onChange={(e) => onLayer({ shape: { ...l.shape!, fill: e.target.value } }, 'shape.fill', `fill.${l.id}`)} onBlur={onEnd} />}
              {M.stroke}: <input type="checkbox" checked={!!l.shape.stroke} onChange={(e) => { onLayer({ shape: { ...l.shape!, stroke: e.target.checked ? '#ffffff' : null }, props: { ...l.props, strokeW: l.props.strokeW ?? { v: 8 } } }, 'shape.stroke'); onEnd(); }} />
              {l.shape.stroke && <input type="color" value={l.shape.stroke} onChange={(e) => onLayer({ shape: { ...l.shape!, stroke: e.target.value } }, 'shape.stroke', `stroke.${l.id}`)} onBlur={onEnd} />}
              {M.gradient}: <input type="checkbox" checked={!!l.shape.gradient} onChange={(e) => { onLayer({ shape: { ...l.shape!, gradient: e.target.checked ? [l.shape!.fill ?? '#7c4dff', '#000000'] : undefined } }, 'shape.grad'); onEnd(); }} />
              {l.shape.gradient && <input type="color" value={l.shape.gradient[1]} onChange={(e) => onLayer({ shape: { ...l.shape!, gradient: [l.shape!.fill ?? '#7c4dff', e.target.value] } }, 'shape.grad', `grad.${l.id}`)} onBlur={onEnd} />}
            </div>
            {prop('w')}{l.shape.kind !== 'line' && prop('h')}{l.shape.kind === 'rect' && prop('radius')}{(l.shape.kind === 'star' || l.shape.kind === 'polygon') && prop('points')}{l.shape.kind === 'star' && prop('inner')}
            {prop('strokeW')}{prop('trimStart')}{prop('trimEnd')}
          </>}
          {l.kind === 'solid' && <div className="pt-opt-row">{M.color}: <input type="color" value={l.color ?? '#7c4dff'} onChange={(e) => onLayer({ color: e.target.value }, 'solid.color', `col.${l.id}`)} onBlur={onEnd} /></div>}
          {(l.kind === 'image' || l.kind === 'video') && <div className="pt-opt-row">{M.fit}: {(['cover', 'contain', 'none'] as const).map((f) => <button key={f} className="pt-chip" aria-pressed={(l.fit ?? 'cover') === f} onClick={() => { onLayer({ fit: f }, 'layer.fit'); onEnd(); }}>{M.fits[f]}</button>)}</div>}
          {(l.kind === 'video' || l.kind === 'audio') && <>
            <HSlider label={`${M.speed} ×`} value={l.speed} min={0.1} max={4} step={0.05} onChange={(v) => onLayer({ speed: v }, 'layer.speed', `speed.${l.id}`)} onEnd={onEnd} />
            <label className="mo-check"><input type="checkbox" checked={!!l.muted} onChange={(e) => { onLayer({ muted: e.target.checked }, 'layer.mute'); onEnd(); }} /> {M.mute}</label>
          </>}
          {l.kind === 'null' && <p className="muted">{M.nullL}</p>}
        </>}
        {tab === 'fx' && <>
          {l.effects.map((fx) => (
            <div key={fx.id} className="mo-fx">
              <div className="mo-fx-head"><input type="checkbox" checked={fx.on} onChange={(e) => { onLayer({ effects: l.effects.map((f) => (f.id === fx.id ? { ...f, on: e.target.checked } : f)) }, 'fx.on'); onEnd(); }} /><b>{M.effects[fx.kind]}</b><span style={{ flex: 1 }} />
                {(fx.kind === 'tint' || fx.kind === 'shadow') && <input type="color" value={(fx.color ?? '#7c4dff').startsWith('#') ? fx.color ?? '#7c4dff' : '#000000'} onChange={(e) => onLayer({ effects: l.effects.map((f) => (f.id === fx.id ? { ...f, color: e.target.value } : f)) }, 'fx.color', `fxc.${fx.id}`)} onBlur={onEnd} />}
                <button className="icon-btn" aria-label={M.delete} onClick={() => { onLayer({ effects: l.effects.filter((f) => f.id !== fx.id) }, 'fx.delete'); onEnd(); }}><IconTrash width={16} height={16} /></button></div>
              {(FX_PROPS[fx.kind] ?? []).map(([k, d]) => <PropRow key={k} id={`${fx.id}.${k}`} label={M.props[k] ?? k} p={fx.p[k]} def={d} t={t} range={RANGE[k === 'radius' ? 'radiusFx' : k] ?? [0, 200, 1]} onEnd={onEnd}
                onChange={(p, gk) => onLayer({ effects: l.effects.map((f) => (f.id === fx.id ? { ...f, p: { ...f.p, [k]: p } } : f)) }, 'fx.prop', gk)} />)}
            </div>
          ))}
          <h3 className="pt-sub">{M.addEffect}</h3>
          <div className="pt-blends">{(Object.keys(FX_PROPS) as EffectKind[]).map((k) => <button key={k} className="pt-chip" onClick={() => { onLayer({ effects: [...l.effects, effect(k, Object.fromEntries(FX_PROPS[k]!), k === 'tint' ? '#7c4dff' : k === 'shadow' ? 'rgba(0,0,0,.6)' : undefined)] }, 'fx.add'); onEnd(); }}>+ {M.effects[k]}</button>)}</div>
        </>}
        {tab === 'anim' && <>
          {(['in', 'out'] as const).map((w) => <div key={w}><h3 className="pt-sub">{w === 'in' ? M.inAnim : M.outAnim}</h3>
            <div className="pt-blends">{IN_PRESETS.map((p) => <button key={p} className="pt-chip" onClick={() => withComp((c, me) => applyPreset(c, me, p as AnimPreset, w), `anim.${p}`)}>{M.presets[p]}</button>)}</div></div>)}
          <h3 className="pt-sub">{M.loopAnim}</h3>
          <div className="pt-blends">{LOOP_PRESETS.map((p) => <button key={p} className="pt-chip" onClick={() => withComp((c, me) => applyPreset(c, me, p, 'loop'), `anim.${p}`)}>{M.presets[p]}</button>)}</div>
          {below && <><h3 className="pt-sub">{M.transitions}</h3>
            <div className="pt-blends">{TRANSITIONS.filter((x) => x !== 'cut').map((x) => <button key={x} className="pt-chip" onClick={() => withComp((c, me) => { const b = c.layers[c.layers.indexOf(me) + 1]; transition(c, b, me, x as Transition, 0.45); }, `trans.${x}`)}>{M.trans[x]}</button>)}</div></>}
        </>}
        {tab === 'key' && key && <>
          <p className="muted" style={{ margin: '2px 0 6px' }}>{M.props[keySel!.prop] ?? keySel!.prop} · {key.t.toFixed(2)} s</p>
          <HSlider label={M.value} value={Math.round(key.v * 100) / 100} min={RANGE[keySel!.prop]?.[0] ?? -1000} max={RANGE[keySel!.prop]?.[1] ?? 1000} step={RANGE[keySel!.prop]?.[2] ?? 1} onChange={(v) => setKey({ v }, `kv.${keySel!.prop}`)} onEnd={onEnd} />
          <h3 className="pt-sub">{M.ease}</h3>
          <div className="pt-blends">{(['linear', 'inOut', 'in', 'out', 'back', 'elastic', 'bounce', 'hold', 'bezier'] as Ease[]).map((e) => <button key={e} className="pt-chip" aria-pressed={key.e === e} onClick={() => { setKey({ e, bz: e === 'bezier' ? key.bz ?? [0.33, 0, 0.67, 1] : key.bz }); onEnd(); }}>{M.eases[e]}</button>)}</div>
          {key.e === 'bezier' && <BezierEditor bz={key.bz ?? [0.33, 0, 0.67, 1]} onChange={(bz) => setKey({ bz }, `kbz.${keySel!.prop}`)} onEnd={onEnd} />}
          <div className="pt-opt-row">{M.loop}: {(['off', 'cycle', 'pingpong'] as const).map((lp) => <button key={lp} className="pt-chip" aria-pressed={(kp?.loop ?? 'off') === lp} onClick={() => { const np = { ...kp!, loop: lp === 'off' ? undefined : lp }; if (keySel!.fx) onLayer({ effects: l.effects.map((f) => (f.id === keySel!.fx ? { ...f, p: { ...f.p, [keySel!.prop]: np } } : f)) }, 'key.loop'); else onLayer({ props: { ...l.props, [keySel!.prop]: np } }, 'key.loop'); onEnd(); }}>{M.loops[lp]}</button>)}</div>
          <button className="pt-chip" onClick={() => { const np: Prop = kp!.k!.length > 1 ? { ...kp!, k: kp!.k!.filter((_, i) => i !== ki) } : { v: key.v }; if (keySel!.fx) onLayer({ effects: l.effects.map((f) => (f.id === keySel!.fx ? { ...f, p: { ...f.p, [keySel!.prop]: np } } : f)) }, 'key.delete'); else onLayer({ props: { ...l.props, [keySel!.prop]: np } }, 'key.delete'); onKey(null); onEnd(); }}><IconTrash width={16} height={16} /> {M.deleteKey}</button>
        </>}
      </div>
    </div>
  );
}
