// Main-thread handle for the render worker.
import RenderWorker from './render.worker?worker';
import type { Caps, FromWorker, RenderOpts, ExportFormat, Look, RawFrame, ImageStats } from './protocol';
import type { Lut3D } from '../doc/params';

type Hist = { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array };

export class Renderer {
  private worker: Worker;
  private reqId = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (d: number, t: number) => void }>();
  caps: Caps | null = null;
  onHistogram: ((h: Hist) => void) | null = null;
  onRendered: ((ms: number) => void) | null = null;
  onError: ((msg: string) => void) | null = null;
  readonly ready: Promise<Caps>;

  constructor(canvas: HTMLCanvasElement) {
    this.worker = new RenderWorker();
    const off = canvas.transferControlToOffscreen();
    this.ready = new Promise((resolve, reject) => {
      const first = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === 'ready') { this.caps = e.data.caps; resolve(e.data.caps); }
        else if (e.data.type === 'error') reject(new Error(e.data.message));
        this.worker.removeEventListener('message', first);
      };
      this.worker.addEventListener('message', first);
    });
    this.worker.addEventListener('message', (e: MessageEvent<FromWorker>) => this.handle(e.data));
    this.worker.postMessage({ type: 'init', canvas: off }, [off]);
  }

  private handle(m: FromWorker) {
    switch (m.type) {
      case 'histogram': this.onHistogram?.(m); break;
      case 'rendered': this.onRendered?.(m.ms); break;
      case 'progress': this.pending.get(m.reqId)?.onProgress?.(m.done, m.total); break;
      case 'thumb': this.settle(m.reqId, m.blob); break;
      case 'stats': this.settle(m.reqId, m.stats); break;
      case 'straighten': this.settle(m.reqId, { angle: m.angle, confidence: m.confidence }); break;
      case 'pickSource': this.settle(m.reqId, { width: m.width, height: m.height, data: m.data }); break;
      case 'sourceCrop': this.settle(m.reqId, m); break;
      case 'exported': this.settle(m.reqId, m); break;
      case 'error':
        if (m.reqId !== undefined && this.pending.has(m.reqId)) { this.pending.get(m.reqId)!.reject(new Error(m.message)); this.pending.delete(m.reqId); }
        else this.onError?.(m.message);
        break;
    }
  }
  private settle(id: number, v: unknown) { this.pending.get(id)?.resolve(v); this.pending.delete(id); }
  private request<T>(msg: Record<string, unknown>, transfer: Transferable[] = [], onProgress?: (d: number, t: number) => void): Promise<T> {
    const reqId = ++this.reqId;
    return new Promise((resolve, reject) => { this.pending.set(reqId, { resolve, reject, onProgress }); this.worker.postMessage({ ...msg, reqId }, transfer); });
  }

  loadBitmap(bitmap: ImageBitmap, origW: number, origH: number) { this.worker.postMessage({ type: 'load', source: { kind: 'bitmap', bitmap, origW, origH } }, [bitmap]); }
  loadRaw(frame: RawFrame, origW: number, origH: number) { this.worker.postMessage({ type: 'load', source: { kind: 'raw', frame, origW, origH } }, [frame.data.buffer]); }
  render(look: Look, opts: RenderOpts) { this.worker.postMessage({ type: 'render', look, opts }); }
  setLut(lut: Lut3D | null, amount: number) { this.worker.postMessage({ type: 'lut', lut, amount }); }
  thumb(size = 512, look?: Look): Promise<Blob> { return this.request({ type: 'thumb', size, look }); }
  stats(): Promise<ImageStats> { return this.request({ type: 'stats' }); }
  /** Suggested straighten angle (degrees) from the photo's dominant near-horizontal / near-vertical lines. */
  autoStraighten(): Promise<{ angle: number; confidence: number }> { return this.request({ type: 'straighten' }); }
  /** The unedited photo (crop and rotation applied, as on screen), small, as sRGB pixels: for the white balance picker. */
  /** 8-bit sRGB crop of the (retouched) source; rect in image units; `px` is the crop's rect in preview source pixels. */
  sourceCrop(x: number, y: number, w: number, h: number, maxSide: number, until?: string): Promise<{ width: number; height: number; data: Uint8Array; px: { x: number; y: number; w: number; h: number }; srcW: number; srcH: number }> {
    return this.request({ type: 'sourceCrop', x, y, w, h, maxSide, until });
  }
  pickSource(size: number, geo?: Look['geo']): Promise<{ width: number; height: number; data: Uint8Array }> { return this.request({ type: 'pickSource', size, geo }); }

  exportBlob(blob: Blob, look: Look, maxSide: number, format: ExportFormat, quality: number, onProgress?: (d: number, t: number) => void) {
    return this.request<{ blob: Blob; width: number; height: number; ms: number }>({ type: 'export', source: { kind: 'blob', blob }, look, maxSide, format, quality }, [], onProgress);
  }
  exportRaw(frame: RawFrame, look: Look, maxSide: number, format: ExportFormat, quality: number, onProgress?: (d: number, t: number) => void) {
    return this.request<{ blob: Blob; width: number; height: number; ms: number }>({ type: 'export', source: { kind: 'raw', frame }, look, maxSide, format, quality }, [frame.data.buffer], onProgress);
  }

  dispose() { this.worker.terminate(); }
}

/** Decodes an image file to a preview bitmap whose long side is at most maxSide (EXIF orientation applied). */
export async function decodePreview(file: Blob, maxSide: number): Promise<{ bitmap: ImageBitmap; fullW: number; fullH: number }> {
  const probe = await createImageBitmap(file);
  const fullW = probe.width, fullH = probe.height;
  const s = Math.min(1, maxSide / Math.max(fullW, fullH));
  if (s >= 1) return { bitmap: probe, fullW, fullH };
  probe.close();
  const bitmap = await createImageBitmap(file, { resizeWidth: Math.round(fullW * s), resizeHeight: Math.round(fullH * s), resizeQuality: 'high' });
  return { bitmap, fullW, fullH };
}
