// Video export: frame-exact rendering into H.264 with WebCodecs, audio mixed offline (clips, audio layers, generated
// music) and encoded to AAC (or Opus), muxed into MP4. Falls back to a real-time WebM recording when WebCodecs is missing.
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { renderFrame } from './render';
import { evalProp } from './anim';
import { renderMusic, type MusicStyle } from './music';
import * as storage from '../io/storage';
import type { Media } from './media';
import type { MComp } from './types';

// WebCodecs audio types are missing from this TypeScript DOM lib
declare const AudioEncoder: any; declare const AudioData: any; type AudioEncoderConfig = { codec: string; sampleRate: number; numberOfChannels: number; bitrate: number };

export interface ExportOpts { height: number; fps: number; quality: 'high' | 'normal'; onProgress: (done: number, total: number, phase: 'video' | 'audio') => void; signal?: { cancel: boolean } }

/** Mixes every audible source of the comp into one stereo buffer. */
export async function mixAudio(comp: MComp, media: Media, rate = 48000): Promise<AudioBuffer | null> {
  const dur = comp.duration, ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(dur * rate)), rate);
  let any = false;
  for (const l of comp.layers) {
    if ((l.kind !== 'audio' && l.kind !== 'video') || !l.asset || l.muted || !l.visible) continue;
    const a = media.asset(l.asset); if (!a) continue;
    const blob = await storage.readAsset(media.projectId, a.path); if (!blob) continue;
    let buf: AudioBuffer;
    try { buf = await ctx.decodeAudioData(await blob.arrayBuffer()); } catch { continue; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = l.speed || 1;
    const g = ctx.createGain();
    for (let t = l.in; t <= l.out; t += 0.05) g.gain.setValueAtTime(Math.max(0, evalProp(l.props.volume, t, 100) / 100), t);
    src.connect(g); g.connect(ctx.destination);
    src.start(Math.max(0, l.in), Math.max(0, l.start), Math.max(0.01, (l.out - l.in) * (l.speed || 1)));
    any = true;
  }
  if (comp.music) {
    const m = await renderMusic(comp.music.style as MusicStyle, comp.music.bpm, dur, rate);
    const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = m; g.gain.value = comp.music.volume / 100;
    src.connect(g); g.connect(ctx.destination); src.start(0); any = true;
  }
  return any ? ctx.startRendering() : null;
}

export async function pickVideoCodec(w: number, h: number, fps: number, bitrate: number) {
  for (const codec of ['avc1.640033', 'avc1.4d0033', 'avc1.42e033', 'avc1.640028', 'avc1.42e01f']) {
    const cfg: VideoEncoderConfig = { codec, width: w, height: h, bitrate, framerate: fps, hardwareAcceleration: 'prefer-hardware', avc: { format: 'avc' } } as any;
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch { /* next */ }
    const sw = { ...cfg, hardwareAcceleration: 'no-preference' } as VideoEncoderConfig;
    try { if ((await VideoEncoder.isConfigSupported(sw)).supported) return sw; } catch { /* next */ }
  }
  return null;
}
export async function pickAudioCodec(rate: number) {
  for (const [codec, mux] of [['mp4a.40.2', 'aac'], ['opus', 'opus']] as const) {
    const cfg: AudioEncoderConfig = { codec, sampleRate: rate, numberOfChannels: 2, bitrate: 192000 };
    try { if ((await AudioEncoder.isConfigSupported(cfg)).supported) return { cfg, mux }; } catch { /* next */ }
  }
  return null;
}

