// The drawing surface: shows the document under a pan / zoom / rotate view and turns pointer input into tool calls.
// Pen (S-Pen) draws with pressure and tilt; fingers draw too until a pen has been used (palm rejection), and always
// navigate with two fingers. Two-finger tap = undo, three-finger tap = redo, touch-and-hold = eyedropper (Procreate).
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { PaintDoc } from '../../paint/doc';
import type { PenSample, Symmetry } from '../../paint/brush';

export interface View { s: number; r: number; x: number; y: number }
export interface ToolInput {
  down: (p: PenSample, e: PointerEvent) => boolean | void;
  move: (pts: PenSample[], e: PointerEvent) => void;
  up: (p: PenSample, e: PointerEvent) => void;
  cancel: () => void;
}
export interface CanvasHandle { fit: () => void; focus: (r: { x: number; y: number; w: number; h: number }, bottom: number, right?: number) => void; view: () => View; toDoc: (cx: number, cy: number) => [number, number]; toScreen: (x: number, y: number) => [number, number]; redraw: () => void; el: () => HTMLDivElement | null }
interface Props {
  doc: PaintDoc; input: ToolInput | null; penOnly: boolean; onPen: () => void;
  onUndo: () => void; onRedo: () => void; onEyedrop: (x: number, y: number, done: boolean) => void;
  onHover: (p: { x: number; y: number } | null) => void; onView?: (v: View) => void;
  cursor: { x: number; y: number; r: number } | null; symmetry: Symmetry; selectionKey: number;
  overlay?: (v: View, toScreen: (x: number, y: number) => [number, number]) => React.ReactNode;
  bottom: number;
}

const TAP_MS = 260, HOLD_MS = 480;

