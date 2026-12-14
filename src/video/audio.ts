// Sound for the video editor: decoding with a cache, waveform peaks, the offline mix for export (speed, reverse, speed
// ramps, keyframed volume, fades, EQ, voice clarity, ducking, generated music, master and limiter), spectral noise
// reduction, beat detection for automatic cuts, and AAC (.m4a) / WAV encoding.
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import * as storage from '../io/storage';
import { renderMusic, type MusicStyle } from '../motion/music';
import type { Asset } from '../doc/model';
import { end, span, speedAt } from './edit';
import type { VClip, VSeq } from './types';
import { evalProp } from '../motion/anim';

declare const AudioEncoder: any; declare const AudioData: any;
export const RATE = 48000;

const cache = new Map<string, Promise<AudioBuffer | null>>();
export function decodeAsset(projectId: string, a: Asset | null): Promise<AudioBuffer | null> {
  if (!a || (a.kind !== 'audio' && a.kind !== 'video')) return Promise.resolve(null);
  const key = projectId + '/' + a.id;
  if (!cache.has(key)) cache.set(key, (async () => {
    if (a.size > 600 * 1024 * 1024) return null;
    const b = await storage.readAsset(projectId, a.path); if (!b) return null;
    const ctx = new OfflineAudioContext(2, 1, RATE);
    try { return await ctx.decodeAudioData(await b.arrayBuffer()); } catch { return null; }
  })());
  return cache.get(key)!;
}
export const forgetDecoded = () => cache.clear();

/** Max level per 1/perSec s (mono), for drawing waveforms. */
export function peaks(buf: AudioBuffer, perSec = 50): Float32Array {
  const n = Math.ceil(buf.duration * perSec), out = new Float32Array(n), step = buf.sampleRate / perSec;
  const chs = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i));
  for (let i = 0; i < n; i++) {
    let m = 0; const a = Math.floor(i * step), b = Math.min(buf.length, Math.floor((i + 1) * step));
    for (const d of chs) for (let j = a; j < b; j += 4) { const v = Math.abs(d[j]); if (v > m) m = v; }
    out[i] = m;
  }
  return out;
}
/** Loudness (RMS) every `hop` seconds. */
export function rms(buf: AudioBuffer, hop = 0.05): Float32Array {
  const n = Math.ceil(buf.duration / hop), out = new Float32Array(n), step = Math.round(buf.sampleRate * hop), d = buf.getChannelData(0), d2 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : d;
  for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = i * step; j < Math.min(buf.length, (i + 1) * step); j += 2) { const v = (d[j] + d2[j]) / 2; s += v * v; c++; } out[i] = Math.sqrt(s / Math.max(1, c)); }
  return out;
}

// ---- ducking ----
/** How loud the voice is over the timeline (10 per second), from clips marked as voice. */
export async function voiceEnvelope(seq: VSeq, projectId: string, assets: Asset[]): Promise<Float32Array> {
  const dur = Math.max(0.1, ...seq.clips.map(end)), out = new Float32Array(Math.ceil(dur * 10) + 1);
  for (const c of seq.clips) {
    if (!isVoice(c)) continue;
    const buf = await decodeAsset(projectId, assets.find((a) => a.id === (c.clean ?? c.asset)) ?? null); if (!buf) continue;
    const env = rms(buf, 0.1);
    for (let i = Math.floor(c.start * 10); i < Math.min(out.length, Math.ceil(end(c) * 10)); i++) {
      const m = c.src + (i / 10 - c.start) * c.speed, j = Math.floor(m * 10);
      if (j >= 0 && j < env.length) out[i] = Math.max(out[i], env[j]);
    }
  }
  return out;
}
export const isVoice = (c: VClip) => (c.role ?? (c.kind === 'video' ? 'voice' : 'music')) === 'voice' && (c.kind === 'audio' || (c.kind === 'video' && !c.muted));
export const isMusic = (c: VClip) => c.kind === 'audio' && (c.role ?? 'music') === 'music';
/** Gain for music at T: lowered by `amount` % while someone speaks (with attack and release). */
export function duckCurve(env: Float32Array, amount: number): (T: number) => number {
  const g = new Float32Array(env.length), low = 1 - amount / 100, thr = 0.02;
  let cur = 1;
  // look ahead a little so the music is already down when speech starts
  for (let i = 0; i < env.length; i++) { const speak = env[Math.min(env.length - 1, i + 2)] > thr || env[i] > thr; cur = speak ? Math.max(low, cur - 0.25) : Math.min(1, cur + 0.08); g[i] = cur; }
  return (T: number) => { const i = T * 10, a = Math.floor(i); if (a < 0) return g[0] ?? 1; if (a >= g.length - 1) return g[g.length - 1] ?? 1; return g[a] + (g[a + 1] - g[a]) * (i - a); };
}

