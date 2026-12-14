// Motion compositor (Canvas 2D): parenting, anchor / position / scale / rotation / opacity, blend modes, track
// mattes, effects, motion blur, per-character text animators and shapes with trim paths.
import { blendOp } from '../paint/types';
import { val, evalProp } from './anim';
import { applyGrade, chromaKey, mosaic, gradeIsOff } from '../video/grade';
/** What the renderer needs from a media store (motion keys by asset, video by clip). */
export interface MediaLike { need(id: string): void; source(id: string): CanvasImageSource | null; size(id: string): { w: number; h: number } | null; noPlaceholder?: boolean; maskFor?(id: string): CanvasImageSource | null }
type Media = MediaLike;
import type { Effect, MComp, MLayer } from './types';

type G = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type M = [number, number, number, number, number, number]; // a b c d e f
const mul = (p: M, q: M): M => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];

/** Size of a layer's content box (before its own scale). */
export function contentSize(l: MLayer, comp: MComp, media: Media | null, g?: G): { w: number; h: number } {
  switch (l.kind) {
    case 'image': case 'video': {
      const s = (l.asset && media?.size(l.asset)) || { w: comp.width, h: comp.height };
      const k = l.fit === 'none' ? 1 : l.fit === 'contain' ? Math.min(comp.width / s.w, comp.height / s.h) : Math.max(comp.width / s.w, comp.height / s.h);
      return { w: s.w * k, h: s.h * k };
    }
    case 'solid': return { w: comp.width, h: comp.height };
    case 'shape': return { w: Math.max(1, l.props.w?.v ?? 400), h: Math.max(1, l.props.h?.v ?? 400) };
    case 'text': {
      const t = l.text!; const c = g ?? new OffscreenCanvas(1, 1).getContext('2d')!;
      const size = l.props.size?.v ?? 120;
      c.font = `${t.italic ? 'italic ' : ''}${t.weight} ${size}px ${t.font}`;
      const lines = t.text.split('\n');
      return { w: Math.max(size * 0.5, ...lines.map((x) => c.measureText(x).width)), h: lines.length * size * t.lineHeight };
    }
    default: return { w: 0, h: 0 };
  }
}
/** Layer matrix in comp pixels (with parents). */
export function layerMatrix(comp: MComp, l: MLayer, t: number, depth = 0): M {
  const x = val(l, 'x', t), y = val(l, 'y', t), r = (val(l, 'rotation', t) * Math.PI) / 180;
  const s = val(l, 'scale', t) / 100, sx = s * val(l, 'scaleX', t) / 100, sy = s * val(l, 'scaleY', t) / 100;
  const ax = val(l, 'anchorX', t), ay = val(l, 'anchorY', t), c = Math.cos(r), sn = Math.sin(r);
  let m: M = [c * sx, sn * sx, -sn * sy, c * sy, 0, 0];
  m = mul([1, 0, 0, 1, x, y], mul(m, [1, 0, 0, 1, -ax, -ay]));
  const par = l.parent && depth < 8 ? comp.layers.find((p) => p.id === l.parent) : null;
  return par ? mul(layerMatrix(comp, par, t, depth + 1), m) : m;
}
const active = (l: MLayer, t: number) => l.visible && t >= l.in && t < l.out;

function filterOf(fx: Effect[], t: number, scale: number): string {
  const out: string[] = [];
  for (const e of fx) {
    if (!e.on) continue;
    const p = (k: string, d: number) => evalProp(e.p[k], t, d);
    if (e.kind === 'blur') out.push(`blur(${Math.max(0, p('amount', 10)) * scale}px)`);
    if (e.kind === 'hsb') out.push(`hue-rotate(${p('hue', 0)}deg) saturate(${Math.max(0, 1 + p('sat', 0) / 100)}) brightness(${Math.max(0, 1 + p('light', 0) / 100)})`);
    if (e.kind === 'bc') out.push(`brightness(${Math.max(0, 1 + p('bright', 0) / 100)}) contrast(${Math.max(0, 1 + p('contrast', 0) / 100)})`);
    if (e.kind === 'mono') out.push(`grayscale(${Math.max(0, Math.min(1, p('amount', 100) / 100))})`);
    if (e.kind === 'invert') out.push(`invert(${Math.max(0, Math.min(1, p('amount', 100) / 100))})`);
    if (e.kind === 'shadow') out.push(`drop-shadow(${p('dx', 0) * scale}px ${p('dy', 20) * scale}px ${Math.max(0, p('blur', 30)) * scale}px ${e.color ?? 'rgba(0,0,0,.6)'})`);
  }
  return out.length ? out.join(' ') : 'none';
}

