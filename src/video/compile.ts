// Turns a sequence into a motion composition for the shared compositor: every visual clip becomes a layer (keyed by
// the clip's id, so one source can play in two clips at once), transitions become keyframes on both sides of a cut.
import { evalProp } from '../motion/anim';
import { keys, effect, baseLayer } from '../motion/build';
import type { MComp, MLayer, Prop } from '../motion/types';
import { gradeIsOff } from './grade';
import { end, onTrack, seqDuration } from './edit';
import type { VClip, VSeq } from './types';

const shift = (props: Record<string, Prop>, dt: number): Record<string, Prop> => {
  const out: Record<string, Prop> = {};
  for (const [k, p] of Object.entries(props)) out[k] = p.k ? { ...p, k: p.k.map((x) => ({ ...x, t: x.t + dt })) } : p;
  return out;
};
/** Extra time a clip is shown around its slot because of transitions (for media seeking). */
export interface Span { a: number; b: number }

function layerOf(c: VClip): MLayer {
  const kind: MLayer['kind'] = c.kind === 'video' ? 'video' : c.kind === 'image' || c.kind === 'motion' ? 'image' : c.kind === 'text' ? 'text' : c.kind === 'solid' ? 'solid' : c.kind === 'adjust' ? 'adjust' : 'null';
  const l: MLayer = { id: c.id, name: c.name, kind, in: c.start, out: end(c), start: 0, speed: 1, visible: true, locked: false, blend: c.blend ?? 'normal', matte: 'none', props: shift(c.props, c.start), effects: c.effects.map((e) => ({ ...e, p: shift(e.p, c.start) })), fit: c.fit };
  if (c.kind === 'video' || c.kind === 'image' || c.kind === 'motion') l.asset = c.id;
  if (c.cutout) l.cutout = { bg: c.cutout.bg, color: c.cutout.color };
  if (c.text) l.text = c.text;
  if (c.color) l.color = c.color;
  if (c.flipH || c.flipV) {
    const sx = l.props.scaleX?.v ?? 100, sy = l.props.scaleY?.v ?? 100;
    if (c.flipH) l.props.scaleX = { ...(l.props.scaleX ?? { v: 100 }), v: -sx, k: l.props.scaleX?.k?.map((k) => ({ ...k, v: -k.v })) };
    if (c.flipV) l.props.scaleY = { ...(l.props.scaleY ?? { v: 100 }), v: -sy, k: l.props.scaleY?.k?.map((k) => ({ ...k, v: -k.v })) };
  }
  if (c.grade && !gradeIsOff(c.grade)) { const e = effect('grade'); e.x = c.grade; l.effects = [e, ...l.effects]; }
  if (c.caption && c.text) { l.text = { ...c.text, box: c.text.box ?? true, boxColor: c.text.boxColor ?? 'rgba(0,0,0,.55)' }; }
  return l;
}
const at = (l: MLayer, prop: string, t: number, def: number) => evalProp(l.props[prop], t, def);

