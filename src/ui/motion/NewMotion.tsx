// New animation sheet (Library → "Animáció készítése"): empty composition or a template gallery with live previews.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../commands/store';
import * as storage from '../../io/storage';
import { logError } from '../../util/log';
import type { Asset } from '../../doc/model';
import { newComp, newMotionProject, storeMedia, textLayer } from '../../motion/build';
import { TEMPLATES, type Template } from '../../motion/templates';
import { Media } from '../../motion/media';
import { renderFrame } from '../../motion/render';
import { useLang } from '../../i18n';
import { Sheet } from '../paint/PaintWidgets';
import { useM } from './mstrings';
import '../paint/paint.css';
import './motion.css';

/** Placeholder pictures for template previews. */
function placeholders(n: number, accent: string): { media: Media; assets: Asset[] } {
  const media = new Media('preview', []);
  const assets: Asset[] = [];
  const hues = [265, 190, 75, 345, 45, 160, 25, 300];
  for (let i = 0; i < n; i++) {
    const c = new OffscreenCanvas(360, 640), g = c.getContext('2d')!;
    const gr = g.createLinearGradient(0, 0, 360, 640); gr.addColorStop(0, `hsl(${hues[i % 8]},70%,55%)`); gr.addColorStop(1, `hsl(${(hues[i % 8] + 60) % 360},70%,22%)`);
    g.fillStyle = gr; g.fillRect(0, 0, 360, 640);
    g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(180, 270, 90, 0, Math.PI * 2); g.fill();
    g.fillStyle = accent; g.fillRect(60, 420, 240, 14);
    const id = `ph${i}`; media.images.set(id, c.transferToImageBitmap());
    assets.push({ id, kind: 'photo', path: '', name: `${i + 1}`, mime: 'image/png', hash: '', size: 0, width: 360, height: 640 });
  }
  media.assets = assets;
  return { media, assets };
}
function Preview({ tpl }: { tpl: Template }) {
  const c = useRef<HTMLCanvasElement>(null), lang = useLang((s) => s.lang);
  useEffect(() => {
    const { media, assets } = placeholders(Math.max(tpl.min, 4), tpl.accent);
    const comp = tpl.build(assets, lang === 'en' ? 'Your story' : 'A történeted');
    const el = c.current!; const k = 150 / Math.max(comp.width, comp.height); el.width = Math.round(comp.width * k); el.height = Math.round(comp.height * k);
    let raf = 0; const t0 = performance.now(), g = el.getContext('2d')!;
    const tick = () => { const t = ((performance.now() - t0) / 1000) % comp.duration; renderFrame(g, comp, t, media, { scale: k }); raf = requestAnimationFrame(tick); };
    const io = new IntersectionObserver(([e]) => { cancelAnimationFrame(raf); if (e.isIntersecting) raf = requestAnimationFrame(tick); });
    io.observe(el);
    return () => { cancelAnimationFrame(raf); io.disconnect(); media.dispose(); };
  }, [tpl, lang]);
  return <canvas ref={c} className="mo-tpl-prev" />;
}

export function NewMotionSheet({ onClose }: { onClose: () => void }) {
  const M = useM(), lang = useLang((s) => s.lang);
  const { open, showToast } = useApp();
  const [tpl, setTpl] = useState<Template | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const empty = async (w: number, h: number) => {
    setBusy(true);
    try {
      const comp = newComp(w, h, 10);
      const tl = textLayer(comp, 'UnWired', { anim: 'slideChars' }); comp.layers = [tl];
      const p = newMotionProject(lang === 'en' ? 'Animation' : 'Animáció', comp);
      await storage.saveProject(p); await open(p.id);
    } catch (e) { logError('new-motion', e); showToast(String(e)); } finally { setBusy(false); }
  };
  const build = async (fl: FileList | null) => {
    if (!tpl || !fl?.length) return;
    setBusy(true);
    try {
      const list = Array.from(fl).slice(0, tpl.max);
      const p = newMotionProject(title.trim() || tpl.name[lang], newComp(tpl.w, tpl.h, 10));
      const assets: Asset[] = [];
      for (const f of list) assets.push(await storeMedia(p.id, f));
      while (assets.length < tpl.min) assets.push(assets[assets.length % list.length]);
      const comp = tpl.build(assets, title.trim());
      p.assets = [...new Map(assets.map((a) => [a.id, a])).values()];
      p.settings = { motion: comp };
      p.compositions[0] = { ...p.compositions[0], width: comp.width, height: comp.height, duration: Math.round(comp.duration * comp.fps) };
      await storage.saveProject(p);
      await open(p.id);
    } catch (e) { logError('template', e); showToast(String(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={M.newMotion} onClose={onClose} className="mo-new">
      {!tpl && <>
        <h3 className="pt-sub">{M.empty}</h3>
        <div className="pt-blends">{([['9:16', 1080, 1920], ['4:5', 1080, 1350], ['1:1', 1080, 1080], ['16:9', 1920, 1080]] as [string, number, number][]).map(([n, w, h]) => <button key={n} className="pt-chip" disabled={busy} onClick={() => void empty(w, h)}>{n}</button>)}</div>
        <h3 className="pt-sub">{M.templates}</h3>
        <div className="mo-tpls">
          {TEMPLATES.map((x) => (
            <button key={x.id} className="mo-tpl" onClick={() => setTpl(x)}>
              <Preview tpl={x} />
              <b>{x.name[lang]}</b><small>{x.desc[lang]}</small><small className="muted">{M.clips.replace('{n}', String(x.min)).replace('{m}', String(x.max))} · {x.bpm} BPM</small>
            </button>
          ))}
        </div>
      </>}
      {tpl && <>
        <div className="mo-tpl-one"><Preview tpl={tpl} /><div><b>{tpl.name[lang]}</b><p className="muted" style={{ margin: '4px 0' }}>{tpl.desc[lang]}</p><small className="muted">{M.clips.replace('{n}', String(tpl.min)).replace('{m}', String(tpl.max))}</small></div></div>
        <input className="pt-name" placeholder={M.title} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} style={{ margin: '10px 0' }} />
        <button className="btn btn-primary btn-block" disabled={busy} onClick={() => files.current?.click()}>{busy ? M.building : M.chooseMedia}</button>
        <button className="pt-chip" style={{ marginTop: 8 }} onClick={() => setTpl(null)}>‹ {M.templates}</button>
        <input ref={files} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { void build(e.target.files); e.target.value = ''; }} />
      </>}
    </Sheet>
  );
}