export const CanvasView = forwardRef<CanvasHandle, Props>(function CanvasView(p, ref) {
  const host = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ s: 1, r: 0, x: 0, y: 0 });
  const props = useRef(p); props.current = p;
  const raf = useRef(0);
  const selOverlay = useRef<{ key: number; c: OffscreenCanvas | null }>({ key: -1, c: null });
  const checker = useRef<CanvasPattern | null>(null);
  const [, force] = [0, () => {}];
  void force;

  const toDoc = (cx: number, cy: number): [number, number] => {
    const v = view.current, dx = cx - v.x, dy = cy - v.y, c = Math.cos(-v.r), s = Math.sin(-v.r);
    return [(dx * c - dy * s) / v.s, (dx * s + dy * c) / v.s];
  };
  const toScreen = (x: number, y: number): [number, number] => {
    const v = view.current, c = Math.cos(v.r), s = Math.sin(v.r);
    return [v.x + (x * c - y * s) * v.s, v.y + (x * s + y * c) * v.s];
  };
  const fit = () => {
    const el = host.current; if (!el) return;
    const W = el.clientWidth, H = el.clientHeight - props.current.bottom, d = props.current.doc;
    const s = Math.min((W - 24) / d.W, (H - 24) / d.H);
    view.current = { s, r: 0, x: (W - d.W * s) / 2, y: (H - d.H * s) / 2 };
    draw(); props.current.onView?.(view.current);
  };

  /** Shows a part of the picture in the space left above a panel `bottom` px tall. */
  const focus = (r: { x: number; y: number; w: number; h: number }, bottom: number, right = 0) => {
    const el = host.current; if (!el) return;
    const top = 56, W = Math.max(80, el.clientWidth - right), H = Math.max(80, el.clientHeight - bottom - top);
    const s = Math.min((W - 16) / r.w, (H - 16) / r.h);
    view.current = { s, r: 0, x: W / 2 - (r.x + r.w / 2) * s, y: top + H / 2 - (r.y + r.h / 2) * s };
    draw(); props.current.onView?.(view.current);
  };

  const draw = () => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = cv.current, el = host.current; if (!c || !el) return;
      const dpr = Math.min(3, window.devicePixelRatio || 1), W = el.clientWidth, H = el.clientHeight;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      const g = c.getContext('2d')!, v = view.current, d = props.current.doc;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#18181c'; g.fillRect(0, 0, c.width, c.height);
      const cs = Math.cos(v.r) * v.s, sn = Math.sin(v.r) * v.s;
      g.setTransform(cs * dpr, sn * dpr, -sn * dpr, cs * dpr, v.x * dpr, v.y * dpr);
      g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 18 * dpr; g.fillStyle = '#fff'; g.fillRect(0, 0, d.W, d.H); g.shadowBlur = 0;
      if (!d.meta.background) {
        if (!checker.current) { const t = new OffscreenCanvas(16, 16), tg = t.getContext('2d')!; tg.fillStyle = '#fff'; tg.fillRect(0, 0, 16, 16); tg.fillStyle = '#d9d9de'; tg.fillRect(0, 0, 8, 8); tg.fillRect(8, 8, 8, 8); checker.current = g.createPattern(t, 'repeat'); }
        g.save(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.beginPath();
        const corners = [[0, 0], [d.W, 0], [d.W, d.H], [0, d.H]].map(([x, y]) => toScreen(x, y));
        g.moveTo(corners[0][0], corners[0][1]); for (const k of corners.slice(1)) g.lineTo(k[0], k[1]); g.closePath(); g.clip();
        g.fillStyle = checker.current!; g.fillRect(0, 0, W, H); g.restore();
      }
      g.imageSmoothingEnabled = v.s < 2.5; g.imageSmoothingQuality = 'high';
      g.drawImage(d.composite, 0, 0);
      // selection: dim what is not selected
      if (d.selection) {
        const so = selOverlay.current;
        if (so.key !== props.current.selectionKey || !so.c) {
          const k = Math.min(1, 1600 / Math.max(d.W, d.H)), ow = Math.ceil(d.W * k), oh = Math.ceil(d.H * k), o = new OffscreenCanvas(ow, oh), og = o.getContext('2d')!;
          og.fillStyle = 'rgba(40,46,70,.55)'; og.fillRect(0, 0, ow, oh);
          og.globalCompositeOperation = 'destination-out'; og.drawImage(d.selection, 0, 0, ow, oh);
          // outline: where the selection edge is
          const e = new OffscreenCanvas(ow, oh), eg = e.getContext('2d')!;
          eg.drawImage(d.selection, 0, 0, ow, oh); eg.globalCompositeOperation = 'xor'; eg.drawImage(d.selection, 1.5, 1.5, ow, oh);
          eg.globalCompositeOperation = 'source-in'; eg.fillStyle = '#d6ff3f'; eg.fillRect(0, 0, ow, oh);
          og.globalCompositeOperation = 'source-over'; og.drawImage(e, 0, 0);
          so.key = props.current.selectionKey; so.c = o;
        }
        g.imageSmoothingEnabled = true; g.drawImage(so.c!, 0, 0, d.W, d.H);
      } else selOverlay.current.c = null;
      // symmetry guide
      const sym = props.current.symmetry;
      if (sym !== 'off') {
        g.strokeStyle = 'rgba(80,140,255,.8)'; g.lineWidth = 1.5 / v.s; g.setLineDash([8 / v.s, 6 / v.s]); g.beginPath();
        if (sym === 'vertical' || sym === 'quadrant' || sym === 'radial') { g.moveTo(d.W / 2, 0); g.lineTo(d.W / 2, d.H); }
        if (sym === 'horizontal' || sym === 'quadrant' || sym === 'radial') { g.moveTo(0, d.H / 2); g.lineTo(d.W, d.H / 2); }
        if (sym === 'radial') { const R = Math.max(d.W, d.H); for (const a of [Math.PI / 4, -Math.PI / 4]) { g.moveTo(d.W / 2 - Math.cos(a) * R, d.H / 2 - Math.sin(a) * R); g.lineTo(d.W / 2 + Math.cos(a) * R, d.H / 2 + Math.sin(a) * R); } }
        g.stroke(); g.setLineDash([]);
      }
      const cur = props.current.cursor;
      if (cur) {
        g.lineWidth = 1 / v.s;
        g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(cur.x, cur.y, Math.max(1, cur.r) + 0.75 / v.s, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(cur.x, cur.y, Math.max(1, cur.r), 0, Math.PI * 2); g.stroke();
      }
    });
  };

  useImperativeHandle(ref, () => ({ fit, focus, view: () => view.current, toDoc, toScreen, redraw: draw, el: () => host.current }));
  useLayoutEffect(() => { fit(); const ro = new ResizeObserver(() => draw()); if (host.current) ro.observe(host.current); return () => ro.disconnect(); }, [p.doc]);
  useEffect(() => p.doc.on(() => draw()), [p.doc]);
  useEffect(() => { draw(); }, [p.cursor, p.symmetry, p.selectionKey]);

  // ---- input ----
  useEffect(() => {
    const el = host.current!;
    const pts = new Map<number, { x: number; y: number; x0: number; y0: number; type: string }>();
    let mode: 'idle' | 'draw' | 'nav' | 'eyedrop' = 'idle';
    let drawId = -1, drawStart = 0, maxTouches = 0, gestureStart = 0, moved = 0;
    let nav: { v: View; a: [number, number]; b: [number, number] } | null = null;
    let hold: ReturnType<typeof setTimeout> | undefined;

    const sampleOf = (e: PointerEvent): PenSample => {
      const r = el.getBoundingClientRect(), [x, y] = toDoc(e.clientX - r.left, e.clientY - r.top);
      const pen = e.pointerType === 'pen';
      let tilt = 0;
      const alt = (e as any).altitudeAngle;
      if (pen && typeof alt === 'number' && alt > 0) tilt = Math.max(0, Math.min(1, 1 - alt / (Math.PI / 2)));
      else if (pen && (e.tiltX || e.tiltY)) tilt = Math.min(1, Math.hypot(e.tiltX, e.tiltY) / 90);
      const pr = pen ? (e.pressure > 0 ? e.pressure : 0.5) : e.pointerType === 'touch' ? 0.65 : 0.7;
      return { x, y, p: pr, tilt, t: e.timeStamp };
    };
    const local = (e: PointerEvent): [number, number] => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const startNav = () => {
      const ps = [...pts.values()];
      if (ps.length < 2) return;
      nav = { v: { ...view.current }, a: [ps[0].x, ps[0].y], b: [ps[1].x, ps[1].y] };
    };
    const navMove = () => {
      const ps = [...pts.values()];
      if (!nav || ps.length < 2) return;
      const a0 = nav.a, b0 = nav.b, a1: [number, number] = [ps[0].x, ps[0].y], b1: [number, number] = [ps[1].x, ps[1].y];
      const d0 = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]) || 1, d1 = Math.hypot(b1[0] - a1[0], b1[1] - a1[1]) || 1;
      const k = d1 / d0, ang0 = Math.atan2(b0[1] - a0[1], b0[0] - a0[0]), ang1 = Math.atan2(b1[1] - a1[1], b1[0] - a1[0]);
      let dr = ang1 - ang0;
      const v0 = nav.v, s = Math.max(0.02, Math.min(64, v0.s * k));
      // soft snap of the turn to 0°
      let r = v0.r + dr; const snap = Math.round(r / (Math.PI / 2)) * (Math.PI / 2); if (Math.abs(r - snap) < 0.06) r = snap; dr = r - v0.r;
      const m0: [number, number] = [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2], m1: [number, number] = [(a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2];
      // keep the doc point under the first midpoint under the new midpoint
      const c0 = Math.cos(-v0.r), s0 = Math.sin(-v0.r), dx = m0[0] - v0.x, dy = m0[1] - v0.y;
      const px = (dx * c0 - dy * s0) / v0.s, py = (dx * s0 + dy * c0) / v0.s;
      const c1 = Math.cos(r), s1 = Math.sin(r);
      view.current = { s, r, x: m1[0] - (px * c1 - py * s1) * s, y: m1[1] - (px * s1 + py * c1) * s };
      draw(); props.current.onView?.(view.current);
    };

    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('[data-ui]')) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic or already gone */ }
      const [x, y] = local(e);
      pts.set(e.pointerId, { x, y, x0: x, y0: y, type: e.pointerType });
      if (e.pointerType === 'pen') props.current.onPen();
      const touches = [...pts.values()].filter((q) => q.type === 'touch').length;
      if (e.pointerType === 'touch') {
        maxTouches = Math.max(maxTouches, touches);
        if (touches === 1) { gestureStart = e.timeStamp; moved = 0; }
        if (touches >= 2) {
          // second finger soon after the first: it was a navigation gesture, not a stroke
          if (mode === 'draw' && pts.get(drawId)?.type === 'touch') { props.current.input?.cancel(); }
          if (mode === 'eyedrop') props.current.onEyedrop(0, 0, true);
          clearTimeout(hold);
          mode = 'nav'; startNav(); return;
        }
        if (props.current.penOnly) { mode = 'idle'; hold = setTimeout(() => { if (pts.size === 1 && moved < 8) { mode = 'eyedrop'; const s = sampleOf(e); props.current.onEyedrop(s.x, s.y, false); } }, HOLD_MS); return; }
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const s = sampleOf(e);
      if (props.current.input?.down(s, e) !== false && props.current.input) { mode = 'draw'; drawId = e.pointerId; drawStart = e.timeStamp; }
      if (e.pointerType === 'touch') hold = setTimeout(() => {
        if (mode === 'draw' && drawId === e.pointerId && moved < 8) { props.current.input?.cancel(); mode = 'eyedrop'; const q = pts.get(e.pointerId)!; const [dx, dy] = toDoc(q.x, q.y); props.current.onEyedrop(dx, dy, false); }
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      const q = pts.get(e.pointerId);
      if (!q) {
        if (e.pointerType === 'pen' && e.buttons === 0) { const s = sampleOf(e); props.current.onHover({ x: s.x, y: s.y }); }
        return;
      }
      const [x, y] = local(e); q.x = x; q.y = y;
      moved = Math.max(moved, Math.hypot(x - q.x0, y - q.y0));
      if (mode === 'nav') { navMove(); return; }
      if (mode === 'eyedrop') { const [dx, dy] = toDoc(x, y); props.current.onEyedrop(dx, dy, false); return; }
      if (mode === 'draw' && e.pointerId === drawId) {
        const list = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
        props.current.input?.move(list.map(sampleOf), e);
        if (e.pointerType === 'pen') { const s = sampleOf(e); props.current.onHover({ x: s.x, y: s.y }); }
      }
    };
    const up = (e: PointerEvent) => {
      const q = pts.get(e.pointerId);
      if (!q) return;
      pts.delete(e.pointerId);
      clearTimeout(hold);
      if (mode === 'draw' && e.pointerId === drawId) { props.current.input?.up(sampleOf(e), e); mode = 'idle'; }
      else if (mode === 'eyedrop' && pts.size === 0) { const [dx, dy] = toDoc(q.x, q.y); props.current.onEyedrop(dx, dy, true); mode = 'idle'; }
      else if (mode === 'nav') {
        if (pts.size < 2) nav = null; else startNav();
        if (pts.size === 0) {
          const quick = e.timeStamp - gestureStart < TAP_MS + 120 && moved < 14;
          if (quick && maxTouches === 2) props.current.onUndo();
          if (quick && maxTouches >= 3) props.current.onRedo();
          mode = 'idle';
        }
      }
      if (pts.size === 0) { maxTouches = 0; mode = 'idle'; }
      void drawStart;
    };
    const leave = (e: PointerEvent) => { if (e.pointerType === 'pen' && !pts.has(e.pointerId)) props.current.onHover(null); };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const [cx, cy] = [e.offsetX, e.offsetY], k = Math.exp(-e.deltaY * 0.0015), v = view.current;
      const s = Math.max(0.02, Math.min(64, v.s * k)), f = s / v.s;
      view.current = { ...v, s, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
      draw(); props.current.onView?.(view.current);
    };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', leave); el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up); el.removeEventListener('pointerleave', leave); el.removeEventListener('wheel', wheel);
    };
  }, []);

  return (
    <div ref={host} className="pt-canvas" style={{ touchAction: 'none' }}>
      <canvas ref={cv} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      {p.overlay?.(view.current, toScreen)}
    </div>
  );
});
