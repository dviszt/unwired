import { describe, it, expect } from 'vitest';
import { subjectInput, subjectOutput, skyInput, skyOutput, guidedFilter, finishMask, SKY_CLASS } from '../src/engine/ai';
import { sanitizeMasks, validAiImage, packMasks, newMask } from '../src/doc/masks';

const img = (w: number, h: number, f: (x: number, y: number) => number) => {
  const a = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x, y), i = (y * w + x) * 4; a[i] = a[i + 1] = a[i + 2] = v; a[i + 3] = 255; }
  return a;
};

describe('AI pre/post-processing', () => {
  it('builds normalised NCHW input for U²-Net', () => {
    const t = subjectInput(img(64, 48, () => 255), 64, 48, 8);
    expect(t.length).toBe(3 * 64);
    expect(t[0]).toBeCloseTo((1 - 0.485) / 0.229, 4);
    expect(t[2 * 64]).toBeCloseTo((1 - 0.406) / 0.225, 4);
  });
  it('min–max normalises and resamples the saliency map', () => {
    const d = new Float32Array(16).map((_, i) => (i % 4 < 2 ? 0.2 : 0.8));
    const o = subjectOutput(d, 4, 8, 2);
    expect(o[0]).toBeCloseTo(0, 5); expect(o[7]).toBeCloseTo(1, 5);
  });
  it('fits the photo top-left for DeepLab and pads with grey', () => {
    const { tensor, nw, nh } = skyInput(img(200, 100, () => 255), 200, 100, 16);
    expect([nw, nh]).toEqual([16, 8]);
    expect(tensor[0]).toBeCloseTo(1, 5);
    expect(tensor[(10 * 16 + 3) * 3]).toBe(0);
  });
  it('takes the sky softmax over the valid region only', () => {
    const G = 4, C = 5, l = new Float32Array(G * G * C);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) l[(y * G + x) * C + (y < 1 ? SKY_CLASS : 0)] = 10;
    const p = skyOutput(l, G, C, 16, 8, 16, 8, 16); // valid region 4 × 2 cells: top row sky
    expect(p[0]).toBeGreaterThan(0.9);
    expect(p[7 * 16]).toBeLessThan(0.1);
  });
  it('guided filter snaps a blurry edge to the photo edge', () => {
    const w = 40, h = 10, guide = new Float32Array(w * h), p = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { guide[y * w + x] = x < 20 ? 0.9 : 0.1; p[y * w + x] = Math.min(1, Math.max(0, (30 - x) / 20)); }
    const q = guidedFilter(guide, p, w, h, 4, 1e-4);
    expect(q[5 * w + 17] - q[5 * w + 22]).toBeGreaterThan(p[5 * w + 17] - p[5 * w + 22] + 0.08);
    const m = finishMask(guide, p, w, h, true);
    expect(m[5 * w + 39]).toBeGreaterThan(m[5 * w + 0]);
  });
});

describe('AI masks in the document', () => {
  const ok = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';
  it('accepts only base64 WebP/PNG data URLs', () => {
    expect(validAiImage(ok)).toBe(true);
    expect(validAiImage('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(validAiImage('https://example.com/a.png')).toBe(false);
    expect(validAiImage('data:image/png;base64,abc"><script>')).toBe(false);
  });
  it('keeps valid AI parts and drops bad ones', () => {
    const m = newMask({ kind: 'ai', model: 'sky', image: ok }, 100, 50);
    expect(sanitizeMasks([m])[0].components[0].shape).toEqual({ kind: 'ai', model: 'sky', image: ok });
    const bad = { ...m, components: [{ ...m.components[0], shape: { kind: 'ai', model: 'faces', image: ok } }] };
    expect(sanitizeMasks([bad])).toEqual([]);
  });
  it('packs AI parts as texture layers', () => {
    const m = newMask({ kind: 'ai', model: 'subject', image: ok }, 100, 50);
    const { data, count } = packMasks([m], () => 2);
    expect(count).toBe(1);
    expect(data[5 * 4]).toBe(3); expect(data[5 * 4 + 2]).toBe(2);
  });
});

import { peopleOutput, PART_CLASS } from '../src/engine/ai';
import { sanitizeRetouch } from '../src/doc/retouch';
describe('people and removal', () => {
  it('adds up the chosen person parts', () => {
    const S = 2, C = 6, l = new Float32Array(S * S * C);
    l[0 * C + PART_CLASS.hair] = 10; l[1 * C + PART_CLASS.faceSkin] = 10; l[2 * C + 0] = 10; l[3 * C + PART_CLASS.clothes] = 10;
    const hair = peopleOutput(l, S, C, ['hair'], 2, 2), skin = peopleOutput(l, S, C, ['faceSkin', 'clothes'], 2, 2);
    expect(hair[0]).toBeGreaterThan(0.99); expect(hair[1]).toBeLessThan(0.01);
    expect(skin[1]).toBeGreaterThan(0.99); expect(skin[3]).toBeGreaterThan(0.99); expect(skin[2]).toBeLessThan(0.01);
  });
  const ok = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';
  it('keeps only valid person parts', () => {
    const m = newMask({ kind: 'ai', model: 'people', image: ok, parts: ['hair', 'hair', 'clothes'] }, 10, 10);
    expect((sanitizeMasks([m])[0].components[0].shape as any).parts).toEqual(['hair', 'clothes']);
    const bad = newMask({ kind: 'ai', model: 'people', image: ok, parts: ['teeth' as any] }, 10, 10);
    expect(sanitizeMasks([bad])).toEqual([]);
  });
  it('sanitises removal patches', () => {
    const good = { id: 'r1', x: 0.1, y: 0.2, w: 0.05, h: 0.04, image: ok };
    expect(sanitizeRetouch([good, { ...good, image: 'javascript:alert(1)' }, { ...good, w: -1 }, null, 'x'])).toEqual([good]);
    expect(sanitizeRetouch('nope')).toEqual([]);
  });
});
