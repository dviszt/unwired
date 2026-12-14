// Object removal ("Remove"): each removal is a small RGBA patch (filled pixels with a soft-edged alpha) placed over the
// source photo before development, so all later edits apply on top of it. Coordinates are image units (source px ÷ long
// side), like masks, so patches stay in place at any preview or export size.
import { validAiImage } from './masks';

export interface Retouch { id: string; x: number; y: number; w: number; h: number; image: string; }
export const MAX_RETOUCH = 64;

const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** Keeps only well-formed removals from a project file. */
export function sanitizeRetouch(v: unknown): Retouch[] {
  if (!Array.isArray(v)) return [];
  const out: Retouch[] = [];
  for (const r of v.slice(0, MAX_RETOUCH)) {
    if (!r || typeof r !== 'object') continue;
    const { id, x, y, w, h, image } = r as Record<string, unknown>;
    if (typeof id !== 'string' || !num(x, -0.01, 1.01) || !num(y, -0.01, 1.01) || !num(w, 1e-5, 1.02) || !num(h, 1e-5, 1.02) || !validAiImage(image)) continue;
    out.push({ id: id.slice(0, 40), x: x as number, y: y as number, w: w as number, h: h as number, image: image as string });
  }
  return out;
}
