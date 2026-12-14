// Tone curve editor: drag points, tap the curve to add one, double tap a point to remove it. Endpoints move vertically.
import { useMemo, useRef, useState } from 'react';
import { sampleCurve, IDENTITY_CURVE, type Curve } from '../doc/params';
import { useT } from '../i18n';
import { IconReset } from './icons';

type Ch = 'rgb' | 'r' | 'g' | 'b';
const COLORS: Record<Ch, string> = { rgb: '#F4F1EA', r: '#FF5A3C', g: '#5BD46A', b: '#5B8CFF' };

export function CurveEditor({ curve, onChange, onEnd, onActive }: { curve?: Curve; onChange: (c: Curve) => void; onEnd: () => void; onActive?: (a: boolean) => void }) {
  const t = useT();
  const c = curve ?? IDENTITY_CURVE;
  const [ch, setCh] = useState<Ch>('rgb');
  const box = useRef<SVGSVGElement>(null);
  const drag = useRef<{ idx: number } | null>(null);
  const lastTap = useRef<{ idx: number; at: number } | null>(null);
  const pts = c[ch];
  const W = 300, H = 180;
  const path = useMemo(() => {
    const s = sampleCurve(pts, 64);
    return Array.from(s, (v, i) => `${i ? 'L' : 'M'}${(i / 63) * W} ${H - v * H}`).join('');
  }, [pts]);

  const toCurve = (e: React.PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))];
  };
  const set = (next: [number, number][]) => onChange({ ...c, [ch]: next });

  const down = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const [x, y] = toCurve(e);
    const r = box.current!.getBoundingClientRect();
    const hit = pts.findIndex(([px, py]) => Math.hypot((px - x) * r.width, (py - y) * r.height) < 22);
    const now = performance.now();
    if (hit >= 0) {
      if (lastTap.current && lastTap.current.idx === hit && now - lastTap.current.at < 300 && hit > 0 && hit < pts.length - 1) {
        set(pts.filter((_, i) => i !== hit)); onEnd(); lastTap.current = null; return;
      }
      lastTap.current = { idx: hit, at: now };
      drag.current = { idx: hit };
    } else if (pts.length < 12) {
      const next = [...pts, [x, sampleCurve(pts, 256)[Math.round(x * 255)]] as [number, number]].sort((a, b) => a[0] - b[0]);
      set(next);
      drag.current = { idx: next.findIndex((p) => p[0] === x) };
    }
    onActive?.(true);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const [x, y] = toCurve(e);
    const next = pts.map((p) => [...p] as [number, number]);
    const i = d.idx;
    if (i === 0) next[0] = [0, y];
    else if (i === next.length - 1) next[i] = [1, y];
    else next[i] = [Math.min(next[i + 1][0] - 0.02, Math.max(next[i - 1][0] + 0.02, x)), y];
    set(next);
  };
  const up = () => { if (drag.current) { drag.current = null; onEnd(); onActive?.(false); } };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div role="group" aria-label={t('develop.sub.curve')} style={{ display: 'flex', alignItems: 'center', gap: 18, justifyContent: 'center', padding: '2px 0 4px' }}>
        {(['rgb', 'r', 'g', 'b'] as Ch[]).map((k) => (
          <button key={k} className="ring" aria-pressed={ch === k} aria-label={k.toUpperCase()} onClick={() => setCh(k)}
            style={{ boxShadow: `inset 0 0 0 3px ${COLORS[k]}`, background: ch === k ? COLORS[k] : 'none' }} />
        ))}
        <span style={{ width: 1, height: 24, background: '#3A3E46' }} />
        <button className="icon-btn" aria-label={t('common.reset')} onClick={() => { set([[0, 0], [1, 1]]); onEnd(); }}><IconReset /></button>
      </div>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('develop.curve.hint')}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        style={{ width: '100%', height: 210, touchAction: 'none', background: 'rgba(0,0,0,.35)', borderRadius: 'var(--radius-md)', display: 'block' }}>
        {[1, 2, 3].map((i) => <g key={i}><line x1={(W * i) / 4} y1={0} x2={(W * i) / 4} y2={H} stroke="#3A3E46" strokeWidth={1} vectorEffect="non-scaling-stroke" /><line x1={0} y1={(H * i) / 4} x2={W} y2={(H * i) / 4} stroke="#3A3E46" strokeWidth={1} vectorEffect="non-scaling-stroke" /></g>)}
        <line x1={0} y1={H} x2={W} y2={0} stroke="#5A5F68" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        <path d={path} fill="none" stroke={COLORS[ch]} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {pts.map(([x, y], i) => <rect key={i} x={x * W - 6} y={H - y * H - 6} width={12} height={12} rx={6} fill="var(--surface-1)" stroke={COLORS[ch]} strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>{t('develop.curve.hint')}</p>
    </div>
  );
}
