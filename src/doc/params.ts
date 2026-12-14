// Every numeric develop parameter, its range and default. One flat record keeps undo, presets and XMP import simple.
export const HSL_BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export type HslBand = (typeof HSL_BANDS)[number];
export const HSL_HUES: Record<HslBand, number> = { red: 0, orange: 30, yellow: 60, green: 120, aqua: 180, blue: 240, purple: 275, magenta: 315 };

export interface Spec { min: number; max: number; step: number; digits: number; def: number; }
const s = (min: number, max: number, def = 0, step = 1, digits = 0): Spec => ({ min, max, step, digits, def });
const bi = s(-100, 100);

const base = {
  exposure: s(-5, 5, 0, 0.01, 2), contrast: bi, highlights: bi, shadows: bi, whites: bi, blacks: bi,
  temperature: bi, tint: bi, vibrance: bi, saturation: bi,
  texture: bi, clarity: bi, dehaze: bi,
  vignette: bi, vignetteMidpoint: s(0, 100, 50), vignetteFeather: s(0, 100, 50),
  grain: s(0, 100), grainSize: s(0, 100, 25), grainRoughness: s(0, 100, 50),
  sharpen: s(0, 150), sharpenRadius: s(0.5, 3, 1, 0.1, 1), sharpenMasking: s(0, 100),
  noise: s(0, 100), colorNoise: s(0, 100),
  distortion: bi, vignetteCorrection: bi, chromatic: s(0, 100),
  gradeShadowHue: s(0, 360, 220), gradeShadowSat: s(0, 100), gradeMidHue: s(0, 360, 40), gradeMidSat: s(0, 100),
  gradeHighHue: s(0, 360, 45), gradeHighSat: s(0, 100), gradeBalance: bi,
  gradeShadowLum: bi, gradeMidLum: bi, gradeHighLum: bi,
  gradeGlobalHue: s(0, 360, 30), gradeGlobalSat: s(0, 100), gradeGlobalLum: bi, gradeBlending: s(0, 100, 50),
  bw: s(0, 1)
};
type HslKey = `hsl_${HslBand}_${'h' | 's' | 'l'}`;
const hsl = Object.fromEntries(HSL_BANDS.flatMap((b) => (['h', 's', 'l'] as const).map((c) => [`hsl_${b}_${c}`, bi]))) as Record<HslKey, Spec>;

export const SPECS = { ...base, ...hsl };
export type ParamKey = keyof typeof SPECS;
export type DevelopParams = Record<ParamKey, number>;
export const PARAM_KEYS = Object.keys(SPECS) as ParamKey[];
export const DEFAULTS: DevelopParams = Object.fromEntries(PARAM_KEYS.map((k) => [k, SPECS[k].def])) as DevelopParams;

/** Tone curve: control points 0..1 for the master curve and the three channels. */
export interface Curve { rgb: [number, number][]; r: [number, number][]; g: [number, number][]; b: [number, number][]; }
export const IDENTITY_CURVE: Curve = { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
export const isIdentityCurve = (c?: Curve) => !c || (['rgb', 'r', 'g', 'b'] as const).every((k) => c[k].length === 2 && c[k][0][0] === 0 && c[k][0][1] === 0 && c[k][1][0] === 1 && c[k][1][1] === 1);

/** Monotone cubic interpolation (Fritsch–Carlson) through the points, sampled to n values. */
export function sampleCurve(pts: [number, number][], n = 256): Float32Array {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const out = new Float32Array(n);
  if (p.length < 2) { for (let i = 0; i < n; i++) out[i] = i / (n - 1); return out; }
  const m = p.length, dx: number[] = [], dy: number[] = [], sl: number[] = [];
  for (let i = 0; i < m - 1; i++) { dx[i] = Math.max(1e-6, p[i + 1][0] - p[i][0]); dy[i] = p[i + 1][1] - p[i][1]; sl[i] = dy[i] / dx[i]; }
  const t: number[] = [sl[0]];
  for (let i = 1; i < m - 1; i++) t[i] = sl[i - 1] * sl[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / sl[i - 1] + (dx[i] + 2 * dx[i - 1]) / sl[i]);
  t[m - 1] = sl[m - 2];
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    let k = 0;
    if (x <= p[0][0]) { out[i] = p[0][1]; continue; }
    if (x >= p[m - 1][0]) { out[i] = p[m - 1][1]; continue; }
    while (k < m - 2 && x > p[k + 1][0]) k++;
    const h = dx[k], u = (x - p[k][0]) / h;
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
    out[i] = Math.min(1, Math.max(0, h00 * p[k][1] + h10 * h * t[k] + h01 * p[k + 1][1] + h11 * h * t[k + 1]));
  }
  return out;
}

/** RGBA 256-entry LUT: each channel = channel curve ∘ master curve. */
export function curveLut(c: Curve | undefined): Float32Array {
  const lut = new Float32Array(256 * 4);
  const m = sampleCurve((c ?? IDENTITY_CURVE).rgb);
  const ch = (['r', 'g', 'b'] as const).map((k) => sampleCurve((c ?? IDENTITY_CURVE)[k]));
  const at = (a: Float32Array, v: number) => { const x = v * 255, i = Math.floor(x), f = x - i; return i >= 255 ? a[255] : a[i] * (1 - f) + a[i + 1] * f; };
  for (let i = 0; i < 256; i++) { const v = m[i]; lut[i * 4] = at(ch[0], v); lut[i * 4 + 1] = at(ch[1], v); lut[i * 4 + 2] = at(ch[2], v); lut[i * 4 + 3] = 1; }
  return lut;
}

/** Parses an Adobe/Resolve .cube 3D LUT. */
export interface Lut3D { size: number; data: Float32Array; title?: string; }
export function parseCube(text: string): Lut3D {
  let size = 0, title: string | undefined;
  const vals: number[] = [];
  let dmin = [0, 0, 0], dmax = [1, 1, 1];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [kw, ...rest] = line.split(/\s+/);
    if (kw === 'TITLE') { title = line.slice(5).trim().replace(/^"|"$/g, ''); continue; }
    if (kw === 'LUT_3D_SIZE') { size = Number(rest[0]); continue; }
    if (kw === 'LUT_1D_SIZE') throw new Error('1D LUTs are not supported');
    if (kw === 'DOMAIN_MIN') { dmin = rest.map(Number); continue; }
    if (kw === 'DOMAIN_MAX') { dmax = rest.map(Number); continue; }
    if (/^[A-Z_]+$/.test(kw)) continue;
    const nums = line.split(/\s+/).map(Number);
    if (nums.length === 3 && nums.every(Number.isFinite)) vals.push(...nums);
  }
  if (!size || size < 2 || size > 128 || vals.length !== size ** 3 * 3) throw new Error('invalid .cube file');
  const data = new Float32Array(size ** 3 * 4);
  for (let i = 0; i < size ** 3; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = (vals[i * 3 + c] - dmin[c]) / Math.max(1e-6, dmax[c] - dmin[c]);
    data[i * 4 + 3] = 1;
  }
  return { size, data, title };
}
