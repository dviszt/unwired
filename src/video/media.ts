// Media for the video editor. Video elements are pooled per source file: a clip borrows one while it is on screen or
// about to be, and the next clip of the same file reuses it, already parked on its first frame — so short cuts of
// one recording play without loading gaps. Sound goes through Web Audio (volume keyframes, fades, EQ, track and
// master volume, ducking). Animation projects can be clips too: they are drawn frame by frame from their own project.
import * as storage from '../io/storage';
import { evalProp } from '../motion/anim';
import { Media } from '../motion/media';
import { renderFrame } from '../motion/render';
import { sanitizeComp } from '../motion/build';
import type { MComp } from '../motion/types';
import type { Asset } from '../doc/model';
import type { MediaLike } from '../motion/render';
import { end, EPS, played, span, speedAt, trackOf } from './edit';
import type { Span } from './compile';
import type { VClip, VSeq } from './types';
import type { MaskSet } from './cutout';

/** Media time for timeline time T, allowed past the clip's ends (transitions show a little more). */
export function mediaAt(c: VClip, T: number): number {
  const l = T - c.start;
  const inside = Math.max(0, Math.min(c.dur - EPS, l)), over = l - inside, sp = c.ramp ? speedAt(c, l < 0 ? 0 : c.dur) : c.speed;
  const m = c.reverse ? c.src + span(c) - played(c, inside) - over * sp : c.src + played(c, inside) + over * sp;
  return Math.max(0, Math.min((c.srcDur ?? 1e6) - 0.001, m));
}

interface Slot { el: HTMLVideoElement; asset: string; clip: string | null; ready: boolean; used: number; gain?: GainNode; eq?: BiquadFilterNode[]; src?: MediaElementAudioSourceNode }
interface Snd { el: HTMLMediaElement; gain?: GainNode; eq?: BiquadFilterNode[]; src?: MediaElementAudioSourceNode }
interface Mo { comp: MComp; media: Media; canvas: OffscreenCanvas }
const PER_ASSET = 4;

export class VMedia implements MediaLike {
  urls = new Map<string, string>();
  images = new Map<string, ImageBitmap>();
  pool: Slot[] = [];
  assign = new Map<string, Slot>();  // clip id → borrowed video element
  sound = new Map<string, Snd>();     // clip id → its own sound element (audio clips, cleaned copies)
  motions = new Map<string, Mo | 'loading'>();
  masks = new Map<string, MaskSet | 'loading'>();
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  T = 0;
  private loading = new Map<string, Promise<void>>();
  seq: VSeq | null = null;
  onReady?: () => void;
  readonly noPlaceholder = true;
  constructor(public projectId: string, public assets: Asset[]) {}
  asset(id?: string) { return id ? this.assets.find((a) => a.id === id) ?? null : null; }
  clip(id: string) { return this.seq?.clips.find((c) => c.id === id) ?? null; }
  async url(assetId: string): Promise<string | null> {
    if (this.urls.has(assetId)) return this.urls.get(assetId)!;
    const a = this.asset(assetId); if (!a) return null;
    const b = await storage.readAsset(this.projectId, a.path); if (!b) return null;
    const u = URL.createObjectURL(b); this.urls.set(assetId, u); return u;
  }

