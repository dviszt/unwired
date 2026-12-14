// Pure helpers for the on-device selection models: input tensors, output decoding and edge refinement.
// Everything here works on plain typed arrays so it runs in a worker and in unit tests alike.

import type { AiModel, PersonPart } from '../doc/masks';
export type { AiModel };
export type NetModel = 'subject' | 'sky' | 'people' | 'detect' | 'faceDetect' | 'faceMesh' | 'remove';

export interface ModelInfo { file: string; bytes: number; sha256: string }
/** Bundled with the app (served from our own origin) and fetched only on first use. */
export const MODELS: Record<NetModel, ModelInfo> = {
  subject: { file: 'models/subject-u2netp.onnx', bytes: 4574861, sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8' },
  sky: { file: 'models/sky-deeplabv3-mnv2-ade20k.onnx', bytes: 9196056, sha256: '49f8e244f5b3aec845a9c98f51f25e379e051fea70a484416a609dc90a05110e' },
  people: { file: 'models/people-selfie-multiclass.onnx', bytes: 16454482, sha256: '2be0ccb597f392cffb2c4c93cb379df8149fdc1a969a0a3fe86da864e096918c' },
  detect: { file: 'models/people-detector-efficientdet-lite0.onnx', bytes: 13455613, sha256: '8dbb51a28ed80611740c3bbc2a50054ef4e2dfd24111ac3b5be706b873f84d1f' },
  faceDetect: { file: 'models/face-detector-blazeface.onnx', bytes: 418454, sha256: '7ff660306c823b3206516fcc0980ddb917349faa1b164a740d517fd191c9d0cb' },
  faceMesh: { file: 'models/face-landmarks-478.onnx', bytes: 4920995, sha256: 'aa854703b41b1a54529b6514380299267a8cd9791bed4dd6ac1c5512c74b83d8' },
  remove: { file: 'models/remove-migan-512.onnx', bytes: 28079181, sha256: '6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b' }
};
export const netOf = (m: AiModel): NetModel => (m === 'sky' ? 'sky' : m === 'people' ? 'people' : 'subject');

/** People model (MediaPipe multiclass selfie): the photo stretched to 256 × 256, NHWC, 0…1. */
export function peopleInput(rgba: Uint8Array, W: number, H: number, S = 256): Float32Array {
  const t = new Float32Array(S * S * 3), px = [0, 0, 0], sx = W / S, sy = H / S;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    boxRGB(rgba, W, H, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, px);
    const o = (y * S + x) * 3;
    t[o] = px[0] / 255; t[o + 1] = px[1] / 255; t[o + 2] = px[2] / 255;
  }
  return t;
}
export const PART_CLASS: Record<PersonPart, number> = { hair: 1, bodySkin: 2, faceSkin: 3, clothes: 4, accessories: 5 };
/** People logits [1, S, S, 6] → probability that a pixel belongs to any of `parts`, resampled to W × H. */
export function peopleOutput(logits: Float32Array, S: number, C: number, parts: PersonPart[], W: number, H: number): Float32Array {
  const p = new Float32Array(S * S), want = parts.map((k) => PART_CLASS[k]);
  for (let i = 0; i < S * S; i++) {
    const o = i * C;
    let m = -Infinity;
    for (let c = 0; c < C; c++) m = Math.max(m, logits[o + c]);
    let s = 0, w = 0;
    for (let c = 0; c < C; c++) { const e = Math.exp(logits[o + c] - m); s += e; if (want.includes(c)) w += e; }
    p[i] = w / s;
  }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = sample(p, S, S, ((x + 0.5) * S) / W - 0.5, ((y + 0.5) * S) / H - 0.5);
  return out;
}

/** Bilinear sample of a single-channel float image at (x, y) in pixel-centre coordinates. */
function sample(src: Float32Array, w: number, h: number, x: number, y: number) {
  x = Math.min(w - 1, Math.max(0, x)); y = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const a = src[y0 * w + x0], b = src[y0 * w + x1], c = src[y1 * w + x0], d = src[y1 * w + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}
/** Area-averaged RGB of the source pixel block that maps to output pixel (ox, oy) — avoids aliasing when shrinking. */
function boxRGB(rgba: Uint8Array, W: number, H: number, sx0: number, sy0: number, sx1: number, sy1: number, out: number[]) {
  const x0 = Math.max(0, Math.floor(sx0)), y0 = Math.max(0, Math.floor(sy0));
  const x1 = Math.min(W, Math.max(x0 + 1, Math.ceil(sx1))), y1 = Math.min(H, Math.max(y0 + 1, Math.ceil(sy1)));
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0, i = (y * W + x0) * 4; x < x1; x++, i += 4) { r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n++; }
  out[0] = r / n; out[1] = g / n; out[2] = b / n;
}