// ---- shapes ----
function shapePoints(l: MLayer, t: number): { pts: [number, number][]; closed: boolean } {
  const w = Math.max(1, val(l, 'w', t)), h = Math.max(1, val(l, 'h', t)), s = l.shape!;
  const pts: [number, number][] = [];
  if (s.kind === 'rect') {
    const r = Math.max(0, Math.min(val(l, 'radius', t), w / 2, h / 2)), x0 = -w / 2, y0 = -h / 2;
    const corner = (cx: number, cy: number, a0: number) => { const n = r > 0 ? 8 : 1; for (let i = 0; i <= n; i++) { const a = a0 + (i / n) * (Math.PI / 2); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } };
    corner(x0 + w - r, y0 + r, -Math.PI / 2); corner(x0 + w - r, y0 + h - r, 0); corner(x0 + r, y0 + h - r, Math.PI / 2); corner(x0 + r, y0 + r, Math.PI);
    return { pts, closed: true };
  }
  if (s.kind === 'ellipse') { const n = 72; for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; pts.push([Math.cos(a) * w / 2, Math.sin(a) * h / 2]); } return { pts, closed: true }; }
  if (s.kind === 'star' || s.kind === 'polygon') {
    const n = Math.max(3, Math.round(val(l, 'points', t))), inner = Math.max(0.05, val(l, 'inner', t) / 100);
    const m = s.kind === 'star' ? n * 2 : n;
    for (let i = 0; i < m; i++) { const a = -Math.PI / 2 + (i / m) * Math.PI * 2, k = s.kind === 'star' && i % 2 ? inner : 1; pts.push([Math.cos(a) * (w / 2) * k, Math.sin(a) * (h / 2) * k]); }
    return { pts, closed: true };
  }
  return { pts: [[-w / 2, 0], [w / 2, 0]], closed: false };
}
function drawShape(g: G, l: MLayer, t: number) {
  const { pts, closed } = shapePoints(l, t), s = l.shape!;
  const all = closed ? [...pts, pts[0]] : pts;
  let len = 0; for (let i = 1; i < all.length; i++) len += Math.hypot(all[i][0] - all[i - 1][0], all[i][1] - all[i - 1][1]);
  const ts = Math.max(0, Math.min(100, val(l, 'trimStart', t))) / 100, te = Math.max(0, Math.min(100, val(l, 'trimEnd', t))) / 100;
  const trimmed = ts > 0.0005 || te < 0.9995;
  g.beginPath(); g.moveTo(all[0][0], all[0][1]); for (const p of all.slice(1)) g.lineTo(p[0], p[1]); if (closed) g.closePath();
  if (s.fill && !trimmed && closed) {
    if (s.gradient) { const h = val(l, 'h', t), gr = g.createLinearGradient(0, -h / 2, 0, h / 2); gr.addColorStop(0, s.gradient[0]); gr.addColorStop(1, s.gradient[1]); g.fillStyle = gr; } else g.fillStyle = s.fill;
    g.fill();
  }
  const sw = val(l, 'strokeW', t);
  if (s.stroke && sw > 0) {
    g.lineWidth = sw; g.strokeStyle = s.stroke; g.lineJoin = 'round'; g.lineCap = 'round';
    if (trimmed) { g.setLineDash([Math.max(0.01, len * Math.max(0, te - ts)), len * 2]); g.lineDashOffset = -len * ts; }
    g.stroke(); g.setLineDash([]); g.lineDashOffset = 0;
  }
}

