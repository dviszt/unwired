// On-photo layer of the Remove tool: the stroke being painted (red, like Lightroom) and a pin for each removal.
import { useLayoutEffect, useRef, useState } from 'react';
import type { Retouch } from '../doc/retouch';

type V = [number, number];
interface Props {
  zoom: number;
  toDisp: (x: number, y: number) => V;                      // image units → 0…1 over the shown photo
  stroke: { pts: number[]; r: number } | null;              // image units
  rToDisp: (r: number) => number;                           // image-unit radius → fraction of the shown width
  pins: Retouch[] | null; selected: string | null;
  onSelect: (id: string | null) => void;
}

export function RemoveOverlay({ zoom, toDisp, stroke, rToDisp, pins, selected, onSelect }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 1, h: 1 });
  useLayoutEffect(() => {
    const el = root.current!; const ro = new ResizeObserver(() => setBox({ w: el.offsetWidth || 1, h: el.offsetHeight || 1 }));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const k = 1 / zoom;
  const px = (x: number, y: number): V => { const d = toDisp(x, y); return [d[0] * box.w, d[1] * box.h]; };
  let path = '';
  if (stroke && stroke.pts.length >= 2) {
    for (let i = 0; i < stroke.pts.length; i += 2) { const [a, b] = px(stroke.pts[i], stroke.pts[i + 1]); path += `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`; }
  }
  const width = stroke ? 2 * rToDisp(stroke.r) * box.w : 0;
  return (
    <div ref={root} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {path && (
        <svg width={box.w} height={box.h} style={{ position: 'absolute', inset: 0, overflow: 'visible' }} aria-hidden="true">
          <path d={path + (stroke!.pts.length === 2 ? 'l0.01 0' : '')} fill="none" stroke="rgba(255,64,96,.55)" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {pins?.map((r) => {
        const [x, y] = px(r.x + r.w / 2, r.y + r.h / 2), on = r.id === selected;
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
