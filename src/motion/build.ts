// Building blocks for motion comps: new layers, animation presets (in / out / loop like After Effects' presets and
// CapCut's animations), transitions between clips, and project creation / saving.
import { SCHEMA_VERSION, uid, type Asset, type Project } from '../doc/model';
import * as storage from '../io/storage';
import { evalProp } from './anim';
import type { Ease, Effect, EffectKind, Key, MComp, MLayer, Prop, ShapeKind, TextAnim } from './types';

export const mid = (p: string) => p + Math.random().toString(36).slice(2, 9);
const P = (v: number): Prop => ({ v });
export function baseLayer(kind: MLayer['kind'], name: string, comp: MComp, at = 0, dur?: number): MLayer {
  return { id: mid('m'), name, kind, in: at, out: Math.min(comp.duration, at + (dur ?? comp.duration - at)), start: 0, speed: 1, visible: true, locked: false, blend: 'normal', matte: 'none', props: {}, effects: [] };
}
export function textLayer(comp: MComp, text: string, o: Partial<NonNullable<MLayer['text']>> = {}, size = 120): MLayer {
  const l = baseLayer('text', text.split('\n')[0].slice(0, 30) || 'Szöveg', comp);
  l.text = { text, font: 'Inter, sans-serif', weight: 800, italic: false, color: '#ffffff', align: 'center', lineHeight: 1.1, anim: 'none', animBy: 'char', animSpread: 0.035, animDur: 0.45, ...o };
  // keep titles inside the frame: shrink the size when the longest line would not fit
  const longest = Math.max(1, ...text.split('\n').map((x) => x.length)), wide = /Unbounded|Impact|Black/.test(l.text.font) ? 0.78 : 0.62;
  l.props.size = P(Math.max(24, Math.min(size, (comp.width * 0.86) / (longest * wide))));
  return l;
}
export function shapeLayer(comp: MComp, kind: ShapeKind, fill: string | null = '#d6ff3f', stroke: string | null = null, w = 400, h = 400): MLayer {
  const l = baseLayer('shape', ({ rect: 'Téglalap', ellipse: 'Ellipszis', star: 'Csillag', polygon: 'Sokszög', line: 'Vonal' } as const)[kind], comp);
  l.shape = { kind, fill, stroke }; l.props.w = P(w); l.props.h = P(kind === 'line' ? 1 : h); if (stroke || kind === 'line') l.props.strokeW = P(kind === 'line' ? 12 : 8);
  if (kind === 'line') l.shape.stroke = stroke ?? fill ?? '#fff';
  return l;
}
export function mediaLayer(comp: MComp, a: Asset, at = 0, dur?: number): MLayer {
  const l = baseLayer(a.kind === 'video' ? 'video' : a.kind === 'audio' ? 'audio' : 'image', a.name.replace(/\.[^.]+$/, '').slice(0, 30), comp, at, dur);
  l.asset = a.id; l.fit = 'cover';
  return l;
}
export function effect(kind: EffectKind, p: Record<string, number> = {}, color?: string): Effect {
  return { id: mid('fx'), kind, on: true, p: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, P(v)])), color };
}

// ---- keyframe helpers ----
export function keys(l: MLayer, prop: string, list: [number, number, Ease?][]) {
  const k: Key[] = list.map(([t, v, e]) => ({ t, v, e: e ?? 'inOut' })).sort((a, b) => a.t - b.t);
  const prev = l.props[prop];
  l.props[prop] = { ...(prev ?? { v: k[0].v }), k: [...(prev?.k ?? []).filter((x) => !k.some((y) => Math.abs(y.t - x.t) < 1e-3)), ...k].sort((a, b) => a.t - b.t) };
}
const cur = (l: MLayer, prop: string, def: number) => evalProp(l.props[prop], l.in, def);