// ---- text with per-unit animators ----
const outCubic = (u: number) => 1 - Math.pow(1 - u, 3);
const outBack = (u: number) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };
function drawText(g: G, l: MLayer, t: number) {
  const tx = l.text!, size = Math.max(1, val(l, 'size', t)), track = val(l, 'tracking', t), amt = val(l, 'animAmount', t) / 100;
  g.font = `${tx.italic ? 'italic ' : ''}${tx.weight} ${size}px ${tx.font}`;
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  const lines = tx.text.split('\n'), lh = size * tx.lineHeight, H = lines.length * lh;
  // units for the animator
  type U = { ch: string; x: number; y: number; w: number; i: number };
  const units: U[] = []; let idx = 0;
  lines.forEach((ln, li) => {
    const widths = [...ln].map((c) => g.measureText(c).width + track);
    const lw = widths.reduce((a, b) => a + b, 0) - (ln.length ? track : 0);
    let x = tx.align === 'left' ? -contentWidth(g, lines, track) / 2 : tx.align === 'right' ? contentWidth(g, lines, track) / 2 - lw : -lw / 2;
    const y = -H / 2 + li * lh + size * 0.82 + (lh - size) / 2;
    let wordI = idx;
    [...ln].forEach((c, ci) => {
      if (tx.animBy === 'word' && c === ' ') wordI++;
      units.push({ ch: c, x, y, w: widths[ci], i: tx.animBy === 'char' ? idx : tx.animBy === 'word' ? wordI : li });
      x += widths[ci]; idx++;
    });
    if (tx.animBy === 'word') idx = wordI + 1;
  });
  if (tx.box) {
    const w = contentWidth(g, lines, track) + size * 0.6;
    g.fillStyle = tx.boxColor ?? 'rgba(0,0,0,.6)'; g.beginPath(); (g as any).roundRect?.(-w / 2, -H / 2 - size * 0.15, w, H + size * 0.3, size * 0.2); g.fill();
  }
  const local = t - l.in, dur = Math.max(0.05, tx.animDur), spread = tx.animSpread, n = Math.max(1, units.reduce((m, u) => Math.max(m, u.i), 0) + 1);
  const outStart = l.out - l.in - (dur + spread * (n - 1));
  for (const u of units) {
    if (u.ch === ' ') continue;
    let p = tx.anim === 'none' || tx.anim === 'wave' ? 1 : Math.max(0, Math.min(1, (local - u.i * spread) / dur));
    if (tx.animOut && tx.anim !== 'none' && tx.anim !== 'wave') { const q = Math.max(0, Math.min(1, (local - outStart - u.i * spread) / dur)); p = Math.min(p, 1 - q); }
    p = 1 - (1 - p) * amt;
    let a = 1, dy = 0, sc = 1, blur = 0;
    switch (tx.anim) {
      case 'typewriter': a = p > 0.01 ? 1 : 0; break;
      case 'fadeChars': a = outCubic(p); break;
      case 'slideChars': a = outCubic(p); dy = (1 - outCubic(p)) * size * 0.7; break;
      case 'scaleChars': sc = Math.max(0, outBack(p)); a = Math.min(1, p * 2); break;
      case 'blurChars': a = outCubic(p); blur = (1 - p) * size * 0.12; break;
      case 'wave': dy = Math.sin(local * 5 - u.i * 0.45) * size * 0.12 * amt; break;
    }
    if (a <= 0.001 || sc <= 0.001) continue;
    g.save();
    g.globalAlpha *= a;
    g.translate(u.x + u.w / 2, u.y + dy - size * 0.35); g.scale(sc, sc); g.translate(-u.w / 2, size * 0.35);
    if (blur > 0.3) g.filter = `blur(${blur}px)`;
    if (tx.stroke && (tx.strokeW ?? 0) > 0) { g.lineJoin = 'round'; g.strokeStyle = tx.stroke; g.lineWidth = (tx.strokeW ?? 0) * 2; g.strokeText(u.ch, 0, 0); }
    g.fillStyle = tx.color; g.fillText(u.ch, 0, 0);
    g.restore();
  }
}
function contentWidth(g: G, lines: string[], track: number) { return Math.max(...lines.map((ln) => [...ln].reduce((s, c) => s + g.measureText(c).width + track, 0) - (ln.length ? track : 0))); }