export async function exportVideo(comp: MComp, media: Media, o: ExportOpts): Promise<Blob> {
  const k = o.height / comp.height;
  const W = Math.round((comp.width * k) / 2) * 2, H = Math.round((comp.height * k) / 2) * 2, fps = o.fps;
  const frames = Math.max(1, Math.round(comp.duration * fps));
  const ids = [...new Set(comp.layers.filter((l) => l.asset && (l.kind === 'image' || l.kind === 'video')).map((l) => l.asset!))];
  await media.ready(ids);
  if (typeof VideoEncoder === 'undefined') return recordRealtime(comp, media, W, H, fps, o);
  const bitrate = Math.round(W * H * fps * (o.quality === 'high' ? 0.22 : 0.12));
  const vcfg = await pickVideoCodec(W, H, fps, bitrate);
  if (!vcfg) return recordRealtime(comp, media, W, H, fps, o);
  o.onProgress(0, frames, 'audio');
  const rate = 48000;
  const audio = typeof AudioEncoder !== 'undefined' ? await mixAudio(comp, media, rate) : null;
  const acodec = audio ? await pickAudioCodec(rate) : null;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset',
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
    ...(audio && acodec ? { audio: { codec: acodec.mux, numberOfChannels: 2, sampleRate: rate } } : {}) });
  let err: unknown = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { err = e; } });
  venc.configure(vcfg);
  const canvas = new OffscreenCanvas(W, H), g = canvas.getContext('2d', { alpha: false })!;
  for (let i = 0; i < frames; i++) {
    if (o.signal?.cancel) { venc.close(); throw new Error('cancelled'); }
    if (err) throw err;
    const t = i / fps;
    // exact video frames for every visible clip
    await Promise.all(comp.layers.filter((l) => l.kind === 'video' && l.asset && l.visible && t >= l.in && t < l.out).map((l) => media.seek(l.asset!, l.start + (t - l.in) * (l.speed || 1))));
    renderFrame(g, comp, t, media, { scale: W / comp.width, motionBlur: true });
    const f = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    venc.encode(f, { keyFrame: i % (fps * 2) === 0 });
    f.close();
    while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (i % 3 === 0) o.onProgress(i, frames, 'video');
  }
  await venc.flush(); venc.close();
  if (audio && acodec) {
    const aenc = new AudioEncoder({ output: (c: any, m: any) => muxer.addAudioChunk(c, m), error: (e: unknown) => { err = e; } });
    aenc.configure(acodec.cfg);
    const N = audio.length, step = 4800, L = audio.getChannelData(0), R = audio.getChannelData(1);
    for (let s = 0; s < N; s += step) {
      const n = Math.min(step, N - s), data = new Float32Array(n * 2);
      data.set(L.subarray(s, s + n), 0); data.set(R.subarray(s, s + n), n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((s * 1e6) / rate), data });
      aenc.encode(ad); ad.close();
    }
    await aenc.flush(); aenc.close();
  }
  if (err) throw err;
  muxer.finalize();
  o.onProgress(frames, frames, 'video');
  return new Blob([target.buffer], { type: 'video/mp4' });
}

/** Fallback: plays the comp in real time into a MediaRecorder (WebM). */
async function recordRealtime(comp: MComp, media: Media, W: number, H: number, fps: number, o: ExportOpts): Promise<Blob> {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!, stream = (c as any).captureStream(fps) as MediaStream;
  const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm', videoBitsPerSecond: W * H * fps * 0.15 });
  const parts: Blob[] = []; rec.ondataavailable = (e) => parts.push(e.data);
  rec.start(250);
  const frames = Math.round(comp.duration * fps);
  for (let i = 0; i < frames; i++) {
    const t = i / fps;
    await Promise.all(comp.layers.filter((l) => l.kind === 'video' && l.asset && t >= l.in && t < l.out).map((l) => media.seek(l.asset!, l.start + (t - l.in) * (l.speed || 1))));
    renderFrame(g, comp, t, media, { scale: W / comp.width });
    await new Promise((r) => setTimeout(r, 1000 / fps));
    o.onProgress(i, frames, 'video');
  }
  rec.stop();
  await new Promise((r) => (rec.onstop = r));
  return new Blob(parts, { type: 'video/webm' });
}
