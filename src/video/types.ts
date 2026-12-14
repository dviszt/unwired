// Video editing (Premiere-style) sequence model. A sequence has tracks; clips sit on tracks at a timeline position.
// Times are seconds. A clip's keyframes are in clip time (0 = the clip's first frame), so moving a clip keeps them.
import type { Effect, MLayer, Prop } from '../motion/types';

export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'solid' | 'adjust' | 'motion';
export type TransKind = 'dissolve' | 'dipBlack' | 'dipWhite' | 'slideL' | 'slideR' | 'push' | 'wipeL' | 'wipeR' | 'wipeUp' | 'zoom' | 'whip' | 'spin' | 'blur' | 'flash' | 'glitch';
export const TRANSITION_KINDS: TransKind[] = ['dissolve', 'dipBlack', 'dipWhite', 'slideL', 'slideR', 'push', 'wipeL', 'wipeR', 'wipeUp', 'zoom', 'whip', 'spin', 'blur', 'flash', 'glitch'];

/** Lumetri-like basic correction. All 0 = no change; values are −100…100 unless noted. */
export interface Grade {
  exposure: number;   // −5…5 EV ×20 (so −100…100 = −5…+5 EV)
  contrast: number; highlights: number; shadows: number; whites: number; blacks: number;
  temp: number; tint: number; vibrance: number; sat: number;
  fade: number;       // 0…100 lifted blacks (matte look)
  vignette: number;   // −100…100
  grain: number;      // 0…100
  sharpen: number;    // 0…100
  lut?: string | null;   // asset id of a .cube file
  lutAmt?: number;       // 0…100
  curve?: [number, number][] | null; // master tone curve points 0…255
}
export const GRADE0: Grade = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temp: 0, tint: 0, vibrance: 0, sat: 0, fade: 0, vignette: 0, grain: 0, sharpen: 0, lut: null, lutAmt: 100, curve: null };

export interface AudioFx { low: number; mid: number; high: number; denoise: number; voice: boolean; gain?: number } // EQ in dB (−12…12), denoise 0…100

export interface VClip {
  id: string; kind: ClipKind; track: string; name: string;
  asset?: string;              // media asset (video / image / audio)
  start: number;               // timeline position
  dur: number;                 // length on the timeline
  src: number;                 // media time at the clip's first frame
  speed: number;               // 1 normal; 0 = freeze frame
  reverse?: boolean;
  ramp?: [number, number][];   // speed ramp: [clip time, speed] points (replaces `speed` when set)
  srcDur?: number;             // full media length (trim limit)
  muted?: boolean;             // a video clip's own sound
  fadeIn?: number; fadeOut?: number; // audio fades (s)
  props: Record<string, Prop>; // x, y, scale, rotation, opacity, volume, cropL/R/T/B, … (clip-time keyframes)
  fit: 'cover' | 'contain';
  flipH?: boolean; flipV?: boolean;
  grade?: Grade;
  effects: Effect[];
  trans?: { kind: TransKind; dur: number } | null; // transition INTO this clip from the one before it on the track
  text?: MLayer['text'];
  color?: string;              // solid colour
  audio?: AudioFx;
  clean?: string;              // asset id of a denoised copy of the sound
  label?: number;
  blend?: MLayer['blend'];
  caption?: boolean;           // a subtitle (exported to SRT)
  role?: 'voice' | 'music' | 'sfx'; // for ducking: music gets quieter under voice
  keepPitch?: boolean;         // false: the sound gets higher / lower with the speed (default: kept)
  cutout?: { mask: string; bg: 'none' | 'blur' | 'color'; color?: string } | null; // AI background removal (mask asset)
  motion?: string | null;      // an animation project (its id) shown as a clip
}
export interface VTrack { id: string; kind: 'video' | 'audio'; name: string; muted?: boolean; locked?: boolean; hidden?: boolean; solo?: boolean; volume?: number }
export interface Marker { t: number; name: string; color?: number }
export interface VSeq {
  width: number; height: number; fps: number; background: string;
  tracks: VTrack[];            // video tracks top first, then audio tracks (as drawn in the timeline)
  clips: VClip[];
  markers: Marker[];
  inOut?: [number, number] | null; // export range
  music?: { style: string; bpm: number; volume: number } | null; // generated royalty-free music for the whole sequence
  multicam?: { angles: { asset: string; offset: number; name: string }[]; track: string; origin?: number } | null; // synced camera angles
  duck?: { on: boolean; amount: number } | null; // lower music under speech
  master?: number;             // master volume 0…150
}
