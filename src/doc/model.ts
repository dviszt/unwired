import type { Geometry } from '../engine/geometry';
import type { Mask } from './masks';
import type { Retouch } from './retouch';
// UnWired project document. See "5. Projektformátum és adatmodell" in the development docs.
export const SCHEMA_VERSION = 1;

export type AssetKind = 'photo' | 'raw' | 'video' | 'audio' | 'lut' | 'font' | 'mask';
export interface Asset {
  id: string;
  kind: AssetKind;
  path: string;            // relative to the project folder, e.g. assets/a1.jpg
  name: string;            // original file name
  mime: string;
  hash: string;            // SHA-256 hex of the original bytes
  size: number;
  width?: number;
  height?: number;
  wb?: { temperature: number; tint: number }; // RAW: daylight white balance relative to as shot
}

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'spring' | 'bezier';
export interface Keyframe { t: number; value: number; easing: Easing; bezier?: [number, number, number, number]; }
export type Param = number | Keyframe[];

export type EffectType = 'basic';
import { DEFAULTS, PARAM_KEYS, type DevelopParams, type Curve } from './params';
export type BasicParams = DevelopParams;
export const BASIC_DEFAULTS: BasicParams = DEFAULTS;
/** Non-numeric develop data: the tone curve and an optional 3D LUT (an asset of the project). */
export interface EffectData { curve?: Curve; lut?: { asset: string; amount: number; name: string }; geo?: Geometry; masks?: Mask[]; retouch?: Retouch[]; }
export interface Effect { id: string; type: EffectType; enabled: boolean; params: Record<string, Param>; data?: EffectData; }

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'softLight' | 'add' | 'difference' | 'color' | 'luminosity';
export interface Transform { x: number; y: number; scale: number; rotation: number; }
export type LayerType = 'image' | 'video' | 'text' | 'shape' | 'adjustment' | 'retouch' | 'audio' | 'group';
export interface Layer {
  id: string;
  type: LayerType;
  name: string;
  asset?: string;
  in: number;   // frames
  out: number;  // frames, exclusive
  transform: Transform;
  opacity: number;
  blend: BlendMode;
  effects: Effect[];
  visible: boolean;
  locked: boolean;
}

export type ColorSpace = 'srgb' | 'display-p3' | 'rec709';
export interface Composition {
  id: string;
  width: number;
  height: number;
  fps: number;
  duration: number; // frames; a photo is 1
  layers: Layer[];  // top-most first
  colorSpace: ColorSpace;
}

export type Workspace = 'develop' | 'compose' | 'animate' | 'edit';
export interface Project {
  schemaVersion: number;
  id: string;
  name: string;
  created: number;
  modified: number;
  workspace: Workspace;
  compositions: Composition[];
  assets: Asset[];
  settings: Record<string, unknown>;
}

export function uid(prefix = ''): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return prefix + Array.from(r, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const IDENTITY: Transform = { x: 0, y: 0, scale: 1, rotation: 0 };

/** A new project that develops one photo: one single-frame composition with one image layer and a basic effect. */
export function newPhotoProject(name: string, asset: Asset, now = Date.now()): Project {
  const w = asset.width ?? 1, h = asset.height ?? 1;
  return {
    schemaVersion: SCHEMA_VERSION,
    id: uid('p'),
    name,
    created: now,
    modified: now,
    workspace: 'develop',
    compositions: [{
      id: uid('c'), width: w, height: h, fps: 30, duration: 1, colorSpace: 'srgb',
      layers: [{
        id: uid('l'), type: 'image', name: asset.name, asset: asset.id, in: 0, out: 1,
        transform: { ...IDENTITY }, opacity: 1, blend: 'normal', visible: true, locked: true,
        effects: [{ id: uid('e'), type: 'basic', enabled: true, params: { ...BASIC_DEFAULTS } }]
      }]
    }],
    assets: [asset],
    settings: {}
  };
}

/** Evaluate a parameter at a frame: constants pass through, keyframes are interpolated. */
export function evalParam(p: Param | undefined, t = 0, fallback = 0): number {
  if (p === undefined) return fallback;
  if (typeof p === 'number') return p;
  if (p.length === 0) return fallback;
  if (t <= p[0].t) return p[0].value;
  const last = p[p.length - 1];
  if (t >= last.t) return last.value;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i], b = p[i + 1];
    if (t >= a.t && t <= b.t) {
      const u = (t - a.t) / (b.t - a.t);
      return a.value + (b.value - a.value) * ease(a, u);
    }
  }
  return last.value;
}

export function ease(k: Keyframe, u: number): number {
  switch (k.easing) {
    case 'linear': return u;
    case 'easeIn': return u * u * u;
    case 'easeOut': return 1 - (1 - u) ** 3;
    case 'easeInOut': return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
    case 'spring': return 1 - Math.exp(-6 * u) * Math.cos(10 * u);
    case 'bezier': return cubicBezier(k.bezier ?? [0.25, 0.1, 0.25, 1], u);
  }
}

function cubicBezier([x1, y1, x2, y2]: [number, number, number, number], x: number): number {
  const bx = (t: number) => 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3;
  const by = (t: number) => 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (bx(mid) < x) lo = mid; else hi = mid; }
  return by((lo + hi) / 2);
}

export function basicParamsOf(layer: Layer, t = 0): BasicParams {
  const eff = layer.effects.find((e) => e.type === 'basic' && e.enabled);
  const out = { ...BASIC_DEFAULTS };
  if (!eff) return out;
  for (const k of PARAM_KEYS) out[k] = evalParam(eff.params[k], t, BASIC_DEFAULTS[k]);
  return out;
}
export function basicDataOf(layer: Layer): EffectData {
  return layer.effects.find((e) => e.type === 'basic' && e.enabled)?.data ?? {};
}
