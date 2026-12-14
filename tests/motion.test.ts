import { describe, it, expect } from 'vitest';
import { evalProp, easeOf, bezier, setPropAt, toggleAnim } from '../src/motion/anim';
import { applyPreset, baseLayer, newComp, textLayer, transition, sanitizeComp } from '../src/motion/build';
import { TEMPLATES } from '../src/motion/templates';
import type { Asset } from '../src/doc/model';

describe('keyframes', () => {
  it('interpolates with easing and holds outside the keys', () => {
    const p = { v: 0, k: [{ t: 1, v: 0, e: 'linear' as const }, { t: 2, v: 100, e: 'linear' as const }] };
    expect(evalProp(p, 0)).toBe(0); expect(evalProp(p, 1.5)).toBeCloseTo(50); expect(evalProp(p, 3)).toBe(100);
    const h = { v: 0, k: [{ t: 0, v: 10, e: 'hold' as const }, { t: 1, v: 20, e: 'linear' as const }] };
    expect(evalProp(h, 0.99)).toBe(10);
  });
  it('bezier easing matches its ends and is monotone for easy ease', () => {
    expect(bezier(0.65, 0, 0.35, 1, 0)).toBeCloseTo(0); expect(bezier(0.65, 0, 0.35, 1, 1)).toBeCloseTo(1);
    let last = -1; for (let u = 0; u <= 1; u += 0.05) { const v = easeOf('inOut', u); expect(v).toBeGreaterThanOrEqual(last - 1e-9); last = v; }
    expect(easeOf('back', 0.9)).toBeGreaterThan(1);
  });
  it('loops cycle and ping-pong', () => {
    const k = [{ t: 0, v: 0, e: 'linear' as const }, { t: 1, v: 10, e: 'linear' as const }];
    expect(evalProp({ v: 0, k, loop: 'cycle' }, 1.25)).toBeCloseTo(2.5);
    expect(evalProp({ v: 0, k, loop: 'pingpong' }, 1.25)).toBeCloseTo(7.5);
  });
  it('wiggle stays within its amplitude and moves', () => {
    const p = { v: 0, wiggle: { f: 3, a: 10 } }; const vs = [0, 0.3, 0.7, 1.1, 2.4].map((t) => evalProp(p, t, 0, 5));
    expect(Math.max(...vs.map(Math.abs))).toBeLessThanOrEqual(10.01); expect(new Set(vs.map((v) => v.toFixed(3))).size).toBeGreaterThan(2);
  });
  it('setting a value on an animated property adds a key; toggling keeps the value', () => {
    const p = toggleAnim({ v: 5 }, 1); expect(p.k!.length).toBe(1);
    const q = setPropAt(p, 2, 50); expect(q.k!.length).toBe(2); expect(evalProp(q, 2)).toBe(50);
    expect(toggleAnim(q, 2).k).toBeUndefined();
  });
});

describe('presets and templates', () => {
  it('a fade-in starts transparent and ends opaque', () => {
    const c = newComp(1080, 1920, 5), l = baseLayer('solid', 's', c, 1, 3); applyPreset(c, l, 'fade', 'in', 0.5);
    expect(evalProp(l.props.opacity, 1, 100)).toBe(0); expect(evalProp(l.props.opacity, 1.6, 100)).toBe(100);
  });
  it('a flash transition adds a white flash layer', () => {
    const c = newComp(1080, 1920, 4), a = baseLayer('solid', 'a', c, 0, 2), b = baseLayer('solid', 'b', c, 2, 2); c.layers = [b, a];
    transition(c, a, b, 'flash', 0.2); expect(c.layers.some((l) => l.name === 'Villanás')).toBe(true);
  });
  it('titles shrink to fit the frame', () => {
    const c = newComp(1080, 1920, 4), t = textLayer(c, 'A VERY VERY LONG TITLE LINE', { font: 'Unbounded, sans-serif' }, 200);
    expect(t.props.size.v).toBeLessThan(60);
  });
  it('every template builds a sane comp from photos', () => {
    const assets: Asset[] = [0, 1, 2, 3, 4].map((i) => ({ id: 'a' + i, kind: 'photo', path: '', name: String(i), mime: 'image/jpeg', hash: '', size: 1, width: 800, height: 600 }));
    for (const tp of TEMPLATES) {
      const c = tp.build(assets.slice(0, Math.max(tp.min, 4)), 'Title');
      expect(c.duration).toBeGreaterThan(1);
      expect(c.layers.length).toBeGreaterThan(2);
      expect(c.music).toBeTruthy();
      expect(sanitizeComp(JSON.parse(JSON.stringify(c))).layers.length).toBe(c.layers.length);
    }
  });
});
