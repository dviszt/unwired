// Colour wheel for grading: angle = hue, distance from the centre = strength. Drags are relative, so touching never jumps.
// Double tap resets the strength. Red sits on the right, yellow top-right, as in common photo editors.
import { useRef } from 'react';

interface Props { hue: number; sat: number; size?: number; label: string; onChange: (hue: number, sat: number) => void; onEnd: () => void; }

export function ColorWheel({ hue, sat, size = 200, label, onChange, onEnd }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const lastTap = useRef(0);
  const r = size / 2;
  const a = (hue * Math.PI) / 180;
  const px = Math.cos(a) * (sat / 100), py = -Math.sin(a) * (sat / 100); // −1..1
  const apply = (x: number, y: number) => {
    let d = Math.hypot(x, y);
    if (d > 1) { x /= d; y /= d; d = 1; }
    const h = ((Math.atan2(-y, x) * 180) / Math.PI + 360) % 360;
    onChange(Math.round(h), Math.round(d * 100));
  };
  return (
    <div ref={ref} role="slider" aria-label={label} aria-valuetext={`${Math.round(hue)}°, ${Math.round(sat)}`} tabIndex={0}
      onPointerDown={(e) => {
        const now = performance.now();
        if (now - lastTap.current < 300) { onChange(hue, 0); onEnd(); lastTap.current = 0; return; }
        lastTap.current = now;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, px, py };
      }}
      onPointerMove={(e) => {
        const d = drag.current; if (!d) return;
        apply(d.px + (e.clientX - d.x) / r, d.py + (e.clientY - d.y) / r);
      }}
      onPointerUp={() => { if (drag.current) { drag.current = null; onEnd(); } }}
      onPointerCancel={() => { drag.current = null; onEnd(); }}
      onKeyDown={(e) => {
        const m: Record<string, [number, number]> = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] };
        const k = m[e.key]; if (!k) return;
        e.preventDefault(); onChange((hue + k[0] + 360) % 360, Math.min(100, Math.max(0, sat + k[1]))); onEnd();
      }}
      style={{ width: size, height: size, borderRadius: '50%', position: 'relative', touchAction: 'none', flex: '0 0 auto',
        background: 'radial-gradient(circle, #fff 0%, rgba(255,255,255,.85) 12%, rgba(255,255,255,0) 70%), conic-gradient(from 90deg, #f00, #f0f, #00f, #0ff, #0f0, #ff0, #f00)' }}>
      <div style={{ position: 'absolute', left: r + px * r - 13, top: r + py * r - 13, width: 26, height: 26, borderRadius: '50%',
        boxShadow: '0 0 0 2px #fff, 0 0 0 3px rgba(0,0,0,.35), inset 0 0 0 2px rgba(0,0,0,.35)', pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', left: 9, top: 9, width: 8, height: 8, borderRadius: '50%', background: '#555' }} />
      </div>
    </div>
  );
}
