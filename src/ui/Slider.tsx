// Develop slider, modelled on mobile photo editors:
// - relative drag: touching the track never jumps the value; horizontal drags adjust, vertical ones scroll the panel
// - move the finger up while dragging for fine control (¼ speed beyond 48 px)
// - double tap resets; a haptic tick marks the default; tap the number to type a value
// - colour tracks show what the slider does (temperature, tint, saturation)
// - onActive(true/false) lets the screen hide everything else while dragging
import { useRef, useState } from 'react';
import { formatSigned, useT } from '../i18n';

export type Track = 'neutral' | 'temp' | 'tint' | 'sat' | 'hue';
const TRACKS: Record<Exclude<Track, 'neutral'>, string> = {
  temp: 'linear-gradient(90deg, #3D7BFF, #9AA6B8 50%, #FFB23D)',
  tint: 'linear-gradient(90deg, #39C46A, #9AA6B8 50%, #E04DD0)',
  sat: 'linear-gradient(90deg, #8A8D93, #FF5A3C 40%, #FFD23D 60%, #3DC3FF 80%, #B14DFF)',
  hue: 'linear-gradient(90deg, #FF3B3B, #FFD23D 17%, #3BFF5A 33%, #3BFFF5 50%, #3B5AFF 67%, #E03BFF 83%, #FF3B3B)'
};

interface Props {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  digits?: number;
  defaultValue?: number;
  track?: Track;
  trackCss?: string; // custom gradient, e.g. for a colour band
  hidden?: boolean;
  onChange: (v: number) => void;
  onEnd: () => void;
  onActive?: (active: boolean) => void;
}

export function Slider({ id, label, value, min, max, step = 1, digits = 0, defaultValue = 0, track = 'neutral', trackCss, hidden, onChange, onEnd, onActive }: Props) {
  const t = useT();
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; lastX: number; v: number; axis: 'x' | 'y' | null } | null>(null);
  const lastTap = useRef(0);
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(false); // under the finger: no easing; otherwise (reset, presets, undo) glide
  const range = max - min;
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  const pct = (v: number) => ((v - min) / range) * 100;
  const zeroPct = pct(Math.min(max, Math.max(min, defaultValue)));
  const valPct = pct(value);

  const set = (v: number) => {
    const nv = clamp(v);
    if (nv === value) return;
    if ((value - defaultValue) * (nv - defaultValue) <= 0) navigator.vibrate?.(6);
    onChange(nv);
  };

  const finish = (moved: boolean) => { if (moved) { onEnd(); onActive?.(false); } drag.current = null; setDragging(false); };

  const onPointerDown = (e: React.PointerEvent) => {
    const now = performance.now();
    if (now - lastTap.current < 300) { onChange(defaultValue); onEnd(); lastTap.current = 0; drag.current = null; return; }
    lastTap.current = now;
    drag.current = { x: e.clientX, y: e.clientY, lastX: e.clientX, v: value, axis: null };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !trackRef.current) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (d.axis === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      d.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      if (d.axis === 'y') { drag.current = null; return; } // let the panel scroll
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      d.x = e.clientX; d.y = e.clientY; d.lastX = e.clientX;
      lastTap.current = 0;
      onActive?.(true); setDragging(true);
      return;
    }
    // Incremental: each movement adds to the running value, so switching to fine mode never makes the thumb jump.
    const w = trackRef.current.getBoundingClientRect().width;
    const fine = Math.abs(e.clientY - d.y) > 48 ? 0.25 : 1;
    d.v = Math.min(max, Math.max(min, d.v + ((e.clientX - d.lastX) / w) * range * fine));
    d.lastX = e.clientX;
    set(d.v);
  };
  const onPointerUp = () => finish(drag.current?.axis === 'x');

  const onKey = (e: React.KeyboardEvent) => {
    const big = range / 10;
    const map: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: big, PageDown: -big };
    if (e.key === 'Home') { onChange(defaultValue); onEnd(); e.preventDefault(); return; }
    if (e.key in map) { set(value + map[e.key]); onEnd(); e.preventDefault(); }
  };

  const commitTyped = (s: string) => {
    setEditing(false);
    const n = Number(s.replace(',', '.').replace('−', '-').replace(/\s/g, ''));
    if (Number.isFinite(n)) { onChange(clamp(n)); onEnd(); }
  };

  const shown = min < 0 ? formatSigned(t.lang, value, digits) : new Intl.NumberFormat(t.lang, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  const lo = Math.min(zeroPct, valPct), hi = Math.max(zeroPct, valPct);
  const changed = value !== defaultValue;
  const gap = 14;
  const glide = dragging ? 'none' : 'left .22s cubic-bezier(.2,.8,.2,1), width .22s cubic-bezier(.2,.8,.2,1), clip-path .22s cubic-bezier(.2,.8,.2,1), box-shadow .18s'; // px of track left free around the round thumb
  const trackBg = trackCss ?? (track === 'neutral' ? '#4A4E56' : TRACKS[track]);
  const seg = (side: 'l' | 'r') => (
    <div style={{ position: 'absolute', left: 0, right: 0, top: 17, height: 2, background: trackBg, opacity: track === 'neutral' && !trackCss ? 1 : 0.9,
      clipPath: side === 'l' ? `inset(0 calc(${100 - valPct}% + ${gap}px) 0 0)` : `inset(0 0 0 calc(${valPct}% + ${gap}px))`, transition: glide }} />
  );
  return (
    <div className={'slider' + (dragging ? ' active' : '')} style={{ opacity: hidden ? 0 : 1, pointerEvents: hidden ? 'none' : undefined, transition: 'opacity .15s' }}>
      <div className="slider-row">
        <label id={`${id}-l`} htmlFor={id}>{label}</label>
        {editing ? (
          <input autoFocus inputMode="decimal" defaultValue={String(value).replace('.', t.lang === 'hu' ? ',' : '.')} aria-label={label}
            onBlur={(e) => commitTyped(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') commitTyped(e.currentTarget.value); if (e.key === 'Escape') setEditing(false); }}
            style={{ width: 64, height: 26, textAlign: 'right', background: 'var(--surface-2)', border: 0, borderRadius: 'var(--radius-sm)', fontSize: 15, color: 'var(--bone)', padding: '0 6px' }} />
        ) : (
          <button className={'slider-val' + (changed ? ' changed' : '')} onClick={() => setEditing(true)} aria-label={`${label}: ${shown}`}>{shown}</button>
        )}
      </div>
      <div ref={trackRef} id={id} role="slider" tabIndex={0} aria-labelledby={`${id}-l`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={shown}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => finish(drag.current?.axis === 'x')} onKeyDown={onKey}
        style={{ position: 'relative', height: 36, touchAction: 'pan-y', cursor: 'ew-resize' }}>
        {seg('l')}{seg('r')}
        {track === 'neutral' && !trackCss && changed && <div style={{ position: 'absolute', left: `${lo}%`, width: `${hi - lo}%`, top: 17, height: 2, background: 'var(--bone)',
          clipPath: valPct > zeroPct ? `inset(0 ${gap}px 0 0)` : `inset(0 0 0 ${gap}px)`, transition: glide }} />}
        <div style={{ position: 'absolute', left: `${valPct}%`, top: 7, width: 22, height: 22, marginLeft: -11, borderRadius: '50%', boxShadow: `inset 0 0 0 2px ${changed ? 'var(--volt)' : 'var(--bone)'}`, transition: glide }} />
      </div>
    </div>
  );
}
