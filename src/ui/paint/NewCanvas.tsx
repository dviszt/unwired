// New canvas sheet (Library → "Kép szerkesztése"): size presets, from photo, open PSD.
import { useRef, useState } from 'react';
import { useApp } from '../../commands/store';
import { createPaintProject, fitSize, newPaintProject, savePaint } from '../../paint/store';
import { PaintDoc, ctxOf, newCanvas } from '../../paint/doc';
import type { PaintLayer, PaintMeta } from '../../paint/types';
import { logError } from '../../util/log';
import { HSlider, Sheet } from './PaintWidgets';
import { useS } from './strings';
import { IconImage, IconLayers, IconPlus } from '../icons';
import './paint.css';

const PRESETS: [string, number, number][] = [['Instagram 4:5', 1080, 1350], ['Story 9:16', 1080, 1920], ['Négyzet', 2048, 2048], ['S25 Ultra kijelző', 1440, 3120], ['Full HD', 1920, 1080], ['4K', 3840, 2160], ['A4 · 300 dpi', 2480, 3508], ['Képeslap', 1800, 1200]];

export async function importPsd(file: File, S: ReturnType<typeof useS>): Promise<string> {
  const { readPsd } = await import('ag-psd');
  const psd = readPsd(await file.arrayBuffer(), { useImageData: false });
  const { w, h } = fitSize(psd.width, psd.height), k = w / psd.width;
  let p = newPaintProject(file.name.replace(/\.[^.]+$/, '') || S.untitled, w, h, null);
  const doc = new PaintDoc(p.settings.paint as PaintMeta);
  const blendBack: Record<string, PaintLayer['blend']> = { multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'color dodge': 'color-dodge', 'color burn': 'color-burn', 'hard light': 'hard-light', 'soft light': 'soft-light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity', 'linear dodge': 'add' };
  const walk = (list: any[] | undefined, parent?: string) => {
    for (const l of list ?? []) {
      if (l.children) { const before = doc.meta.layers.length; walk(l.children, undefined); if (doc.meta.layers.length > before) { const ids = doc.meta.layers.slice(before).map((x) => x.id); const g = doc.group(ids); if (g) doc.setLayer(g, { name: l.name ?? 'Csoport', visible: !l.hidden, opacity: l.opacity ?? 1 }, 'psd'); } continue; }
      if (!l.canvas) continue;
      const c = newCanvas(w, h); ctxOf(c).drawImage(l.canvas, (l.left ?? 0) * k, (l.top ?? 0) * k, l.canvas.width * k, l.canvas.height * k);
      doc.addLayer({ name: (l.name ?? 'Réteg').slice(0, 60), visible: !l.hidden, opacity: l.opacity ?? 1, blend: blendBack[l.blendMode] ?? 'normal', clip: !!l.clipping, parent }, doc.meta.layers[doc.meta.layers.length - 1]?.id, c);
    }
  };
  walk(psd.children);
  if (!doc.meta.layers.length && psd.canvas) { const c = newCanvas(w, h); ctxOf(c).drawImage(psd.canvas, 0, 0, w, h); doc.addLayer({ name: 'Kép' }, undefined, c); }
  p = await savePaint(p, doc);
  return p.id;
}

export function NewCanvasSheet({ onClose }: { onClose: () => void }) {
  const S = useS();
  const { open, showToast } = useApp();
  const [w, setW] = useState(2048), [h, setH] = useState(2048);
  const [bg, setBg] = useState<string | null>('#ffffff');
  const [busy, setBusy] = useState(false);
  const photo = useRef<HTMLInputElement>(null), psd = useRef<HTMLInputElement>(null);
  const make = async (W: number, H: number, files: File[] = []) => {
    setBusy(true);
    try { const s = fitSize(W, H); const id = await createPaintProject(files[0]?.name.replace(/\.[^.]+$/, '') || S.untitled, s.w, s.h, files.length ? null : bg, files); await open(id); }
    catch (e) { logError('new-canvas', e); showToast(String(e)); } finally { setBusy(false); }
  };
  const fromPhotos = async (fs: FileList | null) => {
    if (!fs?.length) return;
    const files = Array.from(fs), b = await createImageBitmap(files[0]); const W = b.width, H = b.height; b.close();
    await make(W, H, files);
  };
  return (
    <Sheet title={S.newCanvas} onClose={onClose}>
      <div className="pt-list" style={{ padding: 0 }}>
        <button className="list-row" disabled={busy} onClick={() => photo.current?.click()}><IconImage width={18} height={18} /> {S.fromPhoto}</button>
        <button className="list-row" disabled={busy} onClick={() => psd.current?.click()}><IconLayers width={18} height={18} /> {S.importPsd}</button>
        <h3 className="pt-sub">{S.presets}</h3>
        {PRESETS.map(([n, pw, ph]) => <button key={n} className="list-row" disabled={busy} onClick={() => void make(pw, ph)}><span style={{ flex: 1 }}>{n}</span><span className="muted">{pw} × {ph}</span></button>)}
        <h3 className="pt-sub">{S.custom}</h3>
        <HSlider label={S.width} value={w} min={64} max={4096} step={8} onChange={setW} format={(v) => `${v} px`} />
        <HSlider label={S.height} value={h} min={64} max={4096} step={8} onChange={setH} format={(v) => `${v} px`} />
        <div className="pt-opt-row">{S.background}:
          <button className="pt-chip" aria-pressed={bg === '#ffffff'} onClick={() => setBg('#ffffff')}>⬜</button>
          <button className="pt-chip" aria-pressed={bg === '#000000'} onClick={() => setBg('#000000')}>⬛</button>
          <button className="pt-chip" aria-pressed={bg === null} onClick={() => setBg(null)}>{S.transparent}</button>
        </div>
        <button className="btn btn-primary btn-block" disabled={busy} onClick={() => void make(w, h)}><IconPlus width={18} height={18} /> {S.create}</button>
      </div>
      <input ref={photo} type="file" accept="image/*" multiple hidden onChange={(e) => void fromPhotos(e.target.files)} />
      <input ref={psd} type="file" accept=".psd,image/vnd.adobe.photoshop" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setBusy(true); try { await open(await importPsd(f, S)); } catch (err) { logError('psd', err); showToast(String(err)); } finally { setBusy(false); } }} />
    </Sheet>
  );
}
