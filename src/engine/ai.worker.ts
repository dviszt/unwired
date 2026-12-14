/// <reference lib="webworker" />
// On-device selection worker. The models and the ONNX Runtime WebAssembly come from the app's own origin (no third-party
// requests, nothing leaves the phone); each model is checked against its SHA-256 before it is used.
import * as ort from 'onnxruntime-web/wasm';
import { MODELS, netOf, subjectInput, subjectOutput, skyInput, skyOutput, greyOf, finishMask, type AiModel, type NetModel } from './ai';

export type AiRequest = { type: 'run'; reqId: number; base: string; model: AiModel; width: number; height: number; data: Uint8Array };
export type AiReply =
  | { type: 'progress'; reqId: number; phase: 'download' | 'run'; done: number; total: number }
  | { type: 'done'; reqId: number; width: number; height: number; image: string; coverage: number; ms: number }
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

async function run(m: AiRequest) {
  const t0 = performance.now(), net = netOf(m.model), { width: W, height: H, data } = m;
  const s = await session(net, m.reqId);
  post({ type: 'progress', reqId: m.reqId, phase: 'run', done: 0, total: 1 });
  let prob: Float32Array;
  if (net === 'subject') {
    const x = new ort.Tensor('float32', subjectInput(data, W, H), [1, 3, 320, 320]);
    const r = await s.run({ [s.inputNames[0]]: x });
    prob = subjectOutput(r[s.outputNames[0]].data as Float32Array, 320, W, H);
  } else {
    const { tensor, nw, nh } = skyInput(data, W, H);
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', tensor, [1, 513, 513, 3]) });
    const out = r[s.outputNames[0]];
    prob = skyOutput(out.data as Float32Array, out.dims[1], out.dims[3], nw, nh, W, H);
  }
  const mask = finishMask(greyOf(data, W, H), prob, W, H, m.model === 'background');
  // stored as a small lossless-enough grey image inside the edit (WebP, PNG where WebP encoding is unavailable)
  let on = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] > 127) on++;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0, j = 0; i < mask.length; i++, j += 4) { rgba[j] = rgba[j + 1] = rgba[j + 2] = mask[i]; rgba[j + 3] = 255; }
  const c = new OffscreenCanvas(W, H);
  c.getContext('2d')!.putImageData(new ImageData(rgba, W, H), 0, 0);
  let blob = await c.convertToBlob({ type: 'image/webp', quality: 0.9 });
  if (blob.type !== 'image/webp') blob = await c.convertToBlob({ type: 'image/png' });
  const image = new FileReaderSync().readAsDataURL(blob);
  post({ type: 'done', reqId: m.reqId, width: W, height: H, image, coverage: on / mask.length, ms: performance.now() - t0 });
}

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const m = e.data;
  if (m?.type !== 'run') return;
  // only ever load from our own origin
  const b = new URL(m.base, self.location.href);
  if (b.origin !== self.location.origin) { post({ type: 'error', reqId: m.reqId, message: 'origin' }); return; }
  base = b.href.endsWith('/') ? b.href : b.href + '/';
  run(m).catch((err) => post({ type: 'error', reqId: m.reqId, message: err instanceof Error ? err.message : String(err) }));
};
