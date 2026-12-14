// Editing operations on a sequence (pure functions: each returns a new sequence). Premiere's tools: blade (split),
// trim, ripple trim, roll, slip, slide, overwrite / insert, ripple delete, gaps, speed, reverse, freeze frame, detach
// audio, duplicate, snapping.
import type { Prop } from '../motion/types';
import { GRADE0, type VClip, type VSeq, type VTrack, type ClipKind } from './types';

export const vid = (p: string) => p + Math.random().toString(36).slice(2, 9);
export const EPS = 1e-4;
export const end = (c: VClip) => c.start + c.dur;
export const seqDuration = (s: VSeq) => Math.max(0.5, ...s.clips.map(end));
export const isVisual = (k: ClipKind) => k !== 'audio';
export const trackOf = (s: VSeq, id: string) => s.tracks.find((t) => t.id === id) ?? null;
export const onTrack = (s: VSeq, track: string) => s.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start);
const clone = (s: VSeq): VSeq => ({ ...s, clips: s.clips.map((c) => ({ ...c })), tracks: s.tracks.map((t) => ({ ...t })), markers: [...s.markers] });

export function newSeq(width: number, height: number, fps = 30): VSeq {
  return { width, height, fps, background: '#000000', markers: [], clips: [], music: null, duck: null, master: 100,
    tracks: [{ id: 'V2', kind: 'video', name: 'V2' }, { id: 'V1', kind: 'video', name: 'V1' }, { id: 'A1', kind: 'audio', name: 'A1' }, { id: 'A2', kind: 'audio', name: 'A2' }] };
}
export function addTrack(s: VSeq, kind: 'video' | 'audio'): VSeq {
  const n = s.tracks.filter((t) => t.kind === kind).length + 1, p = kind === 'video' ? 'V' : 'A';
  let id = `${p}${n}`; while (s.tracks.some((t) => t.id === id)) id = `${p}${Math.floor(Math.random() * 900) + 10}`;
  const t: VTrack = { id, kind, name: `${p}${n}` };
  const tracks = kind === 'video' ? [t, ...s.tracks] : [...s.tracks, t];
  return { ...s, tracks };
}
export function removeTrack(s: VSeq, id: string): VSeq {
  const t = trackOf(s, id); if (!t || s.tracks.filter((x) => x.kind === t.kind).length < 2) return s;
  return { ...s, tracks: s.tracks.filter((x) => x.id !== id), clips: s.clips.filter((c) => c.track !== id) };
}

// ---- time mapping (speed, ramps, reverse) ----
/** Media seconds played from the clip's start to clip time `t` (the integral of the speed). */
export function played(c: VClip, t: number): number {
  if (!c.ramp || c.ramp.length < 2) return Math.max(0, t) * c.speed;
  const r = c.ramp; let acc = 0, prevT = 0, prevV = r[0][1];
  const tt = Math.max(0, Math.min(c.dur, t));
  for (const [kt, kv] of r) {
    const a = Math.max(prevT, 0), b = Math.min(kt, tt);
    if (b > a) { const va = prevV + ((kv - prevV) * (a - prevT)) / Math.max(EPS, kt - prevT), vb = prevV + ((kv - prevV) * (b - prevT)) / Math.max(EPS, kt - prevT); acc += ((va + vb) / 2) * (b - a); }
    prevT = kt; prevV = kv; if (kt >= tt) break;
  }
  if (tt > prevT) acc += prevV * (tt - prevT);
  return acc;
}
export const span = (c: VClip) => played(c, c.dur);
/** Speed at clip time t. */
export function speedAt(c: VClip, t: number): number {
  if (!c.ramp || c.ramp.length < 2) return c.speed;
  const r = c.ramp; if (t <= r[0][0]) return r[0][1];
  for (let i = 1; i < r.length; i++) if (t <= r[i][0]) { const [t0, v0] = r[i - 1], [t1, v1] = r[i]; return v0 + ((v1 - v0) * (t - t0)) / Math.max(EPS, t1 - t0); }
  return r[r.length - 1][1];
}
/** Media time shown at timeline time T. */
export function mediaTime(c: VClip, T: number): number {
  const l = Math.max(0, Math.min(c.dur - EPS, T - c.start));
  return c.reverse ? c.src + span(c) - played(c, l) : c.src + played(c, l);
}
/** Longest the clip can be on the timeline with its current speed (media limit). */
export function maxDur(c: VClip): number {
  if (c.kind !== 'video' && c.kind !== 'audio') return 3600;
  const left = Math.max(0, (c.srcDur ?? 3600) - c.src), sp = c.ramp ? Math.max(0.05, span(c) / Math.max(EPS, c.dur)) : c.speed;
  return sp <= 0 ? 3600 : left / sp;
}

