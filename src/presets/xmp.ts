// Imports Lightroom / Camera Raw XMP presets by translating the crs: settings UnWired has an equivalent for.
// The result is an approximation: Adobe's internal processing is not public.
import { HSL_BANDS, SPECS, type DevelopParams, type Curve, type ParamKey } from '../doc/params';
import type { Preset } from './builtin';

const DIRECT: Record<string, ParamKey> = {
  Exposure2012: 'exposure', Contrast2012: 'contrast', Highlights2012: 'highlights', Shadows2012: 'shadows', Whites2012: 'whites', Blacks2012: 'blacks',
  Texture: 'texture', Clarity2012: 'clarity', Dehaze: 'dehaze', Vibrance: 'vibrance', Saturation: 'saturation',
  IncrementalTemperature: 'temperature', IncrementalTint: 'tint',
  Sharpness: 'sharpen', SharpenRadius: 'sharpenRadius', SharpenEdgeMasking: 'sharpenMasking',
  LuminanceSmoothing: 'noise', ColorNoiseReduction: 'colorNoise',
  PostCropVignetteAmount: 'vignette', PostCropVignetteMidpoint: 'vignetteMidpoint', PostCropVignetteFeather: 'vignetteFeather',
  GrainAmount: 'grain', GrainSize: 'grainSize', GrainFrequency: 'grainRoughness',
  ColorGradeShadowHue: 'gradeShadowHue', ColorGradeShadowSat: 'gradeShadowSat', ColorGradeMidtoneHue: 'gradeMidHue', ColorGradeMidtoneSat: 'gradeMidSat',
  ColorGradeHighlightHue: 'gradeHighHue', ColorGradeHighlightSat: 'gradeHighSat', ColorGradeBalance: 'gradeBalance', ColorGradeShadowLum: 'gradeShadowLum', ColorGradeMidtoneLum: 'gradeMidLum', ColorGradeHighlightLum: 'gradeHighLum', ColorGradeGlobalHue: 'gradeGlobalHue', ColorGradeGlobalSat: 'gradeGlobalSat', ColorGradeGlobalLum: 'gradeGlobalLum', ColorGradeBlending: 'gradeBlending',
  SplitToningShadowHue: 'gradeShadowHue', SplitToningShadowSaturation: 'gradeShadowSat', SplitToningHighlightHue: 'gradeHighHue',
  SplitToningHighlightSaturation: 'gradeHighSat', SplitToningBalance: 'gradeBalance',
  LensManualDistortionAmount: 'distortion', VignetteAmount: 'vignetteCorrection'
};
const BAND_NAMES: Record<string, (typeof HSL_BANDS)[number]> = { Red: 'red', Orange: 'orange', Yellow: 'yellow', Green: 'green', Aqua: 'aqua', Blue: 'blue', Purple: 'purple', Magenta: 'magenta' };

export interface XmpResult { preset: Preset; unsupported: string[]; }

export function parseXmp(text: string, fallbackName: string): XmpResult {
  const attrs = new Map<string, string>();
  for (const m of text.matchAll(/crs:(\w+)="([^"]*)"/g)) attrs.set(m[1], m[2]);
  for (const m of text.matchAll(/<crs:(\w+)>([^<]*)<\/crs:\1>/g)) attrs.set(m[1], m[2].trim());
  if (attrs.size === 0) throw new Error('no Camera Raw settings found');
  const nameAlt = /<crs:Name>[\s\S]*?<rdf:li[^>]*>([^<]+)<\/rdf:li>/.exec(text)?.[1];
  const name = (nameAlt || attrs.get('Name') || fallbackName).trim();

  const params: Partial<DevelopParams> = {};
  const used = new Set<string>();
  const put = (k: ParamKey, v: number) => { const s = SPECS[k]; params[k] = Math.min(s.max, Math.max(s.min, v)); };
  for (const [key, raw] of attrs) {
    const v = Number(raw.replace('+', ''));
    if (key in DIRECT && Number.isFinite(v)) { put(DIRECT[key], v); used.add(key); continue; }
    const band = /^(Hue|Saturation|Luminance)Adjustment(\w+)$/.exec(key);
    if (band && BAND_NAMES[band[2]] && Number.isFinite(v)) { put(`hsl_${BAND_NAMES[band[2]]}_${band[1][0].toLowerCase() as 'h' | 's' | 'l'}` as ParamKey, v); used.add(key); continue; }
    if (key === 'Temperature' && Number.isFinite(v) && !attrs.has('IncrementalTemperature')) { put('temperature', (v - 5500) / 45); used.add(key); continue; }
    if (key === 'Tint' && Number.isFinite(v) && !attrs.has('IncrementalTint')) { put('tint', v); used.add(key); continue; }
    if (key === 'ConvertToGrayscale') { params.bw = raw === 'True' ? 1 : 0; used.add(key); continue; }
  }
  const curve = parseCurves(text);
  if (curve) ['ToneCurvePV2012', 'ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'].forEach((k) => used.add(k));
  const ignore = /^(Version|ProcessVersion|Name|UUID|SupportsAmount|SupportsColor|SupportsMonochrome|SupportsHighDynamicRange|SupportsNormalDynamicRange|SupportsSceneReferred|SupportsOutputReferred|CameraModelRestriction|Copyright|ContactInfo|Group|Cluster|PresetType|HasSettings|ToneCurveName2012|Look|CameraProfile|WhiteBalance|AlreadyApplied|Overrides)/;
  const unsupported = [...attrs.keys()].filter((k) => !used.has(k) && !ignore.test(k) && Number(attrs.get(k)) !== 0);
  return { preset: { id: 'xmp-' + Math.random().toString(36).slice(2, 10), name, group: 'user', tags: ['any'], params, curve, source: 'xmp' }, unsupported };
}

function parseCurves(text: string): Curve | undefined {
  const read = (tag: string): [number, number][] | null => {
    const m = new RegExp(`<crs:${tag}>[\\s\\S]*?<rdf:Seq>([\\s\\S]*?)</rdf:Seq>`).exec(text);
    if (!m) return null;
    const pts = [...m[1].matchAll(/<rdf:li>\s*(\d+)\s*,\s*(\d+)\s*<\/rdf:li>/g)].map((p) => [Number(p[1]) / 255, Number(p[2]) / 255] as [number, number]);
    return pts.length >= 2 ? pts : null;
  };
  const rgb = read('ToneCurvePV2012'), r = read('ToneCurvePV2012Red'), g = read('ToneCurvePV2012Green'), b = read('ToneCurvePV2012Blue');
  if (!rgb && !r && !g && !b) return undefined;
  const id: [number, number][] = [[0, 0], [1, 1]];
  return { rgb: rgb ?? id, r: r ?? id, g: g ?? id, b: b ?? id };
}
