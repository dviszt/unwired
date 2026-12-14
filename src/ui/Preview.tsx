// Preview surface with touch gestures (doc section 12): pinch zoom 1–8×, two-finger pan, drag to pan when zoomed,
// double tap toggles fit/2×, long press shows the original, two-finger tap undoes, three-finger tap redoes.
import { useEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  onReady: (canvas: HTMLCanvasElement) => void;
  aspect: number;
  onHoldOriginal: (on: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  children?: ReactNode;
}

export function Preview({ onReady, aspect, onHoldOriginal, onUndo, onRedo, children }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const [box, setBox] = useState({ w: 0, h: 0 });
  const pts = useRef(new Map<number, { x: number; y: number; sx: number; sy: number; t: number }>());
  const gesture = useRef<{ d0: number; z0: number; cx0: number; cy0: number; x0: number; y0: number } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>();
  const holding = useRef(false);
  const lastTap = useRef(0);
  const maxFingers = useRef(0);
  const moved = useRef(false);
  const downAt = useRef(0);

  useEffect(() => {
    // A fresh canvas per mount: transferControlToOffscreen can be called only once per element.
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block';
    canvasHost.current!.appendChild(c);
    onReady(c);
    const ro = new ResizeObserver(() => { const r = wrap.current!.getBoundingClientRect(); setBox({ w: r.width, h: r.height }); });
    ro.observe(wrap.current!);
    return () => { ro.disconnect(); c.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fitted image size inside the preview box.
  const fitW = box.w && box.h ? Math.min(box.w, box.h * aspect) : 0;
  const fitH = fitW / (aspect || 1);
  const clampView = (z: number, x: number, y: number) => {
    const mx = Math.max(0, (fitW * z - box.w) / 2), my = Math.max(0, (fitH * z - box.h) / 2);
    return { z, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };

  const down = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() });
    maxFingers.current = Math.max(maxFingers.current, pts.current.size);
    if (pts.current.size === 1) {
      moved.current = false; downAt.current = performance.now();
      holdTimer.current = setTimeout(() => { if (!moved.current && pts.current.size === 1) { holding.current = true; onHoldOriginal(true); } }, 380);
    } else {
      clearTimeout(holdTimer.current);
      startPinch();
    }
  };
  const startPinch = () => {
    const [a, b] = [...pts.current.values()];
    if (!b) return;
    gesture.current = { d0: Math.hypot(a.x - b.x, a.y - b.y), z0: view.z, cx0: (a.x + b.x) / 2, cy0: (a.y + b.y) / 2, x0: view.x, y0: view.y };
  };
  const move = (e: React.PointerEvent) => {
    const p = pts.current.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (Math.hypot(p.x - p.sx, p.y - p.sy) > 8) { moved.current = true; clearTimeout(holdTimer.current); }
    if (pts.current.size >= 2 && gesture.current) {
      const [a, b] = [...pts.current.values()];
      const g = gesture.current;
      const z = Math.min(8, Math.max(1, (g.z0 * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(g.d0, 1)));
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      setView(clampView(z, g.x0 + (cx - g.cx0), g.y0 + (cy - g.cy0)));
    } else if (pts.current.size === 1 && view.z > 1 && !holding.current) {
      setView((v) => clampView(v.z, v.x + dx, v.y + dy));
    }
  };
  const up = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    clearTimeout(holdTimer.current);
    if (holding.current) { holding.current = false; onHoldOriginal(false); }
    if (pts.current.size === 1) startPinch();
    if (pts.current.size === 0) {
      gesture.current = null;
      const quick = performance.now() - downAt.current < 280;
      if (!moved.current && quick) {
        if (maxFingers.current === 2) onUndo();
        else if (maxFingers.current === 3) onRedo();
        else if (maxFingers.current === 1) {
          const now = performance.now();
          if (now - lastTap.current < 300) { setView((v) => (v.z > 1 ? { z: 1, x: 0, y: 0 } : { z: 2, x: 0, y: 0 })); lastTap.current = 0; }
          else lastTap.current = now;
        }
      }
      maxFingers.current = 0;
    }
  };

  return (
    <div ref={wrap} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ position: 'relative', flex: '1 1 auto', minHeight: 0, background: '#000', overflow: 'hidden', touchAction: 'none' }}>
      <div ref={canvasHost} style={{ position: 'absolute', left: '50%', top: '50%', width: fitW, height: fitH,
        transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px)) scale(${view.z})`, transformOrigin: 'center', imageRendering: view.z > 2 ? 'pixelated' : 'auto' }} />
      {children}
    </div>
  );
}
