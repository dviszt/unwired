// RAW decoding with LibRaw compiled to WebAssembly (libraw-wasm, ISC). Output is 16-bit scene-linear sRGB-primaries RGB,
// so the develop pipeline does all tone and colour work itself, as it does for every other source.
import LibRaw from 'libraw-wasm';
import { gainsToWb } from '../engine/whitebalance';
import type { RawFrame } from '../engine/protocol';

export const RAW_EXTENSIONS = ['dng', 'arw', 'srf', 'sr2', 'nef', 'nrw', 'cr2', 'cr3', 'crw', 'raf', 'orf', 'rw2', 'rwl', 'pef', 'srw', 'x3f', '3fr', 'fff', 'iiq', 'mos', 'mrw', 'kdc', 'dcr', 'erf', 'raw'];
export const extOf = (name: string) => (name.split('.').pop() || '').toLowerCase();
export const isRawFile = (f: { name: string }) => RAW_EXTENSIONS.includes(extOf(f.name));

export interface RawInfo { width: number; height: number; make: string; model: string; iso: number; shutter: number; aperture: number; focal: number; daylight?: { temperature: number; tint: number } }

const BASE = { outputBps: 16, gamm: [1, 1] as [number, number], noAutoBright: true, useCameraWb: true, outputColor: 1, highlight: 0 };

/** Opens a RAW file and reads its metadata, without demosaicing. */
export async function rawInfo(blob: Blob): Promise<RawInfo> {
  const lr = new LibRaw();
  try {
    await lr.open(new Uint8Array(await blob.arrayBuffer()), BASE);
    const m = await lr.metadata(true);
    if (!m) throw new Error('no RAW metadata');
    const swap = m.flip === 5 || m.flip === 6;
    // daylight balance relative to the as-shot one: gains = (daylight multipliers) / (camera multipliers), green = 1
    let daylight: RawInfo['daylight'];
    const cd = (m as any).color_data ?? m, cam = cd.cam_mul as number[] | undefined, pre = cd.pre_mul as number[] | undefined;
    if (cam && pre && cam[1] > 0 && pre[1] > 0 && cam[0] > 0 && cam[2] > 0 && pre[0] > 0 && pre[2] > 0) {
      daylight = gainsToWb((pre[0] / pre[1]) / (cam[0] / cam[1]), 1, (pre[2] / pre[1]) / (cam[2] / cam[1]));
    }
    return { width: swap ? m.height : m.width, height: swap ? m.width : m.height, make: m.camera_make, model: m.camera_model, iso: m.iso_speed, shutter: m.shutter, aperture: m.aperture, focal: m.focal_len, daylight };
  } finally { lr.dispose(); }
}

/** Decodes to 16-bit linear RGB. `half` uses LibRaw's fast half-size mode for previews. */
export async function decodeRaw(blob: Blob, half: boolean): Promise<RawFrame> {
  const lr = new LibRaw();
  try {
    await lr.open(new Uint8Array(await blob.arrayBuffer()), { ...BASE, halfSize: half, userQual: half ? 0 : 3 });
    const img = await lr.imageData();
    if (!img) throw new Error('RAW decode returned no image');
    if (img.colors !== 3 || !(img.data instanceof Uint16Array)) throw new Error(`unexpected RAW output (${img.colors} colours, ${img.bits} bits)`);
    return { width: img.width, height: img.height, data: img.data };
  } finally { lr.dispose(); }
}
