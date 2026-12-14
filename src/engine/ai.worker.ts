/// <reference lib="webworker" />
// On-device selection worker. The models and the ONNX Runtime WebAssembly come from the app's own origin (no third-party
// requests, nothing leaves the phone); each model is checked against its SHA-256 before it is used.
import * as ort from 'onnxruntime-web/wasm';
import { MODELS, netOf, subjectInput, subjectOutput, skyInput, skyOutput, peopleInput, peopleOutput, greyOf, finishMask, type AiModel, type NetModel } from './ai';
import { PERSON_PARTS, type PersonPart } from '../doc/masks';

export type AiRequest = { type: 'run'; reqId: number; base: string; model: AiModel; groups?: PersonPart[][]; width: number; height: number; data: Uint8Array };
export type InpaintRequest = { type: 'inpaint'; reqId: number; base: string; width: number; height: number; data: Uint8Array; hole: Uint8Array };
export type AiReply =
  | { type: 'progress'; reqId: number; phase: 'download' | 'run'; done: number; total: number }
  | { type: 'done'; reqId: number; width: number; height: number; image: string; coverage: number; images: { image: string; coverage: number }[]; ms: number }
  | { type: 'inpainted'; reqId: number; x: number; y: number; w: number; h: number; image: string; ms: number }
  | { type: 'error'; reqId: number; message: string };

let base = '';
const root = () => base;
ort.env.wasm.numThreads = 1;           // GitHub Pages cannot send COOP/COEP, so no SharedArrayBuffer threads
ort.env.wasm.proxy = false;
ort.env.logLevel = 'error';

const post = (m: AiReply, t: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, t);
const sessions = new Map<NetModel, Promise<ort.InferenceSession>>();

async function sha256(buf: ArrayBuffer) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function download(net: NetModel, reqId: number): Promise<ArrayBuffer> {
  const info = MODELS[net];
  const res = await fetch(root() + info.file, { credentials: 'same-origin' });
  if (!res.ok || !res.body) throw new Error(`model ${res.status}`);
  const total = info.bytes, reader = res.body.getReader(), out = new Uint8Array(total);
  let done = 0, last = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    if (done + value.length > total) throw new Error('model size');
    out.set(value, done); done += value.length;
    if (done - last > 256 * 1024) { last = done; post({ type: 'progress', reqId, phase: 'download', done, total }); }
  }
  if (done !== total || (await sha256(out.buffer)) !== info.sha256) throw new Error('model integrity');
  return out.buffer;
}

function session(net: NetModel, reqId: number) {
  let s = sessions.get(net);
  if (!s) {
    ort.env.wasm.wasmPaths = { mjs: root() + 'ort/ort-wasm-simd-threaded.mjs', wasm: root() + 'ort/ort-wasm-simd-threaded.wasm' } as any;
    s = download(net, reqId).then((buf) => ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }));
    s.catch(() => sessions.delete(net));
    sessions.set(net, s);
  }
  return s;
}

async function toDataUrl(rgba: Uint8ClampedArray, W: number, H: number, quality: number) {
  const c = new OffscreenCanvas(W, H);
  c.getContext('2d')!.putImageData(new ImageData(rgba, W, H), 0, 0);
  let blob = await c.convertToBlob({ type: 'image/webp', quality });
  if (blob.type !== 'image/webp') blob = await c.convertToBlob({ type: 'image/png' });
  return new FileReaderSync().readAsDataURL(blob);
}
/** Stored as a small grey image inside the edit (WebP, PNG where WebP encoding is unavailable). */
async function maskImage(mask: Uint8Array, W: number, H: number) {
  let on = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] > 127) on++;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0, j = 0; i < mask.length; i++, j += 4) { rgba[j] = rgba[j + 1] = rgba[j + 2] = mask[i]; rgba[j + 3] = 255; }
  return { image: await toDataUrl(rgba, W, H, 0.9), coverage: on / mask.length };
}

