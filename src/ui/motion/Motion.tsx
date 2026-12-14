// Motion workspace (After Effects-style): viewer with on-canvas handles, transport, timeline and inspector.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../commands/store';
import * as storage from '../../io/storage';
import { logError } from '../../util/log';
import type { Asset, Project } from '../../doc/model';
import { Media } from '../../motion/media';
import { renderFrame, layerCorners, contentSize, layerMatrix } from '../../motion/render';
import { evalProp, keyTimes, setPropAt } from '../../motion/anim';
import { baseLayer, mediaLayer, shapeLayer, textLayer, storeMedia, sanitizeComp, mid, durOf } from '../../motion/build';
import { renderMusic, wavOf, MUSIC_STYLES, type MusicStyle } from '../../motion/music';
import { exportVideo } from '../../motion/export';
import { aiSelectPixels } from '../../engine/aiClient';
import { PROP_DEFAULTS, type MComp, type MLayer, type ShapeKind } from '../../motion/types';
import { Timeline, type KeySel } from './Timeline';
import { Inspector, type Tab } from './Inspector';
import { HSlider, Sheet } from '../paint/PaintWidgets';
import { useM } from './mstrings';
import { IconBack, IconUndo, IconRedo, IconPlay, IconPause, IconSkipBack, IconKeyframe, IconPlus, IconDownload, IconSettings, IconText, IconImage, IconShape, IconMusic, IconLayers } from '../icons';
import '../paint/paint.css';
import './motion.css';

interface Hist { past: MComp[]; future: MComp[]; key: string | null }

