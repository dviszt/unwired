// Heal and Clone for the Remove tool (no model needed). Works on an RGBA crop with a hole mask (255 = area to fix).
// Clone copies the source area as it is; Heal copies its texture but takes colour and brightness from around the hole
// (the difference along the hole's edge is spread smoothly over it), like Lightroom's Heal.

export type HealMode = 'heal' | 'clone';

export function dilate(a: Uint8Array, W: number, H: number, r: number): Uint8Array {
  if (r <= 0) return a.slice();
  const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let k = Math.max(0, x - r); k <= Math.min(W - 1, x + r) && v < 255; k++) v = Math.max(v, a[y * W + k]); tmp[y * W + x] = v; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let k = Math.max(0, y - r); k <= Math.min(H - 1, y + r) && v < 255; k++) v = Math.max(v, tmp[k * W + x]); out[y * W + x] = v; }
  return out;
}
export function feather(a: Uint8Array, W: number, H: number, r: number): Uint8Array {
  if (r <= 0) return a.slice();
  const tmp = new Float32Array(W * H), out = new Uint8Array(W * H), n = 2 * r + 1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -r; k <= r; k++) s += a[y * W + Math.min(W - 1, Math.max(0, x + k))]; tmp[y * W + x] = s / n; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -r; k <= r; k++) s += tmp[Math.min(H - 1, Math.max(0, y + k)) * W + x]; out[y * W + x] = Math.round(s / n); }
  return out;
}
export function bbox(a: Uint8Array, W: number, H: number) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Picks where to copy from: the nearby spot whose surroundings best match the hole's surroundings. Offsets in crop px. */
export function findSource(rgba: Uint8Array, W: number, H: number, hole: Uint8Array): [number, number] {
  const b = bbox(hole, W, H);
  if (!b) return [0, 0];
  const f = Math.max(1, Math.round(Math.sqrt((W * H) / 160000))), w = Math.ceil(W / f), h = Math.ceil(H / f);
  const g = new Float32Array(w * h), m = new Uint8Array(w * h);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, j = Math.floor(y / f) * w + Math.floor(x / f);
    g[j] += (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) / (f * f);
    if (hole[y * W + x]) m[j] = 255;
  }
  const grown = dilate(m, w, h, 1), ring = dilate(grown, w, h, Math.max(2, Math.round(Math.max(b.w, b.h) / f / 6)));
  const pts: number[] = [];
  for (let i = 0; i < w * h; i++) if (ring[i] && !grown[i]) pts.push(i % w, Math.floor(i / w));
  const D = Math.max(b.w, b.h) / f;
  let best: [number, number] = [D * 1.3 * f, 0], bestS = Infinity;
  for (const k of [1.15, 1.6, 2.2]) for (let a = 0; a < 24; a++) {
    const dx = Math.round(Math.cos((a / 24) * 2 * Math.PI) * D * k), dy = Math.round(Math.sin((a / 24) * 2 * Math.PI) * D * k);
    // the whole source (hole + ring) must be inside the crop and must not overlap the hole
    const sx0 = b.x / f + dx - 2, sy0 = b.y / f + dy - 2, sx1 = (b.x + b.w) / f + dx + 2, sy1 = (b.y + b.h) / f + dy + 2;
    if (sx0 < 0 || sy0 < 0 || sx1 >= w || sy1 >= h) continue;
    let s = 0, n = 0, bad = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1], sx = x + dx, sy = y + dy;
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) { bad++; continue; }
      if (grown[sy * w + sx]) bad++;
      s += Math.abs(g[y * w + x] - g[sy * w + sx]); n++;
    }
    for (let y = Math.max(0, Math.floor(sy0)); y < Math.min(h, sy1); y++) for (let x = Math.max(0, Math.floor(sx0)); x < Math.min(w, sx1); x++)
      if (grown[y * w + x] && grown[(y - dy) * w + (x - dx)]) bad++;
    if (!n) continue;
    const score = s / n + bad * 4 + k * 1.5;
    if (score < bestS) { bestS = score; best = [dx * f, dy * f]; }
  }
  return best;
}

