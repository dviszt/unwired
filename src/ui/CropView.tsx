// Crop view in the style of mobile Lightroom: the crop frame sits centred and as large as the space allows, and the
// photo moves under it. Drag a corner or an edge to resize (the frame glides back to the centre when you let go),
// drag inside to move the photo, pinch to zoom it, turn the dial to straighten. The whole turned photo stays visible,
// dimmed, around the frame. Reports where the preview canvas must sit via onLayout.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { aspectRatio, cropValid, fitCrop, maximizeCrop, frameBounds, orientedSize, type Geometry, type Rect } from '../engine/geometry';
import { IconLevel, IconRotate, IconMoreV } from './icons';

type Zone = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export interface CanvasLayout { x: number; y: number; w: number; h: number; animate: boolean; }
interface View { s: number; ox: number; oy: number; } // screen px per frame px, screen position of frame px (0,0)
interface Props {
  geo: Geometry; W: number; H: number;
  top: number; bottom: number; // px kept free at the top (header) and bottom (panel) of the preview area
  grid: 'thirds' | 'fine';
  labels: { frame: string; dial: string; auto: string; lock: string; unlock: string; rotate: string; more: string; level: string };
  instant?: boolean; // geometry is being changed by a slider: follow it without gliding
  locked: boolean;
  onChange: (g: Geometry, gestureKey: string) => void;
  onEnd: () => void;
  onLayout: (l: CanvasLayout) => void;
  onAuto: () => void; onLock: () => void; onRotate: () => void; onMore: () => void;
  onDial: (active: boolean) => void;
}
const MIN = 0.03, SIDE = 20, DIAL_H = 44, BTN_H = 48;

