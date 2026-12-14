// Main-thread handle for the render worker.
import RenderWorker from './render.worker?worker';
import type { Caps, FromWorker, RenderOpts, ExportFormat } from './protocol';
import type { BasicParams } from '../doc/model';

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
      case 'exported': this.settle(m.reqId, m); break;
      case 'error':
        if (m.reqId !== undefined && this.pending.has(m.reqId)) { this.pending.get(m.reqId)!.reject(new Error(m.message)); this.pending.delete(m.reqId); }
        else this.onError?.(m.message);
        break;
    }
  }
  private settle(id: number, v: unknown) { this.pending.get(id)?.resolve(v); this.pending.delete(id); }

  load(bitmap: ImageBitmap) { this.worker.postMessage({ type: 'load', bitmap, width: bitmap.width, height: bitmap.height }, [bitmap]); }
  render(params: BasicParams, opts: RenderOpts) { this.worker.postMessage({ type: 'render', params, opts }); }

  thumb(size = 512): Promise<Blob> {
    const reqId = ++this.reqId;
    return new Promise((resolve, reject) => { this.pending.set(reqId, { resolve, reject }); this.worker.postMessage({ type: 'thumb', size, reqId }); });
  }

  export(source: Blob, params: BasicParams, maxSide: number, format: ExportFormat, quality: number, onProgress?: (d: number, t: number) => void)
    : Promise<{ blob: Blob; width: number; height: number; ms: number }> {
    const reqId = ++this.reqId;
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject, onProgress });
      this.worker.postMessage({ type: 'export', reqId, source, params, maxSide, format, quality });
    });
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
