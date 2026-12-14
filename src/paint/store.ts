// Saving and loading paint documents: layer pixels as PNG files (layers/<id>.<rev>.png), the layer list in
// project.settings.paint. Only changed layers are written; old revisions are removed after a successful save.
import { SCHEMA_VERSION, uid as puid, type Project } from '../doc/model';
import * as storage from '../io/storage';
import { PaintDoc, ctxOf, newCanvas, renderText, type Cnv } from './doc';
import { MAX_SIDE, type PaintLayer, type PaintMeta } from './types';

export function newPaintProject(name: string, W: number, H: number, background: string | null): Project {
  const now = Date.now();
  const meta: PaintMeta = { width: W, height: H, background, layers: [], rev: {} };
  return {
    schemaVersion: SCHEMA_VERSION, id: puid('p'), name, created: now, modified: now, workspace: 'compose',
    compositions: [{ id: puid('c'), width: W, height: H, fps: 30, duration: 1, colorSpace: 'srgb', layers: [] }],
    assets: [], settings: { paint: meta }
  };
}
/** Fits a size into the paint limit (long side ≤ 4096) keeping the aspect. */
export function fitSize(w: number, h: number) { const k = Math.min(1, MAX_SIDE / Math.max(w, h)); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; }

const file = (key: string, rev: number) => `layers/${key}.${rev}.png`;

function sanitizeMeta(v: any): PaintMeta {
  const W = Math.min(MAX_SIDE, Math.max(1, Math.round(Number(v?.width) || 1080))), H = Math.min(MAX_SIDE, Math.max(1, Math.round(Number(v?.height) || 1080)));
  const kinds = ['raster', 'text', 'group', 'adjust'];
  const layers: PaintLayer[] = (Array.isArray(v?.layers) ? v.layers : []).filter((l: any) => l && typeof l.id === 'string' && /^[A-Za-z0-9]{2,20}$/.test(l.id) && kinds.includes(l.kind)).slice(0, 64)
    .map((l: any) => ({ ...l, name: String(l.name ?? '').slice(0, 60), opacity: Math.max(0, Math.min(1, Number(l.opacity) || 0)), visible: !!l.visible }));
  const rev: Record<string, number> = {};
  for (const [k, n] of Object.entries(v?.rev ?? {})) if (/^[A-Za-z0-9]{2,20}(\.mask)?$/.test(k) && Number.isInteger(n)) rev[k] = n as number;
  return { width: W, height: H, background: typeof v?.background === 'string' && /^#[0-9a-f]{6}$/i.test(v.background) ? v.background : null, layers, rev };
}

export async function loadPaint(p: Project): Promise<PaintDoc> {
  const meta = sanitizeMeta(p.settings.paint);
  const doc = new PaintDoc(meta);
  const load = async (key: string, target: Cnv) => {
    const rev = meta.rev[key]; if (rev === undefined) return false;
    const blob = await storage.readAsset(p.id, file(key, rev)); if (!blob) return false;
    const bmp = await createImageBitmap(blob); ctxOf(target).drawImage(bmp, 0, 0); bmp.close();
    return true;
  };
  for (const l of meta.layers) {
    if (l.kind === 'raster') await load(l.id, doc.canvasOf(l.id));
    if (l.kind === 'text' && l.text) renderText(doc.canvasOf(l.id), l.text);
    if (l.mask) { const m = newCanvas(meta.width, meta.height); if (await load(l.id + '.mask', m)) doc.masks.set(l.id, m); }
  }
  doc.invalidate();
  return doc;
}

/** Writes changed layers and the layer list; returns the project to keep. */
export async function savePaint(p: Project, doc: PaintDoc): Promise<Project> {
  const meta = doc.meta, rev = { ...meta.rev }, old: string[] = [];
  for (const key of [...doc.dirty]) {
    const [id, m] = key.split('.');
    const l = meta.layers.find((x) => x.id === id);
    if (!l || (m && !l.mask) || (!m && l.kind !== 'raster')) continue;
    const c = m ? doc.masks.get(id) : doc.canvases.get(id);
    if (!c) continue;
    const blob = await c.convertToBlob({ type: 'image/png' });
    const n = (rev[key] ?? 0) + 1;
    await storage.writeAsset(p.id, file(key, n), blob);
    if (rev[key] !== undefined) old.push(file(key, rev[key]));
    rev[key] = n;
    doc.dirty.delete(key);
  }
  // forget files of layers that are gone
  const live = new Set(meta.layers.flatMap((l) => [l.id, ...(l.mask ? [l.id + '.mask'] : [])]));
  for (const k of Object.keys(rev)) if (!live.has(k)) { old.push(file(k, rev[k])); delete rev[k]; }
  // only the revision table changes here: the layer list may have changed while the files were written
  doc.meta = { ...doc.meta, rev: { ...doc.meta.rev, ...rev } };
  for (const k of Object.keys(doc.meta.rev)) if (!(k in rev) && !live.has(k)) delete doc.meta.rev[k];
  const next: Project = { ...p, modified: Date.now(), settings: { ...p.settings, paint: { ...meta, rev } }, compositions: [{ ...p.compositions[0], width: meta.width, height: meta.height }] };
  await storage.saveProject(next);
  for (const f of old) await storage.removeAsset(p.id, f);
  // thumbnail
  const k = 480 / Math.max(meta.width, meta.height), tw = Math.round(meta.width * k), th = Math.round(meta.height * k);
  const t = newCanvas(tw, th), g = ctxOf(t);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, tw, th);
  g.drawImage(doc.composite, 0, 0, tw, th);
  await storage.writeThumb(p.id, await t.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
  return next;
}

/** Creates a paint project and stores it: from photos (each a layer) or empty. */
export async function createPaintProject(name: string, W: number, H: number, background: string | null, photos: File[] = []): Promise<string> {
  let p = newPaintProject(name, W, H, background);
  const doc = new PaintDoc(p.settings.paint as PaintMeta);
  if (!photos.length) doc.addLayer({ name: 'Réteg 1' });
  for (const f of photos) {
    const bmp = await createImageBitmap(f);
    const k = Math.min(W / bmp.width, H / bmp.height), w = bmp.width * k, h = bmp.height * k;
    const c = newCanvas(W, H); ctxOf(c).drawImage(bmp, (W - w) / 2, (H - h) / 2, w, h); bmp.close();
    doc.addLayer({ name: f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Kép' }, doc.meta.layers[doc.meta.layers.length - 1]?.id, c);
  }
  p = await savePaint(p, doc);
  return p.id;
}