  // ---- video pool ----
  private newSlot(asset: string): Slot {
    const el = document.createElement('video');
    el.muted = true; el.playsInline = true; el.preload = 'auto'; (el as any).preservesPitch = false;
    const s: Slot = { el, asset, clip: null, ready: false, used: performance.now() };
    void this.url(asset).then((u) => { if (!u) return; el.addEventListener('loadeddata', () => { s.ready = true; this.onReady?.(); }, { once: true }); el.addEventListener('seeked', () => this.onReady?.()); el.src = u; });
    this.pool.push(s);
    return s;
  }
  /** Lends a clip an element of its file (a free one, preferably parked near media time m). */
  private claim(c: VClip, m: number, busy: Set<Slot>): Slot {
    const own = this.assign.get(c.id); if (own && own.asset === c.asset && !busy.has(own)) return own;
    const mine = this.pool.filter((s) => s.asset === c.asset && !busy.has(s));
    const free = mine.filter((s) => !s.clip || this.assign.get(s.clip) !== s);
    free.sort((a, b) => Math.abs(a.el.currentTime - m) - Math.abs(b.el.currentTime - m));
    let s = free[0];
    if (!s) s = this.pool.filter((x) => x.asset === c.asset).length >= PER_ASSET && mine.length ? mine.sort((a, b) => a.used - b.used)[0] : this.newSlot(c.asset!);
    if (s.clip && this.assign.get(s.clip) === s) this.assign.delete(s.clip);
    s.clip = c.id; s.used = performance.now(); this.assign.set(c.id, s);
    return s;
  }
  // ---- MediaLike (keys are clip ids) ----
  need(id: string) {
    const c = this.clip(id); if (!c) return;
    if (c.kind === 'image' && c.asset) this.loadImage(c.asset);
    if (c.kind === 'video' && c.asset && !this.assign.has(id)) this.claim(c, mediaAt(c, this.T), new Set([...this.assign.values()]));
    if (c.motion) this.loadMotion(c.motion);
    if (c.cutout) this.loadMask(c.cutout.mask);
  }
  source(id: string): CanvasImageSource | null {
    const c = this.clip(id); if (!c) return null;
    if (c.motion) return this.motionFrame(c);
    if (!c.asset) return null;
    if (c.kind === 'image') return this.images.get(c.asset) ?? null;
    const s = this.assign.get(id);
    return s && s.el.readyState >= 2 ? s.el : null;
  }
  size(id: string) {
    const c = this.clip(id);
    if (c?.motion) { const m = this.motions.get(c.motion); return m && m !== 'loading' ? { w: m.comp.width, h: m.comp.height } : null; }
    const a = this.asset(c?.asset);
    const i = c?.asset ? this.images.get(c.asset) : null; if (i) return { w: i.width, h: i.height };
    const v = this.assign.get(id)?.el; if (v && v.videoWidth) return { w: v.videoWidth, h: v.videoHeight };
    return a?.width && a?.height ? { w: a.width, h: a.height } : null;
  }
  private loadImage(assetId: string) {
    if (this.images.has(assetId) || this.loading.has(assetId)) return;
    const p = (async () => { const u = await this.url(assetId); if (!u) return; const b = await (await fetch(u)).blob(); this.images.set(assetId, await createImageBitmap(b)); this.onReady?.(); })().catch(() => {});
    this.loading.set(assetId, p);
  }
  // ---- animation projects as clips ----
  private loadMotion(pid: string) {
    if (this.motions.has(pid)) return;
    this.motions.set(pid, 'loading');
    void storage.openProject(pid).then((r) => {
      const comp = sanitizeComp(r.project.settings.motion), media = new Media(pid, r.project.assets);
      media.onReady = () => this.onReady?.();
      const k = Math.min(1, 1920 / Math.max(comp.width, comp.height));
      this.motions.set(pid, { comp, media, canvas: new OffscreenCanvas(Math.round(comp.width * k), Math.round(comp.height * k)) });
      this.onReady?.();
    }).catch(() => this.motions.delete(pid));
  }
  private motionFrame(c: VClip): OffscreenCanvas | null {
    const m = this.motions.get(c.motion!); if (!m || m === 'loading') { this.loadMotion(c.motion!); return null; }
    const lt = Math.max(0, Math.min(m.comp.duration - 1 / m.comp.fps, mediaAt(c, this.T)));
    // the animation's own videos follow along (roughly while editing, exactly on export)
    for (const l of m.comp.layers) if (l.kind === 'video' && l.asset && lt >= l.in && lt < l.out) { const v = m.media.videos.get(l.asset); const tt = l.start + (lt - l.in) * (l.speed || 1); if (v && Math.abs(v.currentTime - tt) > 0.15 && !v.seeking) v.currentTime = tt; }
    renderFrame(m.canvas.getContext('2d')!, m.comp, lt, m.media, { scale: m.canvas.width / m.comp.width });
    return m.canvas;
  }
  private async motionExact(c: VClip, T: number) {
    this.loadMotion(c.motion!);
    for (let i = 0; i < 100 && this.motions.get(c.motion!) === 'loading'; i++) await new Promise((r) => setTimeout(r, 50));
    const m = this.motions.get(c.motion!); if (!m || m === 'loading') return;
    const lt = Math.max(0, Math.min(m.comp.duration - 1 / m.comp.fps, mediaAt(c, T)));
    await m.media.ready(m.comp.layers.filter((l) => l.asset && (l.kind === 'image' || l.kind === 'video')).map((l) => l.asset!));
    await Promise.all(m.comp.layers.filter((l) => l.kind === 'video' && l.asset && lt >= l.in && lt < l.out).map((l) => m.media.seek(l.asset!, l.start + (lt - l.in) * (l.speed || 1))));
  }
  // ---- cut-out masks (AI background removal) ----
  private loadMask(assetId: string) {
    if (this.masks.has(assetId)) return;
    this.masks.set(assetId, 'loading');
    void import('./cutout').then(async ({ readMasks }) => { const a = this.asset(assetId); const m = a ? await readMasks(this.projectId, a) : null; if (m) { this.masks.set(assetId, m); this.onReady?.(); } else this.masks.delete(assetId); });
  }
  maskFor(clipId: string): CanvasImageSource | null {
    const c = this.clip(clipId); if (!c?.cutout) return null;
    const m = this.masks.get(c.cutout.mask); if (!m || m === 'loading') { this.loadMask(c.cutout.mask); return null; }
    return m.frame(mediaAt(c, this.T));
  }