/** Draws a layer's own content centred at the origin. */
function drawContent(g: G, l: MLayer, comp: MComp, t: number, media: Media | null) {
  const { w, h } = contentSize(l, comp, media, g);
  switch (l.kind) {
    case 'image': case 'video': {
      const src = l.asset ? media?.source(l.asset) : null;
      const cl = val(l, 'cropL', t), cr = val(l, 'cropR', t), ct = val(l, 'cropT', t), cb = val(l, 'cropB', t);
      if (cl || cr || ct || cb) { const x0 = -w / 2 + (w * Math.max(0, cl)) / 100, y0 = -h / 2 + (h * Math.max(0, ct)) / 100; g.beginPath(); g.rect(x0, y0, Math.max(0, w * (1 - (Math.max(0, cl) + Math.max(0, cr)) / 100)), Math.max(0, h * (1 - (Math.max(0, ct) + Math.max(0, cb)) / 100))); g.clip(); }
      const mask = src && l.cutout && l.asset ? media?.maskFor?.(l.asset) : null;
      if (src && mask) drawCutout(g, src, mask, w, h, l.cutout!);
      else if (src) g.drawImage(src, -w / 2, -h / 2, w, h);
      else if (!media?.noPlaceholder) { g.fillStyle = 'rgba(124,77,255,.35)'; g.fillRect(-w / 2, -h / 2, w, h); }
      break;
    }
    case 'solid': g.fillStyle = l.color ?? '#7c4dff'; g.fillRect(-w / 2, -h / 2, w, h); break;
    case 'shape': drawShape(g, l, t); break;
    case 'text': drawText(g, l, t); break;
  }
}

/** A person cut out of their background (mask from the AI pass), over nothing, a blurred copy or a colour. */
let cutC: OffscreenCanvas | null = null;
function drawCutout(g: G, src: CanvasImageSource, mask: CanvasImageSource, w: number, h: number, cut: { bg: string; color?: string }) {
  const tw = Math.max(1, Math.min(1920, Math.round(Math.abs(w)))), th = Math.max(1, Math.round((tw * Math.abs(h)) / Math.max(1, Math.abs(w))));
  if (!cutC || cutC.width !== tw || cutC.height !== th) cutC = new OffscreenCanvas(tw, th);
  const c = cutC.getContext('2d')!; c.globalCompositeOperation = 'copy'; c.drawImage(src, 0, 0, tw, th);
  c.globalCompositeOperation = 'destination-in'; c.imageSmoothingQuality = 'high'; c.drawImage(mask, 0, 0, tw, th); c.globalCompositeOperation = 'source-over';
  if (cut.bg === 'blur') { const f = g.filter; g.filter = `${f === 'none' ? '' : f} blur(${Math.max(6, Math.abs(w) / 60)}px)`; g.drawImage(src, -w / 2, -h / 2, w, h); g.filter = f; }
  else if (cut.bg === 'color') { g.fillStyle = cut.color ?? '#00b140'; g.fillRect(-w / 2, -h / 2, w, h); }
  g.drawImage(cutC, -w / 2, -h / 2, w, h);
}

let tmpA: OffscreenCanvas | null = null, tmpB: OffscreenCanvas | null = null, tmpC: OffscreenCanvas | null = null;
const tmp = (c: OffscreenCanvas | null, w: number, h: number) => { if (!c || c.width !== w || c.height !== h) c = new OffscreenCanvas(w, h); const g = c.getContext('2d')!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.filter = 'none'; g.clearRect(0, 0, w, h); return c; };

