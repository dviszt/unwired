/// <reference lib="webworker" />
// On-device selection worker. The models and the ONNX Runtime WebAssembly come from the app's own origin (no third-party
// requests, nothing leaves the phone); each model is checked against its SHA-256 before it is used.
import * as ort from 'onnxruntime-web/wasm';
import { MODELS, netOf, subjectInput, subjectOutput, skyInput, skyOutput, peopleInput, peopleOutput, findPersons, personWeight, detectInput, decodePeople, decodeFaces, type PersonBox, type FaceBox, greyOf, finishMask, type AiModel, type NetModel } from './ai';
import { PERSON_PARTS, type PersonPart } from '../doc/masks';
import { dilate, feather, findSource, healPatch, type HealMode } from './heal';

export type AiRequest = { type: 'run'; reqId: number; base: string; model: AiModel; groups?: PeopleGroup[]; token?: string; width: number; height: number; data: Uint8Array };
export interface PeopleGroup { parts: PersonPart[]; persons?: number[] }
export type InpaintRequest = { type: 'inpaint'; reqId: number; base: string; width: number; height: number; data: Uint8Array; hole: Uint8Array };
export type FaceRequest = { type: 'faces'; reqId: number; base: string; width: number; height: number; data: Uint8Array };
export interface Face { score: number; box: [number, number, number, number]; pts: number[] } // image px; pts = 478 × (x, y)
export type HealRequest = { type: 'heal'; reqId: number; base: string; mode: HealMode; offset?: [number, number]; width: number; height: number; data: Uint8Array; hole: Uint8Array };
export type AiReply =
  | { type: 'progress'; reqId: number; phase: 'download' | 'run'; done: number; total: number; net?: NetModel }
  | { type: 'done'; reqId: number; width: number; height: number; image: string; coverage: number; images: { image: string; coverage: number }[]; persons?: (PersonBox & { thumb: string })[]; ms: number }
  | { type: 'faces'; reqId: number; faces: Face[]; ms: number }
  | { type: 'inpainted'; reqId: number; x: number; y: number; w: number; h: number; image: string; dx?: number; dy?: number; ms: number }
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
    if (done - last > 256 * 1024) { last = done; post({ type: 'progress', reqId, phase: 'download', done, total, net }); }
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

let peopleCache: { token: string; logits: Float32Array; S: number; C: number; labels: Int16Array; persons: PersonBox[] } | null = null;
/** Small square preview of one person for the picker. */
async function thumbOf(data: Uint8Array, W: number, H: number, b: PersonBox) {
  const cx = (b.x + b.w / 2) * W, cy = (b.y + b.h / 2) * H, side = Math.max(b.w * W, b.h * H) * 1.1;
  const src = new OffscreenCanvas(W, H);
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data.buffer.slice(0)), W, H), 0, 0);
  const T = 96, c = new OffscreenCanvas(T, T), g = c.getContext('2d')!;
  g.fillStyle = '#111'; g.fillRect(0, 0, T, T);
  g.drawImage(src, cx - side / 2, cy - side / 2, side, side, 0, 0, T, T);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  return new FileReaderSync().readAsDataURL(blob);
}