/** U²-Net-p input: the photo stretched to 320 × 320, NCHW, scaled to 0…1 by its maximum and ImageNet-normalised. */
export function subjectInput(rgba: Uint8Array, W: number, H: number, S = 320): Float32Array {
  const t = new Float32Array(3 * S * S), px = [0, 0, 0];
  let max = 1;
  for (let i = 0; i < rgba.length; i += 4) max = Math.max(max, rgba[i], rgba[i + 1], rgba[i + 2]);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225], sx = W / S, sy = H / S;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    boxRGB(rgba, W, H, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, px);
    for (let c = 0; c < 3; c++) t[c * S * S + y * S + x] = (px[c] / max - mean[c]) / std[c];
  }
  return t;
}
/** U²-Net-p output (S × S saliency) → W × H probabilities, min–max normalised like the reference code. */
export function subjectOutput(d: Float32Array, S: number, W: number, H: number): Float32Array {
  let lo = Infinity, hi = -Infinity;
  for (const v of d) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const k = hi - lo > 1e-6 ? 1 / (hi - lo) : 0, out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = (sample(d, S, S, ((x + 0.5) * S) / W - 0.5, ((y + 0.5) * S) / H - 0.5) - lo) * k;
  return out;
}

/** DeepLabV3 input: the photo fitted into 513 × 513 at the top left, padded with mid grey, NHWC scaled to −1…1. */
export function skyInput(rgba: Uint8Array, W: number, H: number, S = 513): { tensor: Float32Array; nw: number; nh: number } {
  const sc = S / Math.max(W, H), nw = Math.max(1, Math.round(W * sc)), nh = Math.max(1, Math.round(H * sc));
  const t = new Float32Array(S * S * 3), px = [0, 0, 0], sx = W / nw, sy = H / nh;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const o = (y * S + x) * 3;
    if (x >= nw || y >= nh) { t[o] = t[o + 1] = t[o + 2] = 0; continue; }
    boxRGB(rgba, W, H, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, px);
    t[o] = px[0] / 127.5 - 1; t[o + 1] = px[1] / 127.5 - 1; t[o + 2] = px[2] / 127.5 - 1;
  }
  return { tensor: t, nw, nh };
}
export const SKY_CLASS = 3; // ADE20K "sky"
/** DeepLab logits [1, G, G, C] → softmax probability of the sky class over the valid region, resampled to W × H. */
export function skyOutput(logits: Float32Array, G: number, C: number, nw: number, nh: number, W: number, H: number, S = 513): Float32Array {
  const vw = Math.min(G, Math.ceil((nw * G) / S)), vh = Math.min(G, Math.ceil((nh * G) / S));
  const p = new Float32Array(vw * vh);
  for (let y = 0; y < vh; y++) for (let x = 0; x < vw; x++) {
    const o = (y * G + x) * C;
    let m = -Infinity;
    for (let c = 0; c < C; c++) m = Math.max(m, logits[o + c]);
    let s = 0;
    for (let c = 0; c < C; c++) s += Math.exp(logits[o + c] - m);
    p[y * vw + x] = Math.exp(logits[o + SKY_CLASS] - m) / s;
  }
  // output cell i covers input pixels ≈ i·S/G … the valid region spans nw × nh input pixels
  const out = new Float32Array(W * H), fx = (nw * G) / S / W, fy = (nh * G) / S / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = sample(p, vw, vh, (x + 0.5) * fx - 0.5, (y + 0.5) * fy - 0.5);
  return out;
}

/** Box mean with radius r (separable running sums, edge-normalised). */
function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) s += src[row + x];
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - r), b = Math.min(w - 1, x + r);
      tmp[row + x] = s / (b - a + 1);
      if (x + r + 1 < w) s += src[row + x + r + 1];
      if (x - r >= 0) s -= src[row + x - r];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) s += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - r), b = Math.min(h - 1, y + r);
      out[y * w + x] = s / (b - a + 1);
      if (y + r + 1 < h) s += tmp[(y + r + 1) * w + x];
      if (y - r >= 0) s -= tmp[(y - r) * w + x];
    }
  }
  return out;
}