export function Motion() {
  const M = useM();
  const { project, close, showToast } = useApp();
  const proj = useRef<Project | null>(project);
  const [comp, setCompState] = useState<MComp>(() => sanitizeComp(project?.settings.motion));
  const hist = useRef<Hist>({ past: [], future: [], key: null });
  const [, force] = useState(0);
  const [sel, setSel] = useState<string | null>(comp.layers[0]?.id ?? null);
  const [keySel, setKeySel] = useState<KeySel | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<Tab>('layer');
  const [zoom, setZoom] = useState(60);
  const [sheet, setSheet] = useState<null | 'add' | 'comp' | 'export' | 'music'>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [exp, setExp] = useState<{ done: number; total: number; phase: string; blob?: Blob; url?: string } | null>(null);
  const cancelExp = useRef({ cancel: false });
  const media = useMemo(() => new Media(project!.id, project!.assets), [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const canvas = useRef<HTMLCanvasElement>(null), viewer = useRef<HTMLDivElement>(null);
  const [vbox, setVbox] = useState({ w: 1, h: 1, s: 1, ox: 0, oy: 0 });
  const music = useRef<{ key: string; el: HTMLAudioElement } | null>(null);
  const fileIn = useRef<HTMLInputElement>(null), audioIn = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const tRef = useRef(t); tRef.current = t;
  const compRef = useRef(comp); compRef.current = comp;

  // ---- history & saving ----
  const save = useCallback(async () => {
    const p = proj.current; if (!p) return;
    const c = compRef.current;
    const next: Project = { ...p, modified: Date.now(), assets: media.assets, settings: { ...p.settings, motion: c }, compositions: [{ ...p.compositions[0], width: c.width, height: c.height, fps: c.fps, duration: Math.round(c.duration * c.fps) }] };
    proj.current = next;
    try {
      await storage.saveProject(next);
      const k = 480 / Math.max(c.width, c.height), th = new OffscreenCanvas(Math.round(c.width * k), Math.round(c.height * k));
      renderFrame(th.getContext('2d')!, c, Math.min(c.duration * 0.3, 1.5), media, { scale: k });
      await storage.writeThumb(p.id, await th.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
    } catch (e) { logError('motion-save', e); }
  }, [media]);
  const schedule = () => { clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => void save(), 1500); };
  const setComp = (next: MComp, _label: string, key?: string) => {
    const h = hist.current;
    if (!key || key !== h.key) { h.past.push(compRef.current); if (h.past.length > 120) h.past.shift(); }
    h.future = []; h.key = key ?? null;
    compRef.current = next; setCompState(next); schedule();
  };
  const endGesture = () => { hist.current.key = null; };
  const undo = () => { const h = hist.current, p = h.past.pop(); if (!p) return; h.future.push(compRef.current); h.key = null; compRef.current = p; setCompState(p); schedule(); force((n) => n + 1); };
  const redo = () => { const h = hist.current, f = h.future.pop(); if (!f) return; h.past.push(compRef.current); h.key = null; compRef.current = f; setCompState(f); schedule(); force((n) => n + 1); };
  const setLayer = (id: string, patch: Partial<MLayer>, label: string, gk?: string) => setComp({ ...compRef.current, layers: compRef.current.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }, label, gk);
  useEffect(() => () => { clearTimeout(saveTimer.current); void save(); media.dispose(); music.current?.el.pause(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const leave = async () => { setPlaying(false); clearTimeout(saveTimer.current); await save(); await close(); };

  // ---- viewer ----
  useEffect(() => {
    const el = viewer.current; if (!el) return;
    const ro = new ResizeObserver(() => {
      const W = el.clientWidth, H = el.clientHeight, s = Math.min((W - 16) / comp.width, (H - 16) / comp.height);
      setVbox({ w: W, h: H, s, ox: (W - comp.width * s) / 2, oy: (H - comp.height * s) / 2 });
    });
    ro.observe(el); return () => ro.disconnect();
  }, [comp.width, comp.height]);
  const draw = useCallback(() => {
    const c = canvas.current; if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), cw = Math.max(1, Math.round(comp.width * vbox.s * dpr)), ch = Math.max(1, Math.round(comp.height * vbox.s * dpr));
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    renderFrame(c.getContext('2d')!, compRef.current, tRef.current, media, { scale: cw / comp.width, motionBlur: !playing });
  }, [comp, vbox, media, playing]);
  useEffect(() => { media.onReady = () => requestAnimationFrame(draw); draw(); }, [draw, media, t, comp]);

  // ---- playback (videos and audio follow the clock) ----
  const syncMedia = (now: number, play: boolean) => {
    for (const l of compRef.current.layers) {
      if (!l.asset) continue;
      const el = media.videos.get(l.asset) ?? media.audios.get(l.asset);
      if (!el) { if (l.kind === 'video' || l.kind === 'audio') media.need(l.asset); continue; }
      const on = l.visible && now >= l.in && now < l.out;
      const target = l.start + (now - l.in) * (l.speed || 1);
      if (!on) { if (!el.paused) el.pause(); continue; }
      el.playbackRate = l.speed || 1;
      el.muted = !!l.muted || !play; el.volume = Math.max(0, Math.min(1, evalProp(l.props.volume, now, 100) / 100));
      if (play) { if (Math.abs(el.currentTime - target) > 0.25) el.currentTime = target; if (el.paused) void el.play().catch(() => {}); }
      else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - target) > 1 / 60) el.currentTime = target; }
    }
    const m = music.current;
    if (m) { if (play) { if (Math.abs(m.el.currentTime - now) > 0.2) m.el.currentTime = now; if (m.el.paused) void m.el.play().catch(() => {}); } else if (!m.el.paused) m.el.pause(); }
  };
  useEffect(() => { if (!playing) syncMedia(t, false); }, [t, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing) return;
    let raf = 0; const t0 = performance.now(), start = tRef.current >= comp.duration - 0.02 ? 0 : tRef.current;
    const tick = () => {
      let now = start + (performance.now() - t0) / 1000;
      if (now >= compRef.current.duration) { now = compRef.current.duration; setT(now); setPlaying(false); syncMedia(now, false); return; }
      tRef.current = now; setT(now); syncMedia(now, true); draw();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps
  // generated music: rendered once per settings, played with the clock
  useEffect(() => {
    const m = comp.music, key = m ? `${m.style}:${m.bpm}:${comp.duration.toFixed(2)}` : '';
    if (!m) { music.current?.el.pause(); music.current = null; return; }
    if (music.current?.key === key) { music.current.el.volume = m.volume / 100; return; }
    let gone = false;
    renderMusic(m.style as MusicStyle, m.bpm, comp.duration).then((buf) => {
      if (gone) return;
      music.current?.el.pause();
      const el = new Audio(URL.createObjectURL(wavOf(buf))); el.volume = m.volume / 100;
      music.current = { key, el };
    }).catch((e) => logError('music', e));
    return () => { gone = true; };
  }, [comp.music, comp.duration]);

  // ---- layer actions ----
  const L = comp.layers.find((l) => l.id === sel) ?? null;
  const addLayers = (ls: MLayer[]) => { const c = { ...compRef.current, layers: [...ls, ...compRef.current.layers] }; setComp(c, 'layer.add'); setSel(ls[0].id); setSheet(null); setTab('layer'); };
  const importMedia = async (files: FileList | null) => {
    if (!files?.length || !proj.current) return;
    setBusy(M.loading);
    try {
      const ls: MLayer[] = [];
      let at = t;
      for (const f of Array.from(files)) {
        const a = await storeMedia(proj.current.id, f);
        media.assets = [...media.assets, a];
        const d = a.kind === 'photo' ? 3 : durOf(a);
        if (at + d > compRef.current.duration) compRef.current = { ...compRef.current, duration: Math.min(600, at + d) };
        ls.unshift(mediaLayer(compRef.current, a, at, d)); at += d;
      }
      addLayers(ls);
    } catch (e) { logError('motion-import', e); showToast(String(e)); } finally { setBusy(null); }
  };
  const action = async (a: 'duplicate' | 'delete' | 'split' | 'up' | 'down' | 'cutout') => {
    if (!L) return;
    const c = structuredClone(compRef.current), i = c.layers.findIndex((x) => x.id === L.id);
    if (a === 'duplicate') { const d = { ...structuredClone(L), id: mid('m'), name: L.name + ' 2' }; c.layers.splice(i, 0, d); setComp(c, 'layer.duplicate'); setSel(d.id); }
    if (a === 'delete') { c.layers.splice(i, 1); for (const x of c.layers) if (x.parent === L.id) x.parent = undefined; setComp(c, 'layer.delete'); setSel(c.layers[Math.min(i, c.layers.length - 1)]?.id ?? null); }
    if (a === 'split' && t > L.in && t < L.out) { const b = { ...structuredClone(L), id: mid('m'), in: t, start: L.start + (t - L.in) * L.speed }; c.layers[i] = { ...c.layers[i], out: t }; c.layers.splice(i, 0, b); setComp(c, 'layer.split'); setSel(b.id); }
    if (a === 'up' && i > 0) { [c.layers[i - 1], c.layers[i]] = [c.layers[i], c.layers[i - 1]]; setComp(c, 'layer.up'); }
    if (a === 'down' && i < c.layers.length - 1) { [c.layers[i + 1], c.layers[i]] = [c.layers[i], c.layers[i + 1]]; setComp(c, 'layer.down'); }
    if (a === 'cutout' && L.asset) {
      const img = media.images.get(L.asset); if (!img) return;
      setBusy(M.aiWorking);
      try {
        const k = Math.min(1, 1024 / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k);
        const sm = new OffscreenCanvas(w, h), g = sm.getContext('2d')!; g.drawImage(img, 0, 0, w, h);
        const res = await aiSelectPixels(new Uint8Array(g.getImageData(0, 0, w, h).data.buffer), w, h, 'subject');
        const mb = await createImageBitmap(await (await fetch(res.image)).blob());
        const full = new OffscreenCanvas(img.width, img.height), fg = full.getContext('2d')!;
        fg.drawImage(mb, 0, 0, img.width, img.height); mb.close();
        const md = fg.getImageData(0, 0, img.width, img.height); fg.clearRect(0, 0, img.width, img.height); fg.drawImage(img, 0, 0);
        const id = fg.getImageData(0, 0, img.width, img.height); for (let j = 0; j < id.data.length; j += 4) id.data[j + 3] = md.data[j]; fg.putImageData(id, 0, 0);
        const blob = await full.convertToBlob({ type: 'image/png' });
        const asset = await storeMedia(proj.current!.id, new File([blob], L.name + ' kivágva.png', { type: 'image/png' }));
        media.assets = [...media.assets, asset];
        const cut = { ...structuredClone(L), id: mid('m'), name: L.name + ' (kivágva)', asset: asset.id, effects: [] };
        c.layers.splice(i, 0, cut); setComp(c, 'layer.cutout'); setSel(cut.id);
      } catch (e) { logError('cutout', e); showToast(String(e)); } finally { setBusy(null); }
    }
    endGesture();
  };
  const moveKey = (k: KeySel, nt: number) => {
    const l = compRef.current.layers.find((x) => x.id === k.layer); if (!l) return;
    const upd = (p: MLayer['props'][string]) => ({ ...p, k: p.k!.map((x) => (Math.abs(x.t - k.t) < 1e-4 ? { ...x, t: nt } : x)).sort((a, b) => a.t - b.t) });
    if (k.fx) setLayer(l.id, { effects: l.effects.map((f) => (f.id === k.fx ? { ...f, p: { ...f.p, [k.prop]: upd(f.p[k.prop]) } } : f)) }, 'key.move', `km.${k.layer}.${k.prop}`);
    else setLayer(l.id, { props: { ...l.props, [k.prop]: upd(l.props[k.prop]) } }, 'key.move', `km.${k.layer}.${k.prop}`);
    setKeySel({ ...k, t: nt });
  };
  const jumpKey = (dir: 1 | -1) => { if (!L) return; const ks = [...keyTimes(L), ...L.effects.flatMap((f) => Object.values(f.p).flatMap((p) => (p.k ?? []).map((x) => x.t)))].sort((a, b) => a - b); const n = dir > 0 ? ks.find((x) => x > t + 1e-3) : [...ks].reverse().find((x) => x < t - 1e-3); if (n !== undefined) setT(n); };
  const keyAll = () => { if (!L) return; const props = { ...L.props }; for (const k of ['x', 'y', 'scale', 'rotation', 'opacity']) { const v = evalProp(props[k], t, PROP_DEFAULTS[k]); props[k] = props[k]?.k?.length ? setPropAt(props[k], t, v) : { ...(props[k] ?? { v }), v, k: [{ t, v, e: 'inOut' }] }; } setLayer(L.id, { props }, 'key.all'); endGesture(); };

  // ---- on-viewer handles ----
  const hdrag = useRef<{ mode: 'move' | 'scale' | 'rot'; x: number; y: number; l: MLayer } | null>(null);
  const toComp = (cx: number, cy: number) => { const r = viewer.current!.getBoundingClientRect(); return [(cx - r.left - vbox.ox) / vbox.s, (cy - r.top - vbox.oy) / vbox.s]; };
  const hDown = (mode: 'move' | 'scale' | 'rot') => (e: React.PointerEvent) => { if (!L || L.locked) return; e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const [x, y] = toComp(e.clientX, e.clientY); hdrag.current = { mode, x, y, l: structuredClone(L) }; setPlaying(false); };
  const hMove = (e: React.PointerEvent) => {
    const d = hdrag.current; if (!d) return;
    const [x, y] = toComp(e.clientX, e.clientY), l = d.l, cw = comp.width, ch = comp.height;
    const m = layerMatrix(comp, l, t), cx = m[4] + cw / 2, cy = m[5] + ch / 2;
    if (d.mode === 'move') { const px = evalProp(l.props.x, t, 0), py = evalProp(l.props.y, t, 0); setLayer(l.id, { props: { ...l.props, x: setPropAt(l.props.x, t, Math.round(px + x - d.x)), y: setPropAt(l.props.y, t, Math.round(py + y - d.y)) } }, 'viewer.move', `vm.${l.id}`); }
    if (d.mode === 'scale') { const k = Math.hypot(x - cx, y - cy) / Math.max(1, Math.hypot(d.x - cx, d.y - cy)); const s = evalProp(l.props.scale, t, 100); setLayer(l.id, { props: { ...l.props, scale: setPropAt(l.props.scale, t, Math.max(1, Math.round(s * k * 10) / 10), 100) } }, 'viewer.scale', `vs.${l.id}`); }
    if (d.mode === 'rot') { const a0 = Math.atan2(d.y - cy, d.x - cx), a1 = Math.atan2(y - cy, x - cx); const r = evalProp(l.props.rotation, t, 0) + ((a1 - a0) * 180) / Math.PI; setLayer(l.id, { props: { ...l.props, rotation: setPropAt(l.props.rotation, t, Math.round(r * 10) / 10) } }, 'viewer.rot', `vr.${l.id}`); }
  };
  const hUp = () => { if (hdrag.current) { hdrag.current = null; endGesture(); } };
  const corners = L && L.kind !== 'audio' && L.kind !== 'null' && t >= L.in && t < L.out ? layerCorners(comp, L, t, media).map(([x, y]) => [vbox.ox + x * vbox.s, vbox.oy + y * vbox.s]) : null;
  void contentSize;

  // ---- export ----
  const runExport = async (height: number, fps: number, quality: 'high' | 'normal') => {
    setPlaying(false); cancelExp.current = { cancel: false };
    setExp({ done: 0, total: 1, phase: 'audio' });
    try {
      const blob = await exportVideo(compRef.current, media, { height, fps, quality, signal: cancelExp.current, onProgress: (done, total, phase) => setExp({ done, total, phase }) });
      setExp({ done: 1, total: 1, phase: 'done', blob, url: URL.createObjectURL(blob) });
    } catch (e) { if ((e as Error).message !== 'cancelled') { logError('export', e); showToast(String(e)); } setExp(null); }
  };
  const deliver = async (b: Blob) => {
    const name = `${(proj.current?.name ?? 'UnWired').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'UnWired'}.${b.type.includes('webm') ? 'webm' : 'mp4'}`;
    const f = new File([b], name, { type: b.type });
    try { if ((navigator as any).canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: name }); return; } } catch (e) { if ((e as Error).name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  };

  const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
  return (
    <div className="app mo-app">
      <div className="mo-top">
        <button className="pt-tb" aria-label={M.back} onClick={() => void leave()}><IconBack /></button>
        <span className="mo-title">{project?.name}</span>
        <button className="pt-tb" aria-label={M.undo} disabled={!hist.current.past.length} onClick={undo}><IconUndo /></button>
        <button className="pt-tb" aria-label={M.redo} disabled={!hist.current.future.length} onClick={redo}><IconRedo /></button>
        <button className="pt-tb" aria-label={M.compSettings} onClick={() => setSheet('comp')}><IconSettings /></button>
        <button className="pt-tb" aria-label={M.music} aria-pressed={!!comp.music} onClick={() => setSheet('music')}><IconMusic /></button>
        <button className="pt-tb export" aria-label={M.export} onClick={() => setSheet('export')}><IconDownload /></button>
      </div>
      <div className="mo-viewer" ref={viewer} onPointerDown={(e) => { if (e.target === viewer.current || e.target === canvas.current) setSel(null); }}>
        <canvas ref={canvas} style={{ position: 'absolute', left: vbox.ox, top: vbox.oy, width: comp.width * vbox.s, height: comp.height * vbox.s }} />
        {corners && !playing && (
          <div className="mo-handles" onPointerMove={hMove} onPointerUp={hUp} onPointerCancel={hUp}>
            <svg className="pt-ov"><polygon points={corners.map((c) => c.join(',')).join(' ')} fill="none" stroke="#d6ff3f" strokeWidth={1.5} /></svg>
            <div className="mo-hbody" style={{ left: Math.min(...corners.map((c) => c[0])), top: Math.min(...corners.map((c) => c[1])), width: Math.max(...corners.map((c) => c[0])) - Math.min(...corners.map((c) => c[0])), height: Math.max(...corners.map((c) => c[1])) - Math.min(...corners.map((c) => c[1])) }} onPointerDown={hDown('move')} onPointerMove={hMove} onPointerUp={hUp} />
            <div className="pt-xf-h" style={{ left: corners[2][0] - 22, top: corners[2][1] - 22 }} onPointerDown={hDown('scale')} onPointerMove={hMove} onPointerUp={hUp}><span /></div>
            <div className="pt-xf-h rot" style={{ left: corners[1][0] - 22, top: corners[1][1] - 22 }} onPointerDown={hDown('rot')} onPointerMove={hMove} onPointerUp={hUp}><span /></div>
          </div>
        )}
      </div>
      <div className="mo-transport">
        <button className="pt-tb" aria-label={M.start} onClick={() => { setPlaying(false); setT(0); }}><IconSkipBack /></button>
        <button className="pt-tb" aria-label={M.prevKey} onClick={() => jumpKey(-1)}>◀◆</button>
        <button className="mo-play" aria-label={playing ? M.pause : M.play} onClick={() => setPlaying((p) => !p)}>{playing ? <IconPause /> : <IconPlay />}</button>
        <button className="pt-tb" aria-label={M.nextKey} onClick={() => jumpKey(1)}>◆▶</button>
        <button className="pt-tb" aria-label={M.addKey} disabled={!L} onClick={keyAll}><IconKeyframe /></button>
        <span className="mo-time">{fmt(t)} / {fmt(comp.duration)}</span>
        <span style={{ flex: 1 }} />
        <button className="pt-tb" aria-label="−" onClick={() => setZoom((z) => Math.max(10, z / 1.4))}>−</button>
        <button className="pt-tb" aria-label="+" onClick={() => setZoom((z) => Math.min(400, z * 1.4))}>+</button>
        <button className="mo-add" aria-label={M.add} onClick={() => setSheet('add')}><IconPlus /></button>
      </div>
      <Timeline comp={comp} t={t} sel={sel} keySel={keySel} zoom={zoom} onTime={(v) => { setPlaying(false); setT(v); }} onSelect={(id) => { setSel(id); if (keySel?.layer !== id) setKeySel(null); }}
        onKey={(k) => { setKeySel(k); if (k) { setSel(k.layer); setTab('key'); } }} onLayer={setLayer} onEnd={endGesture} onMoveKey={moveKey} />
      {L ? <Inspector comp={comp} l={L} t={t} tab={tab === 'key' && keySel?.layer !== L.id ? 'layer' : tab} keySel={keySel} onTab={setTab} onLayer={(p, label, gk) => setLayer(L.id, p, label, gk)} onEnd={endGesture}
        onComp={(c, label) => { setComp(c, label); endGesture(); }} onAction={(a) => void action(a)} onKey={setKeySel} />
        : <div className="mo-insp empty">{M.noLayer}</div>}

      {sheet === 'add' && <Sheet title={M.add} onClose={() => setSheet(null)}>
        <div className="pt-list" style={{ padding: 0 }}>
          <button className="list-row" onClick={() => fileIn.current?.click()}><IconImage width={18} height={18} /> {M.media}</button>
          <button className="list-row" onClick={() => { const l = textLayer(compRef.current, 'UnWired', { anim: 'slideChars' }); l.in = t; addLayers([l]); }}><IconText width={18} height={18} /> {M.text}</button>
          {(['rect', 'ellipse', 'star', 'polygon', 'line'] as ShapeKind[]).map((k) => <button key={k} className="list-row" onClick={() => { const l = shapeLayer(compRef.current, k); l.in = t; addLayers([l]); }}><IconShape width={18} height={18} /> {M.shape}: {M.shapes[k]}</button>)}
          <button className="list-row" onClick={() => { const l = baseLayer('solid', M.solid, compRef.current, t); l.color = '#7c4dff'; addLayers([l]); }}><IconLayers width={18} height={18} /> {M.solid}</button>
          <button className="list-row" onClick={() => { const l = baseLayer('null', 'Null', compRef.current, 0); addLayers([l]); }}><IconLayers width={18} height={18} /> {M.nullL}</button>
          <button className="list-row" onClick={() => audioIn.current?.click()}><IconMusic width={18} height={18} /> {M.audio}</button>
          <button className="list-row" onClick={() => setSheet('music')}><IconMusic width={18} height={18} /> {M.music}</button>
        </div>
      </Sheet>}
      {sheet === 'comp' && <Sheet title={M.compSettings} onClose={() => setSheet(null)}>
        <div className="pt-blends">{([['9:16', 1080, 1920], ['4:5', 1080, 1350], ['1:1', 1080, 1080], ['16:9', 1920, 1080], ['4K', 3840, 2160]] as [string, number, number][]).map(([n, w, h]) => <button key={n} className="pt-chip" aria-pressed={comp.width === w && comp.height === h} onClick={() => { setComp({ ...comp, width: w, height: h }, 'comp.size'); endGesture(); }}>{n}</button>)}</div>
        <HSlider label={M.duration} value={comp.duration} min={0.5} max={180} step={0.1} onChange={(v) => setComp({ ...comp, duration: v }, 'comp.dur', 'comp.dur')} onEnd={endGesture} />
        <div className="pt-blends">{[24, 25, 30, 50, 60].map((f) => <button key={f} className="pt-chip" aria-pressed={comp.fps === f} onClick={() => { setComp({ ...comp, fps: f }, 'comp.fps'); endGesture(); }}>{f} fps</button>)}</div>
        <div className="pt-opt-row">{M.background}: <input type="color" value={comp.background} onChange={(e) => setComp({ ...comp, background: e.target.value }, 'comp.bg', 'comp.bg')} onBlur={endGesture} /></div>
      </Sheet>}
      {sheet === 'music' && <Sheet title={M.musicTitle} onClose={() => setSheet(null)}>
        <p className="muted" style={{ marginTop: 0 }}>{M.musicNote}</p>
        <div className="pt-blends">{MUSIC_STYLES.map((s) => <button key={s} className="pt-chip" aria-pressed={comp.music?.style === s} onClick={() => { setComp({ ...comp, music: { kind: 'beat', bpm: comp.music?.bpm ?? (s === 'chill' ? 80 : s === 'cinematic' ? 70 : s === 'trap' ? 140 : 120), style: s, volume: comp.music?.volume ?? 75 } }, 'music'); endGesture(); }}>{M.styles[s]}</button>)}</div>
        {comp.music && <>
          <HSlider label={M.bpm} value={comp.music.bpm} min={60} max={180} onChange={(v) => setComp({ ...comp, music: { ...comp.music!, bpm: v } }, 'music.bpm', 'music.bpm')} onEnd={endGesture} />
          <HSlider label={M.volume} value={comp.music.volume} min={0} max={100} onChange={(v) => setComp({ ...comp, music: { ...comp.music!, volume: v } }, 'music.vol', 'music.vol')} onEnd={endGesture} />
          <button className="pt-chip" onClick={() => { setComp({ ...comp, music: null }, 'music.off'); endGesture(); }}>{M.remove}</button>
        </>}
      </Sheet>}
      {sheet === 'export' && <ExportSheet comp={comp} exp={exp} onRun={runExport} onCancel={() => { cancelExp.current.cancel = true; }} onClose={() => { if (exp?.url) URL.revokeObjectURL(exp.url); setExp(null); setSheet(null); }} onDeliver={deliver} />}
      {busy && <div className="ai-busy" role="status"><div className="ai-spin" /><div>{busy}</div></div>}
      <input ref={fileIn} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { void importMedia(e.target.files); e.target.value = ''; }} />
      <input ref={audioIn} type="file" accept="audio/*" hidden onChange={(e) => { void importMedia(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

function ExportSheet({ comp, exp, onRun, onCancel, onClose, onDeliver }: { comp: MComp; exp: { done: number; total: number; phase: string; blob?: Blob; url?: string } | null; onRun: (h: number, fps: number, q: 'high' | 'normal') => void; onCancel: () => void; onClose: () => void; onDeliver: (b: Blob) => void }) {
  const M = useM();
  const portrait = comp.height >= comp.width, base = portrait ? comp.width : comp.height;
  const opts = [720, 1080, 1440, 2160].filter((r) => r <= Math.max(base, 1080) * 2);
  const [res, setRes] = useState(1080), [fps, setFps] = useState(comp.fps), [q, setQ] = useState<'high' | 'normal'>('high');
  const height = Math.round(comp.height * (res / base));
  return (
    <Sheet title={M.exportTitle} onClose={exp && !exp.blob ? onCancel : onClose}>
      {!exp && <>
        <h3 className="pt-sub">{M.resolution}</h3>
        <div className="pt-blends">{opts.map((r) => <button key={r} className="pt-chip" aria-pressed={res === r} onClick={() => setRes(r)}>{r}p</button>)}</div>
        <h3 className="pt-sub">{M.fps}</h3>
        <div className="pt-blends">{[24, 25, 30, 60].map((f) => <button key={f} className="pt-chip" aria-pressed={fps === f} onClick={() => setFps(f)}>{f}</button>)}</div>
        <h3 className="pt-sub">{M.quality}</h3>
        <div className="pt-blends"><button className="pt-chip" aria-pressed={q === 'high'} onClick={() => setQ('high')}>{M.high}</button><button className="pt-chip" aria-pressed={q === 'normal'} onClick={() => setQ('normal')}>{M.normal}</button></div>
        <p className="muted" style={{ fontSize: 12 }}>{M.exportNote} {Math.round((comp.width * height) / comp.height)} × {height}, {comp.duration.toFixed(1)} s</p>
        <button className="btn btn-primary btn-block" onClick={() => onRun(height, fps, q)}><IconDownload width={18} height={18} /> {M.export}</button>
      </>}
      {exp && !exp.blob && <>
        <p>{exp.phase === 'audio' ? M.encodingAudio : M.exporting} {Math.round((exp.done / Math.max(1, exp.total)) * 100)}%</p>
        <div className="ai-bar" style={{ height: 6 }}><i style={{ width: `${(exp.done / Math.max(1, exp.total)) * 100}%` }} /></div>
        <button className="pt-chip" style={{ marginTop: 12 }} onClick={onCancel}>{M.cancel}</button>
      </>}
      {exp?.blob && <>
        <video src={exp.url} controls playsInline style={{ width: '100%', maxHeight: 320, borderRadius: 10, background: '#000' }} />
        <p className="muted" style={{ fontSize: 12 }}>{(exp.blob.size / 1e6).toFixed(1)} MB · {exp.blob.type}</p>
        <button className="btn btn-primary btn-block" onClick={() => onDeliver(exp.blob!)}>{M.share} / {M.save}</button>
      </>}
    </Sheet>
  );
}
export type { Asset };
