// Automatic editing: picks the best moments of the chosen videos and photos and cuts them to the music's beat in one
// of several styles. The result is an ordinary sequence (every cut, transition and title can be changed afterwards).
// Also: silence removal, scene detection, stabilising and reframing for other aspect ratios.
import type { Asset } from '../doc/model';
import type { Ease, Prop } from '../motion/types';
import { analyzeVideo, bestWindow, speechParts, shakePath, type Analysis } from './analyze';
import { decodeAsset, detectBeats } from './audio';
import { adjustClip, end, mediaClip, newSeq, solidClip, textClip, vid, splitClip, removeClip, closeGapAt, onTrack } from './edit';
import { LOOKS, type GradeP } from './grade';
import { GRADE0, type TransKind, type VClip, type VSeq } from './types';

export interface CutStyle {
  id: string; hu: string; en: string; tagHu: string; tagEn: string; dHu: string; dEn: string;
  beats: [number, number];            // shot length in beats (min, max)
  trans: TransKind[]; transEvery: number; transDur: number; // a transition on every n-th cut
  look: string; music: { style: string; bpm: number };
  speed?: number;                     // slow motion for picked moments
  punch?: boolean;                    // zoom punch on each cut
  kenBurns?: boolean; titles?: boolean; letterbox?: boolean; keepVoice?: boolean; flashOnDrop?: boolean;
}
export const CUT_STYLES: CutStyle[] = [
  { id: 'dynamic', hu: 'Dinamikus', en: 'Dynamic', tagHu: 'ZENE ÜTEMÉRE', tagEn: 'ON THE BEAT', dHu: 'Gyors vágások a zene ütemére, zoom és rántás', dEn: 'Fast cuts on the beat, zooms and whips', beats: [1, 2], trans: ['zoom', 'whip', 'dissolve'], transEvery: 3, transDur: 0.3, look: 'punchy', music: { style: 'pop', bpm: 124 }, punch: true, kenBurns: true },
  { id: 'cinematic', hu: 'Filmes', en: 'Cinematic', tagHu: 'LASSÚ · 2,39:1', tagEn: 'SLOW · 2.39:1', dHu: 'Hosszabb snittek, filmes színek, áttűnések', dEn: 'Longer shots, film colour, dissolves', beats: [4, 8], trans: ['dissolve', 'dipBlack'], transEvery: 2, transDur: 0.9, look: 'film', music: { style: 'cinematic', bpm: 80 }, speed: 0.75, kenBurns: true, titles: true, letterbox: true },
  { id: 'vlog', hu: 'Vlog', en: 'Vlog', tagHu: 'BESZÉD ELŐL', tagEn: 'SPEECH FIRST', dHu: 'Csendek kivágva, ugróvágások, halk zene', dEn: 'Silences cut, jump cuts, quiet music', beats: [2, 4], trans: [], transEvery: 0, transDur: 0, look: 'natural', music: { style: 'chill', bpm: 92 }, keepVoice: true, punch: true },
  { id: 'travel', hu: 'Utazás', en: 'Travel', tagHu: 'CÍMEKKEL', tagEn: 'WITH TITLES', dHu: 'Helyszíncímek, lassítások, meleg színek', dEn: 'Place titles, slow motion, warm colour', beats: [2, 4], trans: ['slideL', 'push', 'dissolve'], transEvery: 2, transDur: 0.5, look: 'warm', music: { style: 'house', bpm: 118 }, speed: 0.8, kenBurns: true, titles: true },
  { id: 'retro', hu: 'Retró', en: 'Retro', tagHu: 'VHS · 4:3', tagEn: 'VHS · 4:3', dHu: 'Szemcse, fényszivárgás, kazettás feliratok', dEn: 'Grain, light leaks, tape titles', beats: [2, 4], trans: ['glitch', 'dissolve'], transEvery: 2, transDur: 0.35, look: 'vhs', music: { style: 'chill', bpm: 100 }, titles: true },
  { id: 'calm', hu: 'Nyugodt', en: 'Calm', tagHu: 'LASSÚ ÁTTŰNÉS', tagEn: 'SLOW DISSOLVES', dHu: 'Lágy áttűnések, kevés vágás', dEn: 'Soft dissolves, few cuts', beats: [6, 8], trans: ['dissolve'], transEvery: 1, transDur: 1.4, look: 'matte', music: { style: 'chill', bpm: 72 }, speed: 0.85, kenBurns: true },
  { id: 'hype', hu: 'Pörgős', en: 'Hype', tagHu: 'FÉL ÜTEMEK', tagEn: 'HALF BEATS', dHu: 'Nagyon rövid vágások, glitch, villanások', dEn: 'Very short cuts, glitch, flashes', beats: [0.5, 1], trans: ['glitch', 'flash', 'whip', 'spin'], transEvery: 2, transDur: 0.22, look: 'punchy', music: { style: 'trap', bpm: 140 }, punch: true, flashOnDrop: true },
  { id: 'memories', hu: 'Emlékek', en: 'Memories', tagHu: 'MELEG · LÁGY', tagEn: 'WARM · SOFT', dHu: 'Lassú Ken Burns, áttűnések, nosztalgikus szín', dEn: 'Slow Ken Burns, dissolves, nostalgic colour', beats: [4, 6], trans: ['dissolve', 'blur'], transEvery: 1, transDur: 1, look: 'vintage', music: { style: 'cinematic', bpm: 76 }, kenBurns: true, titles: true }
];
export const ASPECTS: Record<string, [number, number]> = { '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '16:9': [1920, 1080], '4:3': [1440, 1080] };

const P = (v: number): Prop => ({ v });
const K = (list: [number, number, Ease?][]): Prop => ({ v: list[0][1], k: list.map(([t, v, e]) => ({ t, v, e: e ?? 'inOut' })) });
export function gradeOf(look: string): GradeP { const l = LOOKS.find((x) => x.id === look); return { ...GRADE0, ...(l?.g ?? {}) } as GradeP; }

export interface AutoOpts { style: CutStyle; assets: Asset[]; length: number | 'full'; aspect: string; music?: Asset | null; title?: string; lang: 'hu' | 'en'; projectId: string; onProgress?: (p: number, what: string) => void }

/** Builds the automatic edit. */
export async function autoEdit(o: AutoOpts): Promise<VSeq> {
  const st = o.style, [W, H] = ASPECTS[o.aspect] ?? ASPECTS['9:16'];
  const seq = newSeq(W, H, 30);
  seq.tracks = [{ id: 'V3', kind: 'video', name: 'V3' }, { id: 'V2', kind: 'video', name: 'V2' }, { id: 'V1', kind: 'video', name: 'V1' }, { id: 'A1', kind: 'audio', name: 'A1' }, { id: 'A2', kind: 'audio', name: 'A2' }];
  const vids = o.assets.filter((a) => a.kind === 'video'), pics = o.assets.filter((a) => a.kind === 'photo');
  const an = new Map<string, Analysis>();
  for (let i = 0; i < vids.length; i++) { const r = await analyzeVideo(o.projectId, vids[i], (p) => o.onProgress?.((i + p) / Math.max(1, vids.length) * 0.7, 'analyze')); if (r) an.set(vids[i].id, r); }
  // beats: from the chosen music, else the generated track's tempo
  let beats: number[] = [], bpm = st.music.bpm;
  if (o.music) { o.onProgress?.(0.75, 'beats'); const b = await decodeAsset(o.projectId, o.music); if (b) { const r = detectBeats(b); beats = r.beats; bpm = r.bpm; } }
  const total = o.length === 'full' ? Math.max(8, vids.reduce((s, a) => s + Math.min(20, (an.get(a.id)?.dur ?? 5) * 0.5), 0) + pics.length * 2.5) : o.length;
  if (!beats.length) { const b = 60 / bpm; for (let t = 0; t < total + 4; t += b) beats.push(t); }
  const beat = 60 / bpm;
  // ---- vlog: speech first, in order ----
  if (st.keepVoice && vids.length) return vlog(o, seq, vids, pics, total);
  // ---- shots on the beat grid ----
  const media = [...o.assets.filter((a) => a.kind === 'video' || a.kind === 'photo')];
  if (!media.length) throw new Error('nomedia');
  const used = new Map<string, [number, number][]>();
  let t = 0, bi = 0, n = 0;
  const clips: VClip[] = [];
  while (t < total - 0.2) {
    const nb = st.beats[0] + ((n * 7919) % 5) / 4 * (st.beats[1] - st.beats[0]);
    const stepBeats = Math.max(0.5, Math.round(nb * 2) / 2);
    const targetT = beats.length > 1 ? (beats[Math.min(beats.length - 1, Math.round(bi + stepBeats))] ?? t + stepBeats * beat) : t + stepBeats * beat;
    let len = Math.max(0.3, Math.min(total - t, (targetT > t ? targetT : t + stepBeats * beat) - t));
    if (total - t - len < beat * 0.8) len = total - t; // no tiny last shot
    const a = media[n % media.length];
    let c: VClip;
    if (a.kind === 'video') {
      const r = an.get(a.id), sp = st.speed && n % 3 === 1 ? st.speed : 1, need = len * sp;
      const s0 = r ? bestWindow(r, need, used.get(a.id) ?? []) : 0;
      used.set(a.id, [...(used.get(a.id) ?? []), [s0, s0 + need]]);
      c = mediaClip(a as any, 'V1', t); c.src = s0; c.dur = len; c.speed = sp; c.srcDur = r?.dur ?? c.srcDur; c.muted = true;
      if ((c.srcDur ?? 0) < s0 + need) { c.speed = Math.max(0.25, ((c.srcDur ?? need) - s0) / len); }
    } else {
      c = mediaClip(a as any, 'V1', t, len); c.dur = len;
      if (st.kenBurns) { const z = n % 2 ? [100, 112] : [112, 100], x = n % 3 === 0 ? W * 0.02 : -W * 0.02; c.props.scale = K([[0, z[0], 'linear'], [len, z[1]]]); c.props.x = K([[0, -x, 'linear'], [len, x]]); }
    }
    if (st.punch && n % 2 === 1) c.props.scale = K([[0, 112, 'out'], [Math.min(len, beat * 0.5), 100]]);
    if (st.transEvery && n > 0 && n % st.transEvery === 0 && st.trans.length) c.trans = { kind: st.trans[Math.floor(n / st.transEvery) % st.trans.length], dur: Math.min(st.transDur, len * 0.6) };
    clips.push(c);
    t += len; bi = beats.findIndex((b) => b >= t - 0.02); if (bi < 0) bi = beats.length; n++;
    if (n > 600) break;
  }
  if (clips.length && !clips[0].trans && (st.id === 'cinematic' || st.id === 'calm' || st.id === 'memories')) clips[0].trans = { kind: 'dissolve', dur: 1 };
  seq.clips.push(...clips);
  finish(seq, st, o, t);
  return seq;
}

async function vlog(o: AutoOpts, seq: VSeq, vids: Asset[], pics: Asset[], total: number): Promise<VSeq> {
  let t = 0, n = 0; const st = o.style;
  for (const a of vids) {
    const parts = (await speechParts(o.projectId, a)) ?? [[0, Number((a as any).duration) || 5]];
    for (const [s, e] of parts) {
      if (o.length !== 'full' && t >= total) break;
      const len = Math.min(e - s, o.length === 'full' ? 1e9 : total - t); if (len < 0.3) continue;
      const c = mediaClip(a as any, 'V1', t); c.src = s; c.dur = len; c.role = 'voice';
      if (st.punch && n % 2 === 1) c.props.scale = P(110); // jump cut punch-in
      seq.clips.push(c); t += len; n++;
    }
  }
  for (const a of pics) { if (o.length !== 'full' && t >= total) break; const c = mediaClip(a as any, 'V1', t, 2.5); c.props.scale = K([[0, 100, 'linear'], [2.5, 108]]); seq.clips.push(c); t += 2.5; }
  finish(seq, st, o, t);
  seq.duck = { on: true, amount: 70 };
  return seq;
}

function finish(seq: VSeq, st: CutStyle, o: AutoOpts, total: number) {
  const W = seq.width, H = seq.height;
  // one adjustment layer carries the look, so it can be changed in one place
  const adj = adjustClip('V2', 0, total); adj.grade = gradeOf(st.look) as any; adj.name = (o.lang === 'en' ? 'Look: ' : 'Szín: ') + (LOOKS.find((l) => l.id === st.look)?.[o.lang] ?? st.look);
  seq.clips.push(adj);
  if (st.letterbox) {
    const bar = Math.round((H - W / 2.39) / 2);
    if (bar > 4) for (const top of [true, false]) { const s = solidClip('V3', 0, '#000000', total); s.name = o.lang === 'en' ? 'Letterbox' : 'Filmcsík'; s.props = { y: P(top ? -(H - bar) / 2 : (H - bar) / 2), scaleY: P((bar / H) * 100) }; seq.clips.push(s); }
  }
  if (st.titles) {
    const title = (o.title ?? '').trim() || (o.lang === 'en' ? 'Our story' : 'A mi történetünk');
    const font = st.id === 'retro' ? 'JetBrains Mono, monospace' : st.id === 'travel' ? 'Unbounded, Inter, sans-serif' : 'Inter, sans-serif';
    const tc = textClip('V3', st.id === 'cinematic' ? 0.6 : 0.2, title, Math.min(3.5, total * 0.4), { font, weight: st.id === 'cinematic' ? 300 : 800, anim: st.id === 'retro' ? 'typewriter' : st.id === 'cinematic' ? 'fadeChars' : 'slideChars', animOut: true, color: st.id === 'retro' ? '#f4f1ea' : '#ffffff', stroke: st.id === 'travel' ? 'rgba(0,0,0,.35)' : undefined, strokeW: st.id === 'travel' ? 3 : 0 }, Math.round(Math.min(W, H) * (st.id === 'cinematic' ? 0.07 : 0.1)));
    if (st.id === 'retro') { tc.props.x = P(-W * 0.28); tc.props.y = P(H * 0.38); tc.text!.align = 'left'; tc.text!.text = 'PLAY ▶  ' + new Date().toLocaleDateString(o.lang === 'en' ? 'en-GB' : 'hu-HU'); }
    seq.clips.push(tc);
  }
  // sound
  if (o.music) { const m = mediaClip(o.music as any, 'A1', 0); m.dur = Math.min(m.dur, total); m.fadeOut = Math.min(2, total / 4); m.role = 'music'; m.props.volume = P(st.keepVoice ? 35 : 100); seq.clips.push(m); seq.music = null; }
  else seq.music = { style: st.music.style, bpm: st.music.bpm, volume: st.keepVoice ? 30 : 75 };
  void W;
}

// ---- tools for the editor ----
/** Cuts the silent parts out of a clip (keeps speech), closing the gaps. */
export async function removeSilences(seq: VSeq, clipId: string, projectId: string, assets: Asset[]): Promise<VSeq | null> {
  const c = seq.clips.find((x) => x.id === clipId); if (!c || (c.kind !== 'video' && c.kind !== 'audio') || c.speed !== 1 || c.reverse || c.ramp) return null;
  const a = assets.find((x) => x.id === c.asset); if (!a) return null;
  const parts = await speechParts(projectId, a); if (!parts) return null;
  const keep = parts.map(([s, e]) => [Math.max(s, c.src), Math.min(e, c.src + c.dur)] as [number, number]).filter(([s, e]) => e - s > 0.2);
  if (!keep.length) return null;
  // split at every boundary, remove the silent pieces, close the gaps
  let out = seq; const cuts = keep.flatMap(([s, e]) => [s, e]).map((m) => c.start + (m - c.src)).filter((T) => T > c.start + 0.05 && T < end(c) - 0.05);
  for (const T of cuts) { const hit = out.clips.find((x) => x.track === c.track && x.start < T - 0.02 && end(x) > T + 0.02); if (hit) out = splitClip(out, hit.id, T); }
  const inKeep = (T: number) => keep.some(([s, e]) => T >= c.start + (s - c.src) - 0.01 && T <= c.start + (e - c.src) + 0.01);
  const pieces = out.clips.filter((x) => x.track === c.track && x.start >= c.start - 0.01 && end(x) <= end(c) + 0.01);
  for (const p of pieces) if (!inKeep(p.start + p.dur / 2)) out = removeClip(out, p.id);
  const last = c.start + c.dur;
  for (let i = 0; i < 400; i++) { const gaps = onTrack(out, c.track).filter((x, j, l) => j > 0 && x.start - end(l[j - 1]) > 0.01 && x.start <= last); if (!gaps.length) break; const before = out; out = closeGapAt(out, c.track, gaps[0].start - 0.005, true); if (out === before) break; }
  return out;
}
/** Splits a clip at its scene changes. */
export async function splitScenes(seq: VSeq, clipId: string, projectId: string, assets: Asset[]): Promise<VSeq | null> {
  const c = seq.clips.find((x) => x.id === clipId); if (!c || c.kind !== 'video' || c.reverse || c.ramp) return null;
  const a = assets.find((x) => x.id === c.asset); if (!a) return null;
  const r = await analyzeVideo(projectId, a); if (!r) return null;
  let out = seq;
  for (const s of r.scenes) { const T = c.start + (s - c.src) / (c.speed || 1); const hit = out.clips.find((x) => x.track === c.track && x.start < T - 0.1 && end(x) > T + 0.1); if (hit) out = splitClip(out, hit.id, T); }
  return out;
}
/** Smooths camera shake: keyframes that cancel the shake, with a small zoom to hide the edges. */
export async function stabilize(seq: VSeq, clipId: string, projectId: string, assets: Asset[], strength = 70, onProgress?: (p: number) => void): Promise<VSeq | null> {
  const c = seq.clips.find((x) => x.id === clipId); if (!c || c.kind !== 'video') return null;
  const a = assets.find((x) => x.id === c.asset); if (!a) return null;
  const sp = c.speed || 1, path = await shakePath(projectId, a, c.src, c.src + c.dur * sp, 12, onProgress); if (!path || path.length < 3) return null;
  const win = Math.max(3, Math.round(4 + strength / 8));
  const smooth = path.map((_, i) => { let sx = 0, sy = 0, n = 0; for (let j = Math.max(0, i - win); j <= Math.min(path.length - 1, i + win); j++) { sx += path[j].x; sy += path[j].y; n++; } return { x: sx / n, y: sy / n }; });
  const cw = seq.width * Math.max(1, (a.width ?? 16) / (a.height ?? 9) / (seq.width / seq.height)), zoom = 100 + Math.min(18, 6 + strength / 8);
  const kx = path.map((p, i) => ({ t: (p.t - c.src) / sp, v: (p.x - smooth[i].x) * cw * (zoom / 100), e: 'linear' as Ease }));
  const ky = path.map((p, i) => ({ t: (p.t - c.src) / sp, v: (p.y - smooth[i].y) * cw * (zoom / 100), e: 'linear' as Ease }));
  return { ...seq, clips: seq.clips.map((x) => (x.id === clipId ? { ...x, props: { ...x.props, x: { v: 0, k: kx }, y: { v: 0, k: ky }, scale: P(zoom) } } : x)) };
}
export { vid };

/** Keeps the face in frame (for 9:16 from 16:9 footage): finds faces on a few frames and keyframes the position. */
export async function reframe(seq: VSeq, clipId: string, projectId: string, assets: Asset[], faces: (d: Uint8Array, w: number, h: number) => Promise<{ faces: { box: [number, number, number, number] }[] }>, onProgress?: (p: number) => void): Promise<VSeq | null> {
  const c = seq.clips.find((x) => x.id === clipId); if (!c || (c.kind !== 'video' && c.kind !== 'image')) return null;
  const a = assets.find((x) => x.id === c.asset); if (!a) return null;
  const b = await (await import('../io/storage')).readAsset(projectId, a.path); if (!b) return null;
  const url = URL.createObjectURL(b);
  const pts: { t: number; x: number; y: number }[] = [];
  let mw = a.width ?? 1920, mh = a.height ?? 1080;
  const grab = async (src: CanvasImageSource, w: number, h: number) => { const k = 480 / Math.max(w, h), cw = Math.round(w * k), ch = Math.round(h * k); const cv = new OffscreenCanvas(cw, ch), g = cv.getContext('2d')!; g.drawImage(src, 0, 0, cw, ch); const r = await faces(new Uint8Array(g.getImageData(0, 0, cw, ch).data.buffer), cw, ch); const f = r.faces.sort((p, q) => q.box[2] * q.box[3] - p.box[2] * p.box[3])[0]; return f ? { x: (f.box[0] + f.box[2] / 2) / k, y: (f.box[1] + f.box[3] / 2) / k } : null; };
  try {
    if (c.kind === 'image') { const bm = await createImageBitmap(b); mw = bm.width; mh = bm.height; const f = await grab(bm, mw, mh); bm.close(); if (f) pts.push({ t: 0, ...f }); }
    else {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = url;
      await new Promise<void>((r) => { v.onloadeddata = () => r(); v.onerror = () => r(); setTimeout(r, 8000); });
      mw = v.videoWidth || mw; mh = v.videoHeight || mh;
      const n = Math.max(2, Math.min(12, Math.ceil(c.dur / 1.5)));
      for (let i = 0; i < n; i++) {
        const lt = (i / (n - 1)) * c.dur * 0.999, m = c.src + lt * (c.speed || 0);
        await new Promise<void>((r) => { const d = () => { v.removeEventListener('seeked', d); r(); }; v.addEventListener('seeked', d); v.currentTime = Math.min((v.duration || m) - 0.05, m); setTimeout(d, 1500); });
        const f = await grab(v, mw, mh); if (f) pts.push({ t: lt, ...f });
        onProgress?.((i + 1) / n);
      }
      v.removeAttribute('src'); v.load();
    }
  } finally { URL.revokeObjectURL(url); }
  if (!pts.length) return null;
  const k = c.fit === 'contain' ? Math.min(seq.width / mw, seq.height / mh) : Math.max(seq.width / mw, seq.height / mh), cw = mw * k, ch = mh * k;
  const s = (c.props.scale?.v ?? 100) / 100, mx = Math.max(0, (cw * s - seq.width) / 2), my = Math.max(0, (ch * s - seq.height) / 2);
  const toX = (fx: number) => Math.max(-mx, Math.min(mx, -(fx / mw - 0.5) * cw * s)), toY = (fy: number) => Math.max(-my, Math.min(my, -(fy / mh - 0.5) * ch * s));
  // smooth a little so the frame does not jitter
  const sm = pts.map((p, i) => ({ t: p.t, x: (pts[Math.max(0, i - 1)].x + p.x * 2 + pts[Math.min(pts.length - 1, i + 1)].x) / 4, y: (pts[Math.max(0, i - 1)].y + p.y * 2 + pts[Math.min(pts.length - 1, i + 1)].y) / 4 }));
  const props = { ...c.props, x: sm.length > 1 ? { v: 0, k: sm.map((p) => ({ t: p.t, v: toX(p.x), e: 'inOut' as Ease })) } : P(toX(sm[0].x)), y: sm.length > 1 ? { v: 0, k: sm.map((p) => ({ t: p.t, v: toY(p.y), e: 'inOut' as Ease })) } : P(toY(sm[0].y)) };
  return { ...seq, clips: seq.clips.map((x) => (x.id === clipId ? { ...x, props } : x)) };
}
