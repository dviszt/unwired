import { describe, it, expect } from 'vitest';
import { newMask, packMasks, sanitizeMasks, TEX_W, MAX_MASKS, LOCAL_KEYS } from '../src/doc/masks';

describe('masks', () => {
  it('packs visible masks with their local values and shapes', () => {
    const a = newMask('radial', 3000, 2000); a.params.exposure = 1.5; a.invert = true;
    const h = newMask('linear', 3000, 2000); h.hidden = true;
    const c = newMask('brush', 3000, 2000);
    const { data, count } = packMasks([a, h, c], () => 7);
    expect(count).toBe(2);
    expect(data.length).toBe(TEX_W * MAX_MASKS * 4);
    expect(Array.from(data.slice(0, 4))).toEqual([1, 1, 1, 0]);            // one part, inverted, full amount
    expect(data[4 + LOCAL_KEYS.indexOf('exposure')]).toBeCloseTo(1.5);
    expect(data[(5) * 4]).toBe(2);                                         // radial
    const row2 = TEX_W * 4;
    expect(data[row2 + 5 * 4]).toBe(3); expect(data[row2 + 5 * 4 + 2]).toBe(7); // brush on layer 7
  });
  it('drops malformed masks and parts from a file', () => {
    const ok = newMask('luma', 100, 100);
    const bad = { id: 'x', components: [{ id: 'y', op: 'add', shape: { kind: 'radial', cx: 'nope' } }] };
    const r = sanitizeMasks([ok, bad, null, { components: [{ shape: { kind: 'brush', dabs: [1, 2, 3] } }] }]);
    expect(r.length).toBe(1);
    expect(r[0].components[0].shape.kind).toBe('luma');
    expect(sanitizeMasks('junk')).toEqual([]);
  });
});
