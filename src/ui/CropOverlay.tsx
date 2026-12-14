// Crop frame drawn over the whole turned photo: drag a corner or an edge to resize, drag inside to move.
// With a fixed aspect the frame keeps its shape. The frame never leaves the (straightened) image.
import { useRef, useState } from 'react';
import { aspectRatio, cropValid, orientedSize, type Geometry, type Rect } from '../engine/geometry';

type Zone = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
interface Props { geo: Geometry; W: number; H: number; grid: 'thirds' | 'fine'; label: string; onChange: (g: Geometry) => void; onEnd: () => void; }
const MIN = 0.06;

export function CropOverlay({ geo, W, H, grid, label, onChange, onEnd }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ zone: Zone; x: number; y: number; start: Rect; last: Rect } | null>(null);
  const [dragging, setDragging] = useState(false);
  const c = geo.crop;
  const ratio = aspectRatio(geo.aspect, W, H, geo);
  const { w: Wo, h: Ho } = orientedSize(W, H, geo.orient);
  const rn = ratio ? (ratio * Ho) / Wo : null; // locked width ÷ height in normalised units

  const candidate = (zone: Zone, s: Rect, dx: number, dy: number): Rect => {
    if (zone === 'move') return { ...s, x: Math.min(1 - s.w, Math.max(0, s.x + dx)), y: Math.min(1 - s.h, Math.max(0, s.y + dy)) };
    let { x, y, w, h } = s;
    const L = zone.includes('w'), R = zone.includes('e'), T = zone.includes('n'), B = zone.includes('s');
    if (L) { x = Math.min(s.x + s.w - MIN, Math.max(0, s.x + dx)); w = s.x + s.w - x; }
    if (R) w = Math.max(MIN, Math.min(1 - s.x, s.w + dx));
    if (T) { y = Math.min(s.y + s.h - MIN, Math.max(0, s.y + dy)); h = s.y + s.h - y; }
    if (B) h = Math.max(MIN, Math.min(1 - s.y, s.h + dy));
    if (rn) {
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      if ((L || R) && (T || B)) { // corner: follow the larger change, anchor the opposite corner
        if (Math.abs(w - s.w) / rn >= Math.abs(h - s.h)) h = w / rn; else w = h * rn;
        x = L ? s.x + s.w - w : s.x; y = T ? s.y + s.h - h : s.y;
      } else if (L || R) { h = w / rn; y = cy - h / 2; }
      else { w = h * rn; x = cx - w / 2; }
    }
    return { x, y, w, h };
  };

  const down = (zone: Zone) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { zone, x: e.clientX, y: e.clientY, start: { ...c }, last: { ...c } };
    setDragging(true);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const want = candidate(d.zone, d.start, (e.clientX - d.x) / r.width, (e.clientY - d.y) / r.height);
    let next = want;
    if (!cropValid(W, H, geo, want)) {
      // go as far towards the wanted frame as the image allows
      let lo = 0, hi = 1;
      const mix = (t: number): Rect => ({ x: d.last.x + (want.x - d.last.x) * t, y: d.last.y + (want.y - d.last.y) * t, w: d.last.w + (want.w - d.last.w) * t, h: d.last.h + (want.h - d.last.h) * t });
      for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (cropValid(W, H, geo, mix(m))) lo = m; else hi = m; }
      next = mix(lo);
    }
    d.last = next;
    onChange({ ...geo, crop: next });
  };
  const up = () => { if (drag.current) { drag.current = null; setDragging(false); onEnd(); } };

  const pct = (v: number) => `${v * 100}%`;
  const lines = grid === 'fine' ? 8 : 3;
  const gridOpacity = grid === 'fine' ? 0.35 : dragging ? 0.6 : 0.25;
  const H_ = 'rgba(255,255,255,.95)';
  const handle = (zone: Zone, style: React.CSSProperties, mark: React.ReactNode) => (
    <div onPointerDown={down(zone)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ position: 'absolute', width: 44, height: 44, touchAction: 'none', ...style }}>{mark}</div>
  );
  const corner = (v: 'n' | 's', hz: 'e' | 'w') => handle(`${v}${hz}` as Zone,
    { [v === 'n' ? 'top' : 'bottom']: -22, [hz === 'w' ? 'left' : 'right']: -22 },
    <div style={{ position: 'absolute', [v === 'n' ? 'top' : 'bottom']: 19, [hz === 'w' ? 'left' : 'right']: 19, width: 20, height: 20,
      [`border${v === 'n' ? 'Top' : 'Bottom'}`]: `3px solid ${H_}`, [`border${hz === 'w' ? 'Left' : 'Right'}`]: `3px solid ${H_}` }} />);
  const edge = (z: 'n' | 's' | 'e' | 'w') => {
    const horiz = z === 'n' || z === 's';
    return handle(z, horiz ? { left: 'calc(50% - 22px)', [z === 'n' ? 'top' : 'bottom']: -22 } : { top: 'calc(50% - 22px)', [z === 'w' ? 'left' : 'right']: -22 },
      <div style={{ position: 'absolute', left: horiz ? 10 : 20, top: horiz ? 20 : 10, width: horiz ? 24 : 3, height: horiz ? 3 : 24, background: H_ }} />);
  };

  return (
    <div ref={box} role="group" aria-label={label} style={{ position: 'absolute', inset: 0 }}>
      {/* dim outside the crop */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: pct(c.y), background: 'rgba(0,0,0,.6)' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: pct(c.y + c.h), bottom: 0, background: 'rgba(0,0,0,.6)' }} />
      <div style={{ position: 'absolute', left: 0, width: pct(c.x), top: pct(c.y), height: pct(c.h), background: 'rgba(0,0,0,.6)' }} />
      <div style={{ position: 'absolute', left: pct(c.x + c.w), right: 0, top: pct(c.y), height: pct(c.h), background: 'rgba(0,0,0,.6)' }} />
      <div onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        style={{ position: 'absolute', left: pct(c.x), top: pct(c.y), width: pct(c.w), height: pct(c.h), boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.9)', touchAction: 'none', cursor: 'move' }}>
        {Array.from({ length: lines - 1 }, (_, i) => (
          <div key={i}>
            <div style={{ position: 'absolute', left: pct((i + 1) / lines), top: 0, bottom: 0, width: 1, background: `rgba(255,255,255,${gridOpacity})` }} />
            <div style={{ position: 'absolute', top: pct((i + 1) / lines), left: 0, right: 0, height: 1, background: `rgba(255,255,255,${gridOpacity})` }} />
          </div>
        ))}
        {corner('n', 'w')}{corner('n', 'e')}{corner('s', 'w')}{corner('s', 'e')}
        {edge('n')}{edge('s')}{edge('e')}{edge('w')}
      </div>
    </div>
  );
}
