// Small shared controls of the paint and motion workspaces: vertical slider, colour picker, sheets.
import { useEffect, useRef, useState } from 'react';
import { hex2rgb, hsl2rgb, rgb2hex, rgb2hsl } from '../../paint/pixels';

export function VBar({ value, min, max, onChange, onEnd, label, height = 150, format }: { value: number; min: number; max: number; onChange: (v: number) => void; onEnd?: () => void; label: string; height?: number; format?: (v: number) => string }) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const [show, setShow] = useState(false);
  const pct = (value - min) / (max - min);
  return (
    <div role="slider" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-orientation="vertical" tabIndex={0}
      className="pt-vbar" style={{ height }} data-ui
      onKeyDown={(e) => { const k = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0; if (k) { e.preventDefault(); onChange(Math.max(min, Math.min(max, value + k * (max - min) / 50))); onEnd?.(); } }}
      onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { y: e.clientY, v: value }; setShow(true); }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; onChange(Math.max(min, Math.min(max, d.v - ((e.clientY - d.y) / height) * (max - min)))); }}
      onPointerUp={() => { if (drag.current) { drag.current = null; setShow(false); onEnd?.(); } }} onPointerCancel={() => { drag.current = null; setShow(false); }}>
      <div className="pt-vbar-track"><div className="pt-vbar-fill" style={{ height: `${pct * 100}%` }} /></div>
      <div className="pt-vbar-thumb" style={{ bottom: `calc(${pct} * (100% - 28px))` }} />
      {show && <div className="pt-vbar-tip">{format ? format(value) : Math.round(value)}</div>}
    </div>
  );
}

/** Horizontal slider with label and value. */
export function HSlider({ label, value, min, max, step = 1, onChange, onEnd, format, track, reset }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; onEnd?: () => void; format?: (v: number) => string; track?: string; reset?: number }) {
  // double-tap resets to the default, as in Lightroom
  return (
    <label className="pt-hs" data-ui onDoubleClick={reset === undefined ? undefined : (e) => { e.preventDefault(); onChange(reset); onEnd?.(); }}>
      <span className="pt-hs-row"><span>{label}</span><span className="pt-hs-val">{format ? format(value) : step < 1 ? value.toFixed(2) : Math.round(value)}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} style={track ? { background: track } : undefined} className={track ? 'tracked' : undefined}
        onChange={(e) => onChange(Number(e.target.value))} onPointerUp={() => onEnd?.()} onKeyUp={() => onEnd?.()} onTouchEnd={() => onEnd?.()} />
    </label>
  );
}

/** Hue ring with a saturation / brightness square inside (Procreate's disc), plus hex entry. */
export function ColorDisc({ color, onChange, size = 260 }: { color: string; onChange: (hex: string, done: boolean) => void; size?: number }) {
  const [h, s, l] = rgb2hsl(...hex2rgb(color));
  const hsv = (() => { const v = l + s * Math.min(l, 1 - l); return { h, s: v ? 2 * (1 - l / v) : 0, v }; })();
  const keepH = useRef(h); if (hsv.s > 0.01) keepH.current = h;
  const H = hsv.s > 0.01 ? h : keepH.current;
  const ring = size, inner = size * 0.56, R = ring / 2, rIn = R - 26;
  const fromHsv = (hh: number, ss: number, vv: number) => { const ll = vv * (1 - ss / 2), sl = ll === 0 || ll === 1 ? 0 : (vv - ll) / Math.min(ll, 1 - ll); return rgb2hex(...hsl2rgb(hh, sl, ll)); };
  const drag = useRef<'ring' | 'sq' | null>(null), el = useRef<HTMLDivElement>(null);
  const at = (e: React.PointerEvent, done: boolean) => {
    const r = el.current!.getBoundingClientRect(), x = e.clientX - r.left - R, y = e.clientY - r.top - R;
    if (!drag.current) drag.current = Math.hypot(x, y) > rIn - 4 ? 'ring' : 'sq';
    if (drag.current === 'ring') { const a = (Math.atan2(y, x) * 180) / Math.PI + 90; onChange(fromHsv((a + 360) % 360, Math.max(0.05, hsv.s), Math.max(0.05, hsv.v)), done); }
    else { const u = Math.max(0, Math.min(1, (x + inner / 2) / inner)), v = Math.max(0, Math.min(1, 1 - (y + inner / 2) / inner)); onChange(fromHsv(H, u, v), done); }
  };
  const ang = ((H - 90) * Math.PI) / 180;
  return (
    <div ref={el} className="pt-disc" style={{ width: ring, height: ring }} data-ui
      onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = null; at(e, false); }}
      onPointerMove={(e) => { if (drag.current) at(e, false); }} onPointerUp={(e) => { if (drag.current) at(e, true); drag.current = null; }}>
      <div className="pt-disc-ring" style={{ width: ring, height: ring, WebkitMask: `radial-gradient(circle, transparent ${rIn}px, #000 ${rIn + 1}px)`, mask: `radial-gradient(circle, transparent ${rIn}px, #000 ${rIn + 1}px)` }} />
      <div className="pt-disc-sq" style={{ width: inner, height: inner, left: R - inner / 2, top: R - inner / 2, background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${fromHsv(H, 1, 1)})` }} />
      <div className="pt-disc-knob" style={{ left: R + Math.cos(ang) * (R - 13) - 10, top: R + Math.sin(ang) * (R - 13) - 10, background: fromHsv(H, 1, 1) }} />
      <div className="pt-disc-knob" style={{ left: R - inner / 2 + hsv.s * inner - 10, top: R - inner / 2 + (1 - hsv.v) * inner - 10, background: color }} />
    </div>
  );
}

export function Sheet({ title, onClose, children, right, className }: { title: string; onClose: () => void; children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className={'pt-sheet ' + (className ?? '')} role="dialog" aria-label={title} data-ui>
      <div className="pt-sheet-head"><h2>{title}</h2>{right}<button className="ed-done" onClick={onClose}>OK</button></div>
      <div className="pt-sheet-body">{children}</div>
    </div>
  );
}