  // ---- sound ----
  private loadSound(c: VClip, assetId: string) {
    const key = 's:' + c.id;
    if (this.sound.has(c.id) || this.loading.has(key)) return;
    const p = (async () => {
      const u = await this.url(assetId); if (!u) return;
      const el = document.createElement(this.asset(assetId)?.kind === 'video' ? 'video' : 'audio') as HTMLMediaElement;
      el.preload = 'auto'; el.src = u; if (el instanceof HTMLVideoElement) el.playsInline = true;
      await new Promise<void>((res) => { el.onloadedmetadata = () => res(); el.onerror = () => res(); setTimeout(res, 8000); });
      this.sound.set(c.id, { el });
    })().catch(() => {}).finally(() => this.loading.delete(key));
    this.loading.set(key, p);
  }
  private soundOf(c: VClip): Snd | Slot | null {
    if (c.kind === 'audio' || c.clean) { const id = c.clean ?? c.asset; if (!id) return null; this.loadSound(c, id); return this.sound.get(c.id) ?? null; }
    if (c.kind === 'video' && !c.muted) return this.assign.get(c.id) ?? null;
    return null;
  }
  private route(l: Snd | Slot, c: VClip) {
    if (!this.ctx) return;
    if (!l.src) {
      try {
        l.src = this.ctx.createMediaElementSource(l.el);
        l.eq = [this.ctx.createBiquadFilter(), this.ctx.createBiquadFilter(), this.ctx.createBiquadFilter()];
        l.eq[0].type = 'lowshelf'; l.eq[0].frequency.value = 200; l.eq[1].type = 'peaking'; l.eq[1].frequency.value = 1500; l.eq[1].Q.value = 0.8; l.eq[2].type = 'highshelf'; l.eq[2].frequency.value = 5000;
        l.gain = this.ctx.createGain(); l.gain.gain.value = 0;
        l.src.connect(l.eq[0]); l.eq[0].connect(l.eq[1]); l.eq[1].connect(l.eq[2]); l.eq[2].connect(l.gain); l.gain.connect(this.master!);
        l.el.muted = false;
      } catch { /* already routed */ }
    }
    const fx = c.audio;
    if (l.eq) { l.eq[0].gain.value = fx?.low ?? 0; l.eq[1].gain.value = (fx?.mid ?? 0) + (fx?.voice ? 3 : 0); l.eq[2].gain.value = (fx?.high ?? 0) + (fx?.voice ? 2 : 0); }
    (l.el as any).preservesPitch = c.keepPitch !== false;
  }
  gainAt(c: VClip, T: number, duck = 1): number {
    const tr = this.seq ? trackOf(this.seq, c.track) : null;
    if (tr?.muted) return 0;
    const l = T - c.start, vol = evalProp(c.props.volume, l, 100) / 100;
    const fi = c.fadeIn ? Math.min(1, l / c.fadeIn) : 1, fo = c.fadeOut ? Math.min(1, (c.dur - l) / c.fadeOut) : 1;
    return Math.max(0, vol * Math.max(0, fi) * Math.max(0, fo) * ((tr?.volume ?? 100) / 100) * duck * (c.audio?.gain ? Math.pow(10, c.audio.gain / 20) : 1));
  }
  ensureAudio() {
    if (!this.ctx) { this.ctx = new AudioContext(); this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination); }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Keeps every element in step with the clock (play) or parked on its frame (paused). */
  sync(seq: VSeq, spans: Map<string, Span>, T: number, play: boolean, duck?: (T: number) => number) {
    this.seq = seq; this.T = T;
    if (this.master) this.master.gain.value = (seq.master ?? 100) / 100;
    const soloA = seq.tracks.some((t) => t.solo && t.kind === 'audio');
    const vids = seq.clips.filter((c) => c.kind === 'video' && c.asset);
    const spanOf = (c: VClip) => spans.get(c.id) ?? { a: c.start, b: end(c) };
    const on = vids.filter((c) => { const s = spanOf(c); return T >= s.a && T < s.b; });
    const soon = vids.filter((c) => { const s = spanOf(c); return T < s.a && T >= s.a - (play ? 1.6 : 0.6); }).sort((a, b) => spanOf(a).a - spanOf(b).a);
    const keep = new Set([...on, ...soon].map((c) => c.id));
    for (const [id, s] of [...this.assign]) if (!keep.has(id)) { this.assign.delete(id); if (s.clip === id) s.clip = null; }
    const busy = new Set<Slot>();
    for (const c of on) { const s = this.claim(c, mediaAt(c, T), busy); busy.add(s); }
    for (const c of soon) {
      const s = this.claim(c, mediaAt(c, spanOf(c).a), busy); busy.add(s);
      const m0 = mediaAt(c, spanOf(c).a);
      if (s.ready && !s.el.seeking && Math.abs(s.el.currentTime - m0) > 0.02) { s.el.pause(); s.el.currentTime = m0; }
    }
    for (const s of this.pool) if (!busy.has(s)) { if (!s.el.paused) s.el.pause(); if (s.gain) s.gain.gain.value = 0; }
    for (const c of on) {
      const s = this.assign.get(c.id)!, rate = c.reverse ? 0 : c.ramp ? speedAt(c, T - c.start) : c.speed;
      this.drive(s.el, true, play && rate > 0.0625 && rate <= 16, mediaAt(c, T), rate);
    }
    for (const c of soon) { const s = this.assign.get(c.id); if (s && s.gain) s.gain.gain.value = 0; }
    // sound
    for (const c of seq.clips) {
      if (c.kind !== 'audio' && c.kind !== 'video') continue;
      const s = spanOf(c);
      if (!(T >= s.a - 2 && T < s.b + 1)) { const own = this.sound.get(c.id); if (own) { own.el.pause(); if (own.gain) own.gain.gain.value = 0; } continue; }
      const snd = this.soundOf(c); if (!snd || (c.kind === 'video' && !c.clean && !on.includes(c))) continue;
      const tr = trackOf(seq, c.track), rate = c.reverse ? 0 : c.ramp ? speedAt(c, T - c.start) : c.speed;
      const audible = T >= c.start && T < end(c) && !(soloA && c.kind === 'audio' && !tr?.solo) && !(c.kind === 'video' && tr?.hidden);
      if (play && audible) { this.ensureAudio(); this.route(snd, c); }
      if (snd.gain) snd.gain.gain.value = audible ? this.gainAt(c, T, (c.kind === 'audio' && (c.role ?? 'music') === 'music') && duck ? duck(T) : 1) : 0;
      if (this.sound.get(c.id) === snd) this.drive(snd.el, audible, play && rate > 0.0625 && rate <= 16, mediaAt(c, T), rate);
    }
    // let go of elements nobody used for a while
    const now = performance.now();
    this.pool = this.pool.filter((s) => { if (busy.has(s) || now - s.used < 15000) return true; s.el.pause(); try { s.gain?.disconnect(); s.src?.disconnect(); } catch { /* gone */ } s.el.removeAttribute('src'); s.el.load(); return false; });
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
  pauseAll() { for (const s of this.pool) s.el.pause(); for (const s of this.sound.values()) s.el.pause(); }
  /** Exact frames for export / stills: every clip on screen at T gets its own element, on its frame. */
  async seekAll(clips: VClip[], T: number) {
    this.T = T;
    const keep = new Set(clips.map((c) => c.id));
    for (const [id, s] of [...this.assign]) if (!keep.has(id)) { this.assign.delete(id); if (s.clip === id) s.clip = null; }
    const busy = new Set<Slot>();
    const slots = clips.filter((c) => c.kind === 'video' && c.asset).map((c) => { const s = this.claim(c, mediaAt(c, T), busy); busy.add(s); return [c, s] as const; });
    await Promise.all([
      ...slots.map(async ([c, s]) => {
        for (let i = 0; i < 300 && !s.ready; i++) await new Promise((r) => setTimeout(r, 25));
        const v = s.el, tt = Math.max(0, Math.min((v.duration || 0) - 0.001, mediaAt(c, T)));
        if (Math.abs(v.currentTime - tt) < 0.0005 && v.readyState >= 2) return;
        await new Promise<void>((res) => { const done = () => { v.removeEventListener('seeked', done); res(); }; v.addEventListener('seeked', done); v.currentTime = tt; setTimeout(done, 2000); });
        if ((v as any).requestVideoFrameCallback) await new Promise<void>((res) => { let ok = false; (v as any).requestVideoFrameCallback(() => { ok = true; res(); }); setTimeout(() => { if (!ok) res(); }, 150); });
      }),
      ...clips.filter((c) => c.motion).map((c) => this.motionExact(c, T)),
      ...clips.filter((c) => c.cutout).map(async (c) => { this.loadMask(c.cutout!.mask); for (let i = 0; i < 100 && this.masks.get(c.cutout!.mask) === 'loading'; i++) await new Promise((r) => setTimeout(r, 50)); })
    ]);
  }
  async readyImages(seq: VSeq) { this.seq = seq; const ids = [...new Set(seq.clips.filter((c) => c.kind === 'image' && c.asset).map((c) => c.asset!))]; ids.forEach((i) => this.loadImage(i)); await Promise.all(ids.map((i) => this.loading.get(i))); }
  dispose() {
    for (const s of this.pool) { s.el.pause(); s.el.removeAttribute('src'); s.el.load(); }
    for (const s of this.sound.values()) { s.el.pause(); s.el.removeAttribute('src'); s.el.load(); }
    for (const m of this.motions.values()) if (m !== 'loading') m.media.dispose();
    for (const i of this.images.values()) i.close();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    void this.ctx?.close();
    this.pool = []; this.assign.clear(); this.sound.clear(); this.images.clear(); this.urls.clear(); this.motions.clear();
  }
}