/** Grey guided filter (He et al.): snaps a coarse probability map to the photo's edges (hair, branches, roof lines). */
export function guidedFilter(guide: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h, Ip = new Float32Array(n), II = new Float32Array(n);
  for (let i = 0; i < n; i++) { Ip[i] = guide[i] * p[i]; II[i] = guide[i] * guide[i]; }
  const mI = boxMean(guide, w, h, r), mp = boxMean(p, w, h, r), mIp = boxMean(Ip, w, h, r), mII = boxMean(II, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const cov = mIp[i] - mI[i] * mp[i], vr = mII[i] - mI[i] * mI[i];
    a[i] = cov / (vr + eps); b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = boxMean(a, w, h, r), mb = boxMean(b, w, h, r), q = new Float32Array(n);
  for (let i = 0; i < n; i++) q[i] = ma[i] * guide[i] + mb[i];
  return q;
}

/** Luminance 0…1 of an RGBA image, used as the guide. */
export function greyOf(rgba: Uint8Array, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]) / 255;
  return g;
}

/** Final mask bytes: refined, slightly contrast-stretched around 0.5 so confident areas are fully in or out, optionally inverted. */
export function finishMask(guide: Float32Array, prob: Float32Array, w: number, h: number, invert: boolean): Uint8Array {
  const L = Math.max(w, h), q = guidedFilter(guide, prob, w, h, Math.max(2, Math.round(L / 160)), 1e-3), out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    let v = (q[i] - 0.5) * 1.25 + 0.5;
    v = Math.min(1, Math.max(0, v));
    if (invert) v = 1 - v;
    out[i] = Math.round(v * 255);
  }
  return out;
}

export interface PersonBox { x: number; y: number; w: number; h: number; area: number } // 0…1 of the photo

/** EfficientDet-Lite0 input: the photo stretched to 320 × 320, NHWC, −1…1. */
export function detectInput(rgba: Uint8Array, W: number, H: number, S = 320): Float32Array {
  const t = new Float32Array(S * S * 3), px = [0, 0, 0], sx = W / S, sy = H / S;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    boxRGB(rgba, W, H, x * sx, y * sy, (x + 1) * sx, (y + 1) * sy, px);
    const o = (y * S + x) * 3;
    t[o] = px[0] / 127.5 - 1; t[o + 1] = px[1] / 127.5 - 1; t[o + 2] = px[2] / 127.5 - 1;
  }
  return t;
}
let anchorCache: Float32Array | null = null;
/** EfficientDet anchors: levels 3–7, 3 scales × 3 aspect ratios, anchor scale 4 → [cy, cx, h, w] in input px. */
export function effdetAnchors(S = 320): Float32Array {
  if (anchorCache) return anchorCache;
  const out: number[] = [];
  for (let l = 3; l <= 7; l++) {
    const st = 2 ** l, n = Math.ceil(S / st);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let o = 0; o < 3; o++) for (const ar of [1, 2, 0.5]) {
      const base = 4 * st * 2 ** (o / 3);
      out.push((y + 0.5) * st, (x + 0.5) * st, base / Math.sqrt(ar), base * Math.sqrt(ar));
    }
  }
  return (anchorCache = new Float32Array(out));
}
/** People boxes (COCO "person") from raw scores [N, 90] and box deltas [N, 4], after non-maximum suppression. 0…1 [y0, x0, y1, x1]. */
export function decodePeople(scores: Float32Array, deltas: Float32Array, C: number, minScore = 0.45, S = 320): { score: number; b: number[] }[] {
  const A = effdetAnchors(S), n = A.length / 4, cand: { score: number; b: number[] }[] = [];
  for (let i = 0; i < n; i++) {
    const p = scores[i * C];
    if (p < minScore) continue;
    const [ty, tx, th, tw] = [deltas[i * 4], deltas[i * 4 + 1], deltas[i * 4 + 2], deltas[i * 4 + 3]], [cy, cx, ha, wa] = [A[i * 4], A[i * 4 + 1], A[i * 4 + 2], A[i * 4 + 3]];
    const yc = ty * ha + cy, xc = tx * wa + cx, h = Math.exp(th) * ha, w = Math.exp(tw) * wa;
    cand.push({ score: p, b: [(yc - h / 2) / S, (xc - w / 2) / S, (yc + h / 2) / S, (xc + w / 2) / S].map((v) => Math.min(1, Math.max(0, v))) });
  }
  cand.sort((a, b) => b.score - a.score);
  const iou = (a: number[], c: number[]) => {
    const iy = Math.max(0, Math.min(a[2], c[2]) - Math.max(a[0], c[0])), ix = Math.max(0, Math.min(a[3], c[3]) - Math.max(a[1], c[1])), i = iy * ix;
    return i / ((a[2] - a[0]) * (a[3] - a[1]) + (c[2] - c[0]) * (c[3] - c[1]) - i + 1e-9);
  };
  const keep: { score: number; b: number[] }[] = [];
  for (const c of cand) if (keep.length < 10 && keep.every((k) => iou(k.b, c.b) < 0.45)) keep.push(c);
  return keep;
}
/** Splits the people model's "any person" area into separate people using the detected boxes: each pixel goes to the
 *  box it sits most centrally in. People are numbered left to right; tiny ones are dropped. */
