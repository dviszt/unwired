// Crop frame drawn over the whole turned photo: drag a corner or an edge to resize, drag inside to move.
// With a fixed aspect the frame keeps its shape. The frame never leaves the (straightened) image.
import { useEffect, useRef, useState } from 'react';
import { aspectRatio, cropValid, orientedSize, type Geometry, type Rect } from '../engine/geometry';

type Zone = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
interface Props { geo: Geometry; W: number; H: number; grid: 'thirds' | 'fine'; label: string; zoom?: number; pinching?: boolean; onChange: (g: Geometry) => void; onEnd: () => void; }
const MIN = 0.06;

export function CropOverlay({ geo, W, H, grid, label, zoom = 1, pinching = false, onChange, onEnd }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ zone: Zone; x: number; y: number; start: Rect; last: Rect } | null>(null);
  const [dragging, setDragging] = useState(false);
  const c = geo.crop;
  // A second finger turns the gesture into zoom: put the frame back where it was and stop dragging it.
  useEffect(() => {
    const d = drag.current;
    if (pinching && d) { drag.current = null; setDragging(false); onChange({ ...geo, crop: d.start }); onEnd(); }
  }, [pinching]); // eslint-disable-line react-hooks/exhaustive-deps
  const z = 1 / zoom; // keep handles the same size on screen at any zoom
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
    if (pinching || drag.current) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { zone, x: e.clientX, y: e.clientY, start: { ...c }, last: { ...c } };
    setDragging(true);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !box.current || pinching) return;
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
    <div data-crop="1" onPointerDown={down(zone)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ position: 'absolute', width: 44 * z, height: 44 * z, touchAction: 'none', ...style }}>{mark}</div>
  );
  const corner = (v: 'n' | 's', hz: 'e' | 'w') => handle(`${v}${hz}` as Zone,
    { [v === 'n' ? 'top' : 'bottom']: -22 * z, [hz === 'w' ? 'left' : 'right']: -22 * z },
    <div style={{ position: 'absolute', [v === 'n' ? 'top' : 'bottom']: 19 * z, [hz === 'w' ? 'left' : 'right']: 19 * z, width: 20 * z, height: 20 * z,
      [`border${v === 'n' ? 'Top' : 'Bottom'}`]: `${3 * z}px solid ${H_}`, [`border${hz === 'w' ? 'Left' : 'Right'}`]: `${3 * z}px solid ${H_}` }} />);
  const edge = (e: 'n' | 's' | 'e' | 'w') => {
    const horiz = e === 'n' || e === 's';
    return handle(e, horiz ? { left: `calc(50% - ${22 * z}px)`, [e === 'n' ? 'top' : 'bottom']: -22 * z } : { top: `calc(50% - ${22 * z}px)`, [e === 'w' ? 'left' : 'right']: -22 * z },
      <div style={{ position: 'absolute', left: (horiz ? 10 : 20) * z, top: (horiz ? 20 : 10) * z, width: (horiz ? 24 : 3) * z, height: (horiz ? 3 : 24) * z, background: H_ }} />);
  };

  return (
    <div ref={box} role="group" aria-label={label} style={{ position: 'absolute', inset: 0 }}>
      {/* dim outside the crop */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: pct(c.y), background: 'rgba(0,0,0,.6)' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: pct(c.y + c.h), bottom: 0, background: 'rgba(0,0,0,.6)' }} />
      <div style={{ position: 'absolute', left: 0, width: pct(c.x), top: pct(c.y), height: pct(c.h), background: 'rgba(0,0,0,.6)' }} />
      <div style={{ position: 'absolute', left: pct(c.x + c.w), right: 0, top: pct(c.y), height: pct(c.h), background: 'rgba(0,0,0,.6)' }} />
      <div data-crop="1" onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        style={{ position: 'absolute', left: pct(c.x), top: pct(c.y), width: pct(c.w), height: pct(c.h), boxShadow: `inset 0 0 0 ${z}px rgba(255,255,255,.9)`, touchAction: 'none', cursor: 'move' }}>
        {Array.from({ length: lines - 1 }, (_, i) => (
          <div key={i}>
            <div style={{ position: 'absolute', left: pct((i + 1) / lines), top: 0, bottom: 0, width: z, background: `rgba(255,255,255,${gridOpacity})` }} />
            <div style={{ position: 'absolute', top: pct((i + 1) / lines), left: 0, right: 0, height: z, background: `rgba(255,255,255,${gridOpacity})` }} />
          </div>
        ))}
        {corner('n', 'w')}{corner('n', 'e')}{corner('s', 'w')}{corner('s', 'e')}
        {edge('n')}{edge('s')}{edge('e')}{edge('w')}
      </div>
    </div>
  );
}
