// On-photo handles for the selected mask part, drawn over the preview (inside the zoomable photo layer).
// Linear: filled point = full effect, hollow point = none, middle line moves both. Radial: centre moves, the two axis
// handles set the radii, the knob above rotates. Brush: a circle that shows the brush under the finger.
import { useLayoutEffect, useRef, useState } from 'react';
import type { Shape } from '../doc/masks';

type V = [number, number];
interface Props {
  shape: Shape | null; zoom: number;
  toDisp: (x: number, y: number) => V; toImg: (dx: number, dy: number) => V; // display coords are 0…1 over the photo
  cursor: { x: number; y: number; r: number; erase: boolean } | null;    // brush cursor, display coords; r as a fraction of the width
  onChange: (s: Shape) => void; onEnd: () => void;
}

export function MaskOverlay({ shape, zoom, toDisp, toImg, cursor, onChange, onEnd }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 1, h: 1 });
  useLayoutEffect(() => {
    const el = root.current!; const ro = new ResizeObserver(() => setBox({ w: el.offsetWidth || 1, h: el.offsetHeight || 1 }));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const drag = useRef<{ id: string; start: Shape; x: number; y: number } | null>(null);
  const k = 1 / zoom;
  const px = (v: V): V => [v[0] * box.w, v[1] * box.h];
  const ptr = (e: React.PointerEvent): V => { const r = root.current!.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };

  const down = (id: string) => (e: React.PointerEvent) => {
    if (!shape) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const [x, y] = ptr(e);
    drag.current = { id, start: JSON.parse(JSON.stringify(shape)), x, y };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const [x, y] = ptr(e), s = d.start;
    const shift = (ix: number, iy: number): V => { const p0 = toDisp(ix, iy); return toImg(p0[0] + x - d.x, p0[1] + y - d.y); };
    if (s.kind === 'linear') {
      if (d.id === 'p0') { const [a, b] = shift(s.x0, s.y0); onChange({ ...s, x0: a, y0: b }); }
      else if (d.id === 'p1') { const [a, b] = shift(s.x1, s.y1); onChange({ ...s, x1: a, y1: b }); }
      else { const [a, b] = shift(s.x0, s.y0), [c, e2] = shift(s.x1, s.y1); onChange({ ...s, x0: a, y0: b, x1: c, y1: e2 }); }
    } else if (s.kind === 'radial') {
      const p = toImg(x, y), vx = p[0] - s.cx, vy = p[1] - s.cy, an = (s.angle * Math.PI) / 180, cs = Math.cos(an), sn = Math.sin(an);
      if (d.id === 'c') { const [a, b] = shift(s.cx, s.cy); onChange({ ...s, cx: a, cy: b }); }
      else if (d.id === 'rx') onChange({ ...s, rx: Math.max(0.01, Math.abs(vx * cs + vy * sn)) });
      else if (d.id === 'ry') onChange({ ...s, ry: Math.max(0.01, Math.abs(-vx * sn + vy * cs)) });
      else if (d.id === 'rot') { let a = (Math.atan2(vy, vx) * 180) / Math.PI + 90; if (a > 180) a -= 360; onChange({ ...s, angle: Math.round(a * 10) / 10 }); }
    }
  };
  const up = () => { if (drag.current) { drag.current = null; onEnd(); } };
  const handle = (id: string, at: V, kind: 'full' | 'empty' | 'move' | 'knob') => (
    <div key={id} data-mask-handle={id} onPointerDown={down(id)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ position: 'absolute', left: at[0] - 22 * k, top: at[1] - 22 * k, width: 44 * k, height: 44 * k, touchAction: 'none', pointerEvents: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: (kind === 'move' ? 14 : 16) * k, height: (kind === 'move' ? 14 : 16) * k, borderRadius: kind === 'move' ? 3 * k : '50%',
        background: kind === 'full' ? '#fff' : kind === 'knob' ? 'var(--volt)' : 'rgba(0,0,0,.35)', boxShadow: `0 0 0 ${2 * k}px #fff, 0 0 0 ${3 * k}px rgba(0,0,0,.4)` }} />
    </div>
  );

  let svg: JSX.Element | null = null; const handles: JSX.Element[] = [];
  const sw = 1.5 * k;
  if (shape?.kind === 'linear') {
    const a = px(toDisp(shape.x0, shape.y0)), b = px(toDisp(shape.x1, shape.y1)), m: V = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, n: V = [(-dy / len) * 4000, (dx / len) * 4000];
    const line = (p: V, dash?: string) => <line x1={p[0] - n[0]} y1={p[1] - n[1]} x2={p[0] + n[0]} y2={p[1] + n[1]} stroke="#fff" strokeWidth={sw} strokeDasharray={dash} />;
    svg = <>{line(a)}{line(m, `${6 * k} ${5 * k}`)}{line(b)}</>;
    handles.push(handle('p0', a, 'full'), handle('p1', b, 'empty'), handle('mid', m, 'move'));
  } else if (shape?.kind === 'radial') {
    const an = (shape.angle * Math.PI) / 180, cs = Math.cos(an), sn = Math.sin(an);
    const c = px(toDisp(shape.cx, shape.cy));
    const ax = px(toDisp(shape.cx + shape.rx * cs, shape.cy + shape.rx * sn)), ay = px(toDisp(shape.cx - shape.ry * sn, shape.cy + shape.ry * cs));
    const ex: V = [ax[0] - c[0], ax[1] - c[1]], ey: V = [ay[0] - c[0], ay[1] - c[1]];
    const f = 1 - shape.feather, ly = Math.hypot(ey[0], ey[1]) || 1;
    const knob: V = [c[0] - (ey[0] / ly) * (ly + 30 * k), c[1] - (ey[1] / ly) * (ly + 30 * k)];
    const top: V = [c[0] - ey[0], c[1] - ey[1]];
    svg = <>
      <ellipse cx={0} cy={0} rx={1} ry={1} transform={`matrix(${ex[0]} ${ex[1]} ${ey[0]} ${ey[1]} ${c[0]} ${c[1]})`} fill="none" stroke="#fff" strokeWidth={sw} vectorEffect="non-scaling-stroke" />
      {f > 0.02 && <ellipse cx={0} cy={0} rx={f} ry={f} transform={`matrix(${ex[0]} ${ex[1]} ${ey[0]} ${ey[1]} ${c[0]} ${c[1]})`} fill="none" stroke="#fff" strokeWidth={sw} strokeDasharray={`${5 * k} ${4 * k}`} vectorEffect="non-scaling-stroke" opacity={0.8} />}
      <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} stroke="#fff" strokeWidth={sw} />
    </>;
    handles.push(handle('c', c, 'move'), handle('rx', ax, 'empty'), handle('ry', ay, 'empty'), handle('rot', knob, 'knob'));
  }
  return (
    <div ref={root} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <svg width={box.w} height={box.h} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }} aria-hidden="true">
        {svg}
        {cursor && <circle cx={cursor.x * box.w} cy={cursor.y * box.h} r={cursor.r * box.w} fill="none" stroke={cursor.erase ? 'var(--flare)' : '#fff'} strokeWidth={sw} strokeDasharray={cursor.erase ? `${4 * k} ${3 * k}` : undefined} />}
      </svg>
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} data-mask-layer="1">{handles}</div>
    </div>
  );
}
