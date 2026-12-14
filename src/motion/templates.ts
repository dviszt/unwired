// Ready-made templates (CapCut-style): pick photos / videos, the template cuts them to the beat of a generated
// soundtrack with transitions, motion and titles. The result is an ordinary comp that stays fully editable.
import type { Asset } from '../doc/model';
import { applyPreset, baseLayer, durOf, effect, keys, mediaLayer, newComp, shapeLayer, textLayer, transition, type Transition } from './build';
import type { MusicStyle } from './music';
import type { MComp, MLayer } from './types';

export interface Template {
  id: string; name: { hu: string; en: string }; desc: { hu: string; en: string };
  w: number; h: number; min: number; max: number; bpm: number; music: MusicStyle; accent: string;
  build: (media: Asset[], title: string) => MComp;
}
const beat = (bpm: number) => 60 / bpm;

/** Clips laid one after another (top = later), each `len` seconds (videos keep at most their own length). */
function sequence(comp: MComp, media: Asset[], len: number | ((i: number) => number), overlap = 0) {
  const clips: MLayer[] = [];
  let t = 0;
  media.forEach((a, i) => {
    const L = typeof len === 'function' ? len(i) : len, d = a.kind === 'video' ? Math.min(L, durOf(a)) : L;
    const l = mediaLayer(comp, a, t, d + (i < media.length - 1 ? overlap : 0));
    l.name = `${i + 1}. ${l.name}`;
    clips.push(l); t += d;
  });
  comp.duration = Math.max(0.5, t);
  for (const c of clips) c.out = Math.min(c.out, comp.duration);
  comp.layers = [...clips].reverse();
  return clips;
}
const linkAll = (comp: MComp, clips: MLayer[], kind: Transition | ((i: number) => Transition), d: number) => { for (let i = 1; i < clips.length; i++) transition(comp, clips[i - 1], clips[i], typeof kind === 'function' ? kind(i) : kind, d); };
const top = (comp: MComp, ...ls: MLayer[]) => { comp.layers.unshift(...ls.reverse()); };

