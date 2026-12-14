import { describe, it, expect } from 'vitest';
import { wbFromNeutral, autoWhiteBalance, samplePatch } from '../src/engine/whitebalance';

const enc = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
// what the shader does to a linear colour (before the luminance normalisation, which does not change the hue)
const shade = (r: number, g: number, b: number, temperature: number, tint: number) => {
  const T = temperature / 100, N = tint / 100;
  return [lin(r) * 2 ** (0.6 * T), lin(g) * 2 ** (-0.5 * N), lin(b) * 2 ** (-0.6 * T)];
};
describe('white balance', () => {
  it('a neutral grey needs no correction', () => { expect(wbFromNeutral(128, 128, 128)).toEqual({ temperature: 0, tint: 0 }); });
  for (const [name, c] of [['bluish', [115, 128, 150]], ['warm', [150, 138, 120]], ['greenish', [125, 140, 128]], ['magenta', [140, 128, 140]]] as const) {
    it(`turns a ${name} grey neutral`, () => {
      const w = wbFromNeutral(c[0], c[1], c[2]);
      const [r, g, b] = shade(c[0], c[1], c[2], w.temperature, w.tint);
      expect(Math.abs(r / g - 1)).toBeLessThan(0.03);
      expect(Math.abs(b / g - 1)).toBeLessThan(0.03);
    });
  }
  it('bluish light warms, warm light cools', () => {
    expect(wbFromNeutral(110, 128, 160).temperature).toBeGreaterThan(0);
    expect(wbFromNeutral(170, 140, 110).temperature).toBeLessThan(0);
  });
  it('samples a patch and flags clipping', () => {
    const img = { width: 10, height: 10, data: new Uint8Array(400).fill(255) };
    expect(samplePatch(img, 5, 5).clipped).toBe(true);
  });
  it('auto: a uniformly blue-cast scene gets warmed', () => {
    const w = 64, h = 64, data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) { const v = 60 + (i % 120); data.set([enc(lin(v) * 0.8), enc(lin(v)), enc(Math.min(1, lin(v) * 1.3)), 255], i * 4); }
    expect(autoWhiteBalance({ width: w, height: h, data }).temperature).toBeGreaterThan(5);
  });
});

import { kelvinRGB, gainsToWb, rawWbPresets } from '../src/engine/whitebalance';
describe('RAW white balance presets', () => {
  it('warm light is reddish, cool light bluish', () => { expect(kelvinRGB(2850)[0]).toBeGreaterThan(kelvinRGB(2850)[2]); expect(kelvinRGB(8000)[2]).toBeGreaterThan(kelvinRGB(8000)[0]); });
  it('gains round-trip to slider values', () => { const w = gainsToWb(Math.pow(2, 0.3), 1, Math.pow(2, -0.3)); expect(w.temperature).toBe(50); expect(w.tint).toBe(0); });
  it('presets order: tungsten cooler than daylight, shade warmer', () => {
    const p = rawWbPresets({ temperature: 5, tint: 0 });
    expect(p.daylight.temperature).toBe(5); expect(p.tungsten.temperature).toBeLessThan(p.daylight.temperature); expect(p.shade.temperature).toBeGreaterThan(p.cloudy.temperature);
  });
});