// ---- export mix ----
export async function mixSequence(seq: VSeq, projectId: string, assets: Asset[], from: number, to: number, opt: { duck?: (T: number) => number } = {}): Promise<AudioBuffer | null> {
  const dur = Math.max(0.05, to - from), ctx = new OfflineAudioContext(2, Math.ceil(dur * RATE), RATE);
  const master = ctx.createGain(); master.gain.value = (seq.master ?? 100) / 100;
  const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.1;
  master.connect(lim); lim.connect(ctx.destination);
  const soloA = seq.tracks.some((t) => t.solo && t.kind === 'audio');
  let any = false;
  for (const c of seq.clips) {
    if (c.kind !== 'audio' && !(c.kind === 'video' && !c.muted)) continue;
    const tr = seq.tracks.find((t) => t.id === c.track);
    if (!tr || tr.muted || (soloA && c.kind === 'audio' && !tr.solo) || (c.kind === 'video' && tr.hidden)) continue;
    if (end(c) <= from || c.start >= to || c.speed === 0) continue;
    const src = await decodeAsset(projectId, assets.find((a) => a.id === (c.clean ?? c.asset)) ?? null); if (!src) continue;
    let buf = src, offset = c.src;
    if (c.reverse) { // a reversed copy of the used part
      const a = Math.floor(c.src * src.sampleRate), b = Math.min(src.length, Math.ceil((c.src + span(c)) * src.sampleRate));
      buf = ctx.createBuffer(src.numberOfChannels, Math.max(1, b - a), src.sampleRate);
      for (let ch = 0; ch < src.numberOfChannels; ch++) { const s = src.getChannelData(ch), d = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = s[b - 1 - i]; }
      offset = 0;
    }
    // speed change with the pitch kept (WSOLA time stretch of the used part)
    if (c.keepPitch !== false && !c.ramp && !c.reverse && Math.abs(c.speed - 1) > 0.01 && c.speed >= 0.25 && c.speed <= 4) {
      buf = stretch(ctx, buf, offset, span(c), c.speed); offset = 0;
    }
    const stretched = buf !== src && !c.reverse;
    const node = ctx.createBufferSource(); node.buffer = buf;
    const t0 = c.start - from;                     // may be negative (starts before the range)
    const startAt = Math.max(0, t0), skip = Math.max(0, -t0);
    if (c.ramp) { for (let t = skip; t <= c.dur; t += 0.05) node.playbackRate.setValueAtTime(speedAt(c, t), startAt + (t - skip)); }
    else node.playbackRate.value = stretched ? 1 : c.speed;
    const eqs = [ctx.createBiquadFilter(), ctx.createBiquadFilter(), ctx.createBiquadFilter()];
    eqs[0].type = 'lowshelf'; eqs[0].frequency.value = 200; eqs[0].gain.value = c.audio?.low ?? 0;
    eqs[1].type = 'peaking'; eqs[1].frequency.value = 1500; eqs[1].Q.value = 0.8; eqs[1].gain.value = (c.audio?.mid ?? 0) + (c.audio?.voice ? 3 : 0);
    eqs[2].type = 'highshelf'; eqs[2].frequency.value = 5000; eqs[2].gain.value = (c.audio?.high ?? 0) + (c.audio?.voice ? 2 : 0);
    const g = ctx.createGain();
    let last: AudioNode = node; for (const e of eqs) { last.connect(e); last = e; }
    if (c.audio?.voice) { const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85; const cp = ctx.createDynamicsCompressor(); cp.threshold.value = -24; cp.ratio.value = 3.5; cp.attack.value = 0.005; cp.release.value = 0.15; last.connect(hp); hp.connect(cp); last = cp; }
    last.connect(g); g.connect(master);
    const tvol = (tr.volume ?? 100) / 100, gainDb = c.audio?.gain ? Math.pow(10, c.audio.gain / 20) : 1;
    for (let t = skip; t <= c.dur + 0.001; t += 0.02) {
      const fi = c.fadeIn ? Math.min(1, t / c.fadeIn) : 1, fo = c.fadeOut ? Math.min(1, (c.dur - t) / c.fadeOut) : 1;
      const duck = isMusic(c) && opt.duck ? opt.duck(c.start + t) : 1;
      g.gain.setValueAtTime(Math.max(0, (evalProp(c.props.volume, t, 100) / 100) * Math.max(0, fi) * Math.max(0, fo) * tvol * gainDb * duck), startAt + (t - skip));
    }
    const sp = c.ramp || stretched ? 1 : c.speed;
    node.start(startAt, Math.max(0, offset + skip * sp), Math.max(0.01, (stretched ? c.dur : span(c)) - skip * sp));
    node.stop(startAt + (c.dur - skip));
    any = true;
  }
  if (seq.music) {
    const m = await renderMusic(seq.music.style as MusicStyle, seq.music.bpm, Math.max(1, Math.max(...seq.clips.map(end), 1)), RATE);
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = m;
    for (let t = 0; t <= dur; t += 0.05) g.gain.setValueAtTime((seq.music.volume / 100) * (opt.duck ? opt.duck(from + t) : 1), t);
    s.connect(g); g.connect(master); s.start(0, from); any = true;
  }
  return any ? ctx.startRendering() : null;
}

