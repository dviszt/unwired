// Export of a sequence: frame-exact H.264 or HEVC MP4 with the mixed sound (WebCodecs + mp4-muxer), a still frame,
// sound only (.m4a), subtitles (.srt). Falls back to a real-time WebM recording when WebCodecs is missing.
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { renderFrame } from '../motion/render';
import { pickVideoCodec, pickAudioCodec } from '../motion/export';
import { compile } from './compile';
import { mixSequence, encodeM4a, RATE } from './audio';
import { end, seqDuration } from './edit';
import type { VMedia } from './media';
import type { VSeq } from './types';

declare const AudioData: any; declare const AudioEncoder: any;
export interface VExportOpts { height: number; fps: number; quality: 'high' | 'normal' | 'small'; codec: 'avc' | 'hevc'; range?: [number, number] | null; duck?: (T: number) => number; onProgress: (done: number, total: number, phase: 'video' | 'audio') => void; signal?: { cancel: boolean } }

async function pickHevc(w: number, h: number, fps: number, bitrate: number) {
  for (const codec of ['hvc1.1.6.L153.B0', 'hvc1.1.6.L123.B0', 'hev1.1.6.L123.B0', 'hvc1.1.6.L120.90']) {
    for (const hw of ['prefer-hardware', 'no-preference']) {
      const cfg = { codec, width: w, height: h, bitrate, framerate: fps, hardwareAcceleration: hw } as VideoEncoderConfig;
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch { /* next */ }
    }
  }
  return null;
}
export async function hevcSupported(): Promise<boolean> { return typeof VideoEncoder !== 'undefined' && !!(await pickHevc(1920, 1080, 30, 8e6)); }

/** Draws the sequence at T into g, after putting every visible video exactly on its frame. */
export async function drawAt(seq: VSeq, media: VMedia, T: number, g: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, scale: number, compiled = compile(seq)) {
  media.seq = seq;
  const { comp, spans } = compiled;
  await Promise.all(seq.clips.filter((c) => c.kind === 'video' && (() => { const s = spans.get(c.id); return s && T >= s.a && T < s.b; })()).map((c) => media.seekExact(c, T)));
  renderFrame(g, comp, T, media, { scale, motionBlur: true });
}

export async function exportSequence(seq: VSeq, media: VMedia, o: VExportOpts): Promise<Blob> {
  const k = o.height / seq.height;
  const W = Math.round((seq.width * k) / 2) * 2, H = Math.round((seq.height * k) / 2) * 2, fps = o.fps;
  const [from, to] = o.range ?? [0, seqDuration(seq)];
  const frames = Math.max(1, Math.round((to - from) * fps));
  await media.readyImages(seq);
  const compiled = compile(seq);
  const q = o.quality === 'high' ? 0.2 : o.quality === 'normal' ? 0.11 : 0.06;
  const bitrate = Math.round(W * H * fps * q * (o.codec === 'hevc' ? 0.6 : 1));
  if (typeof VideoEncoder === 'undefined') return recordRealtime(seq, media, W, H, fps, from, frames, o);
  let vcfg = o.codec === 'hevc' ? await pickHevc(W, H, fps, bitrate) : null;
  const hevc = !!vcfg;
  if (!vcfg) vcfg = await pickVideoCodec(W, H, fps, bitrate);
  if (!vcfg) return recordRealtime(seq, media, W, H, fps, from, frames, o);
  o.onProgress(0, frames, 'audio');
  const audio = typeof AudioEncoder !== 'undefined' ? await mixSequence(seq, media.projectId, media.assets, from, to, { duck: o.duck }) : null;
  const acodec = audio ? await pickAudioCodec(RATE) : null;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset',
    video: { codec: hevc ? 'hevc' : 'avc', width: W, height: H, frameRate: fps },
    ...(audio && acodec ? { audio: { codec: acodec.mux, numberOfChannels: 2, sampleRate: RATE } } : {}) });
  let err: unknown = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { err = e; } });
  venc.configure(vcfg);
  const canvas = new OffscreenCanvas(W, H), g = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;
  for (let i = 0; i < frames; i++) {
    if (o.signal?.cancel) { venc.close(); throw new Error('cancelled'); }
    if (err) throw err;
    await drawAt(seq, media, from + i / fps, g, W / seq.width, compiled);
    const f = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    venc.encode(f, { keyFrame: i % (fps * 2) === 0 }); f.close();
    while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (i % 3 === 0) o.onProgress(i, frames, 'video');
  }
  await venc.flush(); venc.close();
  if (audio && acodec) {
    const aenc = new AudioEncoder({ output: (c: any, m: any) => muxer.addAudioChunk(c, m), error: (e: unknown) => { err = e; } });
    aenc.configure(acodec.cfg);
    const N = audio.length, step = 4800, L = audio.getChannelData(0), R = audio.getChannelData(1);
    for (let s = 0; s < N; s += step) {
      const n = Math.min(step, N - s), data = new Float32Array(n * 2); data.set(L.subarray(s, s + n), 0); data.set(R.subarray(s, s + n), n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((s * 1e6) / RATE), data });
      aenc.encode(ad); ad.close();
    }
    await aenc.flush(); aenc.close();
  }
  if (err) throw err;
  muxer.finalize(); o.onProgress(frames, frames, 'video');
  return new Blob([target.buffer], { type: 'video/mp4' });
}

async function recordRealtime(seq: VSeq, media: VMedia, W: number, H: number, fps: number, from: number, frames: number, o: VExportOpts): Promise<Blob> {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!, stream = (c as any).captureStream(fps) as MediaStream;
  const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm', videoBitsPerSecond: W * H * fps * 0.15 });
  const parts: Blob[] = []; rec.ondataavailable = (e) => parts.push(e.data); rec.start(250);
  const compiled = compile(seq);
  for (let i = 0; i < frames; i++) { await drawAt(seq, media, from + i / fps, g, W / seq.width, compiled); await new Promise((r) => setTimeout(r, 1000 / fps)); o.onProgress(i, frames, 'video'); }
  rec.stop(); await new Promise((r) => (rec.onstop = r));
  return new Blob(parts, { type: 'video/webm' });
}

export async function exportStill(seq: VSeq, media: VMedia, T: number, height = seq.height): Promise<Blob> {
  const k = height / seq.height, c = new OffscreenCanvas(Math.round(seq.width * k), Math.round(seq.height * k)), g = c.getContext('2d')!;
  await media.readyImages(seq); await drawAt(seq, media, T, g, k);
  return c.convertToBlob({ type: 'image/png' });
}
export async function exportSound(seq: VSeq, media: VMedia, duck?: (T: number) => number): Promise<Blob | null> {
  const b = await mixSequence(seq, media.projectId, media.assets, 0, seqDuration(seq), { duck }); return b ? encodeM4a(b) : null;
}
const srtTime = (t: number) => { const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
export function toSrt(seq: VSeq): string {
  return seq.clips.filter((c) => c.caption && c.text).sort((a, b) => a.start - b.start).map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(end(c))}\n${c.text!.text}\n`).join('\n');
}
/** Reads an .srt file into [start, end, text] cues. */
export function parseSrt(text: string): [number, number, string][] {
  const t = (s: string) => { const m = s.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : NaN; };
  const out: [number, number, string][] = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.trim().split('\n'); const i = lines.findIndex((l) => l.includes('-->')); if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map(t); const txt = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (Number.isFinite(a) && Number.isFinite(b) && b > a && txt) out.push([a, b, txt.slice(0, 300)]);
  }
  return out.slice(0, 3000);
}