// ---- keyframes in clip time ----
function shiftProps(props: Record<string, Prop>, dt: number, from = -Infinity, to = Infinity): Record<string, Prop> {
  const out: Record<string, Prop> = {};
  for (const [k, p] of Object.entries(props)) {
    if (!p.k) { out[k] = p; continue; }
    const ks = p.k.filter((x) => x.t >= from - EPS && x.t <= to + EPS).map((x) => ({ ...x, t: x.t + dt }));
    out[k] = ks.length ? { ...p, k: ks } : { ...p, v: p.k.length ? p.k[p.k.length - 1].v : p.v, k: undefined };
  }
  return out;
}

// ---- overwrite: make room on a track ----
/** Removes, trims or splits clips on `track` so that [a, b) is free (except `keep`). */
export function clearRange(s: VSeq, track: string, a: number, b: number, keep?: string): VSeq {
  let out = clone(s);
  for (const c of onTrack(s, track)) {
    if (c.id === keep || end(c) <= a + EPS || c.start >= b - EPS) continue;
    if (c.start >= a - EPS && end(c) <= b + EPS) { out.clips = out.clips.filter((x) => x.id !== c.id); continue; }
    if (c.start < a && end(c) > b) { out = splitClip(out, c.id, b); out = trimEnd(out, c.id, a); continue; }
    if (c.start < a) out = trimEnd(out, c.id, a); else out = trimStart(out, c.id, b);
  }
  return out;
}

/** Blade: splits a clip at timeline time T. Returns the new sequence; the right half gets a new id. */
export function splitClip(s: VSeq, id: string, T: number, newId = vid('c')): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c || T <= c.start + 0.02 || T >= end(c) - 0.02) return s;
  const l = T - c.start, p = played(c, l), total = span(c);
  const left: VClip = { ...c, dur: l, fadeOut: 0, props: shiftProps(c.props, 0, -Infinity, l), ramp: c.ramp?.filter((r) => r[0] <= l) };
  const right: VClip = { ...c, id: newId, start: T, dur: c.dur - l, trans: null, fadeIn: 0, props: shiftProps(c.props, -l, l), ramp: c.ramp ? [[0, speedAt(c, l)], ...c.ramp.filter((r) => r[0] > l).map(([t, v]) => [t - l, v] as [number, number])] : undefined };
  if (c.reverse) { left.src = c.src + total - p; right.src = c.src; } else right.src = c.src + p;
  return { ...s, clips: s.clips.flatMap((x) => (x.id === id ? [left, right] : [x])) };
}
/** Splits every unlocked clip under the playhead (or only the given track). */
export function splitAll(s: VSeq, T: number, track?: string): VSeq {
  let out = s;
  for (const c of s.clips) if ((!track || c.track === track) && !trackOf(s, c.track)?.locked && c.start < T - 0.02 && end(c) > T + 0.02) out = splitClip(out, c.id, T);
  return out;
}

const neighbours = (s: VSeq, c: VClip) => { const list = onTrack(s, c.track); const i = list.findIndex((x) => x.id === c.id); return { prev: list[i - 1] ?? null, next: list[i + 1] ?? null, list }; };

