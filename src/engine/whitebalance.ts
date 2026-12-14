// White balance from a picked neutral, or automatically (grey world on mid-tones), matching the develop shader:
//   gains = (2^(0.6·T), 2^(−0.5·N), 2^(−0.6·T)) with T = temperature/100, N = tint/100.
// A neutral (r, g, b) in linear light becomes grey when r·2^(0.6T) = b·2^(−0.6T) and g·2^(−0.5N) = r·2^(0.6T).
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const clamp = (v: number) => Math.max(-100, Math.min(100, Math.round(v)));

export function wbFromNeutral(r: number, g: number, b: number): { temperature: number; tint: number } {
  const R = Math.max(1e-4, lin(r)), G = Math.max(1e-4, lin(g)), B = Math.max(1e-4, lin(b));
  const T = Math.log2(B / R) / 1.2;
  const N = -2 * Math.log2((R * Math.pow(2, 0.6 * T)) / G);
  return { temperature: clamp(T * 100) || 0, tint: clamp(N * 100) || 0 };
}

/** Average of a (2·rad+1)² patch around (x, y) of an RGBA image; `clipped` if any channel there is near white. */
export function samplePatch(img: { width: number; height: number; data: Uint8Array }, x: number, y: number, rad = 3) {
  let r = 0, g = 0, b = 0, n = 0, clipped = false;
  const cx = Math.round(x), cy = Math.round(y);
  for (let j = cy - rad; j <= cy + rad; j++) for (let i = cx - rad; i <= cx + rad; i++) {
    if (i < 0 || j < 0 || i >= img.width || j >= img.height) continue;
    const k = (j * img.width + i) * 4, pr = img.data[k], pg = img.data[k + 1], pb = img.data[k + 2];
    r += pr; g += pg; b += pb; n++;
    if (pr > 250 || pg > 250 || pb > 250) clipped = true;
  }
  return n ? { r: r / n, g: g / n, b: b / n, clipped } : { r: 128, g: 128, b: 128, clipped: false };
}

/** Grey-world estimate on mid-tone, not-too-saturated pixels (skips clipped highlights, deep shadows and vivid colour). */
export function autoWhiteBalance(img: { width: number; height: number; data: Uint8Array }) {
  let R = 0, G = 0, B = 0, n = 0;
  const d = img.data;
  for (let k = 0; k < d.length; k += 4) {
    const r = d[k], g = d[k + 1], b = d[k + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx > 245 || mx < 25 || (mx - mn) / mx > 0.55) continue;
    R += lin(r); G += lin(g); B += lin(b); n++;
  }
  if (n < 50) return { temperature: 0, tint: 0 };
  const toS = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  const w = wbFromNeutral(toS(R / n), toS(G / n), toS(B / n));
  // grey world over-corrects scenes that really are warm or green: apply about three quarters of it
  return { temperature: clamp(w.temperature * 0.75), tint: clamp(w.tint * 0.75) };
}

/** Colour of a light of temperature K (linear sRGB, green = 1) – Tanner Helland's blackbody fit. */
export function kelvinRGB(K: number): [number, number, number] {
  const t = K / 100;
  let r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  let g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  let b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const L = (v: number) => { const c = Math.max(0, Math.min(255, v)) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  [r, g, b] = [L(r), L(g), L(b)];
  return [r / g, 1, Math.max(1e-3, b) / g];
}
/** Temperature / tint slider values that apply channel gains (inverse of the develop shader's white-balance model). */
export function gainsToWb(gr: number, gg: number, gb: number): { temperature: number; tint: number } {
  const k = 1 / Math.sqrt(gr * gb), T = Math.log2(gr / gb) / 1.2, N = -2 * Math.log2(gg * k);
  return { temperature: Math.round(clamp(T * 100)) + 0, tint: Math.round(clamp(N * 100)) + 0 };
}
export type WbPreset = 'daylight' | 'cloudy' | 'shade' | 'tungsten' | 'fluorescent' | 'flash';
const PRESET_K: Record<WbPreset, [number, number]> = { daylight: [5500, 0], cloudy: [6500, 4], shade: [7500, 6], tungsten: [2850, 0], fluorescent: [3800, 18], flash: [5500, 2] };
/** RAW presets: slider values relative to the camera's as-shot white balance, from its daylight balance. */
export function rawWbPresets(daylight: { temperature: number; tint: number }): Record<WbPreset, { temperature: number; tint: number }> {
  const [r0, , b0] = kelvinRGB(5500);
  const out = {} as Record<WbPreset, { temperature: number; tint: number }>;
  for (const [p, [K, tint]] of Object.entries(PRESET_K) as [WbPreset, [number, number]][]) {
    const [r, , b] = kelvinRGB(K), rel = gainsToWb(r0 / r, 1, b0 / b); // warmer light → cooler correction
    out[p] = { temperature: Math.round(clamp(daylight.temperature + rel.temperature)), tint: Math.round(clamp(daylight.tint + tint)) };
  }
  return out;
}