export const TEMPLATES: Template[] = [
  {
    id: 'beatflash', name: { hu: 'Ütemes villanás', en: 'Beat flash' }, desc: { hu: 'Ütemre vágva, zoom-ütés és fehér villanás', en: 'Cut to the beat with zoom punches and white flashes' },
    w: 1080, h: 1920, min: 3, max: 20, bpm: 124, music: 'house', accent: '#d6ff3f',
    build: (m, title) => {
      const c = newComp(1080, 1920, 10); const b = beat(124);
      const clips = sequence(c, m, (i) => (i === 0 ? b * 4 : b * 2));
      clips.forEach((l) => keys(l, 'scale', [[l.in, 118, 'out'], [l.in + b * 0.9, 100]]));
      linkAll(c, clips, 'flash', 0.18);
      if (title) { const t = textLayer(c, title.toUpperCase(), { anim: 'scaleChars', animSpread: 0.04, weight: 900, font: 'Unbounded, sans-serif' }, 130); t.in = 0.1; t.out = b * 4; t.effects.push(effect('shadow', { dy: 10, blur: 30 })); top(c, t); }
      c.music = { kind: 'beat', bpm: 124, style: 'house', volume: 80 };
      return c;
    }
  },
  {
    id: 'memories', name: { hu: 'Lágy emlékek', en: 'Soft memories' }, desc: { hu: 'Lassú Ken Burns mozgás, áttűnés, elegáns cím', en: 'Slow Ken Burns moves, dissolves, elegant title' },
    w: 1080, h: 1350, min: 2, max: 20, bpm: 80, music: 'chill', accent: '#f5d0b0',
    build: (m, title) => {
      const c = newComp(1080, 1350, 10);
      const clips = sequence(c, m, 3.2, 0.8);
      clips.forEach((l, i) => { keys(l, 'scale', [[l.in, i % 2 ? 112 : 100, 'linear'], [l.out, i % 2 ? 100 : 112]]); keys(l, 'x', [[l.in, i % 2 ? -30 : 30, 'linear'], [l.out, i % 2 ? 30 : -30]]); });
      for (let i = 1; i < clips.length; i++) { clips[i].in -= 0.8; keys(clips[i], 'opacity', [[clips[i].in, 0, 'linear'], [clips[i].in + 0.8, 100]]); }
      const v = shapeLayer(c, 'rect', null, null); v.kind = 'solid'; v.color = '#000000'; v.props.opacity = { v: 25 }; v.blend = 'multiply'; v.name = 'Tónus';
      top(c, v);
      if (title) { const t = textLayer(c, title, { font: 'Georgia, serif', weight: 400, italic: true, anim: 'blurChars', animSpread: 0.05, animDur: 0.9, animOut: true }, 96); t.in = 0.3; t.out = Math.min(c.duration, 3.5); t.props.y = { v: 420 }; top(c, t); }
      c.music = { kind: 'beat', bpm: 80, style: 'chill', volume: 70 };
      return c;
    }
  },
  {
    id: 'glitch', name: { hu: 'Glitch', en: 'Glitch' }, desc: { hu: 'RGB szétcsúszás, rázkódás, gyors vágások', en: 'RGB split, shakes, fast cuts' },
    w: 1080, h: 1920, min: 3, max: 24, bpm: 140, music: 'trap', accent: '#ff3d71',
    build: (m, title) => {
      const c = newComp(1080, 1920, 10); const b = beat(140);
      const clips = sequence(c, m, b * 2);
      linkAll(c, clips, 'glitch', b);
      clips.forEach((l, i) => { if (i % 3 === 2) l.effects.push(effect('mono')); applyPreset(c, l, 'shake', 'loop'); l.props.x!.wiggle!.a = 6; });
      if (title) { const t = textLayer(c, title.toUpperCase(), { anim: 'typewriter', animSpread: 0.06, font: 'JetBrains Mono, monospace', weight: 700, box: true, boxColor: '#ff3d71' }, 90); t.in = 0; t.out = b * 6; const e = effect('chroma', { amount: 8 }); t.effects.push(e); top(c, t); }
      c.music = { kind: 'beat', bpm: 140, style: 'trap', volume: 80 };
      return c;
    }
  },
  {
    id: 'polaroid', name: { hu: 'Polaroid halom', en: 'Polaroid stack' }, desc: { hu: 'Keretezett képek hullanak egymásra', en: 'Framed photos drop onto a pile' },
    w: 1080, h: 1350, min: 2, max: 12, bpm: 100, music: 'pop', accent: '#ffffff',
    build: (m, title) => {
      const c = newComp(1080, 1350, 2 + m.length * 1.2); c.background = '#e9e4da';
      const out: MLayer[] = [];
      m.forEach((a, i) => {
        const at = 0.4 + i * 1.2, rot = ((i * 37) % 17) - 8;
        const frame = shapeLayer(c, 'rect', '#ffffff', null, 760, 900); frame.name = `Keret ${i + 1}`; frame.in = at; frame.props.radius = { v: 6 };
        frame.effects.push(effect('shadow', { dy: 24, blur: 40 }));
        const img = mediaLayer(c, a, at); img.parent = frame.id; img.fit = 'cover'; img.props.y = { v: -60 };
        img.props.scale = { v: 66 }; img.matte = 'alpha';
        const hole = shapeLayer(c, 'rect', '#000', null, 680, 700); hole.parent = frame.id; hole.in = at; hole.props.y = { v: -60 }; hole.name = `Ablak ${i + 1}`;
        keys(frame, 'y', [[at, -1400, 'out'], [at + 0.6, ((i * 53) % 60) - 30]]); keys(frame, 'rotation', [[at, rot * 3, 'out'], [at + 0.6, rot]]);
        frame.props.x = { v: ((i * 71) % 120) - 60 };
        out.push(frame, img, hole);
      });
      c.layers = out.reverse();
      if (title) { const t = textLayer(c, title, { color: '#2a2a2a', font: 'Georgia, serif', weight: 700, anim: 'slideChars' }, 90); t.props.y = { v: 560 }; t.in = 0.2; top(c, t); }
      c.music = { kind: 'beat', bpm: 100, style: 'pop', volume: 65 };
      return c;
    }
  },
  {
    id: 'kinetic', name: { hu: 'Nagy cím', en: 'Kinetic title' }, desc: { hu: 'Óriási szavak ütemre, elmosott háttérképeken', en: 'Huge words on the beat over blurred photos' },
    w: 1080, h: 1920, min: 1, max: 10, bpm: 118, music: 'pop', accent: '#7c4dff',
    build: (m, title) => {
      const c = newComp(1080, 1920, 8); const b = beat(118);
      const clips = sequence(c, m, b * 4, 0);
      clips.forEach((l) => { l.effects.push(effect('blur', { amount: 18 }), effect('bc', { bright: -25, contrast: 10 })); applyPreset(c, l, 'kenBurns', 'loop'); });
      linkAll(c, clips, 'crossfade', 0.3);
      const words = (title || 'UNWIRED MOTION').toUpperCase().split(/\s+/).filter(Boolean);
      const per = Math.max(b, c.duration / Math.max(1, words.length));
      const ts = words.map((w, i) => { const t = textLayer(c, w, { weight: 900, font: 'Unbounded, sans-serif' }, 220); t.in = i * per; t.out = Math.min(c.duration, (i + 1) * per); applyPreset(c, t, 'pop', 'in', 0.35); t.effects.push(effect('shadow', { dy: 0, blur: 50 }, 'rgba(124,77,255,.9)')); return t; });
      top(c, ...ts);
      c.music = { kind: 'beat', bpm: 118, style: 'pop', volume: 80 };
      return c;
    }
  },
  {
    id: 'cinema', name: { hu: 'Mozi', en: 'Cinematic' }, desc: { hu: 'Szélesvásznú csíkok, lassú tolás, elsötétülés', en: 'Letterbox bars, slow push, fade to black' },
    w: 1920, h: 1080, min: 2, max: 16, bpm: 70, music: 'cinematic', accent: '#e0b36a',
    build: (m, title) => {
      const c = newComp(1920, 1080, 10); const b = beat(70);
      const clips = sequence(c, m, b * 4, 0.6);
      clips.forEach((l) => { keys(l, 'scale', [[l.in, 104, 'linear'], [l.out, 114]]); l.effects.push(effect('hsb', { sat: -15 }), effect('bc', { contrast: 12 })); });
      for (let i = 1; i < clips.length; i++) { clips[i].in -= 0.6; keys(clips[i], 'opacity', [[clips[i].in, 0, 'linear'], [clips[i].in + 0.6, 100]]); }
      const bar = (y: number) => { const s = shapeLayer(c, 'rect', '#000000', null, 1920, 140); s.props.y = { v: y }; s.name = 'Szélesvászon'; return s; };
      const fade = baseLayer('solid', 'Elsötétülés', c, Math.max(0, c.duration - 1.2)); fade.color = '#000'; keys(fade, 'opacity', [[fade.in, 0, 'linear'], [c.duration, 100]]);
      const opening = baseLayer('solid', 'Kezdés', c, 0, 1.2); opening.color = '#000'; keys(opening, 'opacity', [[0, 100, 'linear'], [1.2, 0]]);
      top(c, bar(-470), bar(470), fade, opening);
      if (title) { const t = textLayer(c, title.toUpperCase(), { weight: 300, font: 'Inter, sans-serif', anim: 'fadeChars', animSpread: 0.06, animDur: 1, animOut: true }, 72); t.props.tracking = { v: 24 }; t.in = 1; t.out = Math.min(c.duration, 5); top(c, t); }
      c.music = { kind: 'beat', bpm: 70, style: 'cinematic', volume: 75 };
      return c;
    }
  },
  {
    id: 'whip', name: { hu: 'Lendület', en: 'Whip pan' }, desc: { hu: 'Gyors oldalra rántás mozgáselmosással', en: 'Fast whip pans with motion blur' },
    w: 1080, h: 1920, min: 2, max: 20, bpm: 128, music: 'house', accent: '#3cc7d6',
    build: (m, title) => {
      const c = newComp(1080, 1920, 10); const b = beat(128);
      const clips = sequence(c, m, b * 4);
      linkAll(c, clips, (i) => (i % 2 ? 'whip' : 'spin'), b);
      clips.forEach((l) => keys(l, 'scale', [[l.in, 100, 'linear'], [l.out, 108]]));
      if (title) { const t = textLayer(c, title, { weight: 800, anim: 'slideChars', animBy: 'word', animSpread: 0.12 }, 120); t.in = 0.2; t.out = b * 8; top(c, t); }
      c.music = { kind: 'beat', bpm: 128, style: 'house', volume: 80 };
      return c;
    }
  },
  {
    id: 'split', name: { hu: 'Osztott kép', en: 'Split screen' }, desc: { hu: 'Két kép egymás alatt csúszik be', en: 'Two pictures slide in, stacked' },
    w: 1080, h: 1920, min: 2, max: 16, bpm: 110, music: 'pop', accent: '#facc15',
    build: (m, title) => {
      const c = newComp(1080, 1920, 2); const b = beat(110), seg = b * 4;
      const pairs = Math.ceil(m.length / 2); c.duration = pairs * seg;
      const out: MLayer[] = [];
      for (let p = 0; p < pairs; p++) {
        for (let k = 0; k < 2; k++) {
          const a = m[p * 2 + k] ?? m[p * 2]; const at = p * seg;
          const win = shapeLayer(c, 'rect', '#000', null, 1080, 950); win.in = at; win.out = at + seg; win.props.y = { v: k ? 480 : -480 }; win.name = `Ablak ${p + 1}${k ? 'b' : 'a'}`;
          const img = mediaLayer(c, a, at, seg); img.matte = 'alpha'; img.props.y = { v: k ? 480 : -480 }; img.props.scale = { v: 100 };
          keys(img, 'x', [[at, k ? 1080 : -1080, 'out'], [at + 0.5, 0]]); keys(img, 'scale', [[at + 0.5, 100, 'linear'], [at + seg, 110]]);
          out.push(img, win);
        }
      }
      const line = shapeLayer(c, 'rect', '#facc15', null, 1080, 14); line.name = 'Elválasztó'; keys(line, 'scaleX', [[0, 0, 'out'], [0.6, 100]]);
      c.layers = [line, ...out.reverse()];
      if (title) { const t = textLayer(c, title, { weight: 900, box: true, boxColor: '#facc15', color: '#111', anim: 'pop' as any }, 80); t.text!.anim = 'scaleChars'; t.in = 0.4; t.out = seg * 2; top(c, t); }
      c.music = { kind: 'beat', bpm: 110, style: 'pop', volume: 75 };
      return c;
    }
  },
  {
    id: 'neon', name: { hu: 'Neon', en: 'Neon' }, desc: { hu: 'Izzó felirat és körbefutó neon keret', en: 'Glowing title and a tracing neon frame' },
    w: 1080, h: 1920, min: 1, max: 16, bpm: 96, music: 'trap', accent: '#ff4dd2',
    build: (m, title) => {
      const c = newComp(1080, 1920, 10); const b = beat(96);
      const clips = sequence(c, m, b * 4);
      clips.forEach((l) => { l.effects.push(effect('bc', { bright: -20, contrast: 20 }), effect('hsb', { sat: 25 })); applyPreset(c, l, 'kenBurns', 'loop'); });
      linkAll(c, clips, 'blur', 0.5);
      const frame = shapeLayer(c, 'rect', null, '#ff4dd2', 940, 1700); frame.props.strokeW = { v: 10 }; frame.props.radius = { v: 40 }; frame.name = 'Neon keret';
      frame.effects.push(effect('glow', { radius: 26, amount: 140 }));
      keys(frame, 'trimEnd', [[0, 0, 'inOut'], [1.6, 100]]);
      top(c, frame);
      if (title) { const t = textLayer(c, title, { color: '#ffe6fb', weight: 800, font: 'Unbounded, sans-serif', anim: 'fadeChars', animSpread: 0.05, stroke: '#ff4dd2', strokeW: 2 }, 120); t.effects.push(effect('glow', { radius: 30, amount: 120 })); t.props.opacity = { v: 100, wiggle: { f: 6, a: 8 } }; t.in = 0.6; top(c, t); }
      c.music = { kind: 'beat', bpm: 96, style: 'trap', volume: 75 };
      return c;
    }
  },
  {
    id: 'grid', name: { hu: 'Kollázs', en: 'Collage' }, desc: { hu: 'Rácsban felbukkanó képek, majd egyenként teljes képen', en: 'Photos pop into a grid, then each full screen' },
    w: 1080, h: 1350, min: 4, max: 12, bpm: 112, music: 'pop', accent: '#10b981',
    build: (m, title) => {
      const c = newComp(1080, 1350, 4); const b = beat(112);
      const grid: MLayer[] = []; const n = Math.min(4, m.length);
      for (let i = 0; i < n; i++) {
        const gx = (i % 2 ? 1 : -1) * 270, gy = (i < 2 ? -1 : 1) * 337;
        const win = shapeLayer(c, 'rect', '#000', null, 520, 655); win.props.x = { v: gx }; win.props.y = { v: gy }; win.out = b * 8; win.name = `Rács ${i + 1}`; win.props.radius = { v: 18 };
        const img = mediaLayer(c, m[i], 0, b * 8); img.matte = 'alpha'; img.props.x = { v: gx }; img.props.y = { v: gy }; img.props.scale = { v: 60 };
        keys(win, 'scale', [[i * b * 0.5, 0, 'back'], [i * b * 0.5 + 0.45, 100]]);
        grid.push(img, win);
      }
      const after: MLayer[] = [];
      let t = b * 8;
      m.forEach((a, i) => { const l = mediaLayer(c, a, t, b * 4); applyPreset(c, l, i % 2 ? 'zoomOut' : 'slideLeft', 'in', 0.45); after.push(l); t += b * 4; });
      c.duration = t;
      c.layers = [...after.reverse(), ...grid.reverse()];
      c.background = '#0f1512';
      if (title) { const tl = textLayer(c, title, { weight: 800, anim: 'slideChars', box: true, boxColor: '#10b981' }, 80); tl.in = b * 2; tl.out = b * 8; top(c, tl); }
      c.music = { kind: 'beat', bpm: 112, style: 'pop', volume: 75 };
      return c;
    }
  }
];