export type AnimPreset = 'fade' | 'slideUp' | 'slideDown' | 'slideLeft' | 'slideRight' | 'zoomIn' | 'zoomOut' | 'pop' | 'spin' | 'blurIn' | 'drop' | 'flip' | 'kenBurns' | 'wiggle' | 'float' | 'pulse' | 'rotateLoop' | 'shake';
export const IN_PRESETS: AnimPreset[] = ['fade', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'zoomIn', 'zoomOut', 'pop', 'spin', 'blurIn', 'drop', 'flip'];
export const LOOP_PRESETS: AnimPreset[] = ['kenBurns', 'wiggle', 'float', 'pulse', 'rotateLoop', 'shake'];
/** Adds an "in" (at the layer start) or "out" (at its end) animation, or a loop over the whole layer. */
export function applyPreset(comp: MComp, l: MLayer, p: AnimPreset, where: 'in' | 'out' | 'loop', d = 0.6) {
  const a = where === 'out' ? l.out - d : l.in, b = where === 'out' ? l.out : l.in + d;
  const from = (prop: string, off: number, def: number, ease: Ease = 'out') => { const v = cur(l, prop, def); if (where === 'out') keys(l, prop, [[a, v, 'in'], [b, v + off]]); else keys(l, prop, [[a, v + off, ease], [b, v]]); };
  const W = comp.width, H = comp.height;
  switch (p) {
    case 'fade': from('opacity', -cur(l, 'opacity', 100), 100, 'linear'); break;
    case 'slideUp': from('y', H * 0.25, 0); from('opacity', -100, 100, 'linear'); break;
    case 'slideDown': from('y', -H * 0.25, 0); from('opacity', -100, 100, 'linear'); break;
    case 'slideLeft': from('x', W * 0.6, 0); break;
    case 'slideRight': from('x', -W * 0.6, 0); break;
    case 'zoomIn': from('scale', -cur(l, 'scale', 100) * 0.6, 100); from('opacity', -100, 100, 'linear'); break;
    case 'zoomOut': from('scale', cur(l, 'scale', 100) * 0.5, 100); from('opacity', -100, 100, 'linear'); break;
    case 'pop': { const s = cur(l, 'scale', 100); if (where === 'out') keys(l, 'scale', [[a, s, 'in'], [a + d * 0.35, s * 1.12, 'in'], [b, 0]]); else keys(l, 'scale', [[a, 0, 'back'], [b, s]]); break; }
    case 'spin': from('rotation', -180, 0); from('scale', -cur(l, 'scale', 100), 100); break;
    case 'blurIn': { l.effects = l.effects.filter((e) => e.kind !== 'blur'); const e = effect('blur', { amount: 0 }); e.p.amount = where === 'out' ? { v: 0, k: [{ t: a, v: 0, e: 'in' }, { t: b, v: 40, e: 'linear' }] } : { v: 0, k: [{ t: a, v: 40, e: 'out' }, { t: b, v: 0, e: 'linear' }] }; l.effects.push(e); from('opacity', -100, 100, 'linear'); break; }
    case 'drop': from('y', -H * 0.6, 0, 'bounce'); break;
    case 'flip': from('scaleX', -100, 100, 'back'); break;
    case 'kenBurns': { const s = cur(l, 'scale', 100), x = cur(l, 'x', 0); keys(l, 'scale', [[l.in, s, 'linear'], [l.out, s * 1.18]]); keys(l, 'x', [[l.in, x, 'linear'], [l.out, x - W * 0.04]]); break; }
    case 'wiggle': l.props.x = { ...(l.props.x ?? P(0)), wiggle: { f: 2.5, a: W * 0.015 } }; l.props.y = { ...(l.props.y ?? P(0)), wiggle: { f: 2.5, a: W * 0.015 } }; break;
    case 'shake': l.props.x = { ...(l.props.x ?? P(0)), wiggle: { f: 14, a: W * 0.012 } }; l.props.rotation = { ...(l.props.rotation ?? P(0)), wiggle: { f: 10, a: 1.5 } }; break;
    case 'float': { const y = cur(l, 'y', 0); l.props.y = { v: y, k: [{ t: l.in, v: y, e: 'inOut' }, { t: l.in + 1.2, v: y - H * 0.02, e: 'inOut' }], loop: 'pingpong' }; break; }
    case 'pulse': { const s = cur(l, 'scale', 100); l.props.scale = { v: s, k: [{ t: l.in, v: s, e: 'inOut' }, { t: l.in + 0.5, v: s * 1.06, e: 'inOut' }], loop: 'pingpong' }; break; }
    case 'rotateLoop': { const r = cur(l, 'rotation', 0); l.props.rotation = { v: r, k: [{ t: l.in, v: r, e: 'linear' }, { t: l.in + 4, v: r + 360, e: 'linear' }], loop: 'cycle' }; break; }
  }
}

