import { describe, it, expect } from 'vitest';
import { findSource, healPatch } from '../src/engine/heal';
import { findPersons, personWeight } from '../src/engine/ai';

// a smooth left-to-right gradient with fine noise, and a dark spot in the middle
function photo(W: number, H: number) {
  const a = new Uint8Array(W * H * 4);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, v = 60 + (140 * x) / W + rnd() * 8;
    a[i] = v; a[i + 1] = v * 0.9; a[i + 2] = v * 0.8; a[i + 3] = 255;
    if (Math.hypot(x - W / 2, y - H / 2) < 6) { a[i] = a[i + 1] = a[i + 2] = 10; }
  }
  return a;
}
const holeOf = (W: number, H: number, r: number) => { const h = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - W / 2, y - H / 2) < r) h[y * W + x] = 255; return h; };

describe('heal and clone', () => {
  const W = 120, H = 90, img = photo(W, H), hole = holeOf(W, H, 9);
  it('picks a source outside the hole', () => {
    const [dx, dy] = findSource(img, W, H, hole);
    expect(Math.hypot(dx, dy)).toBeGreaterThan(18);
  });
  it('heal removes the spot and keeps the brightness of the place', () => {
    const [dx, dy] = findSource(img, W, H, hole);
    const p = healPatch(img, W, H, hole, dx, dy, 'heal');
    const cx = W / 2 - p.x, cy = H / 2 - p.y, i = (cy * p.w + cx) * 4;
    const expect_ = 60 + 140 * 0.5;
    expect(p.rgba[i + 3]).toBe(255);
    expect(Math.abs(p.rgba[i] - expect_)).toBeLessThan(14);
  });
  it('clone copies the source as it is', () => {
    const p = healPatch(img, W, H, hole, 30, 0, 'clone');
    const cx = W / 2 - p.x, cy = H / 2 - p.y, i = (cy * p.w + cx) * 4, j = ((H / 2) * W + W / 2 + 30) * 4;
    expect(p.rgba[i]).toBe(img[j]);
  });
});

describe('separate people', () => {
  it('finds two people left to right and weights only the chosen one', () => {
    const S = 32, C = 6, l = new Float32Array(S * S * C);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (y * S + x) * C;
      if (x >= 20 && x < 28 && y > 5) l[i + 4] = 5; else if (x >= 3 && x < 9 && y > 10) l[i + 3] = 5; else l[i] = 5;
    }
    const { labels, persons } = findPersons(l, S, C, [[0.1, 0.55, 1, 0.9], [0.3, 0.05, 1, 0.3]]);
    expect(persons.length).toBe(2);
    expect(persons[0].x).toBeLessThan(persons[1].x);
    const w = personWeight(labels, S, [2], S, S);
    expect(w[20 * S + 24]).toBeGreaterThan(0.99);
    expect(w[20 * S + 5]).toBe(0);
  });
});
