/// <reference lib="webworker" />
// Render worker: owns the WebGL2 context on an OffscreenCanvas and runs the multi-pass develop pipeline
// for the live preview, the histogram, thumbnails and tiled full-resolution export.
import { VERT, DEVELOP, BLUR, FINISH, PARAM_COUNT } from './shaders';
import type { ToWorker, FromWorker, RenderOpts, ExportFormat, Look, Source, RawFrame, ImageStats } from './protocol';
import { PARAM_KEYS, DEFAULTS, curveLut, isIdentityCurve, type Lut3D } from '../doc/params';
import { rgb16ToHalfRGBA, downscaleRgb16 } from './half';

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

let gl: WebGL2RenderingContext;
let canvas: OffscreenCanvas;
let maxTex = 4096;
let floatTargets = false;
type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
let develop: Prog, blur: Prog, finish: Prog;
let srcTex: WebGLTexture | null = null;
let srcW = 0, srcH = 0, origW = 0, linearIn = false;
let curveTex: WebGLTexture, lutTex: WebGLTexture;
let hasCurve = false, lutAmt = 0, lutSize = 2;
let lastLook: Look | null = null;
let lastOpts: RenderOpts = { original: false, clipping: false };
let histTimer: ReturnType<typeof setTimeout> | undefined;
let frameQueued = false;
const params = new Float32Array(PARAM_COUNT);

function compile(type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
  return s;
}
function program(frag: string, names: string[]): Prog {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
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
  const common = ['P', 'uTile', 'uFull', 'uScale'];
  develop = program(DEVELOP, [...common, 'uSrc', 'uSrcRect', 'uLinearIn', 'uBase', 'uCurve', 'uHasCurve', 'uLut', 'uLutAmt', 'uLutSize']);
  blur = program(BLUR, ['uIn', 'uInSize', 'uOutSize', 'uDir', 'uSigma']);
  finish = program(FINISH, [...common, 'uA', 'uS', 'uM', 'uL', 'uOriginal', 'uOrig', 'uSrcRect', 'uLinearIn', 'uClip', 'uEncode']);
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
  gl.uniform1fv(develop.u.P, params);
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
  gl.uniform1fv(finish.u.P, params);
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
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

// ---- sources ------------------------------------------------------------------------------------
function load(source: Source) {
  if (srcTex) gl.deleteTexture(srcTex);
  srcTex = makeTex();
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
  canvas.width = srcW; canvas.height = srcH;
  releasePool();
}

function setLook(look: Look) {
  lastLook = look;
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
  runPipeline(srcTex, { x: 0, y: 0, w: srcW, h: srcH }, { x: 0, y: 0, w: srcW, h: srcH }, full, null, lastOpts, lastLook);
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
  const { w, h } = smallSize(256);
  const px = renderSmall(w, h, lastLook);
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++;
    l[Math.round(px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722)]++;
  }
  post({ type: 'histogram', r, g, b, l }, [r.buffer, g.buffer, b.buffer, l.buffer]);
}

async function thumb(size: number, reqId: number, look?: Look) {
  if (!srcTex) return;
  const { w, h } = smallSize(size);
  const keepCurve = lastLook;
  if (look) setLook(look);
  const px = renderSmall(w, h, look ?? lastLook);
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
  const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(fw, fh)) : 1;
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
  const out = new OffscreenCanvas(W, H);
  const ctx = out.getContext('2d')!;
  const long = Math.max(W, H);
  const apron = Math.ceil(3 * Math.max(0.012 * long, 6 * (W / origW)) + 0.06 * 0.75 * long * Math.abs(look.params.distortion / 100) + 8);
  const T = Math.max(256, Math.min(2048, maxTex - 2 * apron));
  const tilesX = Math.ceil(W / T), tilesY = Math.ceil(H / T), total = tilesX * tilesY;
  const tex = makeTex();
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const outT = { w: 0, h: 0, t: null as Target | null };
  let done = 0;
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const ix = tx * T, iy = ty * T, iw = Math.min(T, W - ix), ih = Math.min(T, H - iy);
      const ex = Math.max(0, ix - apron), ey = Math.max(0, iy - apron);
      const ew = Math.min(W, ix + iw + apron) - ex, eh = Math.min(H, iy + ih + apron) - ey;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (bitmap) {
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, ex); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, ey); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, W);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, ew, eh, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      } else if (raw) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, ew, eh, 0, gl.RGBA, gl.HALF_FLOAT, rgb16ToHalfRGBA(raw.data, W, ex, ey, ew, eh));
      }
      const o = target('EXP8', ew, eh, 'u8'); outT.t = o;
      const rect = { x: ex, y: ey, w: ew, h: eh };
      runPipeline(tex, rect, rect, { w: W, h: H }, o.fb, { original: false, clipping: false }, look, 'x');
      const px = new Uint8Array(iw * ih * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, o.fb);
      gl.readPixels(ix - ex, eh - (iy - ey) - ih, iw, ih, gl.RGBA, gl.UNSIGNED_BYTE, px);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(flipRows(px, iw, ih).buffer), iw, ih), ix, iy);
      done++;
      post({ type: 'progress', reqId, done, total });
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  gl.deleteTexture(tex);
  bitmap?.close();
  linearIn = keepLinear;
  releasePool();
  if (lastLook) setLook(lastLook);
  const blob = await out.convertToBlob({ type: MIME[format], quality: format === 'png' ? undefined : quality });
  post({ type: 'exported', reqId, blob, width: W, height: H, ms: performance.now() - t0 });
  if (lastLook) queue();
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'init': init(m.canvas); break;
      case 'load': load(m.source); if (lastLook) queue(); break;
      case 'render': setLook(m.look); lastOpts = m.opts; queue(); break;
      case 'lut': setLut(m.lut, m.amount); queue(); break;
      case 'thumb': await thumb(m.size, m.reqId, m.look); break;
      case 'stats': stats(m.reqId); break;
      case 'export': await exportImage(m.reqId, m.source, m.look, m.maxSide, m.format, m.quality); break;
      case 'release': if (srcTex) { gl.deleteTexture(srcTex); srcTex = null; } lastLook = null; releasePool(); break;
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