/** Moves a clip's first frame to T (trim in). `ripple` keeps the end fixed relative to the next clips by shifting them. */
export function trimStart(s: VSeq, id: string, T: number, ripple = false): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  const { prev } = neighbours(s, c);
  const fixedSpeed = c.kind === 'video' || c.kind === 'audio';
  const lo = Math.max(prev && !ripple ? end(prev) : 0, fixedSpeed && !c.reverse && c.speed > 0 && !c.ramp ? c.start - c.src / c.speed : -Infinity, 0);
  const nT = Math.max(lo, Math.min(end(c) - 0.05, T)), d = nT - c.start;
  if (Math.abs(d) < EPS) return s;
  const out = clone(s);
  const cc = out.clips.find((x) => x.id === id)!;
  if (!cc.reverse) cc.src = Math.max(0, cc.src + d * (cc.ramp ? speedAt(cc, 0) : cc.speed));
  cc.props = shiftProps(cc.props, -d); cc.start = nT; cc.dur -= d;
  if (ripple) return shiftAfter({ ...out }, c.start, -d, id, true);
  return out;
}
/** Moves a clip's end to T (trim out). `ripple` shifts later clips so no gap opens / nothing is covered. */
export function trimEnd(s: VSeq, id: string, T: number, ripple = false): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  const { next } = neighbours(s, c);
  const hi = Math.min(next && !ripple ? next.start : Infinity, c.start + maxDur(c));
  const nT = Math.max(c.start + 0.05, Math.min(hi, T)), d = nT - end(c);
  if (Math.abs(d) < EPS) return s;
  const out = clone(s); out.clips.find((x) => x.id === id)!.dur += d;
  if (ripple) return shiftAfter(out, end(c) - EPS, d, id, true);
  return out;
}
/** Shifts all clips starting at/after T (on unlocked tracks) by d; with `allTracks` false only the clip's own track. */
export function shiftAfter(s: VSeq, T: number, d: number, except?: string, allTracks = true, track?: string): VSeq {
  const ex = s.clips.find((c) => c.id === except);
  const out = clone(s);
  for (const c of out.clips) {
    if (c.id === except || c.start < T - EPS || trackOf(s, c.track)?.locked) continue;
    if (!allTracks && c.track !== (track ?? ex?.track)) continue;
    c.start = Math.max(0, c.start + d);
  }
  if (allTracks) out.markers = out.markers.map((m) => (m.t >= T ? { ...m, t: Math.max(0, m.t + d) } : m));
  return out;
}
/** Roll edit: moves the cut between a clip and the next one on its track. */
export function roll(s: VSeq, id: string, T: number): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  const { next } = neighbours(s, c); if (!next || Math.abs(next.start - end(c)) > 0.02) return trimEnd(s, id, T);
  const lo = Math.max(c.start + 0.05, next.kind === 'video' && !next.reverse && next.speed > 0 ? next.start - next.src / next.speed : -Infinity);
  const hi = Math.min(end(next) - 0.05, c.start + maxDur(c));
  const t = Math.max(lo, Math.min(hi, T));
  let out = trimEnd({ ...s, clips: s.clips.map((x) => (x.id === next.id ? { ...x, start: 1e6 } : x)) }, id, t);
  out = { ...out, clips: out.clips.map((x) => (x.id === next.id ? next : x)) };
  return trimStart(out, next.id, t);
}
/** Slip: shows a different part of the media in the same slot. */
export function slip(s: VSeq, id: string, dSrc: number): VSeq {
  return { ...s, clips: s.clips.map((c) => (c.id !== id ? c : { ...c, src: Math.max(0, Math.min((c.srcDur ?? 3600) - span(c), c.src + dSrc)) })) };
}
/** Slide: moves the clip between its neighbours, which give up / take the time. */
export function slide(s: VSeq, id: string, d: number): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  const { prev, next } = neighbours(s, c);
  let dd = d;
  if (prev) dd = Math.max(dd, prev.start + 0.05 - c.start); else dd = Math.max(dd, -c.start);
  if (next) dd = Math.min(dd, end(next) - 0.05 - end(c));
  if (prev && Math.abs(end(prev) - c.start) < 0.02) dd = Math.min(dd, prev.start + maxDur(prev) - c.start);
  let out: VSeq = { ...s, clips: s.clips.map((x) => (x.id === id ? { ...x, start: c.start + dd } : x)) };
  if (prev && Math.abs(end(prev) - c.start) < 0.02) out = { ...out, clips: out.clips.map((x) => (x.id === prev.id ? { ...x, dur: Math.max(0.05, x.dur + dd) } : x)) };
  if (next && Math.abs(next.start - end(c)) < 0.02) { const n2 = { ...next, start: 1e6 }; out = { ...out, clips: out.clips.map((x) => (x.id === next.id ? n2 : x)) }; out = { ...out, clips: out.clips.map((x) => (x.id === next.id ? next : x)) }; out = trimStart(out, next.id, end(c) + dd); }
  return out;
}
/** Moves a clip to (T, track). Overwrites what is there (Premiere's default) or inserts (pushes later clips). */
export function moveClip(s: VSeq, id: string, T: number, track: string, mode: 'overwrite' | 'insert' = 'overwrite'): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  const tr = trackOf(s, track); if (!tr || tr.locked || (tr.kind === 'audio') !== (c.kind === 'audio')) track = c.track;
  const t = Math.max(0, T);
  let out: VSeq = { ...s, clips: s.clips.map((x) => (x.id === id ? { ...x, start: 1e7 } : x)) };
  if (mode === 'insert') { out = splitAll(out, t, track); out = shiftAfter(out, t - EPS, c.dur, id, false, track); }
  else out = clearRange(out, track, t, t + c.dur, id);
  return { ...out, clips: out.clips.map((x) => (x.id === id ? { ...x, start: t, track } : x)) };
}
/** Places a new clip (overwrite or insert). */
export function placeClip(s: VSeq, c: VClip, mode: 'overwrite' | 'insert' = 'overwrite'): VSeq {
  return moveClip({ ...s, clips: [...s.clips, { ...c, start: 1e7 }] }, c.id, c.start, c.track, mode);
}
export function removeClip(s: VSeq, id: string, ripple = false): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  const out = { ...s, clips: s.clips.filter((x) => x.id !== id) };
  if (!ripple) return out;
  return closeGapAt(out, c.track, c.start + EPS, true);
}
/** Ripple-deletes the empty space at T on a track (and keeps other tracks in sync where they have room). */
export function closeGapAt(s: VSeq, track: string, T: number, sync = true): VSeq {
  const list = onTrack(s, track);
  const before = list.filter((c) => end(c) <= T + EPS), after = list.filter((c) => c.start >= T - EPS);
  if (list.some((c) => c.start < T - EPS && end(c) > T + EPS)) return s; // T is inside a clip: no gap
  const gapA = before.length ? Math.max(...before.map(end)) : 0, gapB = after.length ? Math.min(...after.map((c) => c.start)) : gapA;
  let d = gapB - gapA; if (d <= EPS) return s;
  if (sync) for (const t of s.tracks) {
    if (t.id === track || t.locked) continue;
    const l = onTrack(s, t.id); const lb = l.filter((c) => c.start < gapB - EPS);
    const free = gapB - Math.max(gapA, ...lb.map(end)); d = Math.min(d, Math.max(0, free));
  }
  const out = clone(s);
  for (const c of out.clips) { if (c.start >= gapB - EPS && (c.track === track || (sync && !trackOf(s, c.track)?.locked))) c.start -= d; }
  out.markers = out.markers.map((m) => (m.t >= gapB ? { ...m, t: m.t - d } : m));
  return out;
}
/** Changes the speed: the clip gets longer or shorter (rate stretch); later clips on its track follow (ripple). */
export function setSpeed(s: VSeq, id: string, speed: number, ripple = true): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  const sp = Math.max(0.05, Math.min(16, speed)), used = span(c);
  const nd = c.speed > 0 ? Math.max(0.05, used / sp) : c.dur;
  let out: VSeq = { ...s, clips: s.clips.map((x) => (x.id === id ? { ...x, speed: sp, ramp: undefined, dur: nd, props: scaleProps(x.props, nd / Math.max(EPS, c.dur)) } : x)) };
  if (ripple) out = shiftAfter(out, end(c) - EPS, nd - c.dur, id, false);
  else out = clearRange(out, c.track, c.start, c.start + nd, id);
  return out;
}
function scaleProps(props: Record<string, Prop>, k: number): Record<string, Prop> {
  const out: Record<string, Prop> = {};
  for (const [n, p] of Object.entries(props)) out[n] = p.k ? { ...p, k: p.k.map((x) => ({ ...x, t: x.t * k })) } : p;
  return out;
}
/** Freeze frame: splits at T and inserts a held frame `len` s long. */
export function freezeFrame(s: VSeq, id: string, T: number, len = 2): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c || c.kind !== 'video') return s;
  const at = Math.max(c.start, Math.min(end(c) - 0.02, T));
  let out = at > c.start + 0.02 ? splitClip(s, id, at) : s;
  out = shiftAfter(out, at - EPS, len, undefined, false, c.track);
  const f: VClip = { ...c, id: vid('c'), name: c.name + ' · kimerevítés', start: at, dur: len, src: mediaTime(c, at), speed: 0, ramp: undefined, reverse: false, trans: null, muted: true, props: {}, fadeIn: 0, fadeOut: 0 };
  return { ...out, clips: [...out.clips, f] };
}
/** Detaches a video clip's sound onto an audio track (for J and L cuts, separate effects). */
export function detachAudio(s: VSeq, id: string): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c || c.kind !== 'video' || c.muted) return s;
  let out = s;
  let track = s.tracks.find((t) => t.kind === 'audio' && !t.locked && onTrack(s, t.id).every((x) => end(x) <= c.start + EPS || x.start >= end(c) - EPS));
  if (!track) { out = addTrack(out, 'audio'); track = out.tracks[out.tracks.length - 1]; }
  const a: VClip = { ...c, id: vid('c'), kind: 'audio', track: track.id, name: c.name + ' · hang', props: c.props.volume ? { volume: c.props.volume } : {}, effects: [], grade: undefined, trans: null, muted: false };
  return { ...out, clips: [...out.clips.map((x) => (x.id === id ? { ...x, muted: true } : x)), a] };
}
export function duplicateClip(s: VSeq, id: string): VSeq {
  const c = s.clips.find((x) => x.id === id); if (!c) return s;
  return placeClip(s, { ...structuredClone(c), id: vid('c'), start: end(c), trans: null }, 'insert');
}