async function run(m: AiRequest) {
  const t0 = performance.now(), net = netOf(m.model), { width: W, height: H, data } = m;
  const s = await session(net, m.reqId);
  post({ type: 'progress', reqId: m.reqId, phase: 'run', done: 0, total: 1 });
  const guide = greyOf(data, W, H);
  const probs: Float32Array[] = [];
  let persons: (PersonBox & { thumb: string })[] | undefined;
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
    // the same photo is asked again when the person picks people and parts: reuse the model's answer
    let pc = m.token && peopleCache?.token === m.token ? peopleCache : null;
    if (!pc) {
      const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', peopleInput(data, W, H), [1, 256, 256, 3]) });
      const out = r[s.outputNames[0]], logits = out.data as Float32Array, S = out.dims[1], C = out.dims[3];
      // separate people: a person detector gives one box per person, the parts model's pixels are shared out by box
      const d = await session('detect', m.reqId);
      const dr = await d.run({ [d.inputNames[0]]: new ort.Tensor('float32', detectInput(data, W, H), [1, 320, 320, 3]) });
      const sc = Object.values(dr).find((t) => t.dims.length === 3 && t.dims[2] !== 4)!, bx = Object.values(dr).find((t) => t.dims.length === 3 && t.dims[2] === 4)!;
      const boxes = decodePeople(sc.data as Float32Array, bx.data as Float32Array, sc.dims[2]).map((p) => p.b);
      pc = peopleCache = { token: m.token ?? '', logits, S, C, ...findPersons(logits, S, C, boxes) };
    }
    for (const g of m.groups?.length ? m.groups : [{ parts: PERSON_PARTS }]) {
      const p = peopleOutput(pc.logits, pc.S, pc.C, g.parts, W, H);
      if (g.persons?.length) { const w = personWeight(pc.labels, pc.S, g.persons, W, H); for (let i = 0; i < p.length; i++) p[i] *= w[i]; }
      probs.push(p);
    }
    persons = await Promise.all(pc.persons.map(async (b) => ({ ...b, thumb: await thumbOf(data, W, H, b) })));
  }
  const images: { image: string; coverage: number }[] = [];
  for (const p of probs) images.push(await maskImage(finishMask(guide, p, W, H, m.model === 'background'), W, H));
  post({ type: 'done', reqId: m.reqId, width: W, height: H, image: images[0].image, coverage: images[0].coverage, images, persons, ms: performance.now() - t0 });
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
/** Heal / Clone (no model): picks a source spot unless one is given, returns the patch like inpaint does. */
async function heal(m: HealRequest) {
  const t0 = performance.now(), { width: W, height: H, data, hole } = m;
  const [dx, dy] = m.offset ?? findSource(data, W, H, hole);
  const p = healPatch(data, W, H, hole, Math.round(dx), Math.round(dy), m.mode);
  const image = await toDataUrl(p.rgba, p.w, p.h, 0.92);
  post({ type: 'inpainted', reqId: m.reqId, x: p.x, y: p.y, w: p.w, h: p.h, image, dx: Math.round(dx), dy: Math.round(dy), ms: performance.now() - t0 });
}

