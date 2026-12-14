// Free transform box: drag anywhere to move, corner handles scale evenly, side handles stretch, the top knob turns
// (snaps to 15° steps when close).
import { useRef } from 'react';
import type { View } from './CanvasView';
import type { Cnv, Rect } from '../../paint/doc';
import type { TextSpec } from '../../paint/types';

export interface XfMatrix { tx: number; ty: number; s: number; sx: number; sy: number; r: number }
export interface TransformState {
  id: string; kind: 'pixels' | 'text';
  box: Rect;                 // content box around (0,0) before the transform
  m: XfMatrix;
  src?: Cnv; rest?: Cnv; srcBox?: Rect; start?: TextSpec;
}
interface Props { state: TransformState; view: View; toScreen: (x: number, y: number) => [number, number]; toDoc: (x: number, y: number) => [number, number]; onChange: (s: TransformState) => void }

export function TransformBox({ state, toScreen, toDoc, onChange }: Props) {
  const drag = useRef<{ kind: string; m: XfMatrix; p0: [number, number]; host: DOMRect } | null>(null);
  const { box: b, m } = state;
  const pt = (u: number, v: number): [number, number] => {
    const x = (b.x + b.w * u) * m.s * m.sx, y = (b.y + b.h * v) * m.s * m.sy, a = (m.r * Math.PI) / 180;
    return toScreen(m.tx + x * Math.cos(a) - y * Math.sin(a), m.ty + x * Math.sin(a) + y * Math.cos(a));
  };
  const corners = [pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)];
  const top = pt(0.5, 0), c = pt(0.5, 0.5);
  const knob: [number, number] = (() => { const dx = top[0] - c[0], dy = top[1] - c[1], L = Math.hypot(dx, dy) || 1; return [top[0] + (dx / L) * 34, top[1] + (dy / L) * 34]; })();
  const docAt = (e: React.PointerEvent): [number, number] => { const h = drag.current!.host; return toDoc(e.clientX - h.left, e.clientY - h.top); };
  const start = (kind: string) => (e: React.PointerEvent) => {
    e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const host = (e.currentTarget as HTMLElement).closest('.pt-canvas')!.getBoundingClientRect();
    drag.current = { kind, m: { ...m }, p0: [0, 0], host };
    drag.current.p0 = docAt(e);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const [x, y] = docAt(e), m0 = d.m;
    if (d.kind === 'move') { onChange({ ...state, m: { ...m0, tx: m0.tx + x - d.p0[0], ty: m0.ty + y - d.p0[1] } }); return; }
    const a = (m0.r * Math.PI) / 180, lx = (px: number, py: number) => { const dx = px - m0.tx, dy = py - m0.ty; return [dx * Math.cos(-a) - dy * Math.sin(-a), dx * Math.sin(-a) + dy * Math.cos(-a)]; };
    if (d.kind === 'rot') { let r = (Math.atan2(y - m0.ty, x - m0.tx) * 180) / Math.PI + 90; const sn = Math.round(r / 15) * 15; if (Math.abs(r - sn) < 3) r = sn; onChange({ ...state, m: { ...m0, r } }); return; }
    const [u0, v0] = lx(d.p0[0], d.p0[1]), [u1, v1] = lx(x, y);
    if (d.kind === 'corner') { const k = Math.max(0.02, Math.hypot(u1, v1) / Math.max(1, Math.hypot(u0, v0))); onChange({ ...state, m: { ...m0, s: m0.s * k } }); return; }
    if (d.kind === 'sx') onChange({ ...state, m: { ...m0, sx: m0.sx * (Math.abs(u0) > 1 ? u1 / u0 : 1) } });
    if (d.kind === 'sy') onChange({ ...state, m: { ...m0, sy: m0.sy * (Math.abs(v0) > 1 ? v1 / v0 : 1) } });
  };
  const end = () => { drag.current = null; };
  const h = (key: string, at: [number, number], kind: string, cls = 'pt-xf-h') => (
    <div key={key} className={cls} data-ui style={{ left: at[0] - 22, top: at[1] - 22 }} onPointerDown={start(kind)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}><span /></div>
  );
  return (
    <div className="pt-xf" data-ui onPointerDown={start('move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <svg className="pt-ov" aria-hidden="true">
        <polygon points={corners.map((q) => q.join(',')).join(' ')} fill="rgba(214,255,63,.04)" stroke="#d6ff3f" strokeWidth={1.5} />
        <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} stroke="#d6ff3f" strokeWidth={1.5} />
      </svg>
      {corners.map((q, i) => h('c' + i, q, 'corner'))}
      {h('sx1', pt(1, 0.5), 'sx', 'pt-xf-h side')}{h('sx0', pt(0, 0.5), 'sx', 'pt-xf-h side')}
      {h('sy1', pt(0.5, 1), 'sy', 'pt-xf-h side')}{h('sy0', pt(0.5, 0), 'sy', 'pt-xf-h side')}
      {h('rot', knob, 'rot', 'pt-xf-h rot')}
    </div>
  );
}
