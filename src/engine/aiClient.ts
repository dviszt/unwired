// Main-thread handle for the on-device AI worker (started on first use only).
import AiWorker from './ai.worker?worker';
import type { AiReply, PeopleGroup, Face } from './ai.worker';
export type { Face };
export type { PeopleGroup };
import type { AiModel, NetModel } from './ai';
import type { Renderer } from './renderer';

export interface AiProgress { phase: 'download' | 'run'; done: number; total: number; net?: NetModel }
export interface AiResult { image: string; width: number; height: number; coverage: number; images: { image: string; coverage: number }[]; persons?: { x: number; y: number; w: number; h: number; area: number; thumb: string }[]; ms: number }
export interface InpaintResult { x: number; y: number; w: number; h: number; image: string; dx?: number; dy?: number; ms: number }

let worker: Worker | null = null, reqId = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (p: AiProgress) => void }>();

function get() {
  if (worker) return worker;
  worker = new AiWorker();
  worker.onmessage = (e: MessageEvent<AiReply>) => {
    const m = e.data, p = pending.get(m.reqId);
    if (!p) return;
    if (m.type === 'progress') p.onProgress?.({ phase: m.phase, done: m.done, total: m.total, net: m.net });
    else { pending.delete(m.reqId); m.type === 'error' ? p.reject(new Error(m.message)) : p.resolve(m); }
  };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'ai worker')); pending.clear(); worker?.terminate(); worker = null; };
  return worker;
}
function request<T>(msg: Record<string, unknown>, transfer: Transferable[], onProgress?: (p: AiProgress) => void): Promise<T> {
  const id = ++reqId, w = get();
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    w.postMessage({ ...msg, reqId: id, base }, transfer);
  });
}

/** Runs a selection model on the photo (source orientation, ≤ 1024 px); returns grey mask image(s) as data URLs. */
export async function aiSelect(renderer: Renderer, model: AiModel, onProgress?: (p: AiProgress) => void, groups?: PeopleGroup[], token?: string) {
  const src = await renderer.pickSource(1024);
  return request<AiResult>({ type: 'run', model, groups, token, width: src.width, height: src.height, data: src.data }, [src.data.buffer], onProgress);
}

/** Fills the hole (255 = remove) of an RGBA crop; returns the changed area as an RGBA patch in crop pixels. */
export function aiInpaint(crop: { width: number; height: number; data: Uint8Array }, hole: Uint8Array, onProgress?: (p: AiProgress) => void) {
  return request<InpaintResult>({ type: 'inpaint', width: crop.width, height: crop.height, data: crop.data, hole }, [crop.data.buffer, hole.buffer], onProgress);
}

/** Heal / Clone a crop's hole; offset (crop px) is chosen automatically when not given. */
export function aiHeal(crop: { width: number; height: number; data: Uint8Array }, hole: Uint8Array, mode: 'heal' | 'clone', offset?: [number, number]) {
  return request<InpaintResult>({ type: 'heal', mode, offset, width: crop.width, height: crop.height, data: crop.data, hole }, [crop.data.buffer, hole.buffer]);
}

/** Same as aiSelect, on given pixels (RGBA, ≤ 1024 px) instead of the develop renderer's photo. */
export function aiSelectPixels(data: Uint8Array, width: number, height: number, model: AiModel, onProgress?: (p: AiProgress) => void, groups?: PeopleGroup[], token?: string) {
  return request<AiResult>({ type: 'run', model, groups, token, width, height, data }, [data.buffer], onProgress);
}

/** Faces with 478-point meshes (image px of the given pixels). */
export function aiFaces(data: Uint8Array, width: number, height: number, onProgress?: (p: AiProgress) => void) {
  return request<{ faces: Face[]; ms: number }>({ type: 'faces', width, height, data }, [data.buffer], onProgress);
}
