// Local adjustments (masks). A mask is built from up to 4 components combined in order (add / subtract / intersect),
// optionally inverted, and carries its own set of local slider values that are added to the global ones where it applies.
// Coordinates are image units: source pixels ÷ the source's long side, so masks stay put when the photo is cropped,
// rotated or exported at another size. x runs 0…W/L, y 0…H/L.

export const LOCAL_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint',
  'vibrance', 'saturation', 'texture', 'clarity', 'dehaze', 'sharpen', 'noise'] as const;
export type LocalKey = (typeof LOCAL_KEYS)[number];
export type LocalParams = Partial<Record<LocalKey, number>>;
export const LOCAL_SPEC: Record<LocalKey, { min: number; max: number; step: number; digits: number }> = Object.fromEntries(
  LOCAL_KEYS.map((k) => [k, k === 'exposure' ? { min: -4, max: 4, step: 0.01, digits: 2 } : k === 'sharpen' || k === 'noise' ? { min: -100, max: 100, step: 1, digits: 0 } : { min: -100, max: 100, step: 1, digits: 0 }])
) as Record<LocalKey, { min: number; max: number; step: number; digits: number }>;

export type AiModel = 'subject' | 'sky' | 'background' | 'people';
export const AI_MODELS: AiModel[] = ['subject', 'sky', 'background', 'people'];
/** Parts of a person (the people model's classes, background excluded). */
export type PersonPart = 'hair' | 'bodySkin' | 'faceSkin' | 'clothes' | 'accessories';
export const PERSON_PARTS: PersonPart[] = ['faceSkin', 'bodySkin', 'hair', 'clothes', 'accessories'];
/** AI selections are stored as a small grey image (≤ 1024 px) inside the edit; only well-formed base64 WebP/PNG is accepted. */
export const validAiImage = (v: unknown): v is string =>
  typeof v === 'string' && v.length < 3_000_000 && /^data:image\/(webp|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(v);

export type Op = 'add' | 'subtract' | 'intersect';
export type Shape =
  | { kind: 'linear'; x0: number; y0: number; x1: number; y1: number }                                   // full effect at 0, none at 1
  | { kind: 'radial'; cx: number; cy: number; rx: number; ry: number; angle: number; feather: number }    // feather 0…1
  | { kind: 'brush'; dabs: number[] }                                                                    // [x, y, radius, hardness 0…1, flow 0…1, erase 0/1] × n
  | { kind: 'luma'; lo: number; hi: number; feather: number }                                            // 0…1 perceptual luminance
  | { kind: 'color'; hue: number; range: number; minSat: number }                                        // degrees, degrees, 0…1
  | { kind: 'ai'; model: AiModel; image: string; parts?: PersonPart[]; persons?: number[] }; // persons: 1-based, left to right                                                      // on-device selection, grey WebP/PNG data URL
export interface Component { id: string; op: Op; shape: Shape; }
export interface Mask { id: string; name: string; components: Component[]; invert: boolean; amount: number; hidden: boolean; params: LocalParams; }

export const MAX_MASKS = 8, MAX_COMPONENTS = 4, DAB = 6;
export const TEX_W = 1 + 4 + MAX_COMPONENTS * 3; // texels per mask row in the data texture
const KIND: Record<Shape['kind'], number> = { linear: 1, radial: 2, brush: 3, luma: 4, color: 5, ai: 3 }; // AI selections are sampled like brush layers
const OP: Record<Op, number> = { add: 0, subtract: 1, intersect: 2 };

let n = 0;
export const mid = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}`;

export function newShape(kind: Exclude<Shape['kind'], 'ai'>, W: number, H: number): Shape {
  const L = Math.max(W, H), w = W / L, h = H / L;
  switch (kind) {
    case 'linear': return { kind, x0: w / 2, y0: h * 0.2, x1: w / 2, y1: h * 0.55 };
    case 'radial': return { kind, cx: w / 2, cy: h / 2, rx: w * 0.28, ry: h * 0.28, angle: 0, feather: 0.5 };
    case 'brush': return { kind, dabs: [] };
    case 'luma': return { kind, lo: 0.6, hi: 1, feather: 0.15 };
    case 'color': return { kind, hue: 210, range: 30, minSat: 0.15 };
  }
}
export function newMask(kind: Exclude<Shape['kind'], 'ai'> | Shape, W: number, H: number): Mask {
  const shape = typeof kind === 'string' ? newShape(kind, W, H) : kind;
  return { id: mid('m'), name: '', components: [{ id: mid('c'), op: 'add', shape }], invert: false, amount: 1, hidden: false, params: {} };
}

/** Packs the visible masks into a TEX_W × MAX_MASKS RGBA32F texture (see the shader for the layout). */
export function packMasks(masks: Mask[] | undefined, brushLayer: (maskIndex: number, compIndex: number) => number): { data: Float32Array; count: number } {
  const data = new Float32Array(TEX_W * MAX_MASKS * 4);
  let row = 0;
  (masks ?? []).forEach((m, mi) => {
    if (row >= MAX_MASKS || m.hidden) return;
    const o = row * TEX_W * 4;
    const comps = m.components.slice(0, MAX_COMPONENTS);
    data.set([comps.length, m.invert ? 1 : 0, Math.max(0, Math.min(1, m.amount)), 0], o);
    LOCAL_KEYS.forEach((k, i) => { data[o + 4 + i] = m.params[k] ?? 0; });
    comps.forEach((c, ci) => {
      const b = o + (5 + ci * 3) * 4, s = c.shape;
      data[b] = KIND[s.kind]; data[b + 1] = OP[c.op];
      switch (s.kind) {
        case 'linear': data.set([s.x0, s.y0, s.x1, s.y1], b + 4); break;
        case 'radial': data.set([s.cx, s.cy, s.rx, s.ry], b + 4); data.set([s.angle, s.feather, 0, 0], b + 8); break;
        case 'brush': case 'ai': data[b + 2] = brushLayer(mi, ci); break;
        case 'luma': data.set([s.lo, s.hi, s.feather, 0], b + 4); break;
        case 'color': data.set([s.hue, s.range, s.minSat, 0], b + 4); break;
      }
    });
    row++;
  });
  return { data, count: row };
}

const num = (v: unknown, lo = -1e6, hi = 1e6) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** Keeps only well-formed masks from a project file. */
export function sanitizeMasks(v: unknown): Mask[] {
  if (!Array.isArray(v)) return [];
  const out: Mask[] = [];
  for (const m of v.slice(0, MAX_MASKS)) {
    if (!m || typeof m !== 'object') continue;
    const comps: Component[] = [];
    for (const c of (Array.isArray(m.components) ? m.components : []).slice(0, MAX_COMPONENTS)) {
      const s = c?.shape, op: Op = c?.op === 'subtract' || c?.op === 'intersect' ? c.op : 'add';
      if (!s) continue;
      let ok = false;
      if (s.kind === 'linear') ok = [s.x0, s.y0, s.x1, s.y1].every((x) => num(x, -2, 3));
      else if (s.kind === 'radial') ok = [s.cx, s.cy].every((x) => num(x, -2, 3)) && num(s.rx, 0.001, 5) && num(s.ry, 0.001, 5) && num(s.angle, -360, 360) && num(s.feather, 0, 1);
      else if (s.kind === 'brush') ok = Array.isArray(s.dabs) && s.dabs.length % DAB === 0 && s.dabs.length <= 6 * 20000 && s.dabs.every((x: unknown) => num(x, -2, 3));
      else if (s.kind === 'luma') ok = num(s.lo, 0, 1) && num(s.hi, 0, 1) && num(s.feather, 0, 1);
      else if (s.kind === 'color') ok = num(s.hue, 0, 360) && num(s.range, 1, 180) && num(s.minSat, 0, 1);
      else if (s.kind === 'ai') ok = AI_MODELS.includes(s.model) && validAiImage(s.image) && (s.parts === undefined || (Array.isArray(s.parts) && s.parts.length > 0 && s.parts.length <= 5 && s.parts.every((x: unknown) => PERSON_PARTS.includes(x as PersonPart)))) && (s.persons === undefined || (Array.isArray(s.persons) && s.persons.length > 0 && s.persons.length <= 8 && s.persons.every((x: unknown) => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 8)));
      if (ok) comps.push({ id: typeof c.id === 'string' ? c.id.slice(0, 40) : mid('c'), op, shape: s.kind === 'brush' ? { kind: 'brush', dabs: [...s.dabs] } : s.kind === 'ai' ? { kind: 'ai', model: s.model, image: s.image, ...(s.parts ? { parts: [...new Set(s.parts as PersonPart[])] } : {}), ...(s.persons ? { persons: [...new Set(s.persons as number[])] } : {}) } : { ...s } });
    }
    if (!comps.length) continue;
    const params: LocalParams = {};
    for (const k of LOCAL_KEYS) if (num(m.params?.[k], -100, 100)) params[k] = m.params[k];
    out.push({ id: typeof m.id === 'string' ? m.id.slice(0, 40) : mid('m'), name: typeof m.name === 'string' ? m.name.slice(0, 40) : '', components: comps,
      invert: !!m.invert, amount: num(m.amount, 0, 1) ? m.amount : 1, hidden: !!m.hidden, params });
  }
  return out;
}