export function findPersons(logits: Float32Array, S: number, C: number, boxes: number[][], minArea = 0.003): { labels: Int16Array; persons: PersonBox[] } {
  const on = new Uint8Array(S * S);
  for (let i = 0; i < S * S; i++) { let m = 0; for (let c = 1; c < C; c++) if (logits[i * C + c] > logits[i * C + m]) m = c; on[i] = m ? 1 : 0; }
  const bx = boxes.length ? boxes : [[0, 0, 1, 1]];
  const raw = new Int16Array(S * S), cnt = new Array(bx.length + 1).fill(0);
  const ext = bx.map(() => ({ x0: S, y0: S, x1: -1, y1: -1 }));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    if (!on[i]) continue;
    const u = (x + 0.5) / S, v = (y + 0.5) / S;
    let best = -1, bd = 1.35;
    bx.forEach((b, k) => {
      const cy = (b[0] + b[2]) / 2, cx = (b[1] + b[3]) / 2, hh = Math.max(1e-3, (b[2] - b[0]) / 2), hw = Math.max(1e-3, (b[3] - b[1]) / 2);
      const d = Math.max(Math.abs(u - cx) / hw, Math.abs(v - cy) / hh);
      if (d < bd) { bd = d; best = k; }
    });
    if (best < 0) continue;
    raw[i] = best + 1; cnt[best + 1]++;
    const e = ext[best]; e.x0 = Math.min(e.x0, x); e.x1 = Math.max(e.x1, x); e.y0 = Math.min(e.y0, y); e.y1 = Math.max(e.y1, y);
  }
  // each person should be one piece: stray fragments join the person they touch most
  for (let pass = 0; pass < 3; pass++) {
    const comp = new Int32Array(S * S).fill(-1), pieces: { label: number; idx: number[] }[] = [];
    for (let i = 0; i < S * S; i++) {
      if (!raw[i] || comp[i] >= 0) continue;
      const lab = raw[i], idx: number[] = [], st = [i];
      comp[i] = pieces.length;
      while (st.length) {
        const j = st.pop()!, x = j % S, y = (j / S) | 0; idx.push(j);
        for (const k of [x > 0 ? j - 1 : -1, x < S - 1 ? j + 1 : -1, y > 0 ? j - S : -1, y < S - 1 ? j + S : -1]) if (k >= 0 && raw[k] === lab && comp[k] < 0) { comp[k] = pieces.length; st.push(k); }
      }
      pieces.push({ label: lab, idx });
    }
    const biggest = new Map<number, number>();
    for (const pc of pieces) biggest.set(pc.label, Math.max(biggest.get(pc.label) ?? 0, pc.idx.length));
    let moved = 0;
    for (const pc of pieces) {
      const touch = new Map<number, number>();
      for (const j of pc.idx) { const x = j % S, y = (j / S) | 0; for (const k of [x > 0 ? j - 1 : -1, x < S - 1 ? j + 1 : -1, y > 0 ? j - S : -1, y < S - 1 ? j + S : -1]) if (k >= 0 && raw[k] && raw[k] !== pc.label) touch.set(raw[k], (touch.get(raw[k]) ?? 0) + 1); }
      let to = 0, n = 0;
      for (const [l, c] of touch) if (c > n) { n = c; to = l; }
      // a side piece of its person, or a small piece stuck to a much bigger person (a box that caught someone's head)
      const small = pc.idx.length < biggest.get(pc.label)! || (to && pc.idx.length < 0.25 * biggest.get(to)!);
      if (to && small) { for (const j of pc.idx) raw[j] = to; moved++; }
    }
    if (!moved) break;
  }
  cnt.fill(0); for (const e of ext) { e.x0 = S; e.y0 = S; e.x1 = -1; e.y1 = -1; }
  for (let i = 0; i < S * S; i++) if (raw[i]) { const l = raw[i], x = i % S, y = (i / S) | 0, e = ext[l - 1]; cnt[l]++; e.x0 = Math.min(e.x0, x); e.x1 = Math.max(e.x1, x); e.y0 = Math.min(e.y0, y); e.y1 = Math.max(e.y1, y); }
  const keep = bx.map((_, k) => k + 1).filter((id) => cnt[id] >= minArea * S * S).sort((a, b) => ext[a - 1].x0 + ext[a - 1].x1 - (ext[b - 1].x0 + ext[b - 1].x1));
  const remap = new Map(keep.map((id, i) => [id, i + 1]));
  const labels = new Int16Array(S * S);
  for (let i = 0; i < S * S; i++) labels[i] = remap.get(raw[i]) ?? 0;
  return { labels, persons: keep.map((id) => { const e = ext[id - 1]; return { x: e.x0 / S, y: e.y0 / S, w: (e.x1 - e.x0 + 1) / S, h: (e.y1 - e.y0 + 1) / S, area: cnt[id] / (S * S) }; }) };
}
/** Soft 0…1 weight (W × H) that is 1 over the chosen people and fades out a few model pixels around them. */
export function personWeight(labels: Int16Array, S: number, ids: number[], W: number, H: number): Float32Array {
  const m = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) if (ids.includes(labels[i])) m[i] = 1;
  const g = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { // grow by 3 cells (people's edges and hair spill a little)
    let v = 0;
    for (let dy = -3; dy <= 3 && !v; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < S && yy < S && m[yy * S + xx]) { v = 1; break; } }
    g[y * S + x] = v;
  }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = sample(g, S, S, ((x + 0.5) * S) / W - 0.5, ((y + 0.5) * S) / H - 0.5);
  return out;
}

