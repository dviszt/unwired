import { describe, it, expect } from 'vitest';
import { sampleCurve, parseCube, IDENTITY_CURVE, isIdentityCurve, DEFAULTS, SPECS, PARAM_KEYS } from '../src/doc/params';
import { parseXmp } from '../src/presets/xmp';
import { recommend } from '../src/presets/recommend';
import { BUILTIN } from '../src/presets/builtin';
import { applyPreset } from '../src/ui/PresetsPanel';

describe('curves', () => {
  it('identity stays identity', () => {
    const s = sampleCurve(IDENTITY_CURVE.rgb, 11);
    for (let i = 0; i <= 10; i++) expect(s[i]).toBeCloseTo(i / 10, 5);
    expect(isIdentityCurve(IDENTITY_CURVE)).toBe(true);
  });
  it('is monotonic for an S curve', () => {
    const pts: [number, number][] = [[0, 0], [0.25, 0.18], [0.75, 0.84], [1, 1]];
    const s = sampleCurve(pts, 256);
    for (let i = 1; i < 256; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1] - 1e-6);
    expect(s[0]).toBeCloseTo(0, 4); expect(s[255]).toBeCloseTo(1, 4);
  });
});

describe('cube LUT', () => {
  it('parses a 2-point identity cube', () => {
    const lut = parseCube('TITLE "Test"\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    expect(lut.size).toBe(2); expect(lut.title).toBe('Test'); expect(lut.data.length).toBe(8 * 4);
    expect(Array.from(lut.data.slice(4, 8))).toEqual([1, 0, 0, 1]);
  });
  it('rejects broken files', () => { expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n')).toThrow(); });
});

describe('XMP', () => {
  it('maps Lightroom develop settings', () => {
    const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Exposure2012="+0.50" crs:Contrast2012="+20" crs:Temperature="6400" crs:SaturationAdjustmentBlue="-30" crs:ConvertToGrayscale="False"/></rdf:RDF></x:xmpmeta>`;
    const { preset } = parseXmp(xmp, 'Mine');
    expect(preset.params.exposure).toBeCloseTo(0.5);
    expect(preset.params.contrast).toBe(20);
    expect(preset.params.temperature).toBeCloseTo(20);
    expect(preset.params.hsl_blue_s).toBe(-30);
    expect(preset.name).toBe('Mine');
  });
});

describe('presets', () => {
  it('all built-ins use known params within range', () => {
    for (const p of BUILTIN) for (const [k, v] of Object.entries(p.params)) {
      expect(PARAM_KEYS).toContain(k);
      const sp = SPECS[k as keyof typeof SPECS];
      expect(v as number).toBeGreaterThanOrEqual(sp.min); expect(v as number).toBeLessThanOrEqual(sp.max);
    }
  });
  it('recommends five with at most two per group', () => {
    const r = recommend(BUILTIN, { meanL: 0.3, contrast: 0.2, sat: 0.3, warmth: 0.1, green: 0.3, sky: 0.2, skin: 0.05, lowKey: 0.1, highKey: 0.02 });
    expect(r.length).toBe(5);
    const g: Record<string, number> = {}; for (const p of r) g[p.group] = (g[p.group] ?? 0) + 1;
    expect(Math.max(...Object.values(g))).toBeLessThanOrEqual(2);
  });
  it('amount blends from the current look', () => {
    const p = BUILTIN[0];
    const half = applyPreset({ params: { ...DEFAULTS } }, p, 0.5);
    const k = Object.keys(p.params)[0] as keyof typeof DEFAULTS;
    expect(half.params[k]).toBeCloseTo(DEFAULTS[k] + ((p.params[k] as number) - DEFAULTS[k]) / 2);
    expect(applyPreset({ params: { ...DEFAULTS } }, p, 0).params).toEqual(DEFAULTS);
  });
});
