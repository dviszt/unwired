import { describe, it, expect } from 'vitest';
import { blazeAnchors, decodeFaces } from '../src/engine/ai';
import { faceCrop } from '../src/paint/face';
import { promptOf, AI_LOOKS } from '../src/engine/gemini';

describe('face detection decode', () => {
  it('has the 896 BlazeFace anchors', () => { expect(blazeAnchors().length).toBe(896 * 2); });
  it('finds one confident box and drops the rest', () => {
    const reg = new Float32Array(896 * 16), cls = new Float32Array(896).fill(-10);
    cls[300] = 5; cls[301] = 4.5; // two overlapping hits of one face
    for (const i of [300, 301]) { reg[i * 16 + 2] = 40; reg[i * 16 + 3] = 40; }
    const f = decodeFaces(reg, cls, 0.5);
    expect(f.length).toBe(1);
    expect(f[0].score).toBeGreaterThan(0.99);
  });
});
describe('face crop', () => {
  it('stays inside the picture', () => {
    const r = faceCrop([10, 10, 200, 200], 300, 260);
    expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(300); expect(r.y + r.h).toBeLessThanOrEqual(260);
  });
});
describe('gemini prompts', () => {
  it('always asks to keep the same person', () => {
    for (const l of AI_LOOKS) expect(promptOf(l)).toMatch(/same person/i);
    expect(promptOf('red hair')).toMatch(/same person/i);
  });
});
