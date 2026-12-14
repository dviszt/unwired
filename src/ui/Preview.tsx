// Preview surface with touch gestures (doc section 12): pinch zoom 1–8×, two-finger pan, drag to pan when zoomed,
// double tap toggles fit/2×, long press shows the original, two-finger tap undoes, three-finger tap redoes.
import { useEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  onReady: (canvas: HTMLCanvasElement) => void;
  aspect: number;
  onHoldOriginal: (on: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  onTap?: () => void;
  bottomInset?: number; // height covered by a floating panel; small images centre above it, tall ones run under it
  /** Crop mode: no zoom or gestures, the image fits above the panel with room for handles, `overlay` sits on the image. */
  locked?: boolean;
  /** Crop view: the canvas is placed at this rectangle (px, relative to the preview) and gestures are left to the children. */
  layout?: { x: number; y: number; w: number; h: number; animate: boolean } | null;
  overlay?: (state: { zoom: number; pinching: boolean }) => ReactNode;
  /** Changing this briefly fades the photo, to hide the switch to differently framed content (e.g. entering crop). */
  contentKey?: string;
  /** Brush / tap tools: one finger goes to these (coordinates 0…1 on the photo), two fingers still zoom and pan. */
  paint?: { down: (x: number, y: number) => void; move: (x: number, y: number) => void; up: () => void; cancel: () => void } | null;
  children?: ReactNode;
}

export function Preview({ onReady, aspect, onHoldOriginal, onUndo, onRedo, onTap, bottomInset = 0, locked = false, layout = null, overlay, contentKey, paint = null, children }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [pinching, setPinching] = useState(false);
  const pts = useRef(new Map<number, { x: number; y: number; sx: number; sy: number; t: number; onCrop: boolean }>());
  const gesture = useRef<{ d0: number; z0: number; cx0: number; cy0: number; x0: number; y0: number; mx: number; my: number } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>();
  const holding = useRef(false);
  const lastTap = useRef(0);
  const maxFingers = useRef(0);
  const moved = useRef(false);
  const downAt = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>();
  const wasHold = useRef(false);
  const painting = useRef(false);
  const norm = (e: React.PointerEvent): [number, number] => { const r = canvasHost.current!.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };

  useEffect(() => {
    // A fresh canvas per mount: transferControlToOffscreen can be called only once per element.
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;z-index:0';
    canvasHost.current!.appendChild(c);
    onReady(c);
    const ro = new ResizeObserver(() => { const r = wrap.current!.getBoundingClientRect(); setBox({ w: r.width, h: r.height }); });
    ro.observe(wrap.current!);
    return () => { ro.disconnect(); c.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fitted image size inside the preview box.
  const PAD = 28;
  const availW = locked ? box.w - 2 * PAD : box.w, availH = locked ? box.h - bottomInset - 2 * PAD : box.h;
  const fitW = box.w && box.h ? Math.max(0, Math.min(availW, availH * aspect)) : 0;
  const fitH = fitW / (aspect || 1);
  const lift = locked ? bottomInset / 2 : Math.max(0, Math.min(bottomInset, box.h - fitH)) / 2;
  useEffect(() => { setView({ z: 1, x: 0, y: 0 }); }, [locked, !!layout]);
  // glide between the fitted view and the crop view; dip the photo while its framing changes
  const [morph, setMorph] = useState(false);
  const [dim, setDim] = useState(false);
  const firstKey = useRef(true);
  useEffect(() => { setMorph(true); const t = setTimeout(() => setMorph(false), 360); return () => clearTimeout(t); }, [!!layout]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    setDim(true); const t = setTimeout(() => setDim(false), 140); return () => clearTimeout(t);
  }, [contentKey]);
  const clampView = (z: number, x: number, y: number) => {
    // crop mode: the visible area ends at the panel, and a margin lets the frame's edge handles come fully into view
    const visH = locked ? box.h - bottomInset : box.h, m = locked && z > 1 ? PAD : 0;
    const mx = Math.max(0, (fitW * z - box.w) / 2 + m), my = Math.max(0, (fitH * z - visH) / 2 + m);
    return { z, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };

  const down = (e: React.PointerEvent) => {
    if (layout) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    // In crop mode one finger on the crop frame belongs to the frame; two fingers always zoom and pan the photo.
    const onCrop = locked && !!(e.target as Element).closest?.('[data-crop]');
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), onCrop });
    maxFingers.current = Math.max(maxFingers.current, pts.current.size);
    if (pts.current.size === 1 && paint) { painting.current = true; moved.current = false; const [x, y] = norm(e); paint.down(x, y); return; }
    if (pts.current.size === 2 && painting.current) { painting.current = false; paint?.cancel(); }
    if (pts.current.size === 1 && locked) { moved.current = false; downAt.current = performance.now(); wasHold.current = false; }
    else if (pts.current.size === 1) {
      moved.current = false; downAt.current = performance.now(); wasHold.current = false;
      holdTimer.current = setTimeout(() => { if (!moved.current && pts.current.size === 1) { holding.current = true; wasHold.current = true; onHoldOriginal(true); navigator.vibrate?.(8); } }, 350);
    } else {
      clearTimeout(holdTimer.current);
      setPinching(true);
      startPinch();
    }
  };
  const startPinch = () => {
    const [a, b] = [...pts.current.values()];
    if (!b) return;
    const r = wrap.current!.getBoundingClientRect();
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    gesture.current = { d0: Math.hypot(a.x - b.x, a.y - b.y), z0: view.z, cx0: cx, cy0: cy, x0: view.x, y0: view.y, mx: cx - (r.left + r.width / 2), my: cy - (r.top + r.height / 2) };
  };
  const move = (e: React.PointerEvent) => {
    const p = pts.current.get(e.pointerId); if (!p) return;
    if (painting.current && pts.current.size === 1) { const [x, y] = norm(e); paint?.move(x, y); return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (Math.hypot(p.x - p.sx, p.y - p.sy) > 8) { moved.current = true; clearTimeout(holdTimer.current); }
    if (pts.current.size >= 2 && gesture.current) {
      const [a, b] = [...pts.current.values()];
      const g = gesture.current;
      const z = Math.min(8, Math.max(1, (g.z0 * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(g.d0, 1)));
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      // zoom about the point between the fingers, and follow them as they move
      const k = z / g.z0;
      setView(clampView(z, g.mx - (g.mx - g.x0) * k + (cx - g.cx0), g.my - (g.my - g.y0) * k + (cy - g.cy0)));
    } else if (pts.current.size === 1 && view.z > 1 && !holding.current && !p.onCrop) {
      setView((v) => clampView(v.z, v.x + dx, v.y + dy));
    }
  };
  const up = (e: React.PointerEvent) => {
    const was = pts.current.get(e.pointerId);
    pts.current.delete(e.pointerId);
    if (painting.current) { painting.current = false; paint?.up(); if (pts.current.size === 0) { maxFingers.current = 0; } return; }
    clearTimeout(holdTimer.current);
    if (holding.current) { holding.current = false; onHoldOriginal(false); }
    if (pts.current.size === 1) startPinch();
    if (pts.current.size === 0) {
      gesture.current = null;
      setPinching(false);
      const quick = performance.now() - downAt.current < 280;
      if (!moved.current && quick) {
        if (maxFingers.current === 2 && !locked) onUndo();
        else if (maxFingers.current === 3 && !locked) onRedo();
        else if (maxFingers.current === 1 && locked && !was?.onCrop) {
          // crop mode: double tap beside the frame toggles 2× zoom; single taps do nothing
          const now = performance.now();
          if (now - lastTap.current < 280) { setView((v) => (v.z > 1 ? { z: 1, x: 0, y: 0 } : { z: 2, x: 0, y: 0 })); lastTap.current = 0; } else lastTap.current = now;
        } else if (maxFingers.current === 1 && !wasHold.current && !locked) {
          // Single tap toggles the editing controls; a second tap within 280 ms makes it a double tap (zoom) instead.
          const now = performance.now();
          if (now - lastTap.current < 280) { clearTimeout(tapTimer.current); setView((v) => (v.z > 1 ? { z: 1, x: 0, y: 0 } : { z: 2, x: 0, y: 0 })); lastTap.current = 0; }
          else { lastTap.current = now; tapTimer.current = setTimeout(() => onTap?.(), 280); }
        }
      }
      maxFingers.current = 0;
    }
  };

  return (
    <div ref={wrap} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()}
      style={{ position: 'absolute', inset: 0, background: '#000', overflow: 'hidden', touchAction: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties}>
      <div ref={canvasHost} style={{
        position: 'absolute',
        // one positioning system for both views, so switching between them (and panel height changes) can glide
        left: layout ? layout.x : (box.w - fitW) / 2, top: layout ? layout.y : (box.h - fitH) / 2 - (view.z > 1 ? 0 : lift),
        width: layout ? layout.w : fitW, height: layout ? layout.h : fitH,
        transform: layout ? 'none' : `translate(${view.x}px, ${view.y}px) scale(${view.z})`, transformOrigin: 'center',
        opacity: dim ? 0 : 1,
        transition: [
          (layout ? layout.animate || morph : !pinching) ? 'left .32s cubic-bezier(.2,.8,.2,1), top .32s cubic-bezier(.2,.8,.2,1), width .32s cubic-bezier(.2,.8,.2,1), height .32s cubic-bezier(.2,.8,.2,1)' : '',
          !layout && !pinching ? 'transform .22s cubic-bezier(.2,.8,.2,1)' : '',
          dim ? '' : 'opacity .26s ease-out'
        ].filter(Boolean).join(', ') || 'none',
        imageRendering: view.z > 2 ? 'pixelated' : 'auto' }}>
        {overlay && <div style={{ position: 'absolute', inset: 0, zIndex: 1 }}>{overlay({ zoom: view.z, pinching })}</div>}
      </div>
      {children}
    </div>
  );
}
