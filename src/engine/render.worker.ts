/// <reference lib="webworker" />
// Render worker: owns the WebGL2 context on an OffscreenCanvas and runs the multi-pass develop pipeline
// for the live preview, the histogram, thumbnails and tiled full-resolution export.
import { VERT, DEVELOP, BLUR, FINISH, GEO, RECT_VERT, RECT_FRAG, PARAM_VEC4 } from './shaders';
import type { Retouch } from '../doc/retouch';
import { packMasks, validAiImage, MAX_MASKS, TEX_W, DAB, type Mask } from '../doc/masks';
import { isIdentityGeo, outputSize, outputToSource, sourceBounds, compose, invert, type Affine, type Geometry } from './geometry';
import type { ToWorker, FromWorker, RenderOpts, ExportFormat, Look, Source, RawFrame, ImageStats } from './protocol';
import { PARAM_KEYS, DEFAULTS, curveLut, isIdentityCurve, type Lut3D } from '../doc/params';
import { rgb16ToHalfRGBA, downscaleRgb16 } from './half';
import { estimateTilt } from './straighten';

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

let gl: WebGL2RenderingContext;
let canvas: OffscreenCanvas;
let maxTex = 4096;
let floatTargets = false;
type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
let develop: Prog, blur: Prog, finish: Prog, geoP: Prog, rectP: Prog;
let srcTex: WebGLTexture | null = null;   // what the pipeline reads: the original, or its retouched copy
let origTex: WebGLTexture | null = null;  // the source as loaded
let retTex: WebGLTexture | null = null, retFb: WebGLFramebuffer | null = null, retKey = '';
let srcW = 0, srcH = 0, origW = 0, linearIn = false;
let canvasW = 0, canvasH = 0;
let curveTex: WebGLTexture, lutTex: WebGLTexture;
let hasCurve = false, lutAmt = 0, lutSize = 2;
let lastLook: Look | null = null;
// masks
let maskTex: WebGLTexture, brushTex: WebGLTexture | null = null;
let maskCount = 0, brushW = 1, brushH = 1, brushDepth = 0;
interface Layer { id: string; dabs: number; first: number; canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D; key?: string; }
let layers: Layer[] = [];
let lastOpts: RenderOpts = { original: false, clipping: false };
let histTimer: ReturnType<typeof setTimeout> | undefined;
let frameQueued = false;
const params = new Float32Array(PARAM_VEC4 * 4);

function compile(type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
  return s;
}
function program(frag: string, names: string[], vert = VERT): Prog {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vert));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
  const u: Prog['u'] = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}

function init(c: OffscreenCanvas) {
  canvas = c;
  const ctx = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false });
  if (!ctx) throw new Error('webgl2 unavailable');
  gl = ctx;
  floatTargets = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
  const common = ['P4', 'uTile', 'uFull', 'uScale', 'uMaskData', 'uMaskCount', 'uBrush'];
  develop = program(DEVELOP, [...common, 'uSrc', 'uSrcRect', 'uLinearIn', 'uBase', 'uCurve', 'uHasCurve', 'uLut', 'uLutAmt', 'uLutSize']);
  blur = program(BLUR, ['uIn', 'uInSize', 'uOutSize', 'uDir', 'uSigma']);
  finish = program(FINISH, [...common, 'uA', 'uS', 'uM', 'uL', 'uOriginal', 'uOrig', 'uSrcRect', 'uLinearIn', 'uClip', 'uEncode', 'uShowMask', 'uCropM']);
  geoP = program(GEO, ['uIn', 'uInSize', 'uOutSize', 'uM']);
  rectP = program(RECT_FRAG, ['uTex', 'uUV', 'uMode', 'uRect'], RECT_VERT);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  curveTex = makeTex(gl.TEXTURE_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.FLOAT, curveLut(undefined));
  lutTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_3D, lutTex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, 2, 2, 2, 0, gl.RGBA, gl.FLOAT, new Float32Array(32));
  maskTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, maskTex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_W, MAX_MASKS, 0, gl.RGBA, gl.FLOAT, new Float32Array(TEX_W * MAX_MASKS * 4));
  allocBrush(1);
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  post({ type: 'ready', caps: { renderer: 'webgl2', maxTexture: maxTex, gpu, floatTargets } });
}

function makeTex(target: number = gl.TEXTURE_2D): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(target, t);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

// ---- render targets, reused per size -------------------------------------------------------------
interface Target { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number; }
const pool = new Map<string, Target>();
function target(name: string, w: number, h: number, fmt: 'f16' | 'u8' = 'f16'): Target {
  const key = name;
  const cur = pool.get(key);
  if (cur && cur.w === w && cur.h === h) return cur;
  if (cur) { gl.deleteTexture(cur.tex); gl.deleteFramebuffer(cur.fb); }
  const tex = makeTex();
  if (fmt === 'f16' && floatTargets) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const t = { tex, fb, w, h };
  pool.set(key, t);
  return t;
}
function releasePool() { for (const t of pool.values()) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } pool.clear(); }

