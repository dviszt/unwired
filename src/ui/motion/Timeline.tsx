// Timeline: time ruler with playhead scrubbing, one row per layer (drag the bar to move, its ends to trim), and for
// the selected layer a row per animated property with draggable keyframe diamonds.
import { useRef } from 'react';
import type { MComp, MLayer } from '../../motion/types';
import { useM } from './mstrings';
import { IconEye, IconEyeOff, IconText, IconImage, IconVideo, IconShape, IconMusic, IconKeyframe } from '../icons';

const LABELS = ['#7c4dff', '#3cc7d6', '#d6ff3f', '#ff4d6d', '#facc15', '#10b981', '#f97316', '#ec4899'];
const NAME_W = 118;
export interface KeySel { layer: string; prop: string; fx?: string; t: number }
interface Props {
  comp: MComp; t: number; sel: string | null; keySel: KeySel | null; zoom: number;
  onTime: (t: number) => void; onSelect: (id: string) => void; onKey: (k: KeySel | null) => void;
  onLayer: (id: string, patch: Partial<MLayer>, label: string, gk?: string) => void; onEnd: () => void;
  onMoveKey: (k: KeySel, t: number) => void;
}

export function Timeline({ comp, t, sel, keySel, zoom, onTime, onSelect, onKey, onLayer, onEnd, onMoveKey }: Props) {
  const M = useM();
  const scroll = useRef<HTMLDivElement>(null);
  const W = comp.duration * zoom;
  const snap = (v: number) => { const f = 1 / comp.fps; const s = Math.round(v / f) * f; if (Math.abs(s - t) < 6 / zoom) return t; return Math.max(0, Math.min(comp.duration, s)); };
  const timeAt = (clientX: number) => { const el = scroll.current!, r = el.getBoundingClientRect(); return (clientX - r.left - NAME_W + el.scrollLeft) / zoom; };
  const scrub = (e: React.PointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); onTime(snap(Math.max(0, Math.min(comp.duration, timeAt(e.clientX))))); };
  const drag = useRef<{ id: string; mode: 'move' | 'in' | 'out'; x: number; l: MLayer } | null>(null);
  const kdrag = useRef<{ k: KeySel; x: number; moved: boolean } | null>(null);
  const barDown = (l: MLayer, mode: 'move' | 'in' | 'out') => (e: React.PointerEvent) => {
    e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onSelect(l.id); if (l.locked) return;
    drag.current = { id: l.id, mode, x: e.clientX, l: structuredClone(l) };
  };
  const barMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dt = (e.clientX - d.x) / zoom, l = d.l;
    if (d.mode === 'move') {
      const nin = snap(Math.max(-l.out + 0.1, l.in + dt)), sh = nin - l.in;
      const props = Object.fromEntries(Object.entries(l.props).map(([k, p]) => [k, p.k ? { ...p, k: p.k.map((x) => ({ ...x, t: x.t + sh })) } : p]));
      const effects = l.effects.map((fx) => ({ ...fx, p: Object.fromEntries(Object.entries(fx.p).map(([k, p]) => [k, p.k ? { ...p, k: p.k.map((x) => ({ ...x, t: x.t + sh })) } : p])) }));
      onLayer(l.id, { in: nin, out: l.out + sh, props, effects }, 'layer.move', `move.${l.id}`);
    } else if (d.mode === 'in') {
      const nin = snap(Math.min(l.out - 1 / comp.fps, l.in + dt));
      const media = l.kind === 'video' || l.kind === 'audio';
      onLayer(l.id, { in: nin, start: media ? Math.max(0, l.start + (nin - l.in) * l.speed) : l.start }, 'layer.trim', `trim.${l.id}`);
    } else onLayer(l.id, { out: snap(Math.max(l.in + 1 / comp.fps, l.out + dt)) }, 'layer.trim', `trim.${l.id}`);
  };
  const barUp = () => { if (drag.current) { drag.current = null; onEnd(); } };
  const KIcon = (l: MLayer) => { const I = l.kind === 'text' ? IconText : l.kind === 'video' ? IconVideo : l.kind === 'image' ? IconImage : l.kind === 'audio' ? IconMusic : IconShape; return <I width={14} height={14} />; };
  const animated = (l: MLayer) => [
    ...Object.entries(l.props).filter(([, p]) => p.k && p.k.length).map(([k, p]) => ({ prop: k, label: M.props[k] ?? k, keys: p.k!, fx: undefined as string | undefined })),
    ...l.effects.flatMap((fx) => Object.entries(fx.p).filter(([, p]) => p.k && p.k.length).map(([k, p]) => ({ prop: k, label: `${M.effects[fx.kind]} · ${M.props[k] ?? k}`, keys: p.k!, fx: fx.id })))
  ];
  const ticks: number[] = []; const step = zoom > 160 ? 0.5 : zoom > 60 ? 1 : zoom > 25 ? 2 : 5;
  for (let s = 0; s <= comp.duration + 1e-6; s += step) ticks.push(s);
  return (
    <div className="mo-tl" ref={scroll}>
      <div className="mo-tl-inner" style={{ width: NAME_W + W + 40 }}>
        <div className="mo-ruler" onPointerDown={scrub} onPointerMove={(e) => { if (e.buttons) scrub(e); }}>
          <div className="mo-ruler-name" style={{ width: NAME_W }}>{t.toFixed(2)} s</div>
          {ticks.map((s) => <span key={s} className="mo-tick" style={{ left: NAME_W + s * zoom }}>{Number.isInteger(s) ? `${s}s` : ''}</span>)}
          {comp.markers?.map((m, i) => <span key={i} className="mo-marker" style={{ left: NAME_W + m.t * zoom }} title={m.name} />)}
        </div>
        {comp.layers.map((l, i) => (
          <div key={l.id}>
            <div className={'mo-row' + (l.id === sel ? ' on' : '')} onClick={() => onSelect(l.id)}>
              <div className="mo-name" style={{ width: NAME_W }}>
                <span className="mo-label" style={{ background: LABELS[(l.label ?? i) % LABELS.length] }} />
                {KIcon(l)}<span className="mo-name-t">{l.name}</span>
                <button className="mo-eye" aria-label={M.hide} onClick={(e) => { e.stopPropagation(); onLayer(l.id, { visible: !l.visible }, 'layer.visible'); onEnd(); }}>{l.visible ? <IconEye width={14} height={14} /> : <IconEyeOff width={14} height={14} />}</button>
              </div>
              <div className="mo-track">
                <div className={'mo-bar' + (l.matte !== 'none' ? ' matte' : '')} style={{ left: l.in * zoom, width: Math.max(4, (l.out - l.in) * zoom), background: LABELS[(l.label ?? i) % LABELS.length] + (l.visible ? 'cc' : '44') }}
                  onPointerDown={barDown(l, 'move')} onPointerMove={barMove} onPointerUp={barUp} onPointerCancel={barUp}>
                  <span className="mo-trim l" onPointerDown={barDown(l, 'in')} onPointerMove={barMove} onPointerUp={barUp} />
                  <span className="mo-bar-t">{l.name}</span>
                  <span className="mo-trim r" onPointerDown={barDown(l, 'out')} onPointerMove={barMove} onPointerUp={barUp} />
                </div>
              </div>
            </div>
            {l.id === sel && animated(l).map((a) => (
              <div key={(a.fx ?? '') + a.prop} className="mo-row prop">
                <div className="mo-name sub" style={{ width: NAME_W }}><IconKeyframe width={10} height={10} /><span className="mo-name-t">{a.label}</span></div>
                <div className="mo-track">
                  {a.keys.map((k) => {
                    const on = keySel?.layer === l.id && keySel.prop === a.prop && keySel.fx === a.fx && Math.abs(keySel.t - k.t) < 1e-4;
                    return <span key={k.t} className={'mo-key' + (on ? ' on' : '') + (k.e === 'hold' ? ' hold' : k.e === 'linear' ? ' lin' : '')} style={{ left: k.t * zoom - 8 }}
                      onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const ks = { layer: l.id, prop: a.prop, fx: a.fx, t: k.t }; kdrag.current = { k: ks, x: e.clientX, moved: false }; onKey(ks); }}
                      onPointerMove={(e) => { const d = kdrag.current; if (!d) return; const dt = (e.clientX - d.x) / zoom; if (Math.abs(e.clientX - d.x) > 4) d.moved = true; if (d.moved) { const nt = snap(Math.max(0, d.k.t + dt)); onMoveKey(d.k, nt); d.k = { ...d.k, t: nt }; d.x = e.clientX; } }}
                      onPointerUp={() => { if (kdrag.current) { if (!kdrag.current.moved) onTime(kdrag.current.k.t); kdrag.current = null; onEnd(); } }} />;
                  })}
                </div>
              </div>
            ))}
          </div>
        ))}
        <div className="mo-playhead" style={{ left: NAME_W + t * zoom }} />
      </div>
    </div>
  );
}
