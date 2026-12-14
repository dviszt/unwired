// Main-thread handle for the on-device selection worker (started on first use only).
import AiWorker from './ai.worker?worker';
import type { AiReply } from './ai.worker';
import type { AiModel } from './ai';
import type { Renderer } from './renderer';

let worker: Worker | null = null, reqId = 0;
const pending = new Map<number, { resolve: (v: AiResult) => void; reject: (e: Error) => void; onProgress?: (p: AiProgress) => void }>();
export interface AiResult { image: string; width: number; height: number; coverage: number; ms: number }
export interface AiProgress { phase: 'download' | 'run'; done: number; total: number }

function get() {
  if (worker) return worker;
  worker = new AiWorker();
  worker.onmessage = (e: MessageEvent<AiReply>) => {
    const m = e.data, p = pending.get(m.reqId);
    if (!p) return;
    if (m.type === 'progress') p.onProgress?.({ phase: m.phase, done: m.done, total: m.total });
    else { pending.delete(m.reqId); m.type === 'done' ? p.resolve(m) : p.reject(new Error(m.message)); }
  };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'ai worker')); pending.clear(); worker?.terminate(); worker = null; };
  return worker;
}

/** Runs a selection model on the photo (source orientation, ≤ 1024 px) and returns the mask as a grey image data URL. */
export async function aiSelect(renderer: Renderer, model: AiModel, onProgress?: (p: AiProgress) => void) {
  const src = await renderer.pickSource(1024);
  const id = ++reqId, w = get();
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  return new Promise<AiResult>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    w.postMessage({ type: 'run', reqId: id, base, model, width: src.width, height: src.height, data: src.data }, [src.data.buffer]);
  });
}
