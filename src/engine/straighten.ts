// Pure tilt estimation (no WebGL), shared by the render worker and tests. tilt > 0: lines run down to the right.
/**
 * Tilt estimate for auto straighten. On a small, slightly blurred greyscale render, a structure tensor (gradients averaged over 5×5)
 * gives a stable local line direction and how line-like each spot is. Directions within ±15° of horizontal (and, weighted
 * less because of perspective, of vertical) go into a histogram; its peak is the tilt to undo. Confidence = share of all
 * line-like detail that agrees with the peak, so busy scenes without a clear horizon are left alone.
 */
export function estimateTilt(px: Uint8Array | Uint8ClampedArray, w: number, h: number): { tilt: number; confidence: number } {
  let g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) g[j] = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
  const blur = (src: Float32Array) => { // 5-tap binomial, horizontal then vertical
    const k = [1, 4, 6, 4, 1], t = new Float32Array(w * h), o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let d = -2; d <= 2; d++) a += k[d + 2] * src[y * w + Math.min(w - 1, Math.max(0, x + d))]; t[y * w + x] = a / 16; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let d = -2; d <= 2; d++) a += k[d + 2] * t[Math.min(h - 1, Math.max(0, y + d)) * w + x]; o[y * w + x] = a / 16; }
    return o;
  };
  g = blur(blur(g));
  const xx = new Float32Array(w * h), yy = new Float32Array(w * h), xy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
    const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
    xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy;
  }
  const RANGE = 15, BIN = 0.1, N = Math.round((2 * RANGE) / BIN) + 1;
  const hist = new Float64Array(N);
  const devs: number[] = [], wts: number[] = [];
  let all = 0;
  for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
    let a = 0, b = 0, c = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const j = (y + dy) * w + x + dx; a += xx[j]; b += yy[j]; c += xy[j]; }
    a /= 25; b /= 25; c /= 25;
    const tr = a + b, energy = Math.sqrt(tr);
    if (energy < 30) continue;
    const coh = Math.sqrt(Math.max(0, (a - b) * (a - b) + 4 * c * c)) / (tr + 1e-9);
    if (coh < 0.6) continue;
    let L = 0.5 * (Math.atan2(2 * c, a - b) * 180) / Math.PI + 90; // line direction, y down
    if (L > 90) L -= 180;
    let wgt = energy * coh * coh;
    all += wgt;
    let dev: number;
    if (Math.abs(L) <= RANGE) dev = L;
    else if (Math.abs(Math.abs(L) - 90) <= RANGE) { dev = L > 0 ? L - 90 : L + 90; wgt *= 0.6; }
    else continue;
    hist[Math.round((dev + RANGE) / BIN)] += wgt;
    devs.push(dev); wts.push(wgt);
  }
  const sm = new Float64Array(N);
  for (let i = 0; i < N; i++) for (let k = -9; k <= 9; k++) { const j = i + k; if (j >= 0 && j < N) sm[i] += hist[j] * Math.exp(-(k * k) / 18); }
  let best = 0;
  for (let i = 1; i < N; i++) if (sm[i] > sm[best]) best = i;
  let off = 0;
  if (best > 0 && best < N - 1) { const d = sm[best - 1] - 2 * sm[best] + sm[best + 1]; if (d < 0) off = (0.5 * (sm[best - 1] - sm[best + 1])) / d; }
  const peak = (best + off) * BIN - RANGE;
  // refine: weighted mean of directions within ±1° of the peak
  let sw = 0, sd = 0, near = 0;
  for (let i = 0; i < devs.length; i++) if (Math.abs(devs[i] - peak) <= 1) { sw += wts[i]; sd += wts[i] * devs[i]; near += wts[i]; }
  const tilt = sw > 0 ? sd / sw : peak;
  const confidence = all > 0 ? near / all : 0;
  return { tilt, confidence };
}