/** Smooth fill of unknown pixels from known ones (push–pull pyramid, then relaxation). vals: per-pixel value, known: 1/0. */
function membrane(vals: Float32Array, known: Uint8Array, w: number, h: number): Float32Array {
  const levels: { v: Float32Array; k: Float32Array; w: number; h: number }[] = [];
  let v = new Float32Array(w * h), k = new Float32Array(w * h), cw = w, ch = h;
  for (let i = 0; i < w * h; i++) if (known[i]) { v[i] = vals[i]; k[i] = 1; }
  levels.push({ v, k, w, h });
  while (cw > 2 || ch > 2) {
    const nw = Math.max(1, Math.ceil(cw / 2)), nh = Math.max(1, Math.ceil(ch / 2)), nv = new Float32Array(nw * nh), nk = new Float32Array(nw * nh);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const j = (y >> 1) * nw + (x >> 1), i = y * cw + x; nv[j] += v[i] * k[i]; nk[j] += k[i]; }
    for (let j = 0; j < nw * nh; j++) { if (nk[j] > 0) nv[j] /= nk[j]; nk[j] = Math.min(1, nk[j]); }
    v = nv; k = nk; cw = nw; ch = nh;
    levels.push({ v, k, w: cw, h: ch });
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const F = levels[l], C = levels[l + 1];
    for (let y = 0; y < F.h; y++) for (let x = 0; x < F.w; x++) {
      const i = y * F.w + x;
      if (F.k[i] >= 1) continue;
      const fx = Math.min(C.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5)), fy = Math.min(C.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(C.w - 1, x0 + 1), y1 = Math.min(C.h - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
      const up = (C.v[y0 * C.w + x0] * (1 - ax) + C.v[y0 * C.w + x1] * ax) * (1 - ay) + (C.v[y1 * C.w + x0] * (1 - ax) + C.v[y1 * C.w + x1] * ax) * ay;
      F.v[i] = F.v[i] * F.k[i] + up * (1 - F.k[i]); F.k[i] = 1;
    }
  }
  const out = levels[0].v;
  for (let it = 0; it < 40; it++) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (!known[i]) out[i] = (out[i - 1] + out[i + 1] + out[i - w] + out[i + w]) / 4;
  }
  return out;
}

/** Builds the Heal or Clone patch. Returns its rect in crop px and RGBA pixels (alpha = soft edge). */
export function healPatch(rgba: Uint8Array, W: number, H: number, hole: Uint8Array, dx: number, dy: number, mode: HealMode) {
  const D = (() => { const b = bbox(hole, W, H); return b ? Math.max(b.w, b.h) : 1; })();
  const grown = dilate(hole, W, H, Math.max(1, Math.round(D / 60)));
  const alpha = feather(grown, W, H, mode === 'clone' ? Math.max(2, Math.round(D / 14)) : Math.max(2, Math.round(D / 30)));
  const b = bbox(alpha, W, H);
  if (!b) throw new Error('empty');
  // region with a 1 px frame so the edge ring is inside it
  const X = Math.max(0, b.x - 1), Y = Math.max(0, b.y - 1), w = Math.min(W, b.x + b.w + 1) - X, h = Math.min(H, b.y + b.h + 1) - Y;
  const at = (x: number, y: number, c: number) => { const sx = Math.min(W - 1, Math.max(0, x)), sy = Math.min(H - 1, Math.max(0, y)); return rgba[(sy * W + sx) * 4 + c]; };
  const out = new Uint8ClampedArray(w * h * 4);
  const corr: Float32Array[] = [];
  if (mode === 'heal') {
    const known = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) known[y * w + x] = alpha[(y + Y) * W + x + X] ? 0 : 1;
    for (let c = 0; c < 3; c++) {
      const d = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (known[y * w + x]) d[y * w + x] = at(x + X, y + Y, c) - at(x + X + dx, y + Y + dy, c);
      corr.push(membrane(d, known, w, h));
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, ax = x + X, ay = y + Y;
    for (let c = 0; c < 3; c++) out[i + c] = at(ax + dx, ay + dy, c) + (mode === 'heal' ? corr[c][y * w + x] : 0);
    out[i + 3] = alpha[ay * W + ax];
  }
  return { x: X, y: Y, w, h, rgba: out };
}
