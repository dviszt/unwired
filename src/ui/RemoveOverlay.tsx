// On-photo layer of the Remove tool: the stroke being painted (red, like Lightroom), a pin for each fix, and for a
// selected Heal / Clone its outline plus the source outline, whose handle can be dragged to pick another source.
import { useLayoutEffect, useRef, useState } from 'react';
import type { Retouch } from '../doc/retouch';

type V = [number, number];
interface Props {
  zoom: number;
  toDisp: (x: number, y: number) => V;                      // image units → 0…1 over the shown photo
  toImg: (x: number, y: number) => V;
  stroke: { pts: number[]; r: number } | null;              // image units
  rToDisp: (r: number) => number;                           // image-unit radius → fraction of the shown width
  pins: Retouch[] | null; selected: string | null;
  onSelect: (id: string | null) => void;
  onSource: (r: Retouch, dx: number, dy: number) => void;   // new source offset (image units), on release
}

const centroid = (p: number[]): V => { let x = 0, y = 0; for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; } const n = p.length / 2; return [x / n, y / n]; };

export function RemoveOverlay({ zoom, toDisp, toImg, stroke, rToDisp, pins, selected, onSelect, onSource }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 1, h: 1 });
  const [drag, setDrag] = useState<{ dx: number; dy: number; grab: V } | null>(null);
  useLayoutEffect(() => {
    const el = root.current!; const ro = new ResizeObserver(() => setBox({ w: el.offsetWidth || 1, h: el.offsetHeight || 1 }));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const k = 1 / zoom;
  const px = (x: number, y: number): V => { const d = toDisp(x, y); return [d[0] * box.w, d[1] * box.h]; };
  const pathOf = (pts: number[], ox = 0, oy = 0) => {
    let d = '';
    for (let i = 0; i < pts.length; i += 2) { const [a, b] = px(pts[i] + ox, pts[i + 1] + oy); d += `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`; }
    return d + (pts.length === 2 ? 'l0.01 0' : '');
  };
  const ptr = (e: React.PointerEvent): V => { const r = root.current!.getBoundingClientRect(); return toImg((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
  const sel = pins?.find((r) => r.id === selected && (r.mode === 'heal' || r.mode === 'clone') && r.pts && r.dx !== undefined) ?? null;
  const off: V = sel ? (drag ? [drag.dx, drag.dy] : [sel.dx!, sel.dy!]) : [0, 0];
  const c = sel ? centroid(sel.pts!) : null;
  return (
    <div ref={root} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <svg width={box.w} height={box.h} style={{ position: 'absolute', inset: 0, overflow: 'visible' }} aria-hidden="true">
        {stroke && stroke.pts.length >= 2 && (
          <path d={pathOf(stroke.pts)} fill="none" stroke="rgba(255,64,96,.55)" strokeWidth={2 * rToDisp(stroke.r) * box.w} strokeLinecap="round" strokeLinejoin="round" />
        )}
        {sel && c && (() => {
          const wpx = 2 * rToDisp(sel.r!) * box.w, a = px(c[0], c[1]), b = px(c[0] + off[0], c[1] + off[1]);
          const outline = (d: string, fill: string) => <>
            <path d={d} fill="none" stroke="rgba(0,0,0,.5)" strokeWidth={wpx + 5 * k} strokeLinecap="round" strokeLinejoin="round" />
            <path d={d} fill="none" stroke="#fff" strokeWidth={wpx + 3 * k} strokeLinecap="round" strokeLinejoin="round" />
            <path d={d} fill="none" stroke={fill} strokeWidth={wpx} strokeLinecap="round" strokeLinejoin="round" />
          </>;
          return <>
            {outline(pathOf(sel.pts!, off[0], off[1]), 'rgba(214,255,63,.35)')}
            {outline(pathOf(sel.pts!), 'rgba(0,0,0,.25)')}
            <line x1={b[0]} y1={b[1]} x2={a[0]} y2={a[1]} stroke="#fff" strokeWidth={1.5 * k} strokeDasharray={`${4 * k} ${3 * k}`} />
          </>;
        })()}
      </svg>
      {sel && c && (() => {
        const [x, y] = px(c[0] + off[0], c[1] + off[1]);
        return (
          <div className="rm-src" data-rm-source="1" style={{ left: x - 24 * k, top: y - 24 * k, width: 48 * k, height: 48 * k }}
            onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const p = ptr(e); setDrag({ dx: sel.dx!, dy: sel.dy!, grab: [p[0] - sel.dx!, p[1] - sel.dy!] }); }}
            onPointerMove={(e) => { if (!drag) return; const p = ptr(e); setDrag({ ...drag, dx: p[0] - drag.grab[0], dy: p[1] - drag.grab[1] }); }}
            onPointerUp={() => { if (drag) { const d = drag; setDrag(null); if (Math.hypot(d.dx - sel.dx!, d.dy - sel.dy!) > 1e-4) onSource(sel, d.dx, d.dy); } }}
            onPointerCancel={() => setDrag(null)}>
            <span style={{ width: 16 * k, height: 16 * k, boxShadow: `0 0 0 ${2 * k}px #fff, 0 0 0 ${3 * k}px rgba(0,0,0,.45)` }} />
          </div>
        );
      })()}
      {!drag && pins?.map((r) => {
        const cc = r.pts ? centroid(r.pts) : [r.x + r.w / 2, r.y + r.h / 2];
        const [x, y] = px(cc[0], cc[1]), on = r.id === selected;
        return (
          <button key={r.id} className="rm-pin" aria-label={r.id} aria-pressed={on} onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onSelect(on ? null : r.id); }}
            style={{ left: x - 22 * k, top: y - 22 * k, width: 44 * k, height: 44 * k }}>
            <span style={{ width: 14 * k, height: 14 * k, boxShadow: `0 0 0 ${2 * k}px #fff, 0 0 0 ${3 * k}px rgba(0,0,0,.45)` }} />
          </button>
        );
      })}
    </div>
  );
}