function bindTex(unit: number, tex: WebGLTexture, target: number = gl.TEXTURE_2D) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, tex); }

/** Draws `inT` (a finished image of inW×inH) through `m` (output px → input px) into `out` of outW×outH. */
function geoPass(inTex: WebGLTexture, inW: number, inH: number, m: Affine, out: WebGLFramebuffer | null, outW: number, outH: number) {
  gl.useProgram(geoP.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, out); gl.viewport(0, 0, outW, outH);
  bindTex(0, inTex); gl.uniform1i(geoP.u.uIn, 0);
  gl.uniform2f(geoP.u.uInSize, inW, inH);
  gl.uniform2f(geoP.u.uOutSize, outW, outH);
  gl.uniformMatrix3fv(geoP.u.uM, false, [m[0], m[3], 0, m[1], m[4], 0, m[2], m[5], 1]);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
const activeGeo = (look: Look | null, opts?: RenderOpts): Geometry | null => {
  const g = look?.geo;
  if (!g || opts?.original) return null;
  if (opts?.frame) return g.orient[0] === 1 && g.orient[3] === 1 && Math.abs(g.angle) < 1e-4 ? null : g;
  return isIdentityGeo(g) ? null : g;
};
function sizeCanvas(w: number, h: number) { if (canvasW !== w || canvasH !== h) { canvas.width = w; canvas.height = h; canvasW = w; canvasH = h; } }

function setParams(look: Look | null, original: boolean) {
  const p = !look || original ? DEFAULTS : look.params;
  for (let i = 0; i < PARAM_KEYS.length; i++) params[i] = p[PARAM_KEYS[i]] ?? DEFAULTS[PARAM_KEYS[i]];
}

interface Region { x: number; y: number; w: number; h: number; }
/**
 * Runs the whole pipeline for one region.
 * tile: region rendered (current-resolution image pixels); full: image size at this resolution;
 * src: texture holding `srcRect` of the image; out: framebuffer (null = canvas).
 */
function runPipeline(src: WebGLTexture, srcRect: Region, tile: Region, full: { w: number; h: number }, out: WebGLFramebuffer | null, opts: RenderOpts, look: Look | null, ns = 'p') {
  const scale = full.w / origW;
  const long = Math.max(full.w, full.h);
  const original = opts.original;
  setParams(look, original);
  const { w, h } = tile;
  const A = target(ns + 'A', w, h);
  // 1. develop
  gl.useProgram(develop.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, A.fb); gl.viewport(0, 0, w, h);
  gl.uniform4fv(develop.u.P4, params);
  gl.uniform4f(develop.u.uTile, tile.x, tile.y, w, h);
  gl.uniform2f(develop.u.uFull, full.w, full.h);
  gl.uniform1f(develop.u.uScale, scale);
  gl.uniform4f(develop.u.uSrcRect, srcRect.x, srcRect.y, srcRect.w, srcRect.h);
  gl.uniform1i(develop.u.uLinearIn, linearIn ? 1 : 0);
  gl.uniform2f(develop.u.uBase, linearIn ? 0.55 : 0, linearIn ? 0.26 : 0);
  bindTex(0, src); gl.uniform1i(develop.u.uSrc, 0);
  bindTex(1, curveTex); gl.uniform1i(develop.u.uCurve, 1);
  gl.uniform1i(develop.u.uHasCurve, hasCurve && !original ? 1 : 0);
  bindTex(2, lutTex, gl.TEXTURE_3D); gl.uniform1i(develop.u.uLut, 2);
  gl.uniform1f(develop.u.uLutAmt, original ? 0 : lutAmt);
  gl.uniform1f(develop.u.uLutSize, lutSize);
  bindTex(3, maskTex); gl.uniform1i(develop.u.uMaskData, 3);
  bindTex(4, brushTex!, gl.TEXTURE_2D_ARRAY); gl.uniform1i(develop.u.uBrush, 4);
  gl.uniform1i(develop.u.uMaskCount, original ? 0 : maskCount);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  // 2. blurs: small (sharpen radius), medium at ½ (texture, colour noise), large at ¼ (clarity, dehaze)
  const p = look && !original ? look.params : DEFAULTS;
  const sigS = Math.max(0.7, p.sharpenRadius * scale);
  const sigM = Math.max(1.5, 6 * scale);
  const sigL = Math.max(2, 0.012 * long);
  const hw = Math.max(1, Math.ceil(w / 2)), hh = Math.max(1, Math.ceil(h / 2));
  const qw = Math.max(1, Math.ceil(w / 4)), qh = Math.max(1, Math.ceil(h / 4));
  const pass = (inT: Target, outT: Target, dir: [number, number], sigma: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, outT.fb); gl.viewport(0, 0, outT.w, outT.h);
    bindTex(0, inT.tex);
    gl.uniform1i(blur.u.uIn, 0);
    gl.uniform2f(blur.u.uInSize, inT.w, inT.h);
    gl.uniform2f(blur.u.uOutSize, outT.w, outT.h);
    gl.uniform2f(blur.u.uDir, dir[0], dir[1]);
    gl.uniform1f(blur.u.uSigma, sigma);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  gl.useProgram(blur.p);
  const S1 = target(ns + 'S1', w, h), S2 = target(ns + 'S2', w, h);
  pass(A, S1, [1, 0], sigS); pass(S1, S2, [0, 1], sigS);
  const M1 = target(ns + 'M1', hw, h), M2 = target(ns + 'M2', hw, hh);
  pass(A, M1, [1, 0], sigM); pass(M1, M2, [0, 1], sigM / 2);
  const L1 = target(ns + 'L1', qw, h), L2 = target(ns + 'L2', qw, qh);
  pass(A, L1, [1, 0], sigL); pass(L1, L2, [0, 1], sigL / 4);

  // 3. finish
  gl.useProgram(finish.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, out); gl.viewport(0, 0, w, h);
  gl.uniform4fv(finish.u.P4, params);
  gl.uniform4f(finish.u.uTile, tile.x, tile.y, w, h);
  gl.uniform2f(finish.u.uFull, full.w, full.h);
  gl.uniform1f(finish.u.uScale, scale);
  gl.uniform4f(finish.u.uSrcRect, srcRect.x, srcRect.y, srcRect.w, srcRect.h);
  gl.uniform1i(finish.u.uLinearIn, linearIn ? 1 : 0);
  gl.uniform1i(finish.u.uOriginal, 0);
  gl.uniform1i(finish.u.uClip, opts.clipping ? 1 : 0);
  bindTex(0, A.tex); gl.uniform1i(finish.u.uA, 0);
  bindTex(1, S2.tex); gl.uniform1i(finish.u.uS, 1);
  bindTex(2, M2.tex); gl.uniform1i(finish.u.uM, 2);
  bindTex(3, L2.tex); gl.uniform1i(finish.u.uL, 3);
  bindTex(4, src); gl.uniform1i(finish.u.uOrig, 4);
  bindTex(5, maskTex); gl.uniform1i(finish.u.uMaskData, 5);
  bindTex(6, brushTex!, gl.TEXTURE_2D_ARRAY); gl.uniform1i(finish.u.uBrush, 6);
  gl.uniform1i(finish.u.uMaskCount, original ? 0 : maskCount);
  gl.uniform1i(finish.u.uShowMask, opts.showMask ?? -1);
  // vignette follows the crop: image px → crop frame (−1…1)
  const g = look?.geo && !isIdentityGeo(look.geo) && !original ? look.geo : null;
  let cm: Affine = [2 / full.w, 0, -1, 0, 2 / full.h, -1];
  if (g) { const o = outputSize(full.w, full.h, g); cm = compose([2 / o.w, 0, -1, 0, 2 / o.h, -1], invert(outputToSource(full.w, full.h, g, o.w, o.h))); }
  gl.uniformMatrix3fv(finish.u.uCropM, false, [cm[0], cm[3], 0, cm[1], cm[4], 0, cm[2], cm[5], 1]);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

// ---- masks -----------------------------------------------------------------------------------------
function allocBrush(depth: number) {
  if (brushTex && depth <= brushDepth) return;
  if (brushTex) gl.deleteTexture(brushTex);
  brushDepth = Math.max(1, depth);
  brushTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, brushTex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, brushW, brushH, brushDepth, 0, gl.RED, gl.UNSIGNED_BYTE, null);
  for (const l of layers) l.dabs = -1; // contents lost: redraw
}
/** Brush layers are kept at 1024 px on the long side; soft brushes need no more. */
function sizeBrush(w: number, h: number) {
  const L = Math.max(w, h), bw = Math.max(1, Math.round((1024 * w) / L)), bh = Math.max(1, Math.round((1024 * h) / L));
  if (bw === brushW && bh === brushH) return;
  brushW = bw; brushH = bh; layers = [];
  if (brushTex) { gl.deleteTexture(brushTex); brushTex = null; brushDepth = 0; }
  allocBrush(1);
}
function drawDabs(l: Layer, d: number[], from: number) {
  const c = l.ctx, S = Math.max(brushW, brushH);
  for (let i = from; i < d.length; i += DAB) {
    const x = d[i] * S, y = d[i + 1] * S, r = Math.max(0.5, d[i + 2] * S), hard = d[i + 3], flow = d[i + 4], erase = d[i + 5] > 0.5;
    const gr = c.createRadialGradient(x, y, r * Math.min(0.98, hard), x, y, r);
    gr.addColorStop(0, `rgba(255,255,255,${flow})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    c.fillStyle = gr; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
}
function uploadLayer(i: number, l: Layer) {
  const img = l.ctx.getImageData(0, 0, brushW, brushH).data, a = new Uint8Array(brushW * brushH);
  for (let k = 0, j = 3; k < a.length; k++, j += 4) a[k] = img[j];
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, brushTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, brushW, brushH, 1, gl.RED, gl.UNSIGNED_BYTE, a);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
}
/** Decoded AI selections at brush-layer size, keyed by component, image and layer size. */
const rasters = new Map<string, Uint8Array>();
const rasterKey = (id: string, img: string) => `${id}|${brushW}x${brushH}|${img.length}|${img.slice(-48)}`;
function aiComps(masks: Mask[] | undefined) {
  const out: { id: string; image: string }[] = [];
  for (const m of masks ?? []) if (!m.hidden) for (const c of m.components) if (c.shape.kind === 'ai') out.push({ id: c.id, image: c.shape.image });
  return out;
}
const needsRasters = (masks: Mask[] | undefined) => aiComps(masks).some((c) => !rasters.has(rasterKey(c.id, c.image)));
/** Decodes any AI selection images that are not ready yet (async; called before the look is applied). */
async function ensureRasters(masks: Mask[] | undefined) {
  for (const c of aiComps(masks)) {
    const key = rasterKey(c.id, c.image);
    if (rasters.has(key) || !validAiImage(c.image)) continue;
    const bmp = await createImageBitmap(await (await fetch(c.image)).blob());
    const cv = new OffscreenCanvas(brushW, brushH), cx = cv.getContext('2d')!;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(bmp, 0, 0, brushW, brushH);
    bmp.close();
    const px = cx.getImageData(0, 0, brushW, brushH).data, a = new Uint8Array(brushW * brushH);
    for (let k = 0, j = 0; k < a.length; k++, j += 4) a[k] = px[j];
    if (rasters.size > 24) rasters.delete(rasters.keys().next().value!);
    rasters.set(key, a);
  }
}
function uploadRaster(i: number, a: Uint8Array) {
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, brushTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, brushW, brushH, 1, gl.RED, gl.UNSIGNED_BYTE, a);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
}
/** Uploads the mask table and brings the brush layers up to date (only new dabs are drawn while painting). */
function setMasks(masks: Mask[] | undefined) {
  const brushes: { id: string; dabs: number[]; key?: string }[] = [];
  const layerOf = new Map<string, number>();
  for (const m of masks ?? []) {
    if (m.hidden) continue;
    for (const c of m.components) {
      if (c.shape.kind === 'brush') { layerOf.set(c.id, brushes.length); brushes.push({ id: c.id, dabs: c.shape.dabs }); }
      else if (c.shape.kind === 'ai') { layerOf.set(c.id, brushes.length); brushes.push({ id: c.id, dabs: [], key: rasterKey(c.id, c.shape.image) }); }
    }
  }
  allocBrush(brushes.length);
  brushes.forEach((b, i) => {
    let l = layers[i];
    if (b.key !== undefined) {
      if (l && l.id === b.id && l.key === b.key && l.dabs >= 0) return;
      const a = rasters.get(b.key) ?? new Uint8Array(brushW * brushH);
      if (!l || l.id !== b.id) { const canvas = new OffscreenCanvas(1, 1); l = layers[i] = { id: b.id, dabs: -1, first: NaN, canvas, ctx: canvas.getContext('2d')! }; }
      uploadRaster(i, a);
      l.key = rasters.has(b.key) ? b.key : undefined; l.dabs = 0;
      return;
    }
    if (l && l.key !== undefined) l = undefined as any;
    if (!l || l.id !== b.id) {
      const canvas = new OffscreenCanvas(brushW, brushH);
      l = layers[i] = { id: b.id, dabs: -1, first: NaN, canvas, ctx: canvas.getContext('2d')! };
    }
    const first = b.dabs.length ? b.dabs[0] + b.dabs[1] * 7.13 : 0;
    if (l.dabs === b.dabs.length && l.first === first) return;
    if (l.dabs < 0 || b.dabs.length < l.dabs || l.first !== first) { l.ctx.clearRect(0, 0, brushW, brushH); l.dabs = 0; }
    drawDabs(l, b.dabs, l.dabs);
    l.dabs = b.dabs.length; l.first = first;
    uploadLayer(i, l);
  });
  layers.length = brushes.length;
  const packed = packMasks(masks, (maskIndex, compIndex) => layerOf.get(masks![maskIndex].components[compIndex].id) ?? 0);
  maskCount = packed.count;
  gl.bindTexture(gl.TEXTURE_2D, maskTex);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, MAX_MASKS, gl.RGBA, gl.FLOAT, packed.data);
}

// ---- retouch (object removal patches) ---------------------------------------------------------------
interface Patch { tex: WebGLTexture; w: number; h: number; }
const patches = new Map<string, Patch>();
const patchKey = (r: Retouch) => `${r.id}|${r.image.length}|${r.image.slice(-48)}`;
async function ready(look: Look | undefined) {
  if (!look) return;
  if (needsRasters(look.masks)) await ensureRasters(look.masks);
  for (const r of look.retouch ?? []) {
    const k = patchKey(r);
    if (patches.has(k) || !validAiImage(r.image)) continue;
    const bmp = await createImageBitmap(await (await fetch(r.image)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const tex = makeTex();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    patches.set(k, { tex, w: bmp.width, h: bmp.height });
    bmp.close();
  }
  if (patches.size > 96) { // forget patches no longer used by this look
    const keep = new Set((look.retouch ?? []).map(patchKey));
    for (const [k, p] of patches) if (!keep.has(k)) { gl.deleteTexture(p.tex); patches.delete(k); }
  }
}
/** Draws `tex` (region uv of it) into the pixel rectangle (x, y, w, h) of a target of tw × th whose row 0 is the image top. */
function drawRect(tex: WebGLTexture, uv: [number, number, number, number], x: number, y: number, w: number, h: number, tw: number, th: number, mode: number) {
  gl.useProgram(rectP.p);
  bindTex(0, tex); gl.uniform1i(rectP.u.uTex, 0);
  gl.uniform4f(rectP.u.uUV, uv[0], uv[1], uv[2], uv[3]);
  gl.uniform1i(rectP.u.uMode, mode);
  gl.uniform4f(rectP.u.uRect, (x / tw) * 2 - 1, (y / th) * 2 - 1, ((x + w) / tw) * 2 - 1, ((y + h) / th) * 2 - 1);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
/** Blends the removal patches into a source region: target holds image pixels (ox, oy) … (ox + tw, oy + th) of an image whose long side is L. */
function drawPatches(list: Retouch[] | undefined, fb: WebGLFramebuffer, tw: number, th: number, ox: number, oy: number, L: number, linear: boolean) {
  if (!list?.length) return;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, tw, th);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  for (const r of list) {
    const p = patches.get(patchKey(r));
    if (!p) continue;
    const x = r.x * L - ox, y = r.y * L - oy, w = r.w * L, h = r.h * L;
    if (x > tw || y > th || x + w < 0 || y + h < 0) continue;
    drawRect(p.tex, [0, 0, 1, 1], x, y, w, h, tw, th, linear ? 1 : 0);
  }
  gl.disable(gl.BLEND);
}
/** Keeps srcTex = the original with the look's removals applied (re-done only when the list changes). */
function applyRetouch(list: Retouch[] | undefined) {
  if (!origTex) return;
  const key = (list ?? []).map(patchKey).join(',') + (list?.every((r) => patches.has(patchKey(r))) ? '' : '?');
  if (key === retKey) return;
  retKey = key;
  if (!list?.length || (linearIn && !floatTargets)) { srcTex = origTex; return; }
  if (!retTex) {
    retTex = makeTex();
    if (linearIn) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, srcW, srcH, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, srcW, srcH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    retFb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, retFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, retTex, 0);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, retFb); gl.viewport(0, 0, srcW, srcH);
  drawRect(origTex, [0, 0, 1, 1], 0, 0, srcW, srcH, srcW, srcH, 0);
  drawPatches(list, retFb!, srcW, srcH, 0, 0, Math.max(srcW, srcH), linearIn);
  srcTex = retTex;
}
/** A crop of the source with the removals before `until` (all when not given) applied, in 8-bit sRGB, top row first. */
function sourceCrop(reqId: number, x: number, y: number, w: number, h: number, maxSide: number, until?: string) {
  if (!origTex) throw new Error('no source');
  const L = Math.max(srcW, srcH);
  const px = Math.max(0, Math.floor(x * L)), py = Math.max(0, Math.floor(y * L));
  const pw = Math.max(1, Math.min(srcW, Math.ceil((x + w) * L)) - px), ph = Math.max(1, Math.min(srcH, Math.ceil((y + h) * L)) - py);
  const k = Math.min(1, maxSide / Math.max(pw, ph)), cw = Math.max(1, Math.round(pw * k)), ch = Math.max(1, Math.round(ph * k));
  let list = lastLook?.retouch ?? [];
  if (until) { const i = list.findIndex((r) => r.id === until); if (i >= 0) list = list.slice(0, i); }
  const full = target('CROPF', pw, ph, linearIn ? 'f16' : 'u8');
  gl.bindFramebuffer(gl.FRAMEBUFFER, full.fb); gl.viewport(0, 0, pw, ph);
  drawRect(origTex, [px / srcW, py / srcH, pw / srcW, ph / srcH], 0, 0, pw, ph, pw, ph, 0);
  if (!linearIn || floatTargets) drawPatches(list, full.fb, pw, ph, px, py, L, linearIn);
  const t = target('CROP', cw, ch, 'u8');
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, cw, ch);
  drawRect(full.tex, [0, 0, 1, 1], 0, 0, cw, ch, cw, ch, linearIn ? 2 : 0);
  const data = new Uint8Array(cw * ch * 4);
  gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, data);
  post({ type: 'sourceCrop', reqId, width: cw, height: ch, data, px: { x: px, y: py, w: pw, h: ph }, srcW, srcH }, [data.buffer]);
}

// ---- sources ------------------------------------------------------------------------------------
function dropSource() {
  if (origTex) gl.deleteTexture(origTex);
  if (retTex) gl.deleteTexture(retTex);
  if (retFb) gl.deleteFramebuffer(retFb);
  origTex = srcTex = retTex = retFb = null; retKey = '';
}
function load(source: Source) {
  dropSource();
  srcTex = origTex = makeTex();
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  origW = source.origW;
  if (source.kind === 'bitmap') {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source.bitmap);
    srcW = source.bitmap.width; srcH = source.bitmap.height;
    source.bitmap.close();
    linearIn = false;
  } else {
    const f = source.frame;
    const half = rgb16ToHalfRGBA(f.data, f.width, 0, 0, f.width, f.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, f.width, f.height, 0, gl.RGBA, gl.HALF_FLOAT, half);
    srcW = f.width; srcH = f.height;
    linearIn = true;
  }
  sizeCanvas(srcW, srcH);
  sizeBrush(srcW, srcH);
  releasePool();
}

function setLook(look: Look) {
  lastLook = look;
  applyRetouch(look.retouch);
  setMasks(look.masks);
  const want = !isIdentityCurve(look.curve);
  if (want || hasCurve) {
    gl.bindTexture(gl.TEXTURE_2D, curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.FLOAT, curveLut(look.curve));
  }
  hasCurve = want;
}

function setLut(lut: Lut3D | null, amount: number) {
  gl.bindTexture(gl.TEXTURE_3D, lutTex);
  if (lut) { gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.FLOAT, lut.data); lutSize = lut.size; }
  lutAmt = lut ? amount : 0;
}

function drawToCanvas() {
  frameQueued = false;
  if (!srcTex || !lastLook) return;
  const t0 = performance.now();
  const full = { w: srcW, h: srcH };
  const g = activeGeo(lastLook, lastOpts);
  const whole = { x: 0, y: 0, w: srcW, h: srcH };
  if (!g) {
    sizeCanvas(srcW, srcH);
    runPipeline(srcTex, whole, whole, full, null, lastOpts, lastLook);
  } else {
    const o = outputSize(srcW, srcH, g, !!lastOpts.frame);
    const G = target('pG', srcW, srcH, 'u8');
    runPipeline(srcTex, whole, whole, full, G.fb, lastOpts, lastLook);
    sizeCanvas(o.w, o.h);
    geoPass(G.tex, srcW, srcH, outputToSource(srcW, srcH, g, o.w, o.h, !!lastOpts.frame), null, o.w, o.h);
  }
  gl.flush();
  post({ type: 'rendered', ms: performance.now() - t0 });
  clearTimeout(histTimer);
  histTimer = setTimeout(histogram, 150);
}

/** Renders the whole image at w×h into an 8-bit buffer, top row first. */
function renderSmall(w: number, h: number, look: Look | null, opts: RenderOpts = { original: false, clipping: false }): Uint8Array {
  const out = target('OUT8', w, h, 'u8');
  runPipeline(srcTex!, { x: 0, y: 0, w, h }, { x: 0, y: 0, w, h }, { w, h }, out.fb, opts, look, 'h');
  const px = new Uint8Array(w * h * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return flipRows(px, w, h);
}
/** Like renderSmall, with orientation, straighten and crop applied; the long side of the result is at most `size`. */
function renderSmallGeo(size: number, look: Look | null, original = false): { px: Uint8Array; w: number; h: number } {
  const g = activeGeo(look);
  const opts = { original, clipping: false };
  if (!g) { const { w, h } = smallSize(size); return { px: renderSmall(w, h, look, opts), w, h }; }
  // develop at a size where the cropped output is about `size` on its long side
  const full = outputSize(srcW, srcH, g);
  const k = Math.min(1, size / Math.max(full.w, full.h));
  const sw = Math.max(1, Math.round(srcW * k)), sh = Math.max(1, Math.round(srcH * k));
  const G = target('hG', sw, sh, 'u8');
  runPipeline(srcTex!, { x: 0, y: 0, w: sw, h: sh }, { x: 0, y: 0, w: sw, h: sh }, { w: sw, h: sh }, G.fb, opts, look, 'h');
  const o = outputSize(sw, sh, g);
  const out = target('OUT8', o.w, o.h, 'u8');
  geoPass(G.tex, sw, sh, outputToSource(sw, sh, g, o.w, o.h), out.fb, o.w, o.h);
  const px = new Uint8Array(o.w * o.h * 4);
  gl.readPixels(0, 0, o.w, o.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return { px: flipRows(px, o.w, o.h), w: o.w, h: o.h };
}
function flipRows(px: Uint8Array, w: number, h: number): Uint8Array {
  const row = w * 4, tmp = new Uint8Array(row);
  for (let y = 0; y < h >> 1; y++) {
    const a = y * row, b = (h - 1 - y) * row;
    tmp.set(px.subarray(a, a + row)); px.copyWithin(a, b, b + row); px.set(tmp, b);
  }
  return px;
}

function smallSize(size: number) {
  const s = Math.min(1, size / Math.max(srcW, srcH));
  return { w: Math.max(1, Math.round(srcW * s)), h: Math.max(1, Math.round(srcH * s)) };
}

function histogram() {
  if (!srcTex || !lastLook) return;
  const { px } = renderSmallGeo(256, lastLook);
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++;
    l[Math.round(px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722)]++;
  }
  post({ type: 'histogram', r, g, b, l }, [r.buffer, g.buffer, b.buffer, l.buffer]);
}

async function thumb(size: number, reqId: number, look?: Look) {
  if (!srcTex) return;
  const keepCurve = lastLook;
  if (look) setLook(look);
  const { px, w, h } = renderSmallGeo(size, look ?? lastLook);
  if (look && keepCurve) setLook(keepCurve);
  const oc = new OffscreenCanvas(w, h);
  oc.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
  post({ type: 'thumb', reqId, blob: await oc.convertToBlob({ type: 'image/jpeg', quality: 0.82 }) });
}

/** Scene statistics of the unedited image, for the preset recommender. */
function stats(reqId: number) {
  if (!srcTex) return;
  const { w, h } = smallSize(96);
  const px = renderSmall(w, h, null, { original: true, clipping: false });
  let sumL = 0, sumL2 = 0, sumS = 0, warm = 0, green = 0, sky = 0, skin = 0, low = 0, high = 0;
  const n = w * h;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const s = mx > 0 ? (mx - mn) / mx : 0;
    sumL += L; sumL2 += L * L; sumS += s; warm += r - b;
    if (g > r * 1.05 && g > b * 1.05 && s > 0.15) green++;
    const top = (i / 4) < n * 0.45;
    if (top && b > r * 1.05 && b >= g * 0.95 && L > 0.35) sky++;
    if (r > g && g > b && r - b > 0.08 && r - b < 0.45 && L > 0.25 && L < 0.85 && s > 0.15 && s < 0.6) skin++;
    if (L < 0.2) low++; if (L > 0.8) high++;
  }
  const meanL = sumL / n;
  const st: ImageStats = { meanL, contrast: Math.sqrt(Math.max(0, sumL2 / n - meanL * meanL)), sat: sumS / n, warmth: warm / n, green: green / n, sky: sky / n, skin: skin / n, lowKey: low / n, highKey: high / n };
  post({ type: 'stats', reqId, stats: st });
}

function straighten(reqId: number) {
  if (!srcTex) return;
  // Render at up to 3× the analysis size and box-average down: direct GPU minification would alias thin lines.
  const k = Math.max(1, Math.min(3, Math.floor(Math.max(srcW, srcH) / 640)));
  const { w: bw, h: bh } = smallSize(640 * k);
  const big = renderSmall(bw, bh, null, { original: true, clipping: false });
  const w = Math.floor(bw / k), h = Math.floor(bh / k);
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) { const i = ((y * k + dy) * bw + x * k + dx) * 4; r += big[i]; g += big[i + 1]; b += big[i + 2]; }
    const o = (y * w + x) * 4, n = k * k;
    px[o] = r / n; px[o + 1] = g / n; px[o + 2] = b / n; px[o + 3] = 255;
  }
  const res = estimateTilt(px, w, h);
  post({ type: 'straighten', reqId, angle: Math.round(-res.tilt * 10) / 10, confidence: res.confidence });
}

const MIME: Record<ExportFormat, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

async function exportImage(reqId: number, source: { kind: 'blob'; blob: Blob } | { kind: 'raw'; frame: RawFrame }, look: Look, maxSide: number, format: ExportFormat, quality: number) {
  const t0 = performance.now();
  setLook(look);
  let fw: number, fh: number;
  let bitmap: ImageBitmap | null = null;
  let raw: { data: Uint16Array; width: number; height: number } | null = null;
  if (source.kind === 'blob') {
    const probe = await createImageBitmap(source.blob); fw = probe.width; fh = probe.height; probe.close();
  } else { fw = source.frame.width; fh = source.frame.height; }
  const g0 = activeGeo(look);
  const ofull = g0 ? outputSize(fw, fh, g0) : { w: fw, h: fh };
  const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(ofull.w, ofull.h)) : 1;
  let W = Math.max(1, Math.round(fw * scale)), H = Math.max(1, Math.round(fh * scale));
  if (source.kind === 'blob') {
    bitmap = scale < 1 ? await createImageBitmap(source.blob, { resizeWidth: W, resizeHeight: H, resizeQuality: 'high' }) : await createImageBitmap(source.blob);
  } else {
    const f = Math.max(1, Math.round(1 / scale));
    raw = downscaleRgb16(source.frame.data, fw, fh, f);
    W = raw.width; H = raw.height;
  }
  const keepLinear = linearIn;
  linearIn = source.kind === 'raw';
  const g = activeGeo(look);
  const o = g ? outputSize(W, H, g) : { w: W, h: H };
  const OW = o.w, OH = o.h;
  const m: Affine | null = g ? outputToSource(W, H, g, OW, OH) : null;
  const out = new OffscreenCanvas(OW, OH);
  const ctx = out.getContext('2d')!;
  const long = Math.max(W, H);
  const apron = Math.ceil(3 * Math.max(0.012 * long, 6 * (W / origW)) + 0.06 * 0.75 * long * Math.abs(look.params.distortion / 100) + 8);
  // Output tiles; with geometry a tile's source area is its turned bounding box, so leave room for √2 growth.
  const T = Math.max(256, Math.min(2048, Math.floor((maxTex - 2 * apron - 4) / (g ? 1.42 : 1))));
  const tilesX = Math.ceil(OW / T), tilesY = Math.ceil(OH / T), total = tilesX * tilesY;
  const tex = makeTex(), tileFb = gl.createFramebuffer()!;
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  let done = 0;
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const ix = tx * T, iy = ty * T, iw = Math.min(T, OW - ix), ih = Math.min(T, OH - iy);
      // source region needed for this output tile (+ apron for blurs and lens correction)
      let need = { x: ix, y: iy, w: iw, h: ih };
      if (m) need = sourceBounds(m, ix, iy, iw, ih);
      const ex = Math.max(0, Math.floor(need.x) - apron), ey = Math.max(0, Math.floor(need.y) - apron);
      const ew = Math.max(1, Math.min(W, Math.ceil(need.x + need.w) + apron) - ex), eh = Math.max(1, Math.min(H, Math.ceil(need.y + need.h) + apron) - ey);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (bitmap) {
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, ex); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, ey); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, W);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, ew, eh, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      } else if (raw) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, ew, eh, 0, gl.RGBA, gl.HALF_FLOAT, rgb16ToHalfRGBA(raw.data, W, ex, ey, ew, eh));
      }
      if (look.retouch?.length && (!raw || floatTargets)) { // removals, drawn into this tile of the source
        gl.bindFramebuffer(gl.FRAMEBUFFER, tileFb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        drawPatches(look.retouch, tileFb, ew, eh, ex, ey, Math.max(W, H), !!raw);
      }
      const rect = { x: ex, y: ey, w: ew, h: eh };
      const px = new Uint8Array(iw * ih * 4);
      if (m) {
        const dev = target('EXP8', ew, eh, 'u8');
        runPipeline(tex, rect, rect, { w: W, h: H }, dev.fb, { original: false, clipping: false }, look, 'x');
        const tileOut = target('EXPG', iw, ih, 'u8');
        // tile-local output px → full output px → source px → px inside the developed region
        const local = compose([1, 0, -ex, 0, 1, -ey], compose(m, [1, 0, ix, 0, 1, iy]));
        geoPass(dev.tex, ew, eh, local, tileOut.fb, iw, ih);
        gl.readPixels(0, 0, iw, ih, gl.RGBA, gl.UNSIGNED_BYTE, px);
      } else {
        const o8 = target('EXP8', ew, eh, 'u8');
        runPipeline(tex, rect, rect, { w: W, h: H }, o8.fb, { original: false, clipping: false }, look, 'x');
        gl.bindFramebuffer(gl.FRAMEBUFFER, o8.fb);
        gl.readPixels(ix - ex, eh - (iy - ey) - ih, iw, ih, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
      ctx.putImageData(new ImageData(new Uint8ClampedArray(flipRows(px, iw, ih).buffer), iw, ih), ix, iy);
      done++;
      post({ type: 'progress', reqId, done, total });
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  gl.deleteTexture(tex); gl.deleteFramebuffer(tileFb);
  bitmap?.close();
  linearIn = keepLinear;
  releasePool();
  if (lastLook) setLook(lastLook);
  const blob = await out.convertToBlob({ type: MIME[format], quality: format === 'png' ? undefined : quality });
  post({ type: 'exported', reqId, blob, width: OW, height: OH, ms: performance.now() - t0 });
  if (lastLook) queue();
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'init': init(m.canvas); break;
      case 'load': load(m.source); if (lastLook) queue(); break;
      case 'render': await ready(m.look); setLook(m.look); lastOpts = m.opts; queue(); break;
      case 'lut': setLut(m.lut, m.amount); queue(); break;
      case 'thumb': await ready(m.look); await thumb(m.size, m.reqId, m.look); break;
      case 'stats': stats(m.reqId); break;
      case 'straighten': straighten(m.reqId); break;
      case 'sourceCrop': sourceCrop(m.reqId, m.x, m.y, m.w, m.h, m.maxSide, m.until); break;
      case 'pickSource': { const r = renderSmallGeo(m.size, { params: { ...DEFAULTS }, geo: m.geo }, true); post({ type: 'pickSource', reqId: m.reqId, width: r.w, height: r.h, data: r.px }, [r.px.buffer]); break; }
      case 'export': await ready(m.look); await exportImage(m.reqId, m.source, m.look, m.maxSide, m.format, m.quality); break;
      case 'release': dropSource(); lastLook = null; releasePool(); break;
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err), reqId: 'reqId' in m ? (m as any).reqId : undefined });
  }
};

function queue() {
  if (frameQueued || !lastLook) return;
  frameQueued = true;
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(drawToCanvas); else setTimeout(drawToCanvas, 0);
}
