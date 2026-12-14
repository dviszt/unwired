// Media of a motion project: decoded images, <video> elements for video layers and decoded audio for export.
import * as storage from '../io/storage';
import type { Asset } from '../doc/model';

export class Media {
  images = new Map<string, ImageBitmap>();
  videos = new Map<string, HTMLVideoElement>();
  audios = new Map<string, HTMLAudioElement>();
  urls = new Map<string, string>();
  private loading = new Map<string, Promise<void>>();
  onReady?: () => void;
  constructor(public projectId: string, public assets: Asset[]) {}
  asset(id: string) { return this.assets.find((a) => a.id === id) ?? null; }
  async url(id: string): Promise<string | null> {
    if (this.urls.has(id)) return this.urls.get(id)!;
    const a = this.asset(id); if (!a) return null;
    const b = await storage.readAsset(this.projectId, a.path); if (!b) return null;
    const u = URL.createObjectURL(b); this.urls.set(id, u); return u;
  }
  /** Starts loading what a layer needs (once). */
  need(id: string) {
    if (this.images.has(id) || this.videos.has(id) || this.audios.has(id) || this.loading.has(id)) return;
    const a = this.asset(id); if (!a) return;
    const p = (async () => {
      const u = await this.url(id); if (!u) return;
      if (a.kind === 'video') {
        const v = document.createElement('video');
        v.src = u; v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
        await new Promise<void>((res) => { v.onloadeddata = () => res(); v.onerror = () => res(); });
        v.addEventListener('seeked', () => this.onReady?.());
        this.videos.set(id, v);
      } else if (a.kind === 'audio') {
        const el = document.createElement('audio'); el.src = u; el.preload = 'auto';
        this.audios.set(id, el);
      } else if (a.kind === 'photo') {
        const b = await (await fetch(u)).blob();
        this.images.set(id, await createImageBitmap(b));
      }
      this.onReady?.();
    })().catch(() => {});
    this.loading.set(id, p);
  }
  async ready(ids: string[]) { ids.forEach((i) => this.need(i)); await Promise.all(ids.map((i) => this.loading.get(i))); }
  /** Natural size of a layer's media. */
  size(id: string): { w: number; h: number } | null {
    const i = this.images.get(id); if (i) return { w: i.width, h: i.height };
    const v = this.videos.get(id); if (v && v.videoWidth) return { w: v.videoWidth, h: v.videoHeight };
    const a = this.asset(id); return a?.width && a?.height ? { w: a.width, h: a.height } : null;
  }
  source(id: string): CanvasImageSource | null {
    const i = this.images.get(id); if (i) return i;
    const v = this.videos.get(id); if (v && v.readyState >= 2) return v;
    return null;
  }
  /** Seeks a video exactly (for export and paused scrubbing). */
  async seek(id: string, t: number) {
    const v = this.videos.get(id); if (!v) return;
    const tt = Math.max(0, Math.min((v.duration || 0) - 0.001, t));
    if (Math.abs(v.currentTime - tt) < 0.0005 && v.readyState >= 2) return;
    await new Promise<void>((res) => {
      const done = () => { v.removeEventListener('seeked', done); res(); };
      v.addEventListener('seeked', done); v.currentTime = tt;
      setTimeout(done, 1500);
    });
    if ((v as any).requestVideoFrameCallback) await new Promise<void>((res) => { let ok = false; (v as any).requestVideoFrameCallback(() => { ok = true; res(); }); setTimeout(() => { if (!ok) res(); }, 120); });
  }
  dispose() {
    for (const v of [...this.videos.values(), ...this.audios.values()]) { v.pause(); v.removeAttribute('src'); v.load(); }
    for (const i of this.images.values()) i.close();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.videos.clear(); this.audios.clear(); this.images.clear(); this.urls.clear(); this.loading.clear();
  }
}