/** Time stretch keeping the pitch (WSOLA): [from, from + len] of buf played `speed` times faster. */
export function stretch(ctx: BaseAudioContext, buf: AudioBuffer, from: number, len: number, speed: number): AudioBuffer {
  const sr = buf.sampleRate, a = Math.max(0, Math.floor(from * sr)), b = Math.min(buf.length, Math.ceil((from + len) * sr));
  const N = 2048, Hs = N / 2, Ha = Hs * speed, D = 512, inLen = Math.max(0, b - a), outLen = Math.max(1, Math.round(inLen / speed));
  const chs = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i).subarray(a, b));
  const mono = new Float32Array(inLen); for (const c of chs) for (let i = 0; i < inLen; i++) mono[i] += c[i] / chs.length;
  const out = ctx.createBuffer(buf.numberOfChannels, outLen + N, sr), oc = [...Array(buf.numberOfChannels)].map((_, i) => out.getChannelData(i));
  const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)), norm = new Float32Array(outLen + N);
  let prev = 0;
  for (let k = 0; k * Hs < outLen; k++) {
    const nominal = Math.round(k * Ha);
    let best = nominal;
    if (k > 0) {
      const nat = prev + Hs; let bestV = -Infinity;
      for (let d = -D; d <= D; d += 8) {
        const p = nominal + d; if (p < 0 || p + Hs >= inLen) continue;
        let s = 0; for (let i = 0; i < Hs; i += 4) s += mono[p + i] * (mono[nat + i] ?? 0);
        if (s > bestV) { bestV = s; best = p; }
      }
    }
    if (best + N > inLen) best = Math.max(0, inLen - N);
    const o = k * Hs;
    for (let i = 0; i < N && o + i < outLen + N; i++) { const w = win[i]; norm[o + i] += w; for (let c = 0; c < chs.length; c++) oc[c][o + i] += (chs[c][best + i] ?? 0) * w; }
    prev = best;
  }
  for (let c = 0; c < oc.length; c++) for (let i = 0; i < oc[c].length; i++) if (norm[i] > 1e-3) oc[c][i] /= norm[i];
  return out;
}

// ---- noise reduction (spectral gate) ----
function fft(re: Float32Array, im: Float32Array, inv = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j], ai = im[i + j], br = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, bi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ar + br; im[i + j] = ai + bi; re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
/** Learns the noise from the quietest parts and gates it out, per frequency. amount 0…100. */
export function denoise(buf: AudioBuffer, amount: number, onProgress?: (p: number) => void): AudioBuffer {
  const N = 1024, H = 256, win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const out = new AudioBuffer({ length: buf.length, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  const k = 1 + (amount / 100) * 3, floor = 1 - (amount / 100) * 0.92;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const x = buf.getChannelData(ch), y = out.getChannelData(ch), frames = Math.max(1, Math.floor((x.length - N) / H) + 1);
    // noise profile: low percentile of each bin's magnitude
    const sample = Math.min(frames, 400), mags: Float32Array[] = [];
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let s = 0; s < sample; s++) {
      const f = Math.floor((s * frames) / sample), o = f * H;
      for (let i = 0; i < N; i++) { re[i] = (x[o + i] ?? 0) * win[i]; im[i] = 0; }
      fft(re, im); const m = new Float32Array(N / 2 + 1); for (let i = 0; i <= N / 2; i++) m[i] = Math.hypot(re[i], im[i]); mags.push(m);
    }
    const noise = new Float32Array(N / 2 + 1);
    for (let i = 0; i <= N / 2; i++) { const col = mags.map((m) => m[i]).sort((a, b) => a - b); noise[i] = col[Math.floor(col.length * 0.15)] ?? 0; }
    const prevG = new Float32Array(N / 2 + 1).fill(1), norm = new Float32Array(x.length);
    for (let f = 0; f < frames; f++) {
      const o = f * H;
      for (let i = 0; i < N; i++) { re[i] = (x[o + i] ?? 0) * win[i]; im[i] = 0; }
      fft(re, im);
      for (let i = 0; i <= N / 2; i++) {
        const mag = Math.hypot(re[i], im[i]) + 1e-9, snr = mag / (noise[i] * k + 1e-9);
        let gn = snr >= 1 ? 1 - 1 / (snr * snr) : 0; gn = Math.max(floor, gn);
        gn = prevG[i] * 0.6 + gn * 0.4; prevG[i] = gn; // smooth over time (less "musical noise")
        re[i] *= gn; im[i] *= gn; if (i > 0 && i < N / 2) { re[N - i] *= gn; im[N - i] *= gn; }
      }
      fft(re, im, true);
      for (let i = 0; i < N; i++) { if (o + i < y.length) { y[o + i] += re[i] * win[i]; norm[o + i] += win[i] * win[i]; } }
      if (onProgress && f % 2000 === 0) onProgress((ch + f / frames) / buf.numberOfChannels);
    }
    for (let i = 0; i < y.length; i++) if (norm[i] > 1e-3) y[i] /= norm[i];
  }
  return out;
}

