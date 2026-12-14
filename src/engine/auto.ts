// "Auto" starting point from a small sample of the source: exposure from the geometric mean of linear luminance,
// whites/blacks from the 99.5th/0.5th percentiles, a gentle half-strength grey-world white balance.
import type { BasicParams } from '../doc/model';

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function autoFromPixels(px: Uint8ClampedArray | Uint8Array): Partial<BasicParams> {
  const n = px.length / 4;
  if (n === 0) return {};
  let logSum = 0, rs = 0, bs = 0;
  const lums = new Float32Array(n);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const r = toLin(px[i] / 255), g = toLin(px[i + 1] / 255), b = toLin(px[i + 2] / 255);
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lums[j] = L; logSum += Math.log(L + 1e-4); rs += r; bs += b;
  }
  const geo = Math.exp(logSum / n);
  const sorted = Array.from(lums).sort((a, b) => a - b);
  const p = (q: number) => sorted[Math.min(n - 1, Math.max(0, Math.floor(q * n)))];
  const exposure = clamp(Math.log2(0.16 / Math.max(geo, 1e-4)), -2.5, 2.5);
  const k = 2 ** exposure;
  const hi = p(0.995) * k, lo = p(0.005) * k;
  const whites = hi < 0.8 ? clamp((0.8 - hi) * 120, 0, 40) : hi > 1.2 ? -clamp((hi - 1.2) * 30, 0, 30) : 0;
  const blacks = lo > 0.02 ? -clamp(lo * 600, 0, 30) : 0;
  const shadows = geo * k < 0.12 ? 15 : 0;
  const temperature = clamp(((bs - rs) / Math.max(rs + bs, 1e-6)) * 75, -25, 25);
  return { exposure: round(exposure, 2), whites: Math.round(whites), blacks: Math.round(blacks), shadows, highlights: hi > 1 ? -20 : 0, temperature: Math.round(temperature), contrast: 8, vibrance: 10 };
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

export async function autoFromBlob(blob: Blob): Promise<Partial<BasicParams>> {
  const bmp = await createImageBitmap(blob, { resizeWidth: 96, resizeQuality: 'medium' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return autoFromPixels(ctx.getImageData(0, 0, c.width, c.height).data);
}
