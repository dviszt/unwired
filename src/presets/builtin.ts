// UnWired's own preset pack (30 looks in 6 groups). Values are a first pass; tune them on real photos.
import type { DevelopParams, Curve } from '../doc/params';

export type PresetGroup = 'travel' | 'film' | 'portrait' | 'city' | 'nature' | 'mono' | 'user';
export type Tag = 'landscape' | 'sunset' | 'city' | 'night' | 'portrait' | 'nature' | 'water' | 'sky' | 'indoor' | 'warm' | 'cool' | 'bright' | 'dark' | 'flat' | 'colorful' | 'muted' | 'any';
export interface Preset {
  id: string;
  name: { hu: string; en: string } | string;
  group: PresetGroup;
  tags: Tag[];
  params: Partial<DevelopParams>;
  curve?: Curve;
  source?: string;
}

const fade = (lift: number, roll: number): Curve => ({ rgb: [[0, lift], [0.25, 0.25 + lift * 0.4], [0.75, 0.76], [1, 1 - roll]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] });
const sCurve = (k: number): Curve => ({ rgb: [[0, 0], [0.25, 0.25 - k], [0.75, 0.75 + k], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] });
const n = (hu: string, en: string) => ({ hu, en });

export const BUILTIN: Preset[] = [
  // Travel
  { id: 'golden-dusk', name: n('Arany alkony', 'Golden Dusk'), group: 'travel', tags: ['landscape', 'sunset', 'warm'], params: { temperature: 18, tint: 4, contrast: 12, highlights: -25, shadows: 20, vibrance: 15, clarity: 8, vignette: -15, gradeHighHue: 40, gradeHighSat: 22, gradeShadowHue: 260, gradeShadowSat: 12 } },
  { id: 'teal-ember', name: n('Türkiz parázs', 'Teal Ember'), group: 'travel', tags: ['city', 'sunset', 'colorful'], params: { temperature: 6, contrast: 18, highlights: -20, shadows: 15, vibrance: 10, hsl_orange_s: 10, hsl_aqua_h: -15, hsl_blue_h: -20, hsl_blue_s: -10, gradeShadowHue: 195, gradeShadowSat: 28, gradeHighHue: 35, gradeHighSat: 20 } },
  { id: 'harbor-morning', name: n('Kikötői reggel', 'Harbor Morning'), group: 'travel', tags: ['water', 'landscape', 'cool', 'bright'], params: { temperature: -8, exposure: 0.15, contrast: -5, highlights: -15, shadows: 25, whites: 10, dehaze: 8, vibrance: 12, gradeHighHue: 50, gradeHighSat: 8 } },
  { id: 'dusty-road', name: n('Poros út', 'Dusty Road'), group: 'travel', tags: ['landscape', 'warm', 'muted'], params: { temperature: 12, contrast: 10, saturation: -18, vibrance: 5, grain: 15, gradeMidHue: 35, gradeMidSat: 14 }, curve: fade(0.07, 0.03) },
  { id: 'alpine-clear', name: n('Alpesi tiszta', 'Alpine Clear'), group: 'travel', tags: ['landscape', 'sky', 'flat', 'cool'], params: { temperature: -5, contrast: 15, clarity: 18, dehaze: 15, highlights: -30, shadows: 15, vibrance: 15, hsl_blue_s: 15, hsl_blue_l: -10, hsl_green_s: -10 } },
  // Film
  { id: 'soft-halide', name: n('Lágy film', 'Soft Halide'), group: 'film', tags: ['any', 'muted'], params: { temperature: 6, saturation: -8, grain: 22, grainSize: 30, gradeShadowHue: 210, gradeShadowSat: 10, gradeHighHue: 45, gradeHighSat: 10 }, curve: fade(0.06, 0.04) },
  { id: 'matte-fade', name: n('Matt fakulás', 'Matte Fade'), group: 'film', tags: ['any', 'muted', 'bright'], params: { contrast: -10, saturation: -15, gradeShadowHue: 230, gradeShadowSat: 8 }, curve: fade(0.1, 0.06) },
  { id: 'tungsten-night', name: n('Volfrám éjszaka', 'Tungsten Night'), group: 'film', tags: ['night', 'city', 'dark'], params: { temperature: -25, tint: 5, contrast: 15, highlights: -35, shadows: 20, clarity: 5, grain: 18, gradeShadowHue: 215, gradeShadowSat: 30, gradeHighHue: 30, gradeHighSat: 15 } },
  { id: 'bleach-light', name: n('Fakítás', 'Bleach Light'), group: 'film', tags: ['city', 'flat', 'any'], params: { saturation: -40, contrast: 35, clarity: 15, highlights: -10, sharpen: 30 } },
  { id: 'slow-summer', name: n('Lassú nyár', 'Slow Summer'), group: 'film', tags: ['bright', 'warm', 'portrait'], params: { temperature: 15, tint: 6, exposure: 0.2, contrast: -8, shadows: 20, saturation: -5, vignette: -10, grain: 10, gradeHighHue: 50, gradeHighSat: 18 } },
  // Portrait
  { id: 'skin-first', name: n('Bőrtónus', 'Skin First'), group: 'portrait', tags: ['portrait', 'bright'], params: { temperature: 6, exposure: 0.1, contrast: -5, highlights: -15, shadows: 10, texture: -15, clarity: -10, vibrance: 5, hsl_orange_s: -10, hsl_orange_l: 12, hsl_red_s: -5 } },
  { id: 'window-light', name: n('Ablakfény', 'Window Light'), group: 'portrait', tags: ['portrait', 'indoor'], params: { temperature: 4, contrast: 5, highlights: -25, shadows: 18, whites: 5, texture: -10, hsl_orange_l: 8, vignette: -12 } },
  { id: 'warm-studio', name: n('Meleg stúdió', 'Warm Studio'), group: 'portrait', tags: ['portrait', 'indoor', 'warm'], params: { temperature: 12, contrast: 10, clarity: -5, hsl_orange_s: 5, hsl_orange_l: 10, gradeHighHue: 40, gradeHighSat: 12 } },
  { id: 'cool-shade', name: n('Hűvös árnyék', 'Cool Shade'), group: 'portrait', tags: ['portrait', 'cool'], params: { temperature: -10, tint: 3, contrast: 8, shadows: 12, hsl_orange_l: 10, gradeShadowHue: 220, gradeShadowSat: 12 } },
  { id: 'soft-contrast', name: n('Lágy kontraszt', 'Soft Contrast'), group: 'portrait', tags: ['portrait', 'any'], params: { contrast: -15, highlights: -20, shadows: 20, texture: -8 }, curve: sCurve(0.03) },
  // City
  { id: 'neon-rain', name: n('Neoneső', 'Neon Rain'), group: 'city', tags: ['night', 'city', 'colorful', 'dark'], params: { temperature: -15, tint: 12, contrast: 20, highlights: -30, clarity: 12, dehaze: 10, vibrance: 15, hsl_magenta_s: 20, hsl_blue_s: 15, hsl_purple_s: 20, gradeShadowHue: 230, gradeShadowSat: 25 } },
  { id: 'concrete', name: n('Beton', 'Concrete'), group: 'city', tags: ['city', 'flat', 'muted'], params: { saturation: -35, contrast: 20, clarity: 20, temperature: -5, sharpen: 35, vignette: -15 } },
  { id: 'blue-hour', name: n('Kék óra', 'Blue Hour'), group: 'city', tags: ['city', 'night', 'cool', 'sky'], params: { temperature: -18, contrast: 12, highlights: -20, shadows: 15, hsl_blue_s: 15, hsl_orange_s: 15, gradeShadowHue: 225, gradeShadowSat: 18, gradeHighHue: 35, gradeHighSat: 12 } },
  { id: 'overcast-pop', name: n('Borús élénk', 'Overcast Pop'), group: 'city', tags: ['flat', 'muted', 'any'], params: { exposure: 0.1, contrast: 18, dehaze: 18, clarity: 10, vibrance: 25, highlights: -20, shadows: 15 } },
  { id: 'signal-red', name: n('Jelzőpiros', 'Signal Red'), group: 'city', tags: ['city', 'colorful'], params: { saturation: -45, hsl_red_s: 80, contrast: 15, clarity: 10 } },
  // Nature
  { id: 'nordic-cold', name: n('Északi hideg', 'Nordic Cold'), group: 'nature', tags: ['landscape', 'cool', 'nature', 'water'], params: { temperature: -20, tint: -3, contrast: 10, highlights: -20, saturation: -10, hsl_green_s: -25, hsl_blue_s: 10, gradeShadowHue: 210, gradeShadowSat: 15 } },
  { id: 'deep-forest', name: n('Mély erdő', 'Deep Forest'), group: 'nature', tags: ['nature', 'dark'], params: { temperature: 5, contrast: 10, shadows: 15, clarity: 10, vignette: -12, hsl_green_h: -15, hsl_green_s: -15, hsl_green_l: -10, hsl_yellow_s: -10, gradeShadowHue: 160, gradeShadowSat: 12 } },
  { id: 'desert-noon', name: n('Sivatagi dél', 'Desert Noon'), group: 'nature', tags: ['landscape', 'warm', 'bright', 'sky'], params: { temperature: 18, contrast: 15, highlights: -35, dehaze: 10, hsl_orange_s: 15, hsl_blue_h: -10, hsl_blue_s: 10 } },
  { id: 'mist', name: n('Pára', 'Mist'), group: 'nature', tags: ['nature', 'bright', 'muted'], params: { dehaze: -25, contrast: -15, exposure: 0.15, temperature: -5, saturation: -10 }, curve: fade(0.05, 0.02) },
  { id: 'wild-green', name: n('Vadzöld', 'Wild Green'), group: 'nature', tags: ['nature', 'colorful'], params: { contrast: 10, clarity: 8, vibrance: 15, hsl_green_s: 25, hsl_yellow_h: 10, hsl_green_l: 5 } },
  // Mono
  { id: 'mono-grain', name: n('Szemcsés mono', 'Mono Grain'), group: 'mono', tags: ['any', 'muted'], params: { bw: 1, contrast: 20, clarity: 10, grain: 30, grainSize: 30 } },
  { id: 'high-key', name: n('Világos mono', 'High Key'), group: 'mono', tags: ['bright', 'portrait'], params: { bw: 1, exposure: 0.5, contrast: -10, highlights: -20, shadows: 40, whites: 20 } },
  { id: 'low-key', name: n('Sötét mono', 'Low Key'), group: 'mono', tags: ['dark', 'night'], params: { bw: 1, exposure: -0.4, contrast: 35, blacks: -20, highlights: -10, vignette: -30 } },
  { id: 'silver', name: n('Ezüst', 'Silver'), group: 'mono', tags: ['landscape', 'sky'], params: { bw: 1, contrast: 10, clarity: 15, hsl_blue_l: -20, hsl_orange_l: 15 }, curve: sCurve(0.04) },
  { id: 'newsprint', name: n('Újságpapír', 'Newsprint'), group: 'mono', tags: ['city', 'flat'], params: { bw: 1, contrast: 45, clarity: 25, grain: 45, grainSize: 55, grainRoughness: 70, sharpen: 40 } }
];
