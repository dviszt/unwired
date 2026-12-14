// Bipolar slider. Drag horizontally; move the finger up while dragging for fine control (¼ speed beyond 48 px).
// Double tap resets. A light haptic tick marks the zero point. Keyboard: arrows, Page Up/Down, Home (reset).
import { useRef } from 'react';
import { formatSigned, useT } from '../i18n';

interface Props {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  digits?: number;
  defaultValue?: number;
  onChange: (v: number) => void;
  onEnd: () => void;
}

export function Slider({ id, label, value, min, max, step = 1, digits = 0, defaultValue = 0, onChange, onEnd }: Props) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; v: number; moved: boolean } | null>(null);
  const lastTap = useRef(0);
  const range = max - min;
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  const pct = (v: number) => ((v - min) / range) * 100;
  const zeroPct = pct(Math.min(max, Math.max(min, defaultValue)));
  const valPct = pct(value);

  const set = (v: number) => {
    const nv = clamp(v);
    if (nv === value) return;
    if ((value - defaultValue) * (nv - defaultValue) <= 0 && nv !== value) navigator.vibrate?.(6);
    onChange(nv);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const now = performance.now();
    if (now - lastTap.current < 300) { onChange(defaultValue); onEnd(); lastTap.current = 0; drag.current = null; return; }
    lastTap.current = now;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, v: value, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !track.current) return;
    const w = track.current.getBoundingClientRect().width;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    const fine = Math.abs(e.clientY - d.y) > 48 ? 0.25 : 1;
    set(d.v + (dx / w) * range * fine);
  };
  const onPointerUp = () => { if (drag.current?.moved) onEnd(); drag.current = null; };

  const onKey = (e: React.KeyboardEvent) => {
    const big = range / 10;
    const map: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: big, PageDown: -big };
    if (e.key === 'Home') { onChange(defaultValue); onEnd(); e.preventDefault(); return; }
    if (e.key in map) { set(value + map[e.key]); onEnd(); e.preventDefault(); }
  };

  const shown = formatSigned(t.lang, value, digits);
  const lo = Math.min(zeroPct, valPct), hi = Math.max(zeroPct, valPct);
  return (
    <div className="slider">
      <div className="slider-row">
        <label id={`${id}-l`} htmlFor={id}>{label}</label>
        <span className={'slider-val' + (value !== defaultValue ? ' changed' : '')}>{shown}</span>
      </div>
      <div ref={track} id={id} role="slider" tabIndex={0} aria-labelledby={`${id}-l`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={shown}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={onKey}
        style={{ position: 'relative', height: 32, touchAction: 'pan-y', cursor: 'ew-resize' }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 14, height: 4, borderRadius: 2, background: 'var(--surface-2)' }} />
        <div style={{ position: 'absolute', left: `${lo}%`, width: `${hi - lo}%`, top: 14, height: 4, background: 'var(--volt)' }} />
        <div style={{ position: 'absolute', left: `${zeroPct}%`, top: 10, width: 2, height: 12, marginLeft: -1, background: 'var(--text-muted)' }} />
        <div style={{ position: 'absolute', left: `${valPct}%`, top: 5, width: 22, height: 22, marginLeft: -11, borderRadius: 3, background: 'var(--bone)', boxShadow: '0 0 0 2px var(--surface-0)' }} />
      </div>
    </div>
  );
}
