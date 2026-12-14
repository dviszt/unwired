// Float32 → IEEE half conversion (round-to-nearest), used to upload RAW data as RGBA16F textures.
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
export function toHalf(v: number): number {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let e = ((x >>> 23) & 0xff) - 127 + 15;
  let m = x & 0x7fffff;
  if (e <= 0) { if (e < -10) return sign; m = (m | 0x800000) >> (1 - e); return sign | ((m + 0x1000) >> 13); }
  if (e >= 31) return sign | 0x7c00;
  m += 0x1000;
  if (m & 0x800000) { m = 0; e++; if (e >= 31) return sign | 0x7c00; }
  return sign | (e << 10) | (m >> 13);
}
/** 16-bit RGB (0..65535 linear) region → half-float RGBA. */
export function rgb16ToHalfRGBA(src: Uint16Array, srcW: number, x0: number, y0: number, w: number, h: number): Uint16Array {
  const out = new Uint16Array(w * h * 4);
  const lut = HALF_LUT ?? buildLut();
  const one = 0x3c00;
  for (let y = 0; y < h; y++) {
    let si = ((y0 + y) * srcW + x0) * 3, di = y * w * 4;
    for (let x = 0; x < w; x++, si += 3, di += 4) {
      out[di] = lut[src[si]]; out[di + 1] = lut[src[si + 1]]; out[di + 2] = lut[src[si + 2]]; out[di + 3] = one;
    }
  }
  return out;
}
let HALF_LUT: Uint16Array | null = null;
function buildLut(): Uint16Array { HALF_LUT = new Uint16Array(65536); for (let i = 0; i < 65536; i++) HALF_LUT[i] = toHalf(i / 65535); return HALF_LUT; }

/** Box-downscales 16-bit RGB by an integer factor. */
export function downscaleRgb16(src: Uint16Array, w: number, h: number, f: number): { data: Uint16Array; width: number; height: number } {
  if (f <= 1) return { data: src, width: w, height: h };
  const W = Math.floor(w / f), H = Math.floor(h / f), out = new Uint16Array(W * H * 3), n = f * f;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let yy = 0; yy < f; yy++) { let i = ((y * f + yy) * w + x * f) * 3; for (let xx = 0; xx < f; xx++, i += 3) { r += src[i]; g += src[i + 1]; b += src[i + 2]; } }
    const o = (y * W + x) * 3; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
  }
  return { data: out, width: W, height: H };
}