export function CropView({ geo, W, H, top, bottom, grid, labels, locked, instant = false, onChange, onEnd, onLayout, onAuto, onLock, onRotate, onMore, onDial }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [frozen, setFrozen] = useState<View | null>(null); // view held still while a handle is dragged
  const [animate, setAnimate] = useState(false);
  const [busy, setBusy] = useState<null | 'handle' | 'pan' | 'dial'>(null);
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const g0 = useRef<{ geo: Geometry; view: View; zone?: Zone; x: number; y: number; dist?: number; mx?: number; my?: number; last: Rect } | null>(null);

  useLayoutEffect(() => {
    const el = root.current!; const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); setBox({ w: r.width, h: r.height }); });
    ro.observe(el); return () => ro.disconnect();
  }, []);

  const { w: Wo, h: Ho } = orientedSize(W, H, geo.orient);
  const ratio = aspectRatio(geo.aspect, W, H, geo);
  const rn = ratio ? (ratio * Ho) / Wo : null;
  const area = { x: SIDE, y: top, w: Math.max(10, box.w - 2 * SIDE), h: Math.max(10, box.h - top - bottom - DIAL_H - BTN_H - 8) };
  const settled = (c: Rect): View => {
    const s = Math.min(area.w / (c.w * Wo), area.h / (c.h * Ho));
    const fw = c.w * Wo * s, fh = c.h * Ho * s;
    return { s, ox: area.x + (area.w - fw) / 2 - c.x * Wo * s, oy: area.y + (area.h - fh) / 2 - c.y * Ho * s };
  };
  const c = geo.crop;
  const view = frozen ?? settled(c);
  const fr = { x: view.ox + c.x * Wo * view.s, y: view.oy + c.y * Ho * view.s, w: c.w * Wo * view.s, h: c.h * Ho * view.s };
  const b = frameBounds(W, H, geo);
  // decided during render, so the very frame that shows the change already has its transition
  const geoKey = JSON.stringify(geo);
  const prevKey = useRef(geoKey), animUntil = useRef(0);
  if (prevKey.current !== geoKey) { if (!busy && !instant) animUntil.current = performance.now() + 360; prevKey.current = geoKey; }
  const gliding = animate || performance.now() < animUntil.current;
  useEffect(() => { if (performance.now() < animUntil.current) setAnimate(true); }, [geoKey]);
  const layout: CanvasLayout = { x: view.ox + b.x * view.s, y: view.oy + b.y * view.s, w: b.w * view.s, h: b.h * view.s, animate: gliding };
  const key = `${layout.x.toFixed(1)},${layout.y.toFixed(1)},${layout.w.toFixed(1)},${layout.h.toFixed(1)},${gliding}`;
  useEffect(() => { if (box.w) onLayout(layout); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!animate) return; const t = setTimeout(() => setAnimate(false), 360); return () => clearTimeout(t); }, [animate]);
  // changes from buttons (aspect, rotate, reset, ✕, undo…) glide; changes under a finger follow it directly

  /** Moves as far from `from` towards `want` as keeps the crop on the photo. */
  const towards = (from: Rect, want: Rect, g: Geometry = geo): Rect => {
    if (cropValid(W, H, g, want)) return want;
    const mix = (t: number): Rect => ({ x: from.x + (want.x - from.x) * t, y: from.y + (want.y - from.y) * t, w: from.w + (want.w - from.w) * t, h: from.h + (want.h - from.h) * t });
    let lo = 0, hi = 1;
    for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (cropValid(W, H, g, mix(m))) lo = m; else hi = m; }
    return mix(lo);
  };

  const resized = (zone: Zone, s: Rect, dx: number, dy: number): Rect => {
    let { x, y, w, h } = s;
    const L = zone.includes('w'), R = zone.includes('e'), T = zone.includes('n'), B = zone.includes('s');
    if (L) { x = Math.min(s.x + s.w - MIN, Math.max(0, s.x + dx)); w = s.x + s.w - x; }
    if (R) w = Math.max(MIN, Math.min(1 - s.x, s.w + dx));
    if (T) { y = Math.min(s.y + s.h - MIN, Math.max(0, s.y + dy)); h = s.y + s.h - y; }
    if (B) h = Math.max(MIN, Math.min(1 - s.y, s.h + dy));
    if (rn) {
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      if ((L || R) && (T || B)) {
        if (Math.abs(w - s.w) / rn >= Math.abs(h - s.h)) h = w / rn; else w = h * rn;
        x = L ? s.x + s.w - w : s.x; y = T ? s.y + s.h - h : s.y;
      } else if (L || R) { h = w / rn; y = cy - h / 2; } else { w = h * rn; x = cx - w / 2; }
    }
    return { x, y, w, h };
  };

  // ---- handles ----
  const handleDown = (zone: Zone) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (ptrs.current.size) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const v = settled(c);
    setFrozen(v); setBusy('handle');
    g0.current = { geo, view: v, zone, x: e.clientX, y: e.clientY, last: { ...c } };
  };
  const handleMove = (e: React.PointerEvent) => {
    const d = g0.current; if (!d || busy !== 'handle' || !d.zone) return;
    const want = resized(d.zone, d.geo.crop, (e.clientX - d.x) / (d.view.s * Wo), (e.clientY - d.y) / (d.view.s * Ho));
    d.last = towards(d.last, want);
    onChange({ ...geo, crop: d.last }, 'geo.crop');
  };
  const handleUp = () => {
    if (busy !== 'handle') return;
    g0.current = null; setBusy(null); setAnimate(true); setFrozen(null); onEnd();
  };

  // ---- photo: one finger moves it under the frame, two fingers zoom it ----
  const startPhoto = () => {
    const pts = [...ptrs.current.values()];
    const v = settled(c);
    if (pts.length === 1) g0.current = { geo, view: v, x: pts[0].x, y: pts[0].y, last: { ...c } };
    else {
      const [a, q] = pts;
      g0.current = { geo, view: v, x: 0, y: 0, dist: Math.hypot(a.x - q.x, a.y - q.y), mx: (a.x + q.x) / 2, my: (a.y + q.y) / 2, last: { ...c } };
    }
  };
  const photoDown = (e: React.PointerEvent) => {
    if (busy === 'handle' || busy === 'dial') return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setBusy('pan');
    startPhoto();
  };
  const photoMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = g0.current; if (!d) return;
    const s0 = d.geo.crop, v = d.view;
    const pts = [...ptrs.current.values()];
    let want: Rect;
    if (pts.length === 1 || d.dist === undefined) {
      const p = pts[0];
      want = { ...s0, x: Math.min(1 - s0.w, Math.max(0, s0.x - (p.x - d.x) / (v.s * Wo))), y: Math.min(1 - s0.h, Math.max(0, s0.y - (p.y - d.y) / (v.s * Ho))) };
    } else {
      const [a, q] = pts;
      let k = Math.hypot(a.x - q.x, a.y - q.y) / Math.max(1, d.dist);
      k = Math.min(Math.min(s0.w, s0.h) / MIN, Math.max(Math.max(s0.w, s0.h), k)); // stay on the photo, not smaller than MIN
      const w = s0.w / k, h = s0.h / k;
      // keep the photo point that was under the fingers under them
      const ux = s0.x + (d.mx! - (v.ox + s0.x * Wo * v.s)) / (v.s * Wo), uy = s0.y + (d.my! - (v.oy + s0.y * Ho * v.s)) / (v.s * Ho);
      const fx = (d.mx! - (v.ox + s0.x * Wo * v.s)) / (s0.w * Wo * v.s), fy = (d.my! - (v.oy + s0.y * Ho * v.s)) / (s0.h * Ho * v.s); // 0..1 inside the frame
      const mx = (a.x + q.x) / 2, my = (a.y + q.y) / 2;
      const panX = (mx - d.mx!) / (v.s * k * Wo), panY = (my - d.my!) / (v.s * k * Ho);
      want = { x: ux - fx * w - panX, y: uy - fy * h - panY, w, h };
      want.x = Math.min(1 - w, Math.max(0, want.x)); want.y = Math.min(1 - h, Math.max(0, want.y));
    }
    d.last = towards(d.last, want);
    onChange({ ...geo, crop: d.last }, 'geo.crop');
  };
  const photoUp = (e: React.PointerEvent) => {
    if (!ptrs.current.delete(e.pointerId)) return;
    if (ptrs.current.size) { startPhoto(); return; }
    g0.current = null; setBusy(null); onEnd();
  };

  // ---- straighten dial ----
  const dial = useRef<{ x: number; angle: number; geo: Geometry } | null>(null);
  const lastDialTap = useRef(0);
  // crop size the last time the photo was level: levelling again gives back what straightening took, no more
  const levelCrop = useRef(geo.angle === 0 ? geo.crop : null);
  if (geo.angle === 0) levelCrop.current = geo.crop;
  const level = () => {
    navigator.vibrate?.(8);
    const was = levelCrop.current, c0 = geo.crop;
    const cap = was ? Math.max(1, Math.min(was.w / c0.w, was.h / c0.h)) : Infinity;
    onChange(maximizeCrop(W, H, { ...geo, angle: 0 }, cap), 'geo.level'); onEnd();
  };
  const dialDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    const now = performance.now();
    if (now - lastDialTap.current < 300) { lastDialTap.current = 0; level(); return; } // double tap: back to 0°
    lastDialTap.current = now;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dial.current = { x: e.clientX, angle: geo.angle, geo }; setBusy('dial'); onDial(true);
  };
  const dialMove = (e: React.PointerEvent) => {
    const d = dial.current; if (!d) return;
    if (Math.abs(e.clientX - d.x) > 4) lastDialTap.current = 0;
    let a = Math.round(Math.max(-45, Math.min(45, d.angle - (e.clientX - d.x) * 0.1)) * 10) / 10;
    if (Math.abs(a) < 0.15) a = 0;
    if ((geo.angle === 0) !== (a === 0)) navigator.vibrate?.(6);
    onChange(fitCrop(W, H, { ...d.geo, angle: a }), 'geo.angle');
  };
  const dialUp = () => { if (!dial.current) return; dial.current = null; setBusy(null); onDial(false); onEnd(); };

  // ---- drawing ----
  const lines = grid === 'fine' ? 8 : 3;
  const showGrid = busy !== null || grid === 'fine';
  const t = gliding ? 'left .32s cubic-bezier(.2,.8,.2,1), top .32s cubic-bezier(.2,.8,.2,1), width .32s cubic-bezier(.2,.8,.2,1), height .32s cubic-bezier(.2,.8,.2,1)' : 'none';
  const corner = (v: 'n' | 's', h: 'e' | 'w') => (
    <div key={v + h} onPointerDown={handleDown(`${v}${h}` as Zone)} onPointerMove={handleMove} onPointerUp={handleUp} onPointerCancel={handleUp} data-crop="1"
      style={{ position: 'absolute', width: 48, height: 48, [v === 'n' ? 'top' : 'bottom']: -24, [h === 'w' ? 'left' : 'right']: -24, touchAction: 'none', zIndex: 2 }}>
      <div style={{ position: 'absolute', [v === 'n' ? 'top' : 'bottom']: 21, [h === 'w' ? 'left' : 'right']: 21, width: 22, height: 22,
        [`border${v === 'n' ? 'Top' : 'Bottom'}`]: '3px solid #fff', [`border${h === 'w' ? 'Left' : 'Right'}`]: '3px solid #fff' }} />
    </div>
  );
  const edge = (z: 'n' | 's' | 'e' | 'w') => {
    const hz = z === 'n' || z === 's';
    return (
      <div key={z} onPointerDown={handleDown(z)} onPointerMove={handleMove} onPointerUp={handleUp} onPointerCancel={handleUp} data-crop="1"
        style={{ position: 'absolute', touchAction: 'none', zIndex: 1, ...(hz ? { left: 24, right: 24, height: 40, [z === 'n' ? 'top' : 'bottom']: -20 } : { top: 24, bottom: 24, width: 40, [z === 'w' ? 'left' : 'right']: -20 }) }}>
        <div style={{ position: 'absolute', background: '#fff', ...(hz ? { left: 'calc(50% - 14px)', width: 28, height: 3, top: 18.5 } : { top: 'calc(50% - 14px)', height: 28, width: 3, left: 18.5 }) }} />
      </div>
    );
  };
  // dial ticks: every degree, within ±25° of the current angle, laid on a gentle arc
  const dialW = Math.max(0, Math.min(300, box.w - 80)), dialY = fr.y + fr.h + 14;
  const ticks = [];
  for (let d = Math.ceil(geo.angle - 25); d <= Math.floor(geo.angle + 25); d++) {
    const off = (d - geo.angle) / 25; // −1..1
    const x = dialW / 2 + off * (dialW / 2), y = 4 + 10 * off * off;
    const major = d % 5 === 0;
    ticks.push(<circle key={d} cx={x} cy={y} r={major ? 1.8 : 1.1} fill={d === 0 ? 'var(--volt)' : '#fff'} opacity={1 - Math.abs(off) * 0.7} />);
  }
  const fmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(geo.angle);
  const btnY = box.h - bottom - BTN_H - 4;
  const iconBtn = (label: string, onClick: () => void, child: React.ReactNode, pressed?: boolean) => (
    <button className="icon-btn" aria-label={label} aria-pressed={pressed} onClick={onClick} onPointerDown={(e) => e.stopPropagation()}
      style={{ width: 44, height: 44, borderRadius: '50%', background: 'rgba(0,0,0,.45)', color: pressed ? 'var(--volt)' : '#fff' }}>{child}</button>
  );

  return (
    <div ref={root} style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
      onPointerDown={photoDown} onPointerMove={photoMove} onPointerUp={photoUp} onPointerCancel={photoUp}>
      {/* dim everything outside the frame */}
      <div style={{ position: 'absolute', left: fr.x, top: fr.y, width: fr.w, height: fr.h, boxShadow: '0 0 0 9999px rgba(0,0,0,.55)', pointerEvents: 'none', transition: t }} />
      <div role="group" aria-label={labels.frame} data-crop="frame" style={{ position: 'absolute', left: fr.x, top: fr.y, width: fr.w, height: fr.h, boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.9)', transition: t }}>
        {showGrid && Array.from({ length: lines - 1 }, (_, i) => (
          <div key={i} style={{ pointerEvents: 'none' }}>
            <div style={{ position: 'absolute', left: `${((i + 1) / lines) * 100}%`, top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,.45)' }} />
            <div style={{ position: 'absolute', top: `${((i + 1) / lines) * 100}%`, left: 0, right: 0, height: 1, background: 'rgba(255,255,255,.45)' }} />
          </div>
        ))}
        {corner('n', 'w')}{corner('n', 'e')}{corner('s', 'w')}{corner('s', 'e')}
        {edge('n')}{edge('s')}{edge('e')}{edge('w')}
      </div>
      {/* straighten dial */}
      <div role="slider" aria-label={labels.dial} aria-valuemin={-45} aria-valuemax={45} aria-valuenow={geo.angle} tabIndex={0} data-crop="dial"
        onPointerDown={dialDown} onPointerMove={dialMove} onPointerUp={dialUp} onPointerCancel={dialUp}
        onKeyDown={(e) => { const k = e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0; if (k) { e.preventDefault(); onChange(fitCrop(W, H, { ...geo, angle: Math.max(-45, Math.min(45, Math.round((geo.angle + k) * 10) / 10)) }), 'geo.angle'); onEnd(); } }}
        style={{ position: 'absolute', left: (box.w - dialW) / 2, top: dialY, width: dialW, height: DIAL_H - 8, touchAction: 'none', transition: gliding ? 'top .32s cubic-bezier(.2,.8,.2,1)' : 'none' }}>
        <svg width={dialW} height={18} style={{ display: 'block' }} aria-hidden="true">{ticks}<path d={`M${dialW / 2} 0v9`} stroke="#fff" strokeWidth={2} /></svg>
        <div style={{ textAlign: 'center', fontSize: 12, fontFamily: 'var(--font-mono)', color: geo.angle ? 'var(--volt)' : '#fff', marginTop: 1 }}>{fmt}°</div>
      </div>
      {/* quick reset to 0° */}
      <button aria-label={labels.level} onPointerDown={(e) => e.stopPropagation()} onClick={level} className="dial-reset"
        style={{ position: 'absolute', left: (box.w + dialW) / 2 + 6, top: dialY + 6, height: 26, padding: '0 8px', border: 0, borderRadius: 'var(--radius-sm)', background: 'rgba(0,0,0,.55)', color: '#fff', fontSize: 12, fontFamily: 'var(--font-mono)',
          opacity: geo.angle ? 1 : 0, pointerEvents: geo.angle ? 'auto' : 'none', transition: gliding ? 'opacity .2s, top .32s cubic-bezier(.2,.8,.2,1)' : 'opacity .2s' }}>0°</button>
      {/* tools on the photo */}
      <div style={{ position: 'absolute', left: 12, top: btnY, display: 'flex', gap: 10 }}>
        {iconBtn(labels.auto, onAuto, <IconLevel />)}
        {iconBtn(locked ? labels.unlock : labels.lock, onLock, locked
          ? <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={2}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
          : <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={2}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 7.5-2" /></svg>, locked)}
      </div>
      <div style={{ position: 'absolute', right: 12, top: btnY, display: 'flex', gap: 10 }}>
        {iconBtn(labels.rotate, onRotate, <IconRotate />)}
        {iconBtn(labels.more, onMore, <IconMoreV />)}
      </div>
    </div>
  );
}
