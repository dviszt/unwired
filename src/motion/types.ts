// Motion (After Effects-style) composition model. Times are in seconds. Layers are listed top first, like a timeline.
import type { Blend } from '../paint/types';

export type Ease = 'linear' | 'hold' | 'in' | 'out' | 'inOut' | 'back' | 'elastic' | 'bounce' | 'bezier';
export interface Key { t: number; v: number; e: Ease; bz?: [number, number, number, number] } // easing towards the next key
export interface Prop { v: number; k?: Key[]; wiggle?: { f: number; a: number }; loop?: 'cycle' | 'pingpong' }

export type LayerKind = 'image' | 'video' | 'text' | 'shape' | 'solid' | 'null' | 'audio' | 'adjust';
export type ShapeKind = 'rect' | 'ellipse' | 'star' | 'polygon' | 'line';
export type TextAnim = 'none' | 'typewriter' | 'fadeChars' | 'slideChars' | 'scaleChars' | 'wave' | 'blurChars';
export type EffectKind = 'blur' | 'glow' | 'shadow' | 'hsb' | 'bc' | 'tint' | 'chroma' | 'mono' | 'invert' | 'grade' | 'key' | 'mosaic';
export interface Effect { id: string; kind: EffectKind; on: boolean; p: Record<string, Prop>; color?: string; x?: any } // x: extra data (a grade's settings)
export type Matte = 'none' | 'alpha' | 'alphaInv' | 'luma';

export interface MLayer {
  id: string; name: string; kind: LayerKind;
  asset?: string;               // project asset id (image / video / audio)
  in: number; out: number;      // on the comp timeline
  start: number;                // media time at `in` (trimmed head)
  speed: number;                // media playback speed
  parent?: string;
  visible: boolean; locked: boolean; solo?: boolean; muted?: boolean;
  blend: Blend; matte: Matte;   // matte: uses the layer directly above as the matte (it is hidden)
  motionBlur?: boolean;
  props: Record<string, Prop>;  // x, y, anchorX, anchorY, scale, scaleX, scaleY, rotation, opacity, volume, w, h, radius, points, inner, strokeW, trimStart, trimEnd, size, tracking, animAmount, blur …
  text?: { text: string; font: string; weight: number; italic: boolean; color: string; align: 'left' | 'center' | 'right'; lineHeight: number; stroke?: string; strokeW?: number; anim: TextAnim; animBy: 'char' | 'word' | 'line'; animSpread: number; animDur: number; animOut?: boolean; box?: boolean; boxColor?: string };
  shape?: { kind: ShapeKind; fill: string | null; stroke: string | null; gradient?: [string, string] };
  color?: string;               // solid colour
  fit?: 'cover' | 'contain' | 'none'; // media scaled to the comp at scale 100 %
  effects: Effect[];
  label?: number;               // timeline colour label 0…7
  cutout?: { bg: string; color?: string }; // video editor: AI cut-out with this background
}
export interface MComp {
  width: number; height: number; fps: number; duration: number; background: string;
  layers: MLayer[];
  markers?: { t: number; name: string }[];
  music?: { kind: 'beat'; bpm: number; style: string; volume: number } | null; // generated soundtrack
}

export const TRANSFORM_KEYS = ['x', 'y', 'anchorX', 'anchorY', 'scale', 'scaleX', 'scaleY', 'rotation', 'opacity'] as const;
export const PROP_DEFAULTS: Record<string, number> = { x: 0, y: 0, anchorX: 0, anchorY: 0, scale: 100, scaleX: 100, scaleY: 100, rotation: 0, opacity: 100, volume: 100,
  w: 400, h: 400, radius: 0, points: 5, inner: 50, strokeW: 0, trimStart: 0, trimEnd: 100, size: 120, tracking: 0, animAmount: 100, blur: 0, skew: 0 };