// ---- faces (MediaPipe BlazeFace short range + Face Mesh 478 landmarks, Apache 2.0) ----
let faceAnchors: Float32Array | null = null;
export function blazeAnchors(): Float32Array {
  if (faceAnchors) return faceAnchors;
  const a: number[] = [];
  for (const [st, n] of [[8, 2], [16, 6]]) { const f = 128 / st; for (let y = 0; y < f; y++) for (let x = 0; x < f; x++) for (let i = 0; i < n; i++) a.push((x + 0.5) / f, (y + 0.5) / f); }
  return (faceAnchors = new Float32Array(a));
}
export interface FaceBox { score: number; cx: number; cy: number; w: number; h: number; re: [number, number]; le: [number, number] } // in the detector's 0…1 square
/** Decodes BlazeFace output (regressors [896,16], logits [896]) with non-maximum suppression. */
export function decodeFaces(reg: Float32Array, logit: Float32Array, minScore = 0.55): FaceBox[] {
  const A = blazeAnchors(), out: FaceBox[] = [];
  for (let i = 0; i < 896; i++) {
    const s = 1 / (1 + Math.exp(-Math.max(-80, Math.min(80, logit[i]))));
    if (s < minScore) continue;
    const r = i * 16, ax = A[i * 2], ay = A[i * 2 + 1];
    out.push({ score: s, cx: reg[r] / 128 + ax, cy: reg[r + 1] / 128 + ay, w: reg[r + 2] / 128, h: reg[r + 3] / 128, re: [reg[r + 4] / 128 + ax, reg[r + 5] / 128 + ay], le: [reg[r + 6] / 128 + ax, reg[r + 7] / 128 + ay] });
  }
  out.sort((a, b) => b.score - a.score);
  const keep: FaceBox[] = [];
  const iou = (a: FaceBox, b: FaceBox) => { const ix = Math.max(0, Math.min(a.cx + a.w / 2, b.cx + b.w / 2) - Math.max(a.cx - a.w / 2, b.cx - b.w / 2)), iy = Math.max(0, Math.min(a.cy + a.h / 2, b.cy + b.h / 2) - Math.max(a.cy - a.h / 2, b.cy - b.h / 2)), i = ix * iy; return i / (a.w * a.h + b.w * b.h - i + 1e-9); };
  for (const f of out) if (keep.every((k) => iou(k, f) < 0.3)) keep.push(f);
  return keep;
}