async function run(m: AiRequest) {
  const t0 = performance.now(), net = netOf(m.model), { width: W, height: H, data } = m;
  const s = await session(net, m.reqId);
  post({ type: 'progress', reqId: m.reqId, phase: 'run', done: 0, total: 1 });
  const guide = greyOf(data, W, H);
  const probs: Float32Array[] = [];
  if (net === 'subject') {
    const x = new ort.Tensor('float32', subjectInput(data, W, H), [1, 3, 320, 320]);
    const r = await s.run({ [s.inputNames[0]]: x });
    probs.push(subjectOutput(r[s.outputNames[0]].data as Float32Array, 320, W, H));
  } else if (net === 'sky') {
    const { tensor, nw, nh } = skyInput(data, W, H);
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', tensor, [1, 513, 513, 3]) });
    const out = r[s.outputNames[0]];
    probs.push(skyOutput(out.data as Float32Array, out.dims[1], out.dims[3], nw, nh, W, H));
  } else {
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', peopleInput(data, W, H), [1, 256, 256, 3]) });
    const out = r[s.outputNames[0]];
    for (const g of m.groups?.length ? m.groups : [PERSON_PARTS]) probs.push(peopleOutput(out.data as Float32Array, out.dims[1], out.dims[3], g, W, H));
  }
  const images: { image: string; coverage: number }[] = [];
  for (const p of probs) images.push(await maskImage(finishMask(guide, p, W, H, m.model === 'background'), W, H));
  post({ type: 'done', reqId: m.reqId, width: W, height: H, image: images[0].image, coverage: images[0].coverage, images, ms: performance.now() - t0 });
}

/** Object removal: MI-GAN fills the hole of a photo crop; returns only the changed area as an RGBA patch with a soft edge. */
async function inpaint(m: InpaintRequest) {
  const t0 = performance.now(), { width: W, height: H, data, hole } = m;
  const s = await session('remove', m.reqId);
  post({ type: 'progress', reqId: m.reqId, phase: 'run', done: 0, total: 1 });
  const grown = dilate(hole, W, H, Math.max(2, Math.round(Math.max(W, H) / 300)));
  const img = new Uint8Array(3 * W * H), keep = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < W * H; i++, j += 4) { img[i] = data[j]; img[W * H + i] = data[j + 1]; img[2 * W * H + i] = data[j + 2]; keep[i] = grown[i] > 127 ? 0 : 255; }
  const r = await s.run({ image: new ort.Tensor('uint8', img, [1, 3, H, W]), mask: new ort.Tensor('uint8', keep, [1, 1, H, W]) });
  const res = r[s.outputNames[0]].data as Uint8Array;
  const alpha = feather(dilate(grown, W, H, 2), W, H, 2);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alpha[y * W + x] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) throw new Error('empty');
  const pw = x1 - x0 + 1, ph = y1 - y0 + 1, rgba = new Uint8ClampedArray(pw * ph * 4);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const i = (y + y0) * W + x + x0, o = (y * pw + x) * 4;
    rgba[o] = res[i]; rgba[o + 1] = res[W * H + i]; rgba[o + 2] = res[2 * W * H + i]; rgba[o + 3] = alpha[i];
  }
  const image = await toDataUrl(rgba, pw, ph, 0.92);
  post({ type: 'inpainted', reqId: m.reqId, x: x0, y: y0, w: pw, h: ph, image, ms: performance.now() - t0 });
}
function dilate(a: Uint8Array, W: number, H: number, r: number): Uint8Array {
  const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let k = Math.max(0, x - r); k <= Math.min(W - 1, x + r) && v < 255; k++) v = Math.max(v, a[y * W + k]); tmp[y * W + x] = v; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let k = Math.max(0, y - r); k <= Math.min(H - 1, y + r) && v < 255; k++) v = Math.max(v, tmp[k * W + x]); out[y * W + x] = v; }
  return out;
}
function feather(a: Uint8Array, W: number, H: number, r: number): Uint8Array {
  const tmp = new Float32Array(W * H), out = new Uint8Array(W * H), n = 2 * r + 1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -r; k <= r; k++) s += a[y * W + Math.min(W - 1, Math.max(0, x + k))]; tmp[y * W + x] = s / n; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -r; k <= r; k++) s += tmp[Math.min(H - 1, Math.max(0, y + k)) * W + x]; out[y * W + x] = Math.round(s / n); }
  return out;
}

self.onmessage = (e: MessageEvent<AiRequest | InpaintRequest>) => {
  const m = e.data;
  if (m?.type !== 'run' && m?.type !== 'inpaint') return;
  // only ever load from our own origin
  const b = new URL(m.base, self.location.href);
  if (b.origin !== self.location.origin) { post({ type: 'error', reqId: m.reqId, message: 'origin' }); return; }
  base = b.href.endsWith('/') ? b.href : b.href + '/';
  (m.type === 'run' ? run(m) : inpaint(m)).catch((err) => post({ type: 'error', reqId: m.reqId, message: err instanceof Error ? err.message : String(err) }));
};
