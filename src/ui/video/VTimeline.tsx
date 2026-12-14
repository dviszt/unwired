// Premiere-style multi-track timeline on one canvas: ruler with markers and in/out range, video tracks above audio
// tracks, clips with filmstrips and waveforms, transitions, keyframes, playhead and snapping.
// Touch: tap selects / seeks, drag scrolls, hold a clip to move it, drag its edges to trim (per tool), pinch to zoom,
// tap with the blade to split. Track headers on the left lock, mute, hide and solo.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Asset } from '../../doc/model';
import { end, moveClip, onTrack, roll, slide, slip, snap, snapPoints, splitClip, trimEnd, trimStart, vid } from '../../video/edit';
import { stripOf, waveOf, pictureOf } from '../../video/thumbs';
import type { VClip, VSeq, VTrack } from '../../video/types';
import type { VStrings } from './vstrings';
import { IconLock, IconEye, IconEyeOff, IconMusic } from '../icons';

export type Tool = 'select' | 'blade' | 'ripple' | 'roll' | 'slip' | 'slide';
const RULER = 26, HEAD = 58, EDGE = 16;
// tracks with nothing on them shrink to a thin strip (they can still take clips)
let emptyIds = new Set<string>();
const rowH = (t: VTrack) => (emptyIds.has(t.id) ? 18 : t.kind === 'video' ? 46 : 34);
const COLORS: Record<VClip['kind'], string> = { motion: '#5a2742', video: '#27445a', image: '#2c4a3a', audio: '#1d3340', text: '#3a2f6b', solid: '#4a2c3a', adjust: '#34373f' };
const LABELS = ['#27445a', '#5a2742', '#5a4327', '#2c5a37', '#3a2f6b', '#5a2727', '#275a58', '#4f5a27'];
export const fmtTC = (t: number, fps: number) => { const f = Math.floor(t * fps + 1e-6), s = Math.floor(f / fps); return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}:${String(f % fps).padStart(2, '0')}`; };

interface Props {
  seq: VSeq; t: number; sel: string | null; tool: Tool; magnet: boolean; zoom: number; projectId: string; assets: Asset[]; S: VStrings;
  onZoom: (z: number) => void; onSeek: (t: number) => void; onSelect: (id: string | null) => void;
  onChange: (s: VSeq, label: string, key?: string) => void; onEnd: () => void; onTrack: (t: VTrack) => void; onHeight?: (h: number) => void;
}
type Drag =
  | { m: 'pan'; x: number; y: number; sx: number; sy: number }
  | { m: 'scrub' }
  | { m: 'move' | 'slip' | 'slide'; id: string; x: number; y: number; base: VSeq; start: number; key: string }
  | { m: 'trimL' | 'trimR' | 'rollL' | 'rollR'; id: string; x: number; base: VSeq; key: string }
  | { m: 'pending'; id: string; x: number; y: number; t0: number; timer: ReturnType<typeof setTimeout> }
  | { m: 'pinch'; d0: number; z0: number; mid: number; sx: number };

export function VTimeline(p: Props) {
  emptyIds = new Set(p.seq.tracks.filter((t) => !p.seq.clips.some((c) => c.track === t.id)).map((t) => t.id));
  const contentH = RULER + p.seq.tracks.reduce((a, t) => a + rowH(t) + 2, 0) + 4;
  useEffect(() => { p.onHeight?.(contentH); }, [contentH]); // eslint-disable-line react-hooks/exhaustive-deps
  const host = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 300, h: 200 });
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [snapAt, setSnapAt] = useState<number | null>(null);
  const [, redraw] = useState(0);
  const P = useRef(p); P.current = p;
  const sc = useRef(scroll); sc.current = scroll;
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<Drag | null>(null);
  useLayoutEffect(() => { const el = host.current; if (!el) return; const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect(); }, []);
  const W = Math.max(1, size.w - HEAD), H = size.h;
  const x2t = (x: number) => (x + sc.current.x) / P.current.zoom, t2x = (t: number) => t * P.current.zoom - sc.current.x;
  const rows = () => { let y = RULER - sc.current.y; return P.current.seq.tracks.map((t) => { const r = { t, y, h: rowH(t) }; y += r.h + 2; return r; }); };
  const total = () => Math.max(...P.current.seq.clips.map(end), 10) + 10;
  const clampScroll = (s: { x: number; y: number }) => { const rs = P.current.seq.tracks.reduce((a, t) => a + rowH(t) + 2, 0); return { x: Math.max(0, Math.min(total() * P.current.zoom - W * 0.5, s.x)), y: Math.max(0, Math.min(Math.max(0, rs + RULER - H + 8), s.y)) }; };
  // keep the playhead in view while playing
  useEffect(() => { const x = t2x(p.t); if (x > W - 30 || x < 0) setScroll((s) => clampScroll({ ...s, x: p.t * p.zoom - W * 0.3 })); }, [p.t]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- drawing ----
  useEffect(() => {
    const c = cv.current; if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, W, H);
    const { seq, zoom, sel } = p;
    const again = () => redraw((n) => n + 1);
    for (const r of rows()) {
      if (r.y > H || r.y + r.h < RULER) continue;
      g.fillStyle = r.t.kind === 'video' ? '#121318' : '#101216'; g.fillRect(0, r.y, W, r.h);
      for (const cl of onTrack(seq, r.t.id)) {
        const x0 = t2x(cl.start), x1 = t2x(end(cl)); if (x1 < 0 || x0 > W) continue;
        const cw = Math.max(2, x1 - x0), on = cl.id === sel;
        g.save(); g.beginPath(); (g as any).roundRect(x0 + 0.5, r.y + 1, cw - 1, r.h - 2, 4); g.clip();
        g.fillStyle = cl.label != null ? LABELS[cl.label % 8] : COLORS[cl.kind]; g.fillRect(x0, r.y, cw, r.h);
        const a = cl.asset ? p.assets.find((x) => x.id === cl.asset) : null;
        if (a && cl.kind === 'video') {
          const st = stripOf(p.projectId, a, again);
          if (st) { const fw = (st.w / st.h) * (r.h - 2); for (let x = Math.max(x0, x0 - ((x0 % fw) + fw) % fw); x < x1; x += fw) { const tm = cl.reverse ? cl.src + (x1 - x) / zoom * cl.speed : cl.src + ((x - x0) / zoom) * (cl.speed || 0); const i = Math.max(0, Math.min(st.n - 1, Math.floor((tm / st.dur) * st.n))); g.drawImage(st.bmp, i * st.w, 0, st.w, st.h, x, r.y + 1, fw, r.h - 2); } g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x0, r.y, cw, r.h); }
        }
        if (a && cl.kind === 'image') { const b = pictureOf(p.projectId, a, again); if (b) { const fw = (b.width / b.height) * (r.h - 2); for (let x = x0; x < x1; x += fw) g.drawImage(b, x, r.y + 1, fw, r.h - 2); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x0, r.y, cw, r.h); } }
        if (cl.kind === 'audio' || (cl.kind === 'video' && !cl.muted && r.t.kind === 'audio')) {
          const wa = a ? waveOf(p.projectId, p.assets.find((x) => x.id === (cl.clean ?? cl.asset)) ?? a, again) : null;
          if (wa) { g.strokeStyle = cl.clean ? '#8fd06a' : '#6fb3d9'; g.lineWidth = 1; g.beginPath(); const mid = r.y + r.h / 2 + 4, amp = (r.h - 14) / 2; for (let x = Math.max(0, x0); x < Math.min(W, x1); x += 1.5) { const m = cl.reverse ? cl.src + (x1 - x) / zoom * cl.speed : cl.src + ((x - x0) / zoom) * cl.speed; const v = wa[Math.floor(m * 50)] ?? 0; g.moveTo(x, mid - v * amp); g.lineTo(x, mid + v * amp); } g.stroke(); }
        }
        if (cl.kind === 'video' && !cl.muted && cl.asset && r.t.kind === 'video') { const wa = a ? waveOf(p.projectId, a, again) : null; if (wa) { g.fillStyle = 'rgba(111,179,217,.55)'; const base = r.y + r.h - 2; for (let x = Math.max(0, x0); x < Math.min(W, x1); x += 2) { const m = cl.src + ((x - x0) / zoom) * cl.speed; const v = wa[Math.floor(m * 50)] ?? 0; g.fillRect(x, base - v * 12, 1.5, v * 12); } } }
        // fades as ramps
        if (cl.fadeIn || cl.fadeOut) { g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x0, r.y + r.h - 2); g.lineTo(x0 + (cl.fadeIn ?? 0) * zoom, r.y + 3); g.lineTo(x1 - (cl.fadeOut ?? 0) * zoom, r.y + 3); g.lineTo(x1, r.y + r.h - 2); g.stroke(); }
        g.fillStyle = '#f4f1ea'; g.font = '600 11px Inter, sans-serif'; g.textBaseline = 'top';
        const badge = [cl.speed === 0 ? '❚❚' : cl.ramp ? '↗' : cl.speed !== 1 ? `${+cl.speed.toFixed(2)}×` : '', cl.reverse ? '◀' : '', cl.muted && cl.kind === 'video' ? '×♪' : '', cl.grade ? '◐' : '', cl.effects.length ? 'fx' : ''].filter(Boolean).join(' ');
        const label = (cl.kind === 'text' ? '' : '') + (cl.text ? cl.text.text.split('\n')[0] : cl.name);
        g.save(); g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = 3; g.fillText(label, Math.max(x0, 0) + 6, r.y + 4, Math.max(10, cw - 12)); if (badge && cw > 60) { g.font = "500 10px 'JetBrains Mono', monospace"; g.fillText(badge, Math.max(x0, 0) + 6, r.y + 18, cw - 12); } g.restore();
        // keyframes of the selected clip
        if (on) for (const pr of Object.values(cl.props)) for (const k of pr.k ?? []) { const kx = x0 + k.t * zoom; if (kx < x0 || kx > x1) continue; g.fillStyle = '#d4ff3a'; g.save(); g.translate(kx, r.y + r.h - 8); g.rotate(Math.PI / 4); g.fillRect(-3.5, -3.5, 7, 7); g.restore(); }
        g.restore();
        if (cl.trans) { const tw = Math.max(8, cl.trans.dur * zoom); g.fillStyle = 'rgba(212,255,58,.85)'; g.beginPath(); g.moveTo(x0 - tw / 2, r.y + 2); g.lineTo(x0 + tw / 2, r.y + r.h - 2); g.lineTo(x0 + tw / 2, r.y + 2); g.lineTo(x0 - tw / 2, r.y + r.h - 2); g.closePath(); g.globalAlpha = 0.55; g.fill(); g.globalAlpha = 1; }
        if (on) {
          g.strokeStyle = '#d4ff3a'; g.lineWidth = 2; g.beginPath(); (g as any).roundRect(x0 + 1, r.y + 1.5, cw - 2, r.h - 3, 4); g.stroke();
          g.fillStyle = '#d4ff3a'; g.fillRect(x0 + 1, r.y + r.h / 2 - 9, 5, 18); g.fillRect(x1 - 6, r.y + r.h / 2 - 9, 5, 18);
        }
      }
      if (r.t.locked) { g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, r.y, W, r.h); }
      if (r.t.hidden || r.t.muted) { g.fillStyle = 'rgba(11,11,15,.45)'; g.fillRect(0, r.y, W, r.h); }
    }
    // ruler
    g.fillStyle = '#16171c'; g.fillRect(0, 0, W, RULER);
    if (seq.inOut) { const a = t2x(seq.inOut[0]), b = t2x(seq.inOut[1]); g.fillStyle = 'rgba(212,255,58,.16)'; g.fillRect(a, 0, b - a, H); g.fillStyle = '#d4ff3a'; g.fillRect(a, 0, Math.max(1, b - a), 3); }
    const steps = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300], step = steps.find((s) => s * zoom >= 70) ?? 600;
    g.fillStyle = '#a3a8b0'; g.font = "500 10px 'JetBrains Mono', monospace"; g.textBaseline = 'middle';
    for (let tt = Math.floor(x2t(0) / step) * step; t2x(tt) < W; tt += step) {
      const x = t2x(tt); g.fillRect(x, RULER - 8, 1, 8);
      for (let k = 1; k < 5; k++) g.fillRect(x + (k * step * zoom) / 5, RULER - 4, 1, 4);
      const s = Math.round(tt * 1000) / 1000, label = step < 1 ? `${Math.floor(s)}:${String(Math.round((s % 1) * seq.fps)).padStart(2, '0')}f` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
      g.fillText(label, x + 3, 9);
    }
    for (const m of seq.markers) { const x = t2x(m.t); g.fillStyle = '#ff8a73'; g.beginPath(); g.moveTo(x - 5, RULER - 10); g.lineTo(x + 5, RULER - 10); g.lineTo(x, RULER - 2); g.fill(); g.fillRect(x - 0.5, RULER, 1, H); }
    if (snapAt != null) { g.fillStyle = 'rgba(212,255,58,.9)'; g.fillRect(t2x(snapAt) - 0.5, 0, 1, H); }
    const px = t2x(p.t); g.fillStyle = '#d4ff3a'; g.fillRect(px - 1, 0, 2, H); g.beginPath(); g.moveTo(px - 7, 0); g.lineTo(px + 7, 0); g.lineTo(px + 7, 10); g.lineTo(px, 16); g.lineTo(px - 7, 10); g.fill();
  });

  // ---- input ----
  const hit = (x: number, y: number): { clip: VClip | null; edge: 'L' | 'R' | null; ruler: boolean; track: VTrack | null } => {
    if (y < RULER) return { clip: null, edge: null, ruler: true, track: null };
    const r = rows().find((q) => y >= q.y && y < q.y + q.h + 2); if (!r) return { clip: null, edge: null, ruler: false, track: null };
    const t = x2t(x), z = P.current.zoom, list = onTrack(P.current.seq, r.t.id);
    // edges first (so short clips can still be trimmed)
    for (const c of list) { const x0 = t2x(c.start), x1 = t2x(end(c)); if (Math.abs(x - x0) < EDGE && x < x0 + (x1 - x0) / 2 && (c.id === P.current.sel || x1 - x0 > 50)) return { clip: c, edge: 'L', ruler: false, track: r.t }; if (Math.abs(x - x1) < EDGE && x > x0 + (x1 - x0) / 2 && (c.id === P.current.sel || x1 - x0 > 50)) return { clip: c, edge: 'R', ruler: false, track: r.t }; }
    const c = list.find((q) => t >= q.start && t < end(q)) ?? null; void z;
    return { clip: c, edge: null, ruler: false, track: r.t };
  };
  const trackAt = (y: number) => rows().find((q) => y >= q.y - 1 && y < q.y + q.h + 2)?.t ?? null;
  const local = (e: React.PointerEvent | PointerEvent) => { const b = cv.current!.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const snapT = (t: number, len: number, except?: string) => {
    if (!P.current.magnet) { setSnapAt(null); return t; }
    const r = snap(t, snapPoints(P.current.seq, P.current.t, except), 12 / P.current.zoom, len); setSnapAt(r.at); return r.t;
  };
  const down = (e: React.PointerEvent) => {
    const q = local(e); ptrs.current.set(e.pointerId, q);
    try { cv.current!.setPointerCapture(e.pointerId); } catch { /* fine */ }
    if (ptrs.current.size === 2) {
      if (drag.current?.m === 'pending') clearTimeout(drag.current.timer);
      const [a, b] = [...ptrs.current.values()]; drag.current = { m: 'pinch', d0: Math.abs(a.x - b.x) + 1, z0: P.current.zoom, mid: (a.x + b.x) / 2, sx: sc.current.x }; return;
    }
    const h = hit(q.x, q.y), pp = P.current;
    if (h.ruler) { drag.current = { m: 'scrub' }; pp.onSeek(Math.max(0, snapT(x2t(q.x), 0))); return; }
    if (h.clip && !h.track?.locked) {
      const key = vid('g');
      if (pp.tool === 'blade') { const T = pp.magnet && Math.abs(t2x(pp.t) - q.x) < 14 ? pp.t : x2t(q.x); pp.onChange(splitClip(pp.seq, h.clip.id, T), 'blade'); pp.onEnd(); drag.current = null; return; }
      if (h.edge) {
        pp.onSelect(h.clip.id);
        const m = pp.tool === 'roll' ? (h.edge === 'L' ? 'rollL' : 'rollR') : h.edge === 'L' ? 'trimL' : 'trimR';
        drag.current = { m, id: h.clip.id, x: q.x, base: pp.seq, key }; return;
      }
      if (pp.tool === 'slip' || pp.tool === 'slide') { pp.onSelect(h.clip.id); drag.current = { m: pp.tool, id: h.clip.id, x: q.x, y: q.y, base: pp.seq, start: h.clip.start, key }; return; }
      const id = h.clip.id, start = h.clip.start;
      const timer = setTimeout(() => { if (drag.current?.m === 'pending') { navigator.vibrate?.(10); P.current.onSelect(id); drag.current = { m: 'move', id, x: q.x, y: q.y, base: P.current.seq, start, key }; redraw((n) => n + 1); } }, 260);
      drag.current = { m: 'pending', id, x: q.x, y: q.y, t0: e.timeStamp, timer }; return;
    }
    drag.current = { m: 'pending', id: '', x: q.x, y: q.y, t0: e.timeStamp, timer: setTimeout(() => {}, 0) };
  };
  const move = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    const q = local(e); ptrs.current.set(e.pointerId, q);
    const d = drag.current, pp = P.current; if (!d) return;
    if (d.m === 'pinch') { const [a, b] = [...ptrs.current.values()]; if (!b) return; const z = Math.max(4, Math.min(1200, (d.z0 * (Math.abs(a.x - b.x) + 1)) / d.d0)); const tMid = (d.mid + d.sx) / d.z0; pp.onZoom(z); setScroll(clampScroll({ x: tMid * z - (a.x + b.x) / 2, y: sc.current.y })); return; }
    if (d.m === 'pending') { if (Math.hypot(q.x - d.x, q.y - d.y) > 7) { clearTimeout(d.timer); drag.current = { m: 'pan', x: q.x, y: q.y, sx: sc.current.x, sy: sc.current.y }; } return; }
    if (d.m === 'pan') { setScroll(clampScroll({ x: d.sx - (q.x - d.x), y: d.sy - (q.y - d.y) })); return; }
    if (d.m === 'scrub') { pp.onSeek(Math.max(0, snapT(x2t(q.x), 0))); return; }
    const c = d.base.clips.find((x) => x.id === d.id); if (!c) return;
    const dt = (q.x - d.x) / pp.zoom;
    if (d.m === 'move') { const tr = trackAt(q.y) ?? { id: c.track } as VTrack; const T = snapT(Math.max(0, c.start + dt), c.dur, c.id); pp.onChange(moveClip(d.base, c.id, T, tr.id), 'move', d.key); return; }
    if (d.m === 'slip') { pp.onChange(slip(d.base, c.id, -dt * (c.speed || 1)), 'slip', d.key); return; }
    if (d.m === 'slide') { pp.onChange(slide(d.base, c.id, dt), 'slide', d.key); return; }
    if (d.m === 'trimL') { const T = snapT(c.start + dt, 0, c.id); pp.onChange(trimStart(d.base, c.id, T, pp.tool === 'ripple'), 'trim', d.key); return; }
    if (d.m === 'trimR') { const T = snapT(end(c) + dt, 0, c.id); pp.onChange(trimEnd(d.base, c.id, T, pp.tool === 'ripple'), 'trim', d.key); return; }
    if (d.m === 'rollR') { pp.onChange(roll(d.base, c.id, snapT(end(c) + dt, 0, c.id)), 'roll', d.key); return; }
    if (d.m === 'rollL') { const prev = onTrack(d.base, c.track).filter((x) => end(x) <= c.start + 0.03).pop(); if (prev) pp.onChange(roll(d.base, prev.id, snapT(c.start + dt, 0, c.id)), 'roll', d.key); else pp.onChange(trimStart(d.base, c.id, c.start + dt), 'trim', d.key); }
  };
  const up = (e: React.PointerEvent) => {
    const q = local(e); ptrs.current.delete(e.pointerId);
    const d = drag.current, pp = P.current;
    if (d?.m === 'pinch') { if (ptrs.current.size === 0) drag.current = null; return; }
    if (d?.m === 'pending') {
      clearTimeout(d.timer);
      if (d.id) pp.onSelect(d.id);
      else { pp.onSelect(null); pp.onSeek(Math.max(0, x2t(q.x))); }
    }
    if (d && d.m !== 'pan' && d.m !== 'scrub' && d.m !== 'pending') pp.onEnd();
    drag.current = null; setSnapAt(null);
  };
  const wheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) { const z = Math.max(4, Math.min(1200, p.zoom * Math.exp(-e.deltaY * 0.01))); const q = local(e as any), tm = x2t(q.x); p.onZoom(z); setScroll(clampScroll({ x: tm * z - q.x, y: scroll.y })); }
    else setScroll(clampScroll({ x: scroll.x + (e.shiftKey ? e.deltaY : e.deltaX), y: scroll.y + (e.shiftKey ? 0 : e.deltaY) }));
  };
  const S = p.S;
  return (
    <div className="vt" ref={host}>
      <div className="vt-heads" style={{ width: HEAD }}>
        <div style={{ height: RULER }} className="vt-corner">{fmtTC(p.t, p.seq.fps).slice(3)}</div>
        <div style={{ transform: `translateY(${-scroll.y}px)` }}>
          {p.seq.tracks.map((t) => (
            <div key={t.id} className={'vt-head ' + t.kind + (emptyIds.has(t.id) ? ' empty' : '')} style={{ height: rowH(t), marginBottom: 2 }}>
              <button className="vt-name" onClick={() => p.onTrack(t)} aria-label={`${t.name}: ${S.track.lock}, ${S.track.mute}…`}>{t.name}{t.kind === 'audio' && <IconMusic width={11} height={11} />}</button>
              <span className="vt-states">
                {t.locked && <IconLock width={12} height={12} />}
                {t.kind === 'video' ? (t.hidden ? <IconEyeOff width={12} height={12} /> : <IconEye width={12} height={12} style={{ opacity: 0.35 }} />) : t.muted ? <b>M</b> : null}
                {t.solo && <b>S</b>}
              </span>
            </div>
          ))}
        </div>
      </div>
      <canvas ref={cv} className="vt-canvas" style={{ left: HEAD, width: W, height: H }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel} onContextMenu={(e) => e.preventDefault()} />
    </div>
  );
}