// ---- beats ----
/** Tempo and beat times of a piece of music (onset envelope + autocorrelation). */
export function detectBeats(buf: AudioBuffer): { bpm: number; beats: number[] } {
  const hop = 512, sr = buf.sampleRate, d = buf.getChannelData(0), n = Math.floor(d.length / hop);
  const env = new Float32Array(n); let prev = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    let e = 0; for (let j = i * hop; j < (i + 1) * hop; j++) { lp += (d[j] - lp) * 0.15; e += lp * lp + d[j] * d[j] * 0.3; }
    e = Math.log(1 + e * 100); env[i] = Math.max(0, e - prev); prev = e;
  }
  const fps = sr / hop, lagMin = Math.floor((fps * 60) / 180), lagMax = Math.ceil((fps * 60) / 70);
  let best = lagMin, bestV = -1;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let s = 0; for (let i = lag; i < n; i++) s += env[i] * env[i - lag];
    const bpm = (60 * fps) / lag, w = Math.exp(-Math.pow(Math.log2(bpm / 120), 2) * 1.5); // prefer ~120 bpm
    if (s * w > bestV) { bestV = s * w; best = lag; }
  }
  let ph = 0, phV = -1;
  for (let p = 0; p < best; p++) { let s = 0; for (let i = p; i < n; i += best) s += env[i]; if (s > phV) { phV = s; ph = p; } }
  const beats: number[] = []; for (let i = ph; i < n; i += best) beats.push(i / fps);
  return { bpm: Math.round((60 * fps) / best), beats };
}

// ---- encoding ----
export async function encodeM4a(buf: AudioBuffer): Promise<Blob> {
  if (typeof AudioEncoder === 'undefined') return wav(buf);
  const ch = Math.min(2, buf.numberOfChannels), cfg = { codec: 'mp4a.40.2', sampleRate: buf.sampleRate, numberOfChannels: ch, bitrate: 160000 };
  try { if (!(await AudioEncoder.isConfigSupported(cfg)).supported) return wav(buf); } catch { return wav(buf); }
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', audio: { codec: 'aac', numberOfChannels: ch, sampleRate: buf.sampleRate } } as any);
  let err: unknown = null;
  const enc = new AudioEncoder({ output: (c: any, m: any) => muxer.addAudioChunk(c, m), error: (e: unknown) => { err = e; } });
  enc.configure(cfg);
  const step = 4800, chans = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  for (let s = 0; s < buf.length; s += step) {
    const n = Math.min(step, buf.length - s), data = new Float32Array(n * ch);
    chans.forEach((c, i) => data.set(c.subarray(s, s + n), i * n));
    const ad = new AudioData({ format: 'f32-planar', sampleRate: buf.sampleRate, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round((s * 1e6) / buf.sampleRate), data });
    enc.encode(ad); ad.close();
  }
  await enc.flush(); enc.close();
  if (err) return wav(buf);
  muxer.finalize();
  return new Blob([target.buffer], { type: 'audio/mp4' });
}
export function wav(buf: AudioBuffer): Blob {
  const n = buf.length, ch = Math.min(2, buf.numberOfChannels), rate = buf.sampleRate, out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, c) => buf.getChannelData(c)); let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([out.buffer], { type: 'audio/wav' });
}
