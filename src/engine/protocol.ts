import type { BasicParams } from '../doc/model';

export type ExportFormat = 'jpeg' | 'png' | 'webp';
export interface RenderOpts { original: boolean; clipping: boolean; }
export interface Caps { renderer: 'webgl2'; maxTexture: number; gpu: string; }

export type ToWorker =
  | { type: 'init'; canvas: OffscreenCanvas }
  | { type: 'load'; bitmap: ImageBitmap; width: number; height: number }
  | { type: 'render'; params: BasicParams; opts: RenderOpts }
  | { type: 'thumb'; size: number; reqId: number }
  | { type: 'export'; reqId: number; source: Blob; params: BasicParams; maxSide: number; format: ExportFormat; quality: number }
  | { type: 'release' };

export type FromWorker =
  | { type: 'ready'; caps: Caps }
  | { type: 'error'; message: string; reqId?: number }
  | { type: 'rendered'; ms: number }
  | { type: 'histogram'; r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array }
  | { type: 'thumb'; reqId: number; blob: Blob }
  | { type: 'progress'; reqId: number; done: number; total: number }
  | { type: 'exported'; reqId: number; blob: Blob; width: number; height: number; ms: number };
