// Paint (Compose) document: a stack of layers like Photoshop / Procreate. Layer pixels live in canvases at document
// size and are stored as PNG files in the project folder; this metadata is stored in project.settings.paint.

export type Blend = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn'
  | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity' | 'add';
export const BLENDS: Blend[] = ['normal', 'multiply', 'darken', 'color-burn', 'screen', 'lighten', 'color-dodge', 'add',
  'overlay', 'soft-light', 'hard-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
/** Canvas 2D composite operation of a blend mode. */
export const blendOp = (b: Blend): GlobalCompositeOperation => (b === 'normal' ? 'source-over' : b === 'add' ? 'lighter' : b);

export type AdjustKind = 'hsb' | 'bc' | 'bw' | 'invert' | 'sepia' | 'blur';
export interface Adjust { kind: AdjustKind; a: number; b: number; c: number } // meaning per kind, see filterOf()

export interface TextSpec {
  text: string; font: string; size: number; weight: number; italic: boolean; color: string;
  align: 'left' | 'center' | 'right'; lineHeight: number; letterSpacing: number;
  x: number; y: number; rotation: number; // anchor (doc px) and turn in degrees
  stroke?: { color: string; width: number }; shadow?: { color: string; blur: number; dx: number; dy: number };
}

export type LayerKind = 'raster' | 'text' | 'group' | 'adjust';
export interface PaintLayer {
  id: string; name: string; kind: LayerKind;
  visible: boolean; opacity: number; blend: Blend;
  locked: boolean; alphaLock: boolean; clip: boolean;  // clip: clipping mask onto the layer below
  mask: boolean;                                       // has a layer mask (white = shown)
  parent?: string;                                     // group id (one level)
  collapsed?: boolean;                                 // groups
  text?: TextSpec; adjust?: Adjust;
}
export interface PaintMeta {
  width: number; height: number;
  background: string | null; // null = transparent
  layers: PaintLayer[];      // bottom first
  rev: Record<string, number>; // stored pixel file revision per layer / mask (key "<id>" or "<id>.mask")
}

export const MAX_SIDE = 4096;
export const MAX_LAYERS = 48;
