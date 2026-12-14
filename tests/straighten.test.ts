import { describe, it, expect } from 'vitest';
import { estimateTilt } from '../src/engine/straighten';

function edgeImage(deg: number, w = 640, h = 427) {
  const px = new Uint8Array(w * h * 4), a = (deg * Math.PI) / 180;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = (y - h / 2) * Math.cos(a) - (x - w / 2) * Math.sin(a);
    const v = 150 + 100 * Math.tanh(d / 1.2), i = (y * w + x) * 4;
    px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255;
  }
  return px;
}
describe('auto straighten', () => {
  for (const deg of [4, -2.5, 0, 9]) {
    it(`finds a ${deg}° horizon`, () => {
      const r = estimateTilt(edgeImage(deg), 640, 427);
      expect(r.tilt).toBeCloseTo(deg, 0);
      expect(Math.abs(r.tilt - deg)).toBeLessThan(0.3);
      expect(r.confidence).toBeGreaterThan(0.5);
    });
  }
  it('reports low confidence on noise', () => {
    const w = 320, h = 240, px = new Uint8Array(w * h * 4);
    let s = 1; for (let i = 0; i < px.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; px[i] = (s >> 8) & 255; }
    expect(estimateTilt(px, w, h).confidence).toBeLessThan(0.3);
  });
});
