// White balance picker: a loupe on the photo. Drag it (anywhere on the photo) over something that should be neutral
// grey or white; the photo updates live. Warns when the spot is clipped, ✓ on the loupe accepts.
import { useRef } from 'react';
import { IconCheck } from './icons';

interface Props { x: number; y: number; zoom: number; rgb: [number, number, number]; clipped: boolean; labels: { accept: string; warn: string; hint: string }; onMove: (x: number, y: number) => void; onAccept: () => void; }

export function WbPicker({ x, y, zoom, rgb, clipped, labels, onMove, onAccept }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const k = 1 / zoom, R = 36 * k;
  const down = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, x, y };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !box.current) return;
    const r = box.current.getBoundingClientRect();
    onMove(Math.min(1, Math.max(0, d.x + (e.clientX - d.px) / r.width)), Math.min(1, Math.max(0, d.y + (e.clientY - d.py) / r.height)));
  };
  const up = () => { drag.current = null; };
  return (
    <div ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} style={{ position: 'absolute', inset: 0, touchAction: 'none', cursor: 'crosshair' }}>
      <div style={{ position: 'absolute', left: `${x * 100}%`, top: `${y * 100}%`, width: 2 * R, height: 2 * R, marginLeft: -R, marginTop: -R, borderRadius: '50%',
        boxShadow: `0 0 0 ${3 * k}px #fff, 0 0 0 ${4 * k}px rgba(0,0,0,.35), inset 0 0 0 ${10 * k}px rgb(${rgb.map(Math.round).join(',')})`, pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', left: '50%', top: '50%', width: 4 * k, height: 4 * k, margin: -2 * k, borderRadius: '50%', background: '#fff', boxShadow: '0 0 0 1px rgba(0,0,0,.5)' }} />
      </div>
      <button aria-label={labels.accept} onPointerDown={(e) => e.stopPropagation()} onClick={onAccept}
        style={{ position: 'absolute', left: `calc(${x * 100}% + ${R * 0.7}px)`, top: `calc(${y * 100}% - ${R * 1.25}px)`, width: 30 * k, height: 30 * k, borderRadius: '50%', border: 0, padding: 0,
          background: 'var(--volt)', color: 'var(--on-volt)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><IconCheck width={18 * k} height={18 * k} strokeWidth={3} /></button>
      <div role="status" style={{ position: 'absolute', left: `clamp(${110 * k}px, ${x * 100}%, calc(100% - ${110 * k}px))`, top: `calc(${y * 100}% + ${R + 10 * k}px)`, transform: `translateX(-50%) scale(${k})`, transformOrigin: 'top center',
        padding: '6px 10px', borderRadius: 'var(--radius-md)', background: clipped ? 'var(--flare)' : 'rgba(16,17,20,.85)', color: '#fff', fontSize: 13, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
        {clipped ? labels.warn : labels.hint}
      </div>
    </div>
  );
}
