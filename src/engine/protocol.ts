import type { BasicParams } from '../doc/model';
import type { Curve, Lut3D } from '../doc/params';
import type { Geometry } from './geometry';
import type { Mask } from '../doc/masks';
import type { Retouch } from '../doc/retouch';

export type ExportFormat = 'jpeg' | 'png' | 'webp';
export interface RenderOpts { original: boolean; clipping: boolean; frame?: boolean; showMask?: number; } // showMask: index among visible masks, −1/undefined = none // frame: show the whole turned frame (crop mode)
export interface Caps { renderer: 'webgl2'; maxTexture: number; gpu: string; floatTargets: boolean; }
export interface Look { params: BasicParams; curve?: Curve; geo?: Geometry; masks?: Mask[]; retouch?: Retouch[]; }
export interface MaskView { index: number; } // red overlay for this mask

/** A decoded RAW frame: 16-bit linear RGB, 3 values per pixel. */
export interface RawFrame { width: number; height: number; data: Uint16Array; }
export type Source = { kind: 'bitmap'; bitmap: ImageBitmap; origW: number; origH: number } | { kind: 'raw'; frame: RawFrame; origW: number; origH: number };

export type ToWorker =
  | { type: 'init'; canvas: OffscreenCanvas }
  | { type: 'load'; source: Source }
  | { type: 'render'; look: Look; opts: RenderOpts }
  | { type: 'lut'; lut: Lut3D | null; amount: number }
  | { type: 'thumb'; size: number; reqId: number; look?: Look }
  | { type: 'stats'; reqId: number }
  | { type: 'straighten'; reqId: number }
  | { type: 'pickSource'; reqId: number; size: number; geo?: Look['geo'] }
  | { type: 'sourceCrop'; reqId: number; x: number; y: number; w: number; h: number; maxSide: number; until?: string }
  | { type: 'export'; reqId: number; source: { kind: 'blob'; blob: Blob } | { kind: 'raw'; frame: RawFrame }; look: Look; maxSide: number; format: ExportFormat; quality: number }
  | { type: 'release' };

export interface ImageStats { meanL: number; contrast: number; sat: number; warmth: number; green: number; sky: number; skin: number; lowKey: number; highKey: number; }

export type FromWorker =
  | { type: 'ready'; caps: Caps }
  | { type: 'error'; message: string; reqId?: number }
  | { type: 'rendered'; ms: number }
  | { type: 'histogram'; r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array }
  | { type: 'thumb'; reqId: number; blob: Blob }
  | { type: 'stats'; reqId: number; stats: ImageStats }
  | { type: 'straighten'; reqId: number; angle: number; confidence: number }
  | { type: 'pickSource'; reqId: number; width: number; height: number; data: Uint8Array }
  | { type: 'sourceCrop'; reqId: number; width: number; height: number; data: Uint8Array; px: { x: number; y: number; w: number; h: number }; srcW: number; srcH: number }
  | { type: 'progress'; reqId: number; done: number; total: number }
  | { type: 'exported'; reqId: number; blob: Blob; width: number; height: number; ms: number };