/** Draws one layer into g (whose transform maps comp px → target px via `base`). */
function drawLayer(g: G, comp: MComp, l: MLayer, t: number, media: Media | null, base: M, scale: number, mb: boolean) {
  const samples = mb && l.motionBlur ? 8 : 1, shutter = 0.5 / comp.fps;
  const once = (gg: G, tt: number, alphaMul: number) => {
    const m = mul(base, layerMatrix(comp, l, tt));
    gg.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    gg.globalAlpha = Math.max(0, Math.min(1, val(l, 'opacity', tt) / 100)) * alphaMul;
    gg.filter = filterOf(l.effects, tt, scale);
    const glow = l.effects.find((e) => e.on && e.kind === 'glow');
    if (glow) {
      const a = gg.globalAlpha, f = gg.filter;
      gg.globalCompositeOperation = 'lighter';
      gg.filter = `${f === 'none' ? '' : f} blur(${evalProp(glow.p.radius, tt, 30) * scale}px) brightness(${1 + evalProp(glow.p.amount, tt, 100) / 100})`;
      gg.globalAlpha = a * Math.min(1, evalProp(glow.p.amount, tt, 100) / 100);
      drawContent(gg, l, comp, tt, media);
      gg.globalAlpha = a; gg.filter = f; gg.globalCompositeOperation = 'source-over';
    }
    drawContent(gg, l, comp, tt, media);
  };
  const special = l.effects.some((e) => e.on && (e.kind === 'tint' || e.kind === 'chroma' || e.kind === 'key' || e.kind === 'mosaic' || (e.kind === 'grade' && e.x && !gradeIsOff(e.x))));
  if (samples === 1 && !special) { g.globalCompositeOperation = blendOp(l.blend); once(g, t, 1); g.globalCompositeOperation = 'source-over'; g.filter = 'none'; return; }
  // render into a temp first (motion blur samples, tint, RGB split)
  const W = g.canvas.width, H = g.canvas.height;
  tmpC = tmp(tmpC, W, H); const tg = tmpC.getContext('2d')!;
  for (let i = 0; i < samples; i++) { const tt = samples === 1 ? t : t - shutter / 2 + (shutter * i) / (samples - 1); tg.globalCompositeOperation = 'source-over'; once(tg, tt, samples === 1 ? 1 : 1 / (i + 1)); }
  tg.setTransform(1, 0, 0, 1, 0, 0); tg.filter = 'none'; tg.globalAlpha = 1;
  for (const e of l.effects) {
    if (!e.on) continue;
    if (e.kind === 'tint') { tg.globalCompositeOperation = 'source-atop'; tg.globalAlpha = Math.max(0, Math.min(1, evalProp(e.p.amount, t, 100) / 100)); tg.fillStyle = e.color ?? '#7c4dff'; tg.fillRect(0, 0, W, H); tg.globalAlpha = 1; }
    if (e.kind === 'chroma') {
      const d = evalProp(e.p.amount, t, 12) * scale;
      tmpB = tmp(tmpB, W, H); const bg = tmpB.getContext('2d')!;
      const chan = (color: string, dx: number) => { tmpA = tmp(tmpA, W, H); const ag = tmpA.getContext('2d')!; ag.drawImage(tmpC!, 0, 0); ag.globalCompositeOperation = 'multiply'; ag.fillStyle = color; ag.fillRect(0, 0, W, H); ag.globalCompositeOperation = 'destination-in'; ag.drawImage(tmpC!, 0, 0); bg.globalCompositeOperation = 'lighter'; bg.drawImage(tmpA, dx, 0); };
      chan('#ff0000', -d); chan('#00ff00', 0); chan('#0000ff', d);
      tg.globalCompositeOperation = 'copy'; tg.drawImage(tmpB, 0, 0);
    }
  }
  tg.globalCompositeOperation = 'source-over';
  pixelFx(tg, l.effects, t, W, H, scale);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.filter = 'none';
  g.globalCompositeOperation = blendOp(l.blend); g.drawImage(tmpC, 0, 0); g.restore();
}