export type Transition = 'cut' | 'crossfade' | 'zoom' | 'whip' | 'flash' | 'glitch' | 'slide' | 'spin' | 'blur';
export const TRANSITIONS: Transition[] = ['cut', 'crossfade', 'zoom', 'whip', 'slide', 'flash', 'glitch', 'spin', 'blur'];
/** Animates the boundary between clip `a` (ending) and clip `b` (starting, above it) over `d` seconds. */
export function transition(comp: MComp, a: MLayer, b: MLayer, kind: Transition, d = 0.4) {
  const t = b.in, W = comp.width;
  switch (kind) {
    case 'crossfade': keys(b, 'opacity', [[t, 0, 'linear'], [t + d, 100]]); a.out = Math.max(a.out, t + d); break;
    case 'zoom': keys(a, 'scale', [[t - d, cur(a, 'scale', 100), 'in'], [t, 160]]); keys(b, 'scale', [[t, 60, 'out'], [t + d, cur(b, 'scale', 100)]]); keys(b, 'opacity', [[t, 0, 'linear'], [t + d * 0.4, 100]]); b.motionBlur = a.motionBlur = true; break;
    case 'whip': keys(a, 'x', [[t - d / 2, 0, 'in'], [t, -W]]); keys(b, 'x', [[t, W, 'out'], [t + d / 2, 0]]); a.motionBlur = b.motionBlur = true; break;
    case 'slide': keys(b, 'x', [[t, W, 'out'], [t + d, 0]]); a.out = Math.max(a.out, t + d); break;
    case 'spin': keys(a, 'rotation', [[t - d / 2, 0, 'in'], [t, 90]]); keys(a, 'scale', [[t - d / 2, cur(a, 'scale', 100), 'in'], [t, 140]]); keys(b, 'rotation', [[t, -90, 'out'], [t + d / 2, 0]]); keys(b, 'scale', [[t, 140, 'out'], [t + d / 2, cur(b, 'scale', 100)]]); a.motionBlur = b.motionBlur = true; break;
    case 'blur': { const e1 = effect('blur'); e1.p.amount = { v: 0, k: [{ t: t - d / 2, v: 0, e: 'in' }, { t, v: 50, e: 'linear' }] }; a.effects.push(e1); const e2 = effect('blur'); e2.p.amount = { v: 0, k: [{ t, v: 50, e: 'out' }, { t: t + d / 2, v: 0, e: 'linear' }] }; b.effects.push(e2); break; }
    case 'flash': {
      const f = baseLayer('solid', 'Villanás', comp, Math.max(0, t - d / 2), d); f.color = '#ffffff'; f.blend = 'add';
      keys(f, 'opacity', [[f.in, 0, 'out'], [t, 100, 'in'], [f.out, 0]]);
      comp.layers.splice(comp.layers.indexOf(b), 0, f); break;
    }
    case 'glitch': { const e = effect('chroma', { amount: 0 }); e.p.amount = { v: 0, k: [{ t, v: 40, e: 'out' }, { t: t + d, v: 0, e: 'linear' }] }; b.effects.push(e); b.props.x = { ...(b.props.x ?? P(0)), wiggle: { f: 20, a: 0 } }; keys(b, 'scaleX', [[t, 115, 'out'], [t + d * 0.6, 100]]); break; }
  }
}

// ---- project ----
export function newComp(width: number, height: number, duration: number, fps = 30): MComp {
  return { width, height, fps, duration, background: '#000000', layers: [], markers: [], music: null };
}
export function newMotionProject(name: string, comp: MComp): Project {
  const now = Date.now();
  return { schemaVersion: SCHEMA_VERSION, id: uid('p'), name, created: now, modified: now, workspace: 'animate',
    compositions: [{ id: uid('c'), width: comp.width, height: comp.height, fps: comp.fps, duration: Math.round(comp.duration * comp.fps), colorSpace: 'srgb', layers: [] }],
    assets: [], settings: { motion: comp } };
}
/** Stores a media file in the project and returns its asset. */
export async function storeMedia(projectId: string, f: File): Promise<Asset> {
  const kind: Asset['kind'] = f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'photo';
  const ext = (f.name.split('.').pop() ?? 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin';
  const a: Asset = { id: uid('a'), kind, path: '', name: f.name.slice(0, 80), mime: f.type, hash: await storage.sha256(f), size: f.size };
  a.path = `assets/${a.id}.${ext}`;
  if (kind === 'photo') { try { const b = await createImageBitmap(f); a.width = b.width; a.height = b.height; b.close(); } catch { /* ignore */ } }
  if (kind === 'video' || kind === 'audio') {
    const u = URL.createObjectURL(f);
    await new Promise<void>((res) => { const v = document.createElement(kind === 'video' ? 'video' : 'audio') as HTMLVideoElement; v.preload = 'metadata'; v.onloadedmetadata = () => { (a as any).duration = v.duration; if (kind === 'video') { a.width = v.videoWidth; a.height = v.videoHeight; } res(); }; v.onerror = () => res(); v.src = u; });
    URL.revokeObjectURL(u);
  }
  await storage.writeAsset(projectId, a.path, f);
  return a;
}
export const durOf = (a: Asset): number => Number((a as any).duration) || 5;

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
/** Keeps a comp from a project file within sane limits. */
export function sanitizeComp(v: any): MComp {
  const c = newComp(Math.round(num(v?.width, 16, 4096, 1080)), Math.round(num(v?.height, 16, 4096, 1920)), num(v?.duration, 0.1, 600, 10), Math.round(num(v?.fps, 1, 120, 30)));
  c.background = typeof v?.background === 'string' && /^#[0-9a-f]{6}$/i.test(v.background) ? v.background : '#000000';
  c.layers = (Array.isArray(v?.layers) ? v.layers : []).filter((l: any) => l && typeof l.id === 'string' && ['image', 'video', 'text', 'shape', 'solid', 'null', 'audio'].includes(l.kind)).slice(0, 200).map((l: any) => ({ ...l, effects: Array.isArray(l.effects) ? l.effects : [], props: l.props && typeof l.props === 'object' ? l.props : {} }));
  c.markers = Array.isArray(v?.markers) ? v.markers.slice(0, 200) : [];
  c.music = v?.music && typeof v.music.bpm === 'number' ? { kind: 'beat', bpm: num(v.music.bpm, 50, 200, 110), style: String(v.music.style), volume: num(v.music.volume, 0, 100, 70) } : null;
  return c;
}
export type { TextAnim };
