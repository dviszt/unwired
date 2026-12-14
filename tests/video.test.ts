import { describe, it, expect } from 'vitest';
import { newSeq, mediaClip, placeClip, splitClip, trimEnd, trimStart, removeClip, setSpeed, mediaTime, moveClip, roll, slip, freezeFrame, detachAudio, end, seqDuration, closeGapAt, snap, played } from '../src/video/edit';
import { compile } from '../src/video/compile';
import { parseSrt, toSrt } from '../src/video/export';
import { parseCube, applyGrade, curveTable, LUTS } from '../src/video/grade';
import { GRADE0 } from '../src/video/types';

const A = { id: 'a1', kind: 'video', name: 'clip.mp4', duration: 10 };
const B = { id: 'a2', kind: 'video', name: 'b.mp4', duration: 8 };
function two() {
  let s = newSeq(1920, 1080);
  const a = mediaClip(A, 'V1', 0); a.id = 'x'; const b = mediaClip(B, 'V1', 10); b.id = 'y';
  s = placeClip(s, a); s = placeClip(s, b); return s;
}
describe('video edits', () => {
  it('places clips one after another', () => { const s = two(); expect(seqDuration(s)).toBe(18); });
  it('splits a clip keeping media continuity', () => {
    const s = splitClip(two(), 'x', 4, 'z');
    const l = s.clips.find((c) => c.id === 'x')!, r = s.clips.find((c) => c.id === 'z')!;
    expect(l.dur).toBeCloseTo(4); expect(r.start).toBeCloseTo(4); expect(r.src).toBeCloseTo(4); expect(mediaTime(r, 5)).toBeCloseTo(5);
  });
  it('ripple delete closes the gap', () => { const s = removeClip(two(), 'x', true); expect(s.clips[0].start).toBeCloseTo(0); });
  it('trim end cannot pass the next clip, ripple trim moves it', () => {
    const s = trimEnd(two(), 'x', 12); expect(end(s.clips.find((c) => c.id === 'x')!)).toBeCloseTo(10);
    const s2 = trimEnd(two(), 'x', 6, true); expect(s2.clips.find((c) => c.id === 'y')!.start).toBeCloseTo(6);
  });
  it('trim start moves the source in point', () => { const s = trimStart(two(), 'x', 2); const c = s.clips.find((c) => c.id === 'x')!; expect(c.start).toBeCloseTo(2); expect(c.src).toBeCloseTo(2); });
  it('speed 2× halves the clip and ripples', () => { const s = setSpeed(two(), 'x', 2); expect(s.clips.find((c) => c.id === 'x')!.dur).toBeCloseTo(5); expect(s.clips.find((c) => c.id === 'y')!.start).toBeCloseTo(5); });
  it('speed ramps integrate', () => { const c = { ...mediaClip(A, 'V1', 0), dur: 4, ramp: [[0, 1], [4, 3]] as [number, number][] }; expect(played(c, 4)).toBeCloseTo(8); });
  it('reverse plays the media backwards', () => { const c = { ...mediaClip(A, 'V1', 0), reverse: true }; expect(mediaTime(c, 0)).toBeCloseTo(10, 1); expect(mediaTime(c, 9)).toBeCloseTo(1, 1); });
  it('overwrite move trims what is under it', () => { const s = moveClip(two(), 'y', 5, 'V1'); const x = s.clips.find((c) => c.id === 'x')!; expect(end(x)).toBeCloseTo(5); });
  it('insert move pushes later clips', () => { let s = two(); const c = mediaClip(B, 'V1', 30); c.id = 'n'; s = placeClip(s, c); s = moveClip(s, 'n', 0, 'V1', 'insert'); expect(s.clips.find((c) => c.id === 'x')!.start).toBeCloseTo(8); });
  it('roll moves the cut', () => { const s = trimEnd(two(), 'x', 8, true); const s2 = roll(s, 'x', 8.5); expect(end(s2.clips.find((c) => c.id === 'x')!)).toBeCloseTo(8.5); expect(s2.clips.find((c) => c.id === 'y')!.start).toBeCloseTo(8.5); });
  it('slip keeps the slot', () => { const s = slip(trimEnd(two(), 'x', 5, true), 'x', 2); const c = s.clips.find((c) => c.id === 'x')!; expect(c.start).toBe(0); expect(c.src).toBeCloseTo(2); });
  it('freeze frame inserts a held frame', () => { const s = freezeFrame(two(), 'x', 3, 2); expect(s.clips.filter((c) => c.speed === 0).length).toBe(1); expect(seqDuration(s)).toBeCloseTo(20); });
  it('detach audio makes a linked sound clip', () => { const s = detachAudio(two(), 'x'); expect(s.clips.some((c) => c.kind === 'audio' && c.start === 0)).toBe(true); expect(s.clips.find((c) => c.id === 'x')!.muted).toBe(true); });
  it('closes a gap', () => { const s = closeGapAt(trimEnd(two(), 'x', 6), 'V1', 7); expect(s.clips.find((c) => c.id === 'y')!.start).toBeCloseTo(6); });
  it('snaps to clip edges', () => { expect(snap(9.93, [0, 10], 0.1).t).toBe(10); });
});
describe('compile', () => {
  it('dissolve overlaps both clips around the cut', () => {
    const s = two(); s.clips.find((c) => c.id === 'y')!.trans = { kind: 'dissolve', dur: 1 };
    const { comp, spans } = compile(s);
    expect(spans.get('x')!.b).toBeCloseTo(10.5); expect(spans.get('y')!.a).toBeCloseTo(9.5);
    const y = comp.layers.find((l) => l.id === 'y')!; expect(y.props.opacity.k!.length).toBe(2);
    expect(comp.layers.findIndex((l) => l.id === 'y')).toBeLessThan(comp.layers.findIndex((l) => l.id === 'x'));
  });
});
describe('subtitles and colour', () => {
  it('reads and writes SRT', () => {
    const cues = parseSrt('1\n00:00:01,000 --> 00:00:02,500\nSzia!\n\n2\n00:00:03,000 --> 00:00:04,000\n<i>Második</i>\n');
    expect(cues).toEqual([[1, 2.5, 'Szia!'], [3, 4, 'Második']]);
    let s = newSeq(1080, 1920); s.clips.push({ ...mediaClip(A, 'V1', 0), kind: 'text', caption: true, start: 1, dur: 1.5, text: { text: 'Szia!' } as any });
    expect(toSrt(s)).toContain('00:00:01,000 --> 00:00:02,500');
  });
  it('parses a .cube and applies it', () => {
    const cube = 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n';
    const l = parseCube(cube); expect(l.size).toBe(2);
    const inv = 'LUT_3D_SIZE 2\n1 1 1\n0 1 1\n1 0 1\n0 0 1\n1 1 0\n0 1 0\n1 0 0\n0 0 0\n';
    LUTS.set('inv', parseCube(inv));
    const img = { width: 1, height: 1, data: new Uint8ClampedArray([200, 50, 10, 255]) } as ImageData;
    applyGrade(img, { ...GRADE0, lut: 'inv', lutAmt: 100 } as any); expect(img.data[0]).toBeCloseTo(55, -1); expect(img.data[2]).toBeCloseTo(245, -1);
  });
  it('exposure brightens', () => { const img = { width: 1, height: 1, data: new Uint8ClampedArray([100, 100, 100, 255]) } as ImageData; applyGrade(img, { ...GRADE0, exposure: 20 } as any); expect(img.data[0]).toBeGreaterThan(120); });
  it('tone curve passes through its points', () => { const t = curveTable([[0, 0], [128, 180], [255, 255]])!; expect(t[128]).toBe(180); });
});