/** Image-data effects: chroma key, colour grade, mosaic (in that order). */
function pixelFx(tg: OffscreenCanvasRenderingContext2D, fx: Effect[], t: number, W: number, H: number, scale: number) {
  const key = fx.find((e) => e.on && e.kind === 'key'), gr = fx.find((e) => e.on && e.kind === 'grade' && e.x && !gradeIsOff(e.x)), mo = fx.find((e) => e.on && e.kind === 'mosaic');
  if (key || gr) {
    tg.setTransform(1, 0, 0, 1, 0, 0);
    const id = tg.getImageData(0, 0, W, H);
    if (key) { const c = (key.color ?? '#00ff00').match(/[0-9a-f]{2}/gi)?.map((h) => parseInt(h, 16)) ?? [0, 255, 0]; chromaKey(id, [c[0], c[1], c[2]], evalProp(key.p.tol, t, 35), evalProp(key.p.soft, t, 20), evalProp(key.p.spill, t, 50)); }
    if (gr) applyGrade(id, gr.x, Math.floor(t * 30));
    tg.putImageData(id, 0, 0);
  }
  if (mo) mosaic(tg, W, H, evalProp(mo.p.size, t, 24) * scale);
}
export interface RenderOpts { scale: number; motionBlur?: boolean; bg?: boolean }
/** Renders the comp at time t into g (sized comp × scale). */
export function renderFrame(g: G, comp: MComp, t: number, media: Media | null, o: RenderOpts) {
  const W = g.canvas.width, H = g.canvas.height;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.filter = 'none';
  if (o.bg !== false) { g.fillStyle = comp.background; g.fillRect(0, 0, W, H); } else g.clearRect(0, 0, W, H);
  const base: M = [o.scale, 0, 0, o.scale, (comp.width / 2) * o.scale, (comp.height / 2) * o.scale];
  const solo = comp.layers.some((l) => l.solo && l.kind !== 'audio');
  const list = comp.layers;
  for (let i = list.length - 1; i >= 0; i--) {
    const l = list[i];
    if (l.kind === 'audio' || l.kind === 'null' || !active(l, t) || (solo && !l.solo)) continue;
    const isMatteFor = i + 1 < list.length && list[i + 1].matte !== 'none';
    if (isMatteFor) continue; // a matte is not drawn itself
    if (l.kind === 'adjust') { applyAdjust(g, l, t, W, H, o.scale); continue; }
    if (l.asset) media?.need(l.asset);
    if (l.matte !== 'none' && i > 0) {
      const mt = list[i - 1];
      const L = tmp(null, W, H), lg = L.getContext('2d')!;
      drawLayer(lg, comp, l, t, media, base, o.scale, !!o.motionBlur);
      if (active(mt, t) || true) {
        const Mt = tmp(null, W, H), mg = Mt.getContext('2d')!;
        if (mt.asset) media?.need(mt.asset);
        drawLayer(mg, comp, { ...mt, visible: true, blend: 'normal' }, t, media, base, o.scale, false);
        if (l.matte === 'luma') {
          const id = mg.getImageData(0, 0, W, H), d = id.data;
          for (let j = 0; j < d.length; j += 4) { d[j + 3] = ((0.3 * d[j] + 0.59 * d[j + 1] + 0.11 * d[j + 2]) * d[j + 3]) / 255; }
          mg.putImageData(id, 0, 0);
        }
        lg.setTransform(1, 0, 0, 1, 0, 0); lg.globalAlpha = 1; lg.filter = 'none';
        lg.globalCompositeOperation = l.matte === 'alphaInv' ? 'destination-out' : 'destination-in';
        lg.drawImage(Mt, 0, 0);
      }
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = blendOp(l.blend); g.drawImage(L, 0, 0); g.restore();
      continue;
    }
    g.save();
    drawLayer(g, comp, l, t, media, base, o.scale, !!o.motionBlur);
    g.restore();
  }
}

/** An adjustment layer: its effects and grade apply to everything drawn below it, mixed by its opacity. */
function applyAdjust(g: G, l: MLayer, t: number, W: number, H: number, scale: number) {
  const op = Math.max(0, Math.min(1, val(l, 'opacity', t) / 100)); if (op <= 0) return;
  tmpA = tmp(tmpA, W, H); const ag = tmpA.getContext('2d')!;
  ag.filter = filterOf(l.effects, t, scale); ag.drawImage(g.canvas as CanvasImageSource, 0, 0); ag.filter = 'none';
  pixelFx(ag, l.effects, t, W, H, scale);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.filter = 'none'; g.globalCompositeOperation = 'source-over'; g.globalAlpha = op; g.drawImage(tmpA, 0, 0); g.restore();
}

/** Corners (comp px) of a layer's content box at time t, for the on-screen handles. */
export function layerCorners(comp: MComp, l: MLayer, t: number, media: Media | null): [number, number][] {
  const { w, h } = contentSize(l, comp, media), m = layerMatrix(comp, l, t);
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [m[0] * x + m[2] * y + m[4] + comp.width / 2, m[1] * x + m[3] * y + m[5] + comp.height / 2]);
}
export { mul as matMul };