/** Adds the keyframes of a transition between a (outgoing, below) and b (incoming, above) centred on the cut. */
function transition(comp: MComp, a: MLayer | null, b: MLayer, kind: NonNullable<VClip['trans']>['kind'], d: number, extra: MLayer[]) {
  const tc = b.in, t0 = tc - d / 2, t1 = tc + d / 2, W = comp.width;
  if (!a) { // from nothing: fade or move in
    if (kind === 'dipWhite' || kind === 'flash') { const f = baseLayer('solid', 'fade', comp, tc, d); f.color = '#ffffff'; keys(f, 'opacity', [[tc, 100, 'linear'], [tc + d, 0]]); extra.push(f); }
    else if (kind === 'slideL' || kind === 'push' || kind === 'whip') keys(b, 'x', [[tc, W, 'out'], [tc + d, at(b, 'x', tc + d, 0)]]);
    else if (kind === 'slideR') keys(b, 'x', [[tc, -W, 'out'], [tc + d, at(b, 'x', tc + d, 0)]]);
    else if (kind === 'zoom') { keys(b, 'scale', [[tc, 60, 'out'], [tc + d, at(b, 'scale', tc + d, 100)]]); keys(b, 'opacity', [[tc, 0, 'linear'], [tc + d * 0.5, 100]]); }
    else keys(b, 'opacity', [[tc, 0, 'linear'], [tc + d, at(b, 'opacity', tc + d, 100)]]);
    return;
  }
  const dip = (color: string, blend: MLayer['blend'] = 'normal', quick = false) => {
    a.out = tc; b.in = tc;
    const q0 = quick ? tc - d * 0.25 : t0, q1 = quick ? tc + d * 0.3 : t1;
    const f = baseLayer('solid', 'dip', comp, q0, q1 - q0); f.color = color; f.blend = blend;
    keys(f, 'opacity', quick ? [[q0, 0, 'out'], [tc, 55, 'in'], [q1, 0]] : [[t0, 0, 'linear'], [tc, 100, 'linear'], [t1, 0]]);
    extra.push(f);
  };
  // both sides overlap the cut by half the duration
  a.out = Math.max(a.out, t1); b.in = Math.min(b.in, t0);
  switch (kind) {
    case 'dissolve': keys(b, 'opacity', [[t0, 0, 'linear'], [t1, at(b, 'opacity', t1, 100)]]); break;
    case 'dipBlack': dip('#000000'); break;
    case 'dipWhite': dip('#ffffff'); break;
    case 'flash': dip('#ffffff', 'add', true); break;
    case 'slideL': keys(b, 'x', [[t0, W, 'out'], [t1, at(b, 'x', t1, 0)]]); break;
    case 'slideR': keys(b, 'x', [[t0, -W, 'out'], [t1, at(b, 'x', t1, 0)]]); break;
    case 'push': keys(a, 'x', [[t0, at(a, 'x', t0, 0), 'inOut'], [t1, -W]]); keys(b, 'x', [[t0, W, 'inOut'], [t1, at(b, 'x', t1, 0)]]); break;
    case 'wipeL': keys(b, 'cropR', [[t0, 100, 'inOut'], [t1, 0]]); break;
    case 'wipeR': keys(b, 'cropL', [[t0, 100, 'inOut'], [t1, 0]]); break;
    case 'wipeUp': keys(b, 'cropT', [[t0, 100, 'inOut'], [t1, 0]]); break;
    case 'zoom': keys(a, 'scale', [[t0, at(a, 'scale', t0, 100), 'in'], [tc, 170]]); keys(b, 'scale', [[tc, 60, 'out'], [t1, at(b, 'scale', t1, 100)]]); keys(b, 'opacity', [[t0, 0, 'hold'], [tc, 0, 'linear'], [tc + d * 0.15, 100]]); a.motionBlur = b.motionBlur = true; break;
    case 'whip': keys(a, 'x', [[t0, at(a, 'x', t0, 0), 'in'], [tc, -W]]); keys(b, 'x', [[t0, W, 'hold'], [tc, W, 'out'], [t1, at(b, 'x', t1, 0)]]); a.motionBlur = b.motionBlur = true; break;
    case 'spin': keys(a, 'rotation', [[t0, 0, 'in'], [tc, 90]]); keys(a, 'scale', [[t0, at(a, 'scale', t0, 100), 'in'], [tc, 140]]); keys(b, 'opacity', [[t0, 0, 'hold'], [tc, 100, 'hold']]); keys(b, 'rotation', [[tc, -90, 'out'], [t1, 0]]); keys(b, 'scale', [[tc, 140, 'out'], [t1, at(b, 'scale', t1, 100)]]); a.motionBlur = b.motionBlur = true; break;
    case 'blur': {
      const e1 = effect('blur'); e1.p.amount = { v: 0, k: [{ t: t0, v: 0, e: 'in' }, { t: tc, v: 60, e: 'linear' }] }; a.effects.push(e1);
      const e2 = effect('blur'); e2.p.amount = { v: 0, k: [{ t: tc, v: 60, e: 'out' }, { t: t1, v: 0, e: 'linear' }] }; b.effects.push(e2);
      keys(b, 'opacity', [[t0, 0, 'hold'], [tc - d * 0.1, 0, 'linear'], [tc + d * 0.1, 100]]); break;
    }
    case 'glitch': { const e = effect('chroma', { amount: 0 }); e.p.amount = { v: 0, k: [{ t: t0, v: 0, e: 'linear' }, { t: tc, v: 45, e: 'linear' }, { t: t1, v: 0, e: 'linear' }] }; b.effects.push(e); keys(b, 'opacity', [[t0, 0, 'hold'], [tc - 0.04, 0, 'hold'], [tc, 100, 'hold']]); keys(b, 'scaleX', [[tc, 118, 'out'], [t1, 100]]); break; }
  }
}

/** The composition to draw for a sequence, plus for each clip the time range it is visible (with transitions). */
export function compile(seq: VSeq): { comp: MComp; spans: Map<string, Span> } {
  const comp: MComp = { width: seq.width, height: seq.height, fps: seq.fps, duration: seqDuration(seq), background: seq.background, layers: [], markers: [], music: null };
  const spans = new Map<string, Span>();
  const solo = seq.tracks.some((t) => t.solo && t.kind === 'video');
  for (const tr of seq.tracks) {
    if (tr.kind !== 'video' || tr.hidden || (solo && !tr.solo)) continue;
    const clips = onTrack(seq, tr.id).filter((c) => c.kind !== 'audio');
    const layers = clips.map(layerOf), extra: MLayer[] = [];
    clips.forEach((c, i) => {
      if (!c.trans || c.trans.dur <= 0.02) return;
      const prev = i > 0 && Math.abs(end(clips[i - 1]) - c.start) < 0.03 ? layers[i - 1] : null;
      const d = Math.min(c.trans.dur, c.dur, prev ? clips[i - 1].dur : Infinity);
      transition(comp, prev, layers[i], c.trans.kind, d, extra);
    });
    clips.forEach((c, i) => spans.set(c.id, { a: layers[i].in, b: layers[i].out }));
    // later clips above earlier ones (they overlap during transitions); dips above both
    comp.layers.push(...extra, ...[...layers].reverse());
  }
  return { comp, spans };
}
