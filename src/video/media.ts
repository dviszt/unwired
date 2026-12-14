// Media for the video editor: one <video> element per clip (so a source can show in two clips at once), decoded
// pictures per asset, and live sound through Web Audio (volume keyframes, fades, EQ, track and master volume, ducking).
// Elements are made only for clips near the playhead and let go again, so long projects stay light.
import * as storage from '../io/storage';
import { evalProp } from '../motion/anim';
import type { Asset } from '../doc/model';
import type { MediaLike } from '../motion/render';
import { end, EPS, played, span, speedAt, trackOf } from './edit';
import type { Span } from './compile';
import type { VClip, VSeq } from './types';

/** Media time for timeline time T, allowed past the clip's ends (transitions show a little more). */
export function mediaAt(c: VClip, T: number): number {
  const l = T - c.start;
  const inside = Math.max(0, Math.min(c.dur - EPS, l)), over = l - inside, sp = c.ramp ? speedAt(c, l < 0 ? 0 : c.dur) : c.speed;
  const m = c.reverse ? c.src + span(c) - played(c, inside) - over * sp : c.src + played(c, inside) + over * sp;
  return Math.max(0, Math.min((c.srcDur ?? 1e6) - 0.001, m));
}

interface Live { el: HTMLMediaElement; gain?: GainNode; eq?: BiquadFilterNode[]; src?: MediaElementAudioSourceNode; sound: boolean }
export class VMedia implements MediaLike {
  urls = new Map<string, string>();
  images = new Map<string, ImageBitmap>();
  video = new Map<string, Live>();   // clip id → its picture element
  sound = new Map<string, Live>();   // clip id → its sound element (audio clips, or a cleaned copy)
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  private loading = new Map<string, Promise<void>>();
  seq: VSeq | null = null;
  onReady?: () => void;
  constructor(public projectId: string, public assets: Asset[]) {}
  asset(id?: string) { return id ? this.assets.find((a) => a.id === id) ?? null : null; }
  clip(id: string) { return this.seq?.clips.find((c) => c.id === id) ?? null; }
  async url(assetId: string): Promise<string | null> {
    if (this.urls.has(assetId)) return this.urls.get(assetId)!;
    const a = this.asset(assetId); if (!a) return null;
    const b = await storage.readAsset(this.projectId, a.path); if (!b) return null;
    const u = URL.createObjectURL(b); this.urls.set(assetId, u); return u;
  }
  // ---- MediaLike (keys are clip ids) ----
  need(id: string) {
    const c = this.clip(id); if (!c?.asset) return;
    if (c.kind === 'image') { this.loadImage(c.asset); return; }
    if (c.kind === 'video' && !this.video.has(id) && !this.loading.has(id)) this.loadVideo(c);
  }
  source(id: string): CanvasImageSource | null {
    const c = this.clip(id); if (!c?.asset) return null;
    if (c.kind === 'image') return this.images.get(c.asset) ?? null;
    const v = this.video.get(id)?.el as HTMLVideoElement | undefined;
    return v && v.readyState >= 2 ? v : null;
  }
  size(id: string) {
    const c = this.clip(id); const a = this.asset(c?.asset);
    const i = c?.asset ? this.images.get(c.asset) : null; if (i) return { w: i.width, h: i.height };
    const v = this.video.get(id)?.el as HTMLVideoElement | undefined; if (v && v.videoWidth) return { w: v.videoWidth, h: v.videoHeight };
    return a?.width && a?.height ? { w: a.width, h: a.height } : null;
  }
  private loadImage(assetId: string) {
    if (this.images.has(assetId) || this.loading.has(assetId)) return;
    const p = (async () => { const u = await this.url(assetId); if (!u) return; const b = await (await fetch(u)).blob(); this.images.set(assetId, await createImageBitmap(b)); this.onReady?.(); })().catch(() => {});
    this.loading.set(assetId, p);
  }
  private loadVideo(c: VClip) {
    const p = (async () => {
      const u = await this.url(c.asset!); if (!u) return;
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto'; (v as any).preservesPitch = false; v.src = u;
      await new Promise<void>((res) => { v.onloadeddata = () => res(); v.onerror = () => res(); setTimeout(res, 8000); });
      v.addEventListener('seeked', () => this.onReady?.());
      this.video.set(c.id, { el: v, sound: false });
      this.onReady?.();
    })().catch(() => {}).finally(() => this.loading.delete(c.id));
    this.loading.set(c.id, p);
  }
  private loadSound(c: VClip, assetId: string) {
    const key = 's:' + c.id;
    if (this.sound.has(c.id) || this.loading.has(key)) return;
    const p = (async () => {
      const u = await this.url(assetId); if (!u) return;
      const el = document.createElement(this.asset(assetId)?.kind === 'video' ? 'video' : 'audio') as HTMLMediaElement;
      el.preload = 'auto'; (el as any).preservesPitch = false; el.src = u; if (el instanceof HTMLVideoElement) el.playsInline = true;
      await new Promise<void>((res) => { el.onloadedmetadata = () => res(); el.onerror = () => res(); setTimeout(res, 8000); });
      this.sound.set(c.id, { el, sound: true });
    })().catch(() => {}).finally(() => this.loading.delete(key));
    this.loading.set(key, p);
  }
  /** Which element carries a clip's sound: an audio clip's own, a cleaned copy, or the video element. */
  private soundOf(c: VClip): Live | null {
    if (c.kind === 'audio' || c.clean) { const id = c.clean ?? c.asset; if (!id) return null; this.loadSound(c, id); return this.sound.get(c.id) ?? null; }
    if (c.kind === 'video' && !c.muted) return this.video.get(c.id) ?? null;
    return null;
  }
  private route(l: Live, c: VClip) {
    if (!this.ctx) return;
    if (!l.src) {
      try {
        l.src = this.ctx.createMediaElementSource(l.el);
        l.eq = [this.ctx.createBiquadFilter(), this.ctx.createBiquadFilter(), this.ctx.createBiquadFilter()];
        l.eq[0].type = 'lowshelf'; l.eq[0].frequency.value = 200; l.eq[1].type = 'peaking'; l.eq[1].frequency.value = 1500; l.eq[1].Q.value = 0.8; l.eq[2].type = 'highshelf'; l.eq[2].frequency.value = 5000;
        l.gain = this.ctx.createGain();
        l.src.connect(l.eq[0]); l.eq[0].connect(l.eq[1]); l.eq[1].connect(l.eq[2]); l.eq[2].connect(l.gain); l.gain.connect(this.master!);
        l.el.muted = false;
      } catch { /* already routed */ }
    }
    const fx = c.audio;
    if (l.eq) { l.eq[0].gain.value = fx?.low ?? 0; l.eq[1].gain.value = (fx?.mid ?? 0) + (fx?.voice ? 3 : 0); l.eq[2].gain.value = (fx?.high ?? 0) + (fx?.voice ? 2 : 0); }
  }
  /** Gain of a clip at timeline time T: keyframed volume, fades, track volume. */
  gainAt(c: VClip, T: number, duck = 1): number {
    const tr = this.seq ? trackOf(this.seq, c.track) : null;
    if (tr?.muted) return 0;
    const l = T - c.start, vol = evalProp(c.props.volume, l, 100) / 100;
    const fi = c.fadeIn ? Math.min(1, l / c.fadeIn) : 1, fo = c.fadeOut ? Math.min(1, (c.dur - l) / c.fadeOut) : 1;
    return Math.max(0, vol * Math.max(0, fi) * Math.max(0, fo) * ((tr?.volume ?? 100) / 100) * duck * ((c.audio?.gain ?? 0) ? Math.pow(10, (c.audio!.gain!) / 20) : 1));
  }
  ensureAudio() {
    if (!this.ctx) { this.ctx = new AudioContext(); this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination); }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }
  /** Keeps every element in step with the clock (play) or parked on the frame (paused). */
  sync(seq: VSeq, spans: Map<string, Span>, T: number, play: boolean, duck?: (T: number) => number) {
    this.seq = seq;
    if (this.master) this.master.gain.value = (seq.master ?? 100) / 100;
    const soloA = seq.tracks.some((t) => t.solo && t.kind === 'audio');
    const want = new Set<string>();
    for (const c of seq.clips) {
      const sp = spans.get(c.id) ?? { a: c.start, b: end(c) };
      const near = T >= sp.a - 6 && T < sp.b + 2;
      if (!near) continue;
      want.add(c.id);
      const on = T >= sp.a && T < sp.b;
      const m = mediaAt(c, T), rate = c.reverse ? 0 : c.ramp ? speedAt(c, T - c.start) : c.speed;
      if (c.kind === 'video') {
        this.need(c.id);
        const v = this.video.get(c.id);
        if (v) this.drive(v.el, on, play && rate > 0.0625 && rate <= 16, m, rate);
      }
      const tr = trackOf(seq, c.track);
      if (c.kind === 'audio' || c.kind === 'video') {
        const s = this.soundOf(c);
        if (s) {
          const audible = on && T >= c.start && T < end(c) && !(soloA && c.kind === 'audio' && !tr?.solo) && !(c.kind === 'video' && tr?.hidden);
          if (play && audible) { this.ensureAudio(); this.route(s, c); }
          if (s.gain) s.gain.gain.value = audible ? this.gainAt(c, T, c.kind === 'audio' && duck ? duck(T) : 1) : 0;
          if (s !== this.video.get(c.id)) this.drive(s.el, audible, play && rate > 0.0625 && rate <= 16, m, rate);
          else if (!s.gain) (s.el as HTMLMediaElement).muted = true;
        }
      }
    }
    // let go of what is far away
    for (const [id, l] of [...this.video, ...this.sound]) if (!want.has(id)) { l.el.pause(); try { l.gain?.disconnect(); l.src?.disconnect(); } catch { /* gone */ } l.el.removeAttribute('src'); l.el.load(); if (this.video.get(id) === l) this.video.delete(id); if (this.sound.get(id) === l) this.sound.delete(id); }
  }
  private drive(el: HTMLMediaElement, on: boolean, play: boolean, m: number, rate: number) {
    if (!on) { if (!el.paused) el.pause(); return; }
    if (play) {
      el.playbackRate = Math.max(0.0625, Math.min(16, rate || 1));
      if (Math.abs(el.currentTime - m) > 0.2) el.currentTime = m;
      if (el.paused) void el.play().catch(() => {});
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - m) > 1 / 90) el.currentTime = m;
    }
  }
  pauseAll() { for (const l of [...this.video.values(), ...this.sound.values()]) l.el.pause(); }
  /** Exact frame for export / stills. */
  async seekExact(c: VClip, T: number) {
    this.need(c.id); await this.loading.get(c.id);
    const v = this.video.get(c.id)?.el as HTMLVideoElement | undefined; if (!v) return;
    const tt = Math.max(0, Math.min((v.duration || 0) - 0.001, mediaAt(c, T)));
    if (Math.abs(v.currentTime - tt) < 0.0005 && v.readyState >= 2) return;
    await new Promise<void>((res) => { const done = () => { v.removeEventListener('seeked', done); res(); }; v.addEventListener('seeked', done); v.currentTime = tt; setTimeout(done, 2000); });
    if ((v as any).requestVideoFrameCallback) await new Promise<void>((res) => { let ok = false; (v as any).requestVideoFrameCallback(() => { ok = true; res(); }); setTimeout(() => { if (!ok) res(); }, 150); });
  }
  async readyImages(seq: VSeq) { this.seq = seq; const ids = [...new Set(seq.clips.filter((c) => c.kind === 'image' && c.asset).map((c) => c.asset!))]; ids.forEach((i) => this.loadImage(i)); await Promise.all(ids.map((i) => this.loading.get(i))); }
  dispose() {
    for (const l of [...this.video.values(), ...this.sound.values()]) { l.el.pause(); l.el.removeAttribute('src'); l.el.load(); }
    for (const i of this.images.values()) i.close();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    void this.ctx?.close();
    this.video.clear(); this.sound.clear(); this.images.clear(); this.urls.clear();
  }
}