import { stretch } from '../src/video/audio';
import { bestLag } from '../src/video/multicam';
const fakeBuf = (data: Float32Array[], sr: number) => ({ sampleRate: sr, length: data[0].length, numberOfChannels: data.length, duration: data[0].length / sr, getChannelData: (i: number) => data[i] }) as unknown as AudioBuffer;
const fakeCtx = { createBuffer: (ch: number, len: number, sr: number) => fakeBuf([...Array(ch)].map(() => new Float32Array(len)), sr) } as unknown as BaseAudioContext;
describe('audio', () => {
  it('time stretch keeps the pitch', () => {
    const sr = 8000, x = new Float32Array(sr * 2).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / sr));
    const y = stretch(fakeCtx, fakeBuf([x], sr), 0, 2, 2).getChannelData(0).subarray(1000, 7000);
    let z = 0; for (let i = 1; i < y.length; i++) if (y[i - 1] < 0 && y[i] >= 0) z++;
    expect(z / (y.length / sr)).toBeGreaterThan(400); expect(z / (y.length / sr)).toBeLessThan(480);
  });
  it('finds the offset between two recordings', () => {
    const a = new Float32Array(3000).map((_, i) => (Math.sin(i * 0.37) + Math.sin(i * 0.071) > 1.2 ? 1 : 0));
    const b = new Float32Array(3000).map((_, i) => a[i + 250] ?? 0); // b starts 2.5 s later
    expect(bestLag(a, b, 10).lag).toBeCloseTo(-2.5, 1);
  });
});
