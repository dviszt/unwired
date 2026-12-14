// Multi-camera editing: recordings of the same moment are lined up by their sound (cross-correlation of the loudness
// envelopes), then the edit switches between the angles — tap an angle and the cut is made at the playhead.
import type { Asset } from '../doc/model';
import { decodeAsset } from './audio';
import { end, mediaClip, splitClip, vid } from './edit';
import type { VClip, VSeq } from './types';

const RATE = 100; // envelope samples per second
function envelope(buf: AudioBuffer): Float32Array {
  const step = Math.round(buf.sampleRate / RATE), n = Math.floor(buf.length / step), d = buf.getChannelData(0), out = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * step; j < (i + 1) * step; j += 2) s += Math.abs(d[j]); const v = Math.log(1e-4 + s / step); out[i] = Math.max(0, v - prev); prev = v; }
  return out;
}
/** Seconds to add to angle B's time to get the same moment in A's time (best match within ±maxLag). */
export function bestLag(a: Float32Array, b: Float32Array, maxLag = 30): { lag: number; score: number } {
  const L = Math.round(maxLag * RATE); let best = 0, bestV = -Infinity;
  const ma = a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), mb = b.reduce((x, y) => x + y, 0) / Math.max(1, b.length);
  for (let lag = -L; lag <= L; lag++) {
    let s = 0, n = 0;
    for (let i = Math.max(0, -lag); i < a.length && i + lag < b.length; i += 2) { s += (a[i] - ma) * (b[i + lag] - mb); n++; }
    if (n > RATE * 2 && s / n > bestV) { bestV = s / n; best = lag; }
  }
  return { lag: best / RATE, score: bestV };
}
/** Lines the angles up with the first one; offset = angle time − first angle time at the same moment. */
export async function syncAngles(projectId: string, angles: Asset[], onProgress?: (p: number) => void): Promise<{ asset: string; offset: number; name: string }[]> {
  const envs: (Float32Array | null)[] = [];
  for (let i = 0; i < angles.length; i++) { const b = await decodeAsset(projectId, angles[i]); envs.push(b ? envelope(b) : null); onProgress?.((i + 1) / (angles.length + 1)); }
  return angles.map((a, i) => ({ asset: a.id, name: a.name.replace(/\.[^.]+$/, '').slice(0, 24), offset: i === 0 || !envs[0] || !envs[i] ? 0 : bestLag(envs[0]!, envs[i]!).lag }));
}
/** A new multicam sequence part: angle 1 on the track, its sound on an audio track. */
export function buildMulticam(seq: VSeq, angles: { asset: string; offset: number; name: string }[], assets: Asset[], track: string, audioTrack: string, at: number): VSeq {
  const a0 = assets.find((x) => x.id === angles[0].asset)!;
  const v = mediaClip(a0 as any, track, at); v.muted = true; v.name = `1 · ${angles[0].name}`;
  const s = mediaClip(a0 as any, audioTrack, at); s.kind = 'audio'; s.role = 'voice'; s.name = `${angles[0].name} · hang`;
  return { ...seq, clips: [...seq.clips.filter((c) => !((c.track === track || c.track === audioTrack) && c.start < end(v) && end(c) > at)), v, s], multicam: { angles, track, origin: at } };
}
/** Which angle a clip shows (−1: none). */
export const angleOf = (seq: VSeq, c: VClip | null | undefined) => (c && seq.multicam ? seq.multicam.angles.findIndex((a) => a.asset === c.asset) : -1);
/** Switches to angle k from T until the next cut. */
export function switchAngle(seq: VSeq, T: number, k: number, assets: Asset[]): VSeq {
  const mc = seq.multicam; if (!mc) return seq;
  const at = (s: VSeq) => s.clips.find((c) => c.track === mc.track && c.start <= T + 1e-3 && end(c) > T + 1e-3);
  let out = seq; const hit = at(out); if (!hit || angleOf(out, hit) === k) return seq;
  if (T > hit.start + 0.03) out = splitClip(out, hit.id, T, vid('c'));
  const piece = at(out)!; const ang = mc.angles[k], a = assets.find((x) => x.id === ang.asset); if (!a) return seq;
  const src = piece.start - (mc.origin ?? 0) + ang.offset, len = Number((a as any).duration) || 0;
  if (src < 0 || src >= len - 0.05) return seq; // this angle did not record then
  return { ...out, clips: out.clips.map((c) => (c.id === piece.id ? { ...c, asset: a.id, src, srcDur: len, dur: Math.min(c.dur, len - src), name: `${k + 1} · ${ang.name}` } : c)) };
}
