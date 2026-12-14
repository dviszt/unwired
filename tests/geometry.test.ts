import { describe, it, expect } from 'vitest';
import { IDENTITY_GEO, isIdentityGeo, frameToSource, outputToSource, apply, rotate90, flip, fitCrop, cropValid, cropForAspect, outputSize, type Geometry } from '../src/engine/geometry';

const W = 600, H = 400;
const near = (a: [number, number], b: [number, number]) => { expect(a[0]).toBeCloseTo(b[0], 6); expect(a[1]).toBeCloseTo(b[1], 6); };

describe('geometry', () => {
  it('identity maps output to source unchanged', () => {
    expect(isIdentityGeo(IDENTITY_GEO)).toBe(true);
    near(apply(outputToSource(W, H, IDENTITY_GEO, W, H), 10, 20), [10, 20]);
  });
  it('90° clockwise: top-left of the output is the bottom-left of the source', () => {
    const g = rotate90(IDENTITY_GEO);
    expect(outputSize(W, H, g)).toEqual({ w: 400, h: 600 });
    near(apply(frameToSource(W, H, g), 0, 0), [0, 400]);
    near(apply(frameToSource(W, H, g), 400, 0), [0, 0]);
    near(apply(frameToSource(W, H, rotate90(rotate90(rotate90(rotate90(IDENTITY_GEO))))), 5, 7), [5, 7]);
  });
  it('anticlockwise undoes clockwise, flips are involutions', () => {
    const g = rotate90(rotate90(IDENTITY_GEO, 1), -1);
    expect(g.orient).toEqual([1, 0, 0, 1]);
    const f = flip(flip(IDENTITY_GEO, 'h'), 'h');
    expect(f.orient).toEqual([1, 0, 0, 1]);
    near(apply(frameToSource(W, H, flip(IDENTITY_GEO, 'h')), 0, 0), [600, 0]);
    near(apply(frameToSource(W, H, flip(IDENTITY_GEO, 'v')), 0, 0), [0, 400]);
  });
  it('flip after rotate mirrors what is on screen', () => {
    const g = flip(rotate90(IDENTITY_GEO), 'h'); // screen: rotated, then mirrored left-right
    // screen top-left was the rotated top-right, i.e. source top-left
    near(apply(frameToSource(W, H, g), 0, 0), [0, 0]);
  });
  it('crop maps into the source', () => {
    const g: Geometry = { ...IDENTITY_GEO, crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } };
    expect(outputSize(W, H, g)).toEqual({ w: 300, h: 200 });
    near(apply(outputToSource(W, H, g, 300, 200), 0, 0), [300, 100]);
    near(apply(outputToSource(W, H, g, 300, 200), 300, 200), [600, 300]);
  });
  it('straightening keeps the frame centre on the image centre and fit keeps the crop on the image', () => {
    const g: Geometry = { ...IDENTITY_GEO, angle: 10 };
    near(apply(frameToSource(W, H, g), 300, 200), [300, 200]);
    expect(cropValid(W, H, g)).toBe(false);
    const f = fitCrop(W, H, g);
    expect(cropValid(W, H, f)).toBe(true);
    expect(f.crop.w / f.crop.h).toBeCloseTo(1, 6); // aspect kept
    expect(f.crop.w).toBeGreaterThan(0.7);
  });
  it('aspect crops have the right pixel ratio', () => {
    const g = cropForAspect(W, H, IDENTITY_GEO, '1:1');
    expect((g.crop.w * W) / (g.crop.h * H)).toBeCloseTo(1, 6);
    expect(g.crop.h).toBeCloseTo(1, 6);
    const r = cropForAspect(W, H, { ...IDENTITY_GEO, angle: -5 }, '16:9');
    expect((r.crop.w * W) / (r.crop.h * H)).toBeCloseTo(16 / 9, 5);
    expect(cropValid(W, H, r)).toBe(true);
  });
  it('rotating the crop turns the aspect with it', () => {
    const g = rotate90(cropForAspect(W, H, IDENTITY_GEO, '4:5'));
    expect(g.aspect).toBe('5:4');
  });
});
import { maximizeCrop, sanitizeGeo } from '../src/engine/geometry';
describe('levelling', () => {
  it('maximize stays inside 0…1 and survives sanitising', () => {
    let g = cropForAspect(W, H, { ...IDENTITY_GEO, angle: -3.8 }, '1:1');
    g = fitCrop(W, H, { ...g, angle: -7.8 });
    const r = maximizeCrop(W, H, { ...g, angle: 0 });
    expect(r.crop.y).toBeGreaterThanOrEqual(0);
    expect(r.crop.y + r.crop.h).toBeLessThanOrEqual(1);
    const s = sanitizeGeo(r);
    expect(s.aspect).toBe('1:1');
    expect((s.crop.w * W) / (s.crop.h * H)).toBeCloseTo(1, 3);
  });
  it('a cap limits how far levelling grows the crop', () => {
    const g = { ...IDENTITY_GEO, crop: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } };
    expect(maximizeCrop(W, H, g, 1.5).crop.w).toBeCloseTo(0.3, 6);
  });
});