/** Finds faces and their 478-point meshes. Small faces are caught by also looking at overlapping tiles. */
async function faces(m: FaceRequest) {
  const t0 = performance.now(), { width: W, height: H, data } = m;
  const det = await session('faceDetect', m.reqId), mesh = await session('faceMesh', m.reqId);
  post({ type: 'progress', reqId: m.reqId, phase: 'run', done: 0, total: 1 });
  const src = new OffscreenCanvas(W, H); src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data.buffer.slice(0)), W, H), 0, 0);
  const sq = new OffscreenCanvas(128, 128), sg = sq.getContext('2d', { willReadFrequently: true })!;
  type Cand = { score: number; cx: number; cy: number; size: number; ang: number };
  const cands: Cand[] = [];
  const runDet = async (x0: number, y0: number, S: number) => {
    sg.fillStyle = '#000'; sg.fillRect(0, 0, 128, 128);
    sg.drawImage(src, x0, y0, S, S, 0, 0, 128, 128);
    const px = sg.getImageData(0, 0, 128, 128).data, t = new Float32Array(128 * 128 * 3);
    for (let i = 0, j = 0; i < 128 * 128; i++, j += 4) { t[i * 3] = px[j] / 127.5 - 1; t[i * 3 + 1] = px[j + 1] / 127.5 - 1; t[i * 3 + 2] = px[j + 2] / 127.5 - 1; }
    const r = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', t, [1, 128, 128, 3]) });
    const reg = Object.values(r).find((x) => x.dims[2] === 16)!, cls = Object.values(r).find((x) => x.dims[2] === 1)!;
    for (const f of decodeFaces(reg.data as Float32Array, cls.data as Float32Array) as FaceBox[]) {
      const ex = x0 + f.re[0] * S, ey = y0 + f.re[1] * S, lx = x0 + f.le[0] * S, ly = y0 + f.le[1] * S;
      cands.push({ score: f.score, cx: x0 + f.cx * S, cy: y0 + f.cy * S, size: Math.max(f.w, f.h) * S, ang: Math.atan2(ly - ey, lx - ex) });
    }
  };
  const L = Math.max(W, H);
  await runDet((W - L) / 2, (H - L) / 2, L);
  for (const n of [2, 3]) { const S = Math.max(W, H) / n * 1.3; for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) await runDet(ix * (W - S) / Math.max(1, n - 1), iy * (H - S) / Math.max(1, n - 1), S); }
  cands.sort((a, b) => b.score - a.score);
  const picked: Cand[] = [];
  for (const c of cands) if (picked.every((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy) > Math.max(p.size, c.size) * 0.5)) picked.push(c);
  const out: Face[] = [];
  const crop = new OffscreenCanvas(256, 256), cg = crop.getContext('2d', { willReadFrequently: true })!;
  for (const c of picked.slice(0, 8)) {
    // crop rotated so the eyes are level, 1.5 × the face box
    const size = c.size * 1.5, k = size / 256, cs = Math.cos(c.ang), sn = Math.sin(c.ang);
    cg.setTransform(1, 0, 0, 1, 0, 0); cg.fillStyle = '#000'; cg.fillRect(0, 0, 256, 256);
    // crop px (u,v) → image: c + R·((u-128)k, (v-128)k); canvas needs image → crop: inverse
    const ia = cs / k, ib = -sn / k, ic = sn / k, id = cs / k;
    cg.setTransform(ia, ib, ic, id, 128 - (ia * c.cx + ic * c.cy), 128 - (ib * c.cx + id * c.cy));
    cg.drawImage(src, 0, 0);
    cg.setTransform(1, 0, 0, 1, 0, 0);
    const px = cg.getImageData(0, 0, 256, 256).data, t = new Float32Array(256 * 256 * 3);
    for (let i = 0, j = 0; i < 256 * 256; i++, j += 4) { t[i * 3] = px[j] / 255; t[i * 3 + 1] = px[j + 1] / 255; t[i * 3 + 2] = px[j + 2] / 255; }
    const r = await mesh.run({ [mesh.inputNames[0]]: new ort.Tensor('float32', t, [1, 256, 256, 3]) });
    const vals = Object.values(r), lm = vals.find((x) => x.data.length === 1434)!.data as Float32Array, pres = (vals.find((x) => x.data.length === 1 && x.dims.length === 4) ?? vals.find((x) => x.data.length === 1))!.data as Float32Array;
    if (pres[0] < 0) continue;
    const pts: number[] = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < 478; i++) {
      const u = (lm[i * 3] - 128) * k, v = (lm[i * 3 + 1] - 128) * k, X = c.cx + u * cs - v * sn, Y = c.cy + u * sn + v * cs;
      pts.push(X, Y); x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
    }
    out.push({ score: c.score, box: [x0, y0, x1 - x0, y1 - y0], pts });
  }
  out.sort((a, b) => a.box[0] - b.box[0]);
  post({ type: 'faces', reqId: m.reqId, faces: out, ms: performance.now() - t0 });
}

self.onmessage = (e: MessageEvent<AiRequest | InpaintRequest | HealRequest | FaceRequest>) => {
  const m = e.data;
  if (m?.type !== 'run' && m?.type !== 'inpaint' && m?.type !== 'heal' && m?.type !== 'faces') return;
  // only ever load from our own origin
  const b = new URL(m.base, self.location.href);
  if (b.origin !== self.location.origin) { post({ type: 'error', reqId: m.reqId, message: 'origin' }); return; }
  base = b.href.endsWith('/') ? b.href : b.href + '/';
  (m.type === 'run' ? run(m) : m.type === 'heal' ? heal(m) : m.type === 'faces' ? faces(m) : inpaint(m)).catch((err) => post({ type: 'error', reqId: m.reqId, message: err instanceof Error ? err.message : String(err) }));
};