// ---- snapping ----
export function snapPoints(s: VSeq, playhead: number, except?: string): number[] {
  const pts = [0, playhead, ...s.markers.map((m) => m.t)];
  for (const c of s.clips) if (c.id !== except) pts.push(c.start, end(c));
  return pts;
}
/** Snaps t (and optionally t + len) to the nearest point within tol seconds. */
export function snap(t: number, pts: number[], tol: number, len = 0): { t: number; at: number | null } {
  let best = tol, out = t, at: number | null = null;
  for (const p of pts) {
    const d1 = Math.abs(p - t); if (d1 < best) { best = d1; out = p; at = p; }
    if (len) { const d2 = Math.abs(p - (t + len)); if (d2 < best) { best = d2; out = p - len; at = p; } }
  }
  return { t: out, at };
}

// ---- new clips ----
export function mediaClip(a: { id: string; kind: string; name: string; duration?: number }, track: string, start: number, imageDur = 4): VClip {
  const kind: ClipKind = a.kind === 'video' ? 'video' : a.kind === 'audio' ? 'audio' : 'image';
  const srcDur = kind === 'image' ? undefined : Math.max(0.1, a.duration ?? 5);
  return { id: vid('c'), kind, track, name: a.name.replace(/\.[^.]+$/, '').slice(0, 40), asset: a.id, start, dur: kind === 'image' ? imageDur : srcDur!, src: 0, speed: 1, srcDur, props: {}, fit: 'cover', effects: [], trans: null };
}
export function textClip(track: string, start: number, text: string, dur = 3, o: Partial<NonNullable<VClip['text']>> = {}, size = 90): VClip {
  return { id: vid('c'), kind: 'text', track, name: text.split('\n')[0].slice(0, 30) || 'Szöveg', start, dur, src: 0, speed: 1, props: { size: { v: size } }, fit: 'contain', effects: [], trans: null,
    text: { text, font: 'Inter, sans-serif', weight: 800, italic: false, color: '#ffffff', align: 'center', lineHeight: 1.15, anim: 'none', animBy: 'char', animSpread: 0.03, animDur: 0.4, ...o } };
}
export function solidClip(track: string, start: number, color = '#000000', dur = 3): VClip {
  return { id: vid('c'), kind: 'solid', track, name: 'Színes háttér', start, dur, src: 0, speed: 1, props: {}, fit: 'cover', effects: [], color, trans: null };
}
export function adjustClip(track: string, start: number, dur = 5): VClip {
  return { id: vid('c'), kind: 'adjust', track, name: 'Beállítóréteg', start, dur, src: 0, speed: 1, props: {}, fit: 'cover', effects: [], grade: { ...GRADE0 }, trans: null };
}

