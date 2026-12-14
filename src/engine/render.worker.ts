/// <reference lib="webworker" />
// Render worker: owns the WebGL2 context on an OffscreenCanvas so slider drags never block the UI thread.
import { VERT, FRAG } from './shaders';
import type { ToWorker, FromWorker, RenderOpts, ExportFormat } from './protocol';
import type { BasicParams } from '../doc/model';

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

let gl: WebGL2RenderingContext;
let canvas: OffscreenCanvas;
let prog: WebGLProgram;
let srcTex: WebGLTexture | null = null;
let srcW = 0, srcH = 0;
let maxTex = 4096;
const U: Record<string, WebGLUniformLocation | null> = {};
let lastParams: BasicParams | null = null;
let lastOpts: RenderOpts = { original: false, clipping: false };
let histTimer: ReturnType<typeof setTimeout> | undefined;
let frameQueued = false;

function compile(type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
  return s;
}

function init(c: OffscreenCanvas) {
  canvas = c;
  const ctx = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false });
  if (!ctx) throw new Error('webgl2 unavailable');
  gl = ctx;
  prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.bindAttribLocation(prog, 0, 'aPos');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
  gl.useProgram(prog);
  for (const n of ['uTex', 'uFlip', 'uExposure', 'uContrast', 'uHigh', 'uShadow', 'uWhite', 'uBlack', 'uTemp', 'uTint', 'uVib', 'uSat', 'uOriginal', 'uClip']) U[n] = gl.getUniformLocation(prog, n);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(U.uTex, 0);
  maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  post({ type: 'ready', caps: { renderer: 'webgl2', maxTexture: maxTex, gpu } });
}

function makeTex(): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function load(bitmap: ImageBitmap) {
  if (srcTex) gl.deleteTexture(srcTex);
  srcTex = makeTex();
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
  srcW = bitmap.width; srcH = bitmap.height;
  bitmap.close();
  canvas.width = srcW; canvas.height = srcH;
}

function setUniforms(p: BasicParams, o: RenderOpts, flip: number) {
  gl.uniform1f(U.uFlip, flip);
  gl.uniform1f(U.uExposure, p.exposure);
  gl.uniform1f(U.uContrast, p.contrast / 100);
  gl.uniform1f(U.uHigh, p.highlights / 100);
  gl.uniform1f(U.uShadow, p.shadows / 100);
  gl.uniform1f(U.uWhite, p.whites / 100);
  gl.uniform1f(U.uBlack, p.blacks / 100);
  gl.uniform1f(U.uTemp, p.temperature / 100);
  gl.uniform1f(U.uTint, p.tint / 100);
  gl.uniform1f(U.uVib, p.vibrance / 100);
  gl.uniform1f(U.uSat, p.saturation / 100);
  gl.uniform1i(U.uOriginal, o.original ? 1 : 0);
  gl.uniform1i(U.uClip, o.clipping ? 1 : 0);
}

function drawToCanvas() {
  frameQueued = false;
  if (!srcTex || !lastParams) return;
  const t0 = performance.now();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, srcW, srcH);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, srcTex);
  setUniforms(lastParams, lastOpts, 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.flush();
  post({ type: 'rendered', ms: performance.now() - t0 });
  clearTimeout(histTimer);
  histTimer = setTimeout(histogram, 120);
}

/** Renders the current source with params into an RGBA8 framebuffer of w×h and reads it back top row first. */
function renderOffscreen(tex: WebGLTexture, w: number, h: number, p: BasicParams, o: RenderOpts): Uint8Array {
  const target = makeTex();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  gl.viewport(0, 0, w, h);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  setUniforms(p, o, 1);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb);
  gl.deleteTexture(target);
  return px;
}

function histogram() {
  if (!srcTex || !lastParams) return;
  const w = Math.min(256, srcW), h = Math.max(1, Math.round((w * srcH) / srcW));
  const px = renderOffscreen(srcTex, w, h, lastParams, { original: false, clipping: false });
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++;
    l[Math.round(px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722)]++;
  }
  post({ type: 'histogram', r, g, b, l }, [r.buffer, g.buffer, b.buffer, l.buffer]);
}

async function thumb(size: number, reqId: number) {
  if (!srcTex || !lastParams) return;
  const s = Math.min(1, size / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * s)), h = Math.max(1, Math.round(srcH * s));
  const px = renderOffscreen(srcTex, w, h, lastParams, { original: false, clipping: false });
  const oc = new OffscreenCanvas(w, h);
  oc.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
  post({ type: 'thumb', reqId, blob: await oc.convertToBlob({ type: 'image/jpeg', quality: 0.82 }) });
}

const MIME: Record<ExportFormat, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

async function exportImage(reqId: number, source: Blob, p: BasicParams, maxSide: number, format: ExportFormat, quality: number) {
  const t0 = performance.now();
  const probe = await createImageBitmap(source);
  const fw = probe.width, fh = probe.height;
  probe.close();
  const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(fw, fh)) : 1;
  const W = Math.max(1, Math.round(fw * scale)), H = Math.max(1, Math.round(fh * scale));
  const full = scale < 1
    ? await createImageBitmap(source, { resizeWidth: W, resizeHeight: H, resizeQuality: 'high' })
    : await createImageBitmap(source);
  const out = new OffscreenCanvas(W, H);
  const ctx = out.getContext('2d')!;
  const T = Math.min(2048, maxTex);
  const tilesX = Math.ceil(W / T), tilesY = Math.ceil(H / T);
  const total = tilesX * tilesY;
  const tex = makeTex();
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  let done = 0;
  // The develop chain is per-pixel in M1, so tiles need no overlap. Neighbourhood filters (M2) will add a 32 px apron.
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const x = tx * T, y = ty * T, w = Math.min(T, W - x), h = Math.min(T, H - y);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, W);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, full);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      const px = renderOffscreen(tex, w, h, p, { original: false, clipping: false });
      ctx.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), x, y);
      done++;
      post({ type: 'progress', reqId, done, total });
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  gl.deleteTexture(tex);
  full.close();
  const blob = await out.convertToBlob({ type: MIME[format], quality: format === 'png' ? undefined : quality });
  post({ type: 'exported', reqId, blob, width: W, height: H, ms: performance.now() - t0 });
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'init': init(m.canvas); break;
      case 'load': load(m.bitmap); if (lastParams) queue(); break;
      case 'render': lastParams = m.params; lastOpts = m.opts; queue(); break;
      case 'thumb': await thumb(m.size, m.reqId); break;
      case 'export': await exportImage(m.reqId, m.source, m.params, m.maxSide, m.format, m.quality); break;
      case 'release': if (srcTex) { gl.deleteTexture(srcTex); srcTex = null; } lastParams = null; break;
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err), reqId: 'reqId' in m ? (m as any).reqId : undefined });
  }
};

function queue() {
  if (frameQueued) return;
  frameQueued = true;
  // Coalesce bursts of slider events into one draw per animation frame.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(drawToCanvas); else setTimeout(drawToCanvas, 0);
}