// ---- sanitising a stored sequence ----
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const KINDS: ClipKind[] = ['video', 'image', 'audio', 'text', 'solid', 'adjust', 'motion'];
export function sanitizeSeq(v: any): VSeq {
  const s = newSeq(Math.round(num(v?.width, 16, 4096, 1920)), Math.round(num(v?.height, 16, 4096, 1080)), Math.round(num(v?.fps, 1, 120, 30)));
  if (typeof v?.background === 'string' && /^#[0-9a-f]{6}$/i.test(v.background)) s.background = v.background;
  if (Array.isArray(v?.tracks) && v.tracks.length) s.tracks = v.tracks.filter((t: any) => t && typeof t.id === 'string' && (t.kind === 'video' || t.kind === 'audio')).slice(0, 24).map((t: any) => ({ id: t.id.slice(0, 12), kind: t.kind, name: String(t.name ?? t.id).slice(0, 20), muted: !!t.muted, locked: !!t.locked, hidden: !!t.hidden, solo: !!t.solo, volume: num(t.volume, 0, 200, 100) }));
  if (!s.tracks.some((t) => t.kind === 'video')) s.tracks.unshift({ id: 'V1', kind: 'video', name: 'V1' });
  if (!s.tracks.some((t) => t.kind === 'audio')) s.tracks.push({ id: 'A1', kind: 'audio', name: 'A1' });
  const ids = new Set(s.tracks.map((t) => t.id));
  s.clips = (Array.isArray(v?.clips) ? v.clips : []).filter((c: any) => c && typeof c.id === 'string' && KINDS.includes(c.kind) && ids.has(c.track)).slice(0, 2000).map((c: any) => ({
    ...c, start: num(c.start, 0, 36000, 0), dur: num(c.dur, 0.02, 36000, 1), src: num(c.src, 0, 36000, 0), speed: num(c.speed, 0, 16, 1),
    props: c.props && typeof c.props === 'object' ? c.props : {}, effects: Array.isArray(c.effects) ? c.effects : [], fit: c.fit === 'contain' ? 'contain' : 'cover',
    ramp: Array.isArray(c.ramp) ? c.ramp.slice(0, 32).map((r: any) => [num(r?.[0], 0, 36000, 0), num(r?.[1], 0.05, 16, 1)]) : undefined
  }));
  s.markers = (Array.isArray(v?.markers) ? v.markers : []).slice(0, 500).map((m: any) => ({ t: num(m?.t, 0, 36000, 0), name: String(m?.name ?? '').slice(0, 60), color: num(m?.color, 0, 7, 0) }));
  s.inOut = Array.isArray(v?.inOut) ? [num(v.inOut[0], 0, 36000, 0), num(v.inOut[1], 0, 36000, 1)] : null;
  s.music = v?.music && typeof v.music.bpm === 'number' ? { style: String(v.music.style).slice(0, 20), bpm: num(v.music.bpm, 50, 200, 110), volume: num(v.music.volume, 0, 100, 60) } : null;
  s.duck = v?.duck ? { on: !!v.duck.on, amount: num(v.duck.amount, 0, 100, 60) } : null;
  s.master = num(v?.master, 0, 150, 100);
  s.multicam = v?.multicam && Array.isArray(v.multicam.angles) ? { track: String(v.multicam.track), origin: num(v.multicam.origin, 0, 36000, 0), angles: v.multicam.angles.slice(0, 9).map((a: any) => ({ asset: String(a.asset), offset: num(a.offset, -3600, 3600, 0), name: String(a.name ?? '').slice(0, 30) })) } : null;
  return s;
}
