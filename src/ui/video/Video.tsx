// Video editor workspace (Premiere-style): program monitor, transport, tools, multi-track timeline and inspector
// panels; export, sequence settings, markers, captions, voice-over and AI tools. Works upright and sideways.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../commands/store';
import * as storage from '../../io/storage';
import { logError } from '../../util/log';
import type { Asset, Project } from '../../doc/model';
import { renderFrame } from '../../motion/render';
import { evalProp, setPropAt } from '../../motion/anim';
import { renderMusic, wavOf, type MusicStyle } from '../../motion/music';
import { storeMedia } from '../../motion/build';
import { aiFaces } from '../../engine/aiClient';
import { geminiCaptions, geminiKey } from '../../engine/gemini';
import { useLang } from '../../i18n';
import { VMedia } from '../../video/media';
import { compile } from '../../video/compile';
import { addTrack, end, mediaClip, onTrack, placeClip, removeTrack, sanitizeSeq, seqDuration, solidClip, adjustClip, textClip, vid } from '../../video/edit';
import { exportSequence, exportSound, exportStill, hevcSupported, parseSrt, toSrt } from '../../video/export';
import { decodeAsset, denoise, duckCurve, encodeM4a, mixSequence, voiceEnvelope, forgetDecoded } from '../../video/audio';
import { LUTS, parseCube } from '../../video/grade';
import { removeSilences, splitScenes, stabilize, reframe } from '../../video/autocut';
import { makeMasks } from '../../video/cutout';
import { angleOf, buildMulticam, switchAngle, syncAngles } from '../../video/multicam';
import { stripOf } from '../../video/thumbs';
import { uid } from '../../doc/model';
import { forgetWave } from '../../video/thumbs';
import type { VClip, VSeq, VTrack } from '../../video/types';
import { VTimeline, fmtTC, type Tool } from './VTimeline';
import { AiPanel, AudioPanel, ColorPanel, EditPanel, FxPanel, MediaPanel, MotionPanel, TextPanel, TransPanel, type Ctx } from './VPanels';
import { AutoCutSheet } from './NewVideo';
import { Sheet } from '../paint/PaintWidgets';
import { Slider } from '../Slider';
import { useV } from './vstrings';
import { IconBack, IconUndo, IconRedo, IconPlay, IconPause, IconSettings, IconMagnet, IconDownload, IconScissors, IconSelect, IconMore } from '../icons';
import '../paint/paint.css';
import './video.css';

type Tab = 'edit' | 'media' | 'transform' | 'color' | 'audio' | 'text' | 'fx' | 'trans' | 'ai';
const TABS: Tab[] = ['edit', 'media', 'transform', 'color', 'audio', 'text', 'fx', 'trans', 'ai'];
interface Hist { past: VSeq[]; future: VSeq[]; key: string | null }
let captionConsent = false;

export function Video() {
  const S = useV(), lang = useLang((s) => (s.lang === 'en' ? 'en' : 'hu'));
  const { project, close, showToast } = useApp();
  const proj = useRef<Project | null>(project);
  const [seq, setSeqState] = useState<VSeq>(() => sanitizeSeq(project?.settings.video));
  const [assets, setAssets] = useState<Asset[]>(() => project?.assets ?? []);
  const hist = useRef<Hist>({ past: [], future: [], key: null });
  const [, force] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [magnet, setMagnet] = useState(true);
  const [zoom, setZoom] = useState(60);
  const [tab, setTab] = useState<Tab | null>(null);
  const [tlH, setTlH] = useState(140);
  const [viewH, setViewH] = useState<number | null>(() => { try { const v = Number(localStorage.getItem('unwired.video.viewH')); return v > 0 ? v : null; } catch { return null; } });
  const [sheet, setSheet] = useState<null | 'export' | 'seq' | 'markers' | 'auto' | { track: string } | 'consent' | 'multicam' | 'motion'>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [hideUi, setHideUi] = useState(false);
  const [sliding, setSliding] = useState(false);
  const [pick, setPick] = useState<((hex: string) => void) | null>(null);
  const [rec, setRec] = useState<{ r: MediaRecorder; at: number; parts: Blob[] } | null>(null);
  const [land, setLand] = useState(() => matchMedia('(orientation: landscape) and (max-height: 620px)').matches);
  const media = useMemo(() => new VMedia(project!.id, project!.assets), [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const seqRef = useRef(seq); seqRef.current = seq;
  const tRef = useRef(t); tRef.current = t;
  const assetsRef = useRef(assets); assetsRef.current = assets; media.assets = assets;
  const canvas = useRef<HTMLCanvasElement>(null), viewer = useRef<HTMLDivElement>(null);
  const [vbox, setVbox] = useState({ w: 1, h: 1, s: 1, ox: 0, oy: 0 });
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const compiled = useMemo(() => compile(seq), [seq]);
  const compRef = useRef(compiled); compRef.current = compiled;
  const dur = seqDuration(seq);
  const duck = useRef<((T: number) => number) | null>(null);
  const music = useRef<{ key: string; el: HTMLAudioElement } | null>(null);
  // read-only hook for automated tests
  useEffect(() => { (window as any).__uwVideo = () => ({ seq: seqRef.current, t: tRef.current, sel, select: (id: string) => { setSel(id); setT(seqRef.current.clips.find((c) => c.id === id)?.start ?? 0); } }); return () => { delete (window as any).__uwVideo; }; });
  useEffect(() => { const m = matchMedia('(orientation: landscape) and (max-height: 620px)'); const f = () => setLand(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);

  // ---- history & saving ----
  const save = useCallback(async () => {
    const p = proj.current; if (!p) return;
    const s = seqRef.current;
    const next: Project = { ...p, modified: Date.now(), assets: assetsRef.current, settings: { ...p.settings, video: s }, compositions: [{ ...p.compositions[0], width: s.width, height: s.height, fps: s.fps, duration: Math.round(seqDuration(s) * s.fps) }] };
    proj.current = next;
    try {
      await storage.saveProject(next);
      const k = 480 / Math.max(s.width, s.height), th = new OffscreenCanvas(Math.round(s.width * k), Math.round(s.height * k));
      renderFrame(th.getContext('2d')!, compRef.current.comp, Math.min(tRef.current, seqDuration(s) - 0.05), media, { scale: k });
      await storage.writeThumb(p.id, await th.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
    } catch (e) { logError('video-save', e); }
  }, [media]);
  const schedule = () => { clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => void save(), 1500); };
  const setSeq = (next: VSeq, _label: string, key?: string) => {
    const h = hist.current;
    if (!key || key !== h.key) { h.past.push(seqRef.current); if (h.past.length > 150) h.past.shift(); }
    h.future = []; h.key = key ?? null;
    seqRef.current = next; setSeqState(next); schedule();
  };
  const endGesture = () => { hist.current.key = null; force((n) => n + 1); };
  const undo = () => { const h = hist.current, p = h.past.pop(); if (!p) return; h.future.push(seqRef.current); h.key = null; seqRef.current = p; setSeqState(p); schedule(); force((n) => n + 1); };
  const redo = () => { const h = hist.current, f = h.future.pop(); if (!f) return; h.past.push(seqRef.current); h.key = null; seqRef.current = f; setSeqState(f); schedule(); force((n) => n + 1); };
  const clip = seq.clips.find((c) => c.id === sel) ?? null;
  const upd = (patch: Partial<VClip>, label: string, key?: string) => { if (!sel) return; setSeq({ ...seqRef.current, clips: seqRef.current.clips.map((c) => (c.id === sel ? { ...c, ...patch } : c)) }, label, key); };
  useEffect(() => () => { clearTimeout(saveTimer.current); void save(); media.dispose(); music.current?.el.pause(); forgetDecoded(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const leave = async () => { setPlaying(false); clearTimeout(saveTimer.current); await save(); await close(); };
  // LUTs used by the project
  useEffect(() => {
    const ids = new Set(seq.clips.map((c) => c.grade?.lut).filter((x): x is string => !!x && !LUTS.has(x)));
    for (const id of ids) { const a = assets.find((x) => x.id === id); if (a) void storage.readAsset(media.projectId, a.path).then(async (b) => { if (b) { try { LUTS.set(id, parseCube(await b.text())); draw(); } catch { /* bad file */ } } }); }
  }, [seq.clips]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- viewer ----
  useEffect(() => {
    const el = viewer.current; if (!el) return;
    const ro = new ResizeObserver(() => { const W = el.clientWidth, H = el.clientHeight, s = Math.max(0.01, Math.min((W - 8) / seq.width, (H - 8) / seq.height)); setVbox({ w: W, h: H, s, ox: (W - seq.width * s) / 2, oy: (H - seq.height * s) / 2 }); });
    ro.observe(el); return () => ro.disconnect();
  }, [seq.width, seq.height, land, tab, hideUi]);
  const draw = useCallback(() => {
    const c = canvas.current; if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), cw = Math.max(1, Math.round(seq.width * vbox.s * dpr)), ch = Math.max(1, Math.round(seq.height * vbox.s * dpr));
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    media.seq = seqRef.current;
    renderFrame(c.getContext('2d', { willReadFrequently: true })!, compRef.current.comp, tRef.current, media, { scale: cw / seq.width, motionBlur: !playing });
  }, [seq.width, seq.height, vbox, media, playing]);
  useEffect(() => { media.onReady = () => requestAnimationFrame(draw); draw(); }, [draw, media, t, seq]);
  useEffect(() => { if (!playing) { media.sync(seqRef.current, compRef.current.spans, t, false); requestAnimationFrame(draw); } }, [t, playing, seq]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- ducking (music under speech) ----
  useEffect(() => {
    if (!seq.duck?.on) { duck.current = null; return; }
    const tm = setTimeout(() => { void voiceEnvelope(seqRef.current, media.projectId, assetsRef.current).then((env) => { duck.current = duckCurve(env, seqRef.current.duck?.amount ?? 65); }).catch(() => {}); }, 600);
    return () => clearTimeout(tm);
  }, [seq.duck, seq.clips]); // eslint-disable-line react-hooks/exhaustive-deps
  // generated music for the preview
  useEffect(() => {
    const m = seq.music, key = m ? `${m.style}:${m.bpm}:${Math.ceil(dur)}` : '';
    if (!m) { music.current?.el.pause(); music.current = null; return; }
    if (music.current?.key === key) return;
    let gone = false;
    const tm = setTimeout(() => renderMusic(m.style as MusicStyle, m.bpm, Math.ceil(dur) + 1).then((buf) => { if (gone) return; music.current?.el.pause(); music.current = { key, el: new Audio(URL.createObjectURL(wavOf(buf))) }; }).catch((e) => logError('music', e)), 400);
    return () => { gone = true; clearTimeout(tm); };
  }, [seq.music?.style, seq.music?.bpm, Math.ceil(dur)]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- playback ----
  useEffect(() => {
    if (!playing) { media.pauseAll(); music.current?.el.pause(); return; }
    media.ensureAudio();
    let raf = 0; const t0 = performance.now(), start = tRef.current >= dur - 0.02 ? 0 : tRef.current;
    const tick = () => {
      let now = start + (performance.now() - t0) / 1000;
      const stop = seqRef.current.inOut && start < seqRef.current.inOut[1] ? seqRef.current.inOut[1] : seqDuration(seqRef.current);
      if (now >= stop) { now = stop; tRef.current = now; setT(now); setPlaying(false); return; }
      tRef.current = now; setT(now);
      media.sync(seqRef.current, compRef.current.spans, now, true, duck.current ?? undefined);
      const m = music.current, sm = seqRef.current.music;
      if (m && sm) { m.el.volume = Math.max(0, Math.min(1, (sm.volume / 100) * (duck.current ? duck.current(now) : 1) * ((seqRef.current.master ?? 100) / 100))); if (Math.abs(m.el.currentTime - now) > 0.25) m.el.currentTime = now; if (m.el.paused) void m.el.play().catch(() => {}); }
      draw();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const seek = (v: number) => { setPlaying(false); setT(Math.max(0, Math.min(dur, v))); };
  const frame = (n: number) => seek(Math.round((tRef.current + n / seq.fps) * seq.fps) / seq.fps);
  const edits = () => [...new Set([0, ...seq.clips.flatMap((c) => [c.start, end(c)]), ...seq.markers.map((m) => m.t)])].sort((a, b) => a - b);
  // keyboard (a hardware keyboard or the S-Pen keyboard)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea')) return;
      if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === 'ArrowLeft') frame(-1); else if (e.key === 'ArrowRight') frame(1);
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (e.key === 'b' || e.key === 'c') setTool('blade'); else if (e.key === 'v') setTool('select'); else if (e.key === 'm') addMarker();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { setSeq({ ...seqRef.current, clips: seqRef.current.clips.filter((c) => c.id !== sel) }, 'del'); setSel(null); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });

  // ---- adding media ----
  const storeFile = async (f: File) => {
    const a = await storeMedia(media.projectId, f);
    const list = [...assetsRef.current, a]; assetsRef.current = list; setAssets(list); media.assets = list; schedule();
    return a;
  };
  const freeTrack = (s: VSeq, kind: 'video' | 'audio', a: number, b: number, prefer?: string): { s: VSeq; id: string } => {
    const list = s.tracks.filter((t) => t.kind === kind && !t.locked);
    const order = kind === 'video' ? [...list].reverse() : list;
    if (prefer && order.some((t) => t.id === prefer)) return { s, id: prefer };
    for (const t of order) if (onTrack(s, t.id).every((c) => end(c) <= a + 1e-3 || c.start >= b - 1e-3)) return { s, id: t.id };
    const ns = addTrack(s, kind); return { s: ns, id: kind === 'video' ? ns.tracks[0].id : ns.tracks[ns.tracks.length - 1].id };
  };
  const insertAsset = (a: Asset, mode: 'insert' | 'overwrite') => {
    const s0 = seqRef.current, at = tRef.current;
    const base = mediaClip(a as any, 'V1', at);
    const kind = base.kind === 'audio' ? 'audio' : 'video';
    const bottom = s0.tracks.filter((t) => t.kind === 'video').pop()?.id ?? 'V1';
    const { s, id } = kind === 'audio' ? freeTrack(s0, 'audio', at, at + base.dur) : { s: s0, id: bottom };
    base.track = id; if (kind === 'audio') base.role = 'music';
    setSeq(placeClip(s, base, mode), 'add'); setSel(base.id); endGesture();
    if (!seqRef.current.clips.length) setT(0);
  };
  const addText = (kind: 'text' | 'title' | 'lower') => {
    const s0 = seqRef.current, at = tRef.current, W = s0.width, H = s0.height;
    const c = kind === 'title' ? textClip('', at, lang === 'en' ? 'Title' : 'Cím', 3, { font: 'Unbounded, Inter, sans-serif', weight: 900, anim: 'slideChars', animOut: true }, Math.round(Math.min(W, H) * 0.11))
      : kind === 'lower' ? textClip('', at, lang === 'en' ? 'Name Surname\nRole' : 'Név Vezetéknév\nTitulus', 4, { align: 'left', weight: 700, box: true, boxColor: 'rgba(11,11,15,.75)', anim: 'fadeChars', animOut: true }, Math.round(Math.min(W, H) * 0.045))
        : textClip('', at, lang === 'en' ? 'Your text' : 'Szöveged', 3, {}, Math.round(Math.min(W, H) * 0.07));
    if (kind === 'lower') { c.props.x = { v: -W * 0.22 }; c.props.y = { v: H * 0.3 }; }
    const { s, id } = freeTrack(s0, 'video', at, at + c.dur);
    const topFree = s.tracks.filter((t) => t.kind === 'video' && !t.locked && t.id !== s.tracks.filter((q) => q.kind === 'video').pop()?.id).find((t) => onTrack(s, t.id).every((x) => end(x) <= at || x.start >= at + c.dur));
    let ss = s, tid = topFree?.id ?? id;
    if (!topFree && tid === s.tracks.filter((q) => q.kind === 'video').pop()?.id) { ss = addTrack(s, 'video'); tid = ss.tracks[0].id; }
    c.track = tid; setSeq(placeClip(ss, c), 'text'); setSel(c.id); setTab('text'); endGesture();
  };
  const addSpecial = (kind: 'solid' | 'adjust') => {
    const s0 = seqRef.current, at = tRef.current, len = kind === 'adjust' ? Math.max(3, seqDuration(s0) - at) : 3;
    const { s, id } = freeTrack(s0, 'video', at, at + len);
    let ss = s, tid = id;
    if (kind === 'adjust' && tid === s.tracks.filter((q) => q.kind === 'video').pop()?.id) { ss = addTrack(s, 'video'); tid = ss.tracks[0].id; }
    const c = kind === 'solid' ? solidClip(tid, at, '#0b0b0f', len) : adjustClip(tid, at, len);
    setSeq(placeClip(ss, c), kind); setSel(c.id); setTab(kind === 'adjust' ? 'color' : 'edit'); endGesture();
  };
  const addMarker = () => { setSeq({ ...seqRef.current, markers: [...seqRef.current.markers, { t: tRef.current, name: `${seqRef.current.markers.length + 1}` }].sort((a, b) => a.t - b.t) }, 'marker'); endGesture(); };

  // ---- long tasks ----
  const run = (what: string, fn: () => Promise<void>) => { setBusy(what); setPlaying(false); fn().catch((e) => { logError('video-task', e); showToast(String((e as Error).message ?? e).slice(0, 120)); }).finally(() => setBusy(null)); };
  const ai = {
    scenes: () => sel && run(S.aiWorking, async () => { const r = await splitScenes(seqRef.current, sel, media.projectId, assetsRef.current); if (!r || r.clips.length === seqRef.current.clips.length) { showToast(S.aiNone); return; } showToast(S.aiScenesDone.replace('{n}', String(r.clips.length - seqRef.current.clips.length + 1))); setSeq(r, 'scenes'); endGesture(); }),
    silence: () => sel && run(S.aiWorking, async () => { const r = await removeSilences(seqRef.current, sel, media.projectId, assetsRef.current); if (!r) { showToast(S.aiNone); return; } setSeq(r, 'silence'); endGesture(); showToast(S.aiSilenceDone); }),
    stabilize: (st: number) => sel && run(S.aiWorking, async () => { const r = await stabilize(seqRef.current, sel, media.projectId, assetsRef.current, st, (p) => setBusy(`${S.aiWorking} ${Math.round(p * 100)}%`)); if (!r) { showToast(S.aiNone); return; } setSeq(r, 'stab'); endGesture(); showToast(S.aiStabDone); }),
    reframe: () => sel && run(S.aiWorking, async () => { const r = await reframe(seqRef.current, sel, media.projectId, assetsRef.current, aiFaces as any, (p) => setBusy(`${S.aiWorking} ${Math.round(p * 100)}%`)); if (!r) { showToast(S.aiNone); return; } setSeq(r, 'reframe'); endGesture(); showToast(S.reframeDone); }),
    denoise: () => { const c = seqRef.current.clips.find((x) => x.id === sel); if (!c?.asset) return; run(S.denoise + '…', async () => {
      const a = assetsRef.current.find((x) => x.id === c.asset); const buf = await decodeAsset(media.projectId, a ?? null); if (!buf) { showToast(S.aiNone); return; }
      await new Promise((r) => setTimeout(r, 30));
      const clean = denoise(buf, 70, (p) => setBusy(`${S.denoise} ${Math.round(p * 100)}%`));
      const blob = await encodeM4a(clean);
      const na = await storeFile(new File([blob], (a?.name ?? 'hang').replace(/\.[^.]+$/, '') + ' (zajszűrt).' + (blob.type === 'audio/wav' ? 'wav' : 'm4a'), { type: blob.type }));
      (na as any).duration = buf.duration;
      setSeq({ ...seqRef.current, clips: seqRef.current.clips.map((x) => (x.asset === c.asset && (x.kind === 'audio' || x.kind === 'video') ? { ...x, clean: na.id } : x)) }, 'clean'); endGesture(); forgetWave(media.projectId, na.id); showToast(S.denoiseDone);
    }); },
    captions: () => { if (!geminiKey()) { showToast(S.nokey); return; } if (captionConsent) makeCaptions(); else setSheet('consent'); },
    autoEdit: () => setSheet('auto'),
    cutout: () => { const c = seqRef.current.clips.find((x) => x.id === sel); if (!c?.asset || c.kind !== 'video') return; run(S.aiWorking, async () => {
      const a = assetsRef.current.find((x) => x.id === c.asset)!; const sp = c.speed || 1, from = c.reverse ? c.src : c.src, to = c.src + c.dur * Math.max(sp, 0.01) + 0.2;
      const blob = await makeMasks(media.projectId, a, Math.max(0, from - 0.2), to, 15, (p) => setBusy(`${S.cutout} ${Math.round(p * 100)}%`));
      if (!blob) { showToast(S.aiNone); return; }
      const id = uid('a'), na: Asset = { id, kind: 'mask', path: `assets/${id}.mask`, name: `${a.name} (maszk)`, mime: 'application/octet-stream', hash: '', size: blob.size };
      await storage.writeAsset(media.projectId, na.path, blob);
      const list = [...assetsRef.current, na]; assetsRef.current = list; setAssets(list); media.assets = list;
      setSeq({ ...seqRef.current, clips: seqRef.current.clips.map((x) => (x.id === c.id ? { ...x, cutout: { mask: id, bg: 'none' } } : x)) }, 'cutout'); endGesture(); showToast(S.cutDone);
    }); }
  };
  const makeCaptions = () => run(S.aiWorking, async () => {
    const s = seqRef.current, voiceOnly: VSeq = { ...s, music: null, clips: s.clips.filter((c) => (c.kind === 'audio' && (c.role ?? 'music') === 'voice') || (c.kind === 'video' && !c.muted)) };
    const buf = await mixSequence(voiceOnly, media.projectId, assetsRef.current, 0, seqDuration(s)); if (!buf) { showToast(S.capFail); return; }
    const blob = await encodeM4a(buf);
    const cues = await geminiCaptions(blob, lang);
    if (!cues.length) { showToast(S.capFail); return; }
    let ns = s.clips.some((c) => c.caption) ? { ...s, clips: s.clips.filter((c) => !c.caption) } : s;
    let tr = ns.tracks.find((t) => t.name === 'CC');
    if (!tr) { ns = addTrack(ns, 'video'); ns = { ...ns, tracks: ns.tracks.map((t, i) => (i === 0 ? { ...t, name: 'CC' } : t)) }; tr = ns.tracks[0]; }
    const size = Math.round(Math.min(s.width, s.height) * 0.055);
    const caps = cues.map((q) => { const c = textClip(tr!.id, q.start, q.text, Math.max(0.3, q.end - q.start), { weight: 700, box: true, boxColor: 'rgba(0,0,0,.55)' }, size); c.caption = true; c.props.y = { v: s.height * 0.36 }; return c; });
    setSeq({ ...ns, clips: [...ns.clips, ...caps] }, 'captions'); endGesture(); showToast(S.capDone.replace('{n}', String(caps.length)));
  });
  const srtIn = useRef<HTMLInputElement>(null);
  const importSrt = () => srtIn.current?.click();
  const exportSrt = () => deliver(new Blob([toSrt(seqRef.current)], { type: 'application/x-subrip' }), (proj.current?.name ?? 'video') + '.srt');
  // voice-over: records while the timeline plays
  const record = async () => {
    if (rec) { rec.r.stop(); return; }
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const r = new MediaRecorder(st, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : undefined);
      const at = tRef.current, parts: Blob[] = [];
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = async () => {
        st.getTracks().forEach((x) => x.stop()); setRec(null); setPlaying(false);
        const blob = new Blob(parts, { type: r.mimeType || 'audio/webm' });
        const a = await storeFile(new File([blob], `${S.record} ${new Date().toLocaleTimeString()}.webm`, { type: blob.type }));
        const b = await decodeAsset(media.projectId, a); (a as any).duration = b?.duration ?? 1;
        const c = mediaClip(a as any, 'A1', at); c.role = 'voice'; c.srcDur = b?.duration ?? 1; c.dur = c.srcDur;
        const { s, id } = freeTrack(seqRef.current, 'audio', at, at + c.dur); c.track = id;
        setSeq(placeClip(s, c), 'voiceover'); endGesture(); showToast(S.recDone);
      };
      r.start(250); setRec({ r, at, parts }); setPlaying(true);
    } catch (e) { showToast(String((e as Error).message)); }
  };
  const deliver = async (b: Blob, raw: string) => {
    // file names: letters, digits, spaces and . _ - only
    const m = raw.match(/^(.*?)(\.[a-z0-9]+)$/i), name = ((m ? m[1] : raw).replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/[\s.]+$/, '').replace(/\s+/g, ' ').trim() || 'video') + (m ? m[2] : '');
    const f = new File([b], name, { type: b.type });
    try { if ((navigator as any).canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: name }); return; } } catch (e) { if ((e as Error).name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  };

  // ---- viewer gestures: drag moves, pinch scales the selected clip; a tap hides / shows the controls ----
  const vg = useRef<{ x: number; y: number; moved: boolean; base: VSeq | null; p0?: { x: number; y: number; s: number }; d0?: number; key: string; ptrs: Map<number, { x: number; y: number }> }>({ x: 0, y: 0, moved: false, base: null, key: '', ptrs: new Map() });
  const vDown = (e: React.PointerEvent) => {
    const g = vg.current; g.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (g.ptrs.size === 1) { g.x = e.clientX; g.y = e.clientY; g.moved = false; g.base = seqRef.current; g.key = vid('v'); }
    const c = clip; if (c && c.kind !== 'audio') { const lt = tRef.current - c.start; g.p0 = { x: evalProp(c.props.x, lt, 0), y: evalProp(c.props.y, lt, 0), s: evalProp(c.props.scale, lt, 100) }; }
    if (g.ptrs.size === 2) { const [a, b] = [...g.ptrs.values()]; g.d0 = Math.hypot(a.x - b.x, a.y - b.y); g.moved = true; }
  };
  const vMove = (e: React.PointerEvent) => {
    const g = vg.current; if (!g.ptrs.has(e.pointerId)) return; g.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 8) g.moved = true;
    const c = clip; if (!g.moved || !c || c.kind === 'audio' || !g.p0 || pick) return;
    const lt = Math.max(0, tRef.current - c.start);
    if (g.ptrs.size >= 2 && g.d0) { const [a, b] = [...g.ptrs.values()]; const s = Math.max(5, Math.min(800, g.p0.s * Math.hypot(a.x - b.x, a.y - b.y) / g.d0)); upd({ props: { ...c.props, scale: setPropAt(c.props.scale, lt, s, 100) } }, 'scale', g.key); return; }
    const dx = (e.clientX - g.x) / vbox.s, dy = (e.clientY - g.y) / vbox.s;
    upd({ props: { ...c.props, x: setPropAt(c.props.x, lt, Math.round(g.p0.x + dx), 0), y: setPropAt(c.props.y, lt, Math.round(g.p0.y + dy), 0) } }, 'pos', g.key);
  };
  const vUp = (e: React.PointerEvent) => {
    const g = vg.current; g.ptrs.delete(e.pointerId);
    if (g.ptrs.size) return;
    if (!g.moved) {
      if (pick && canvas.current) { const b = canvas.current.getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * canvas.current.width, py = ((e.clientY - b.top) / b.height) * canvas.current.height; const d = canvas.current.getContext('2d')!.getImageData(Math.max(0, Math.floor(px)), Math.max(0, Math.floor(py)), 1, 1).data; pick('#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')); setPick(null); return; }
      setHideUi((h) => !h); return;
    }
    endGesture();
  };

  // ---- panels ----
  const ctx: Ctx = { S, lang, seq, clip, t, assets, projectId: media.projectId, upd, setSeq, end: endGesture, onSliding: setSliding, toast: showToast, run, storeFile, insertAsset, pickColor: (cb) => { setPick(() => cb); showToast(S.pick); }, ai, record: () => void record(), recording: !!rec, importSrt, exportSrt, openMulticam: () => setSheet('multicam'), openMotion: () => setSheet('motion') };
  const panel = tab && (
    tab === 'edit' ? <EditPanel x={ctx} /> : tab === 'media' ? <MediaPanel x={ctx} onAdd={addSpecial} /> : tab === 'transform' ? <MotionPanel x={ctx} /> : tab === 'color' ? <ColorPanel x={ctx} />
      : tab === 'audio' ? <AudioPanel x={ctx} /> : tab === 'text' ? <TextPanel x={ctx} add={addText} /> : tab === 'fx' ? <FxPanel x={ctx} /> : tab === 'trans' ? <TransPanel x={ctx} /> : <AiPanel x={ctx} />);
  const away = hideUi || sliding;
  const trackSheet = sheet && typeof sheet === 'object' ? seq.tracks.find((x) => x.id === sheet.track) ?? null : null;
  const setTrack = (tr: VTrack, p: Partial<VTrack>) => { setSeq({ ...seqRef.current, tracks: seqRef.current.tracks.map((x) => (x.id === tr.id ? { ...x, ...p } : x)) }, 'track'); endGesture(); };
  const tools: [Tool, string][] = [['select', S.tools.select], ['blade', S.tools.blade], ['ripple', S.tools.ripple], ['roll', S.tools.roll], ['slip', S.tools.slip], ['slide', S.tools.slide]];

  return (
    <div className={'vd' + (land ? ' land' : '') + (away ? ' away' : '') + (sliding ? ' sliding' : '') + (tab ? ' has-panel' : '')}>
      <header className="vd-top" data-ui>
        <button className="vd-ib" aria-label={S.back} onClick={() => void leave()}><IconBack /></button>
        <button className="vd-ib" aria-label={S.undo} disabled={!hist.current.past.length} onClick={undo}><IconUndo /></button>
        <button className="vd-ib" aria-label={S.redo} disabled={!hist.current.future.length} onClick={redo}><IconRedo /></button>
        <h1 className="vd-title">{project?.name}</h1>
        <button className="vd-ib" aria-label={S.seq} onClick={() => setSheet('seq')}><IconSettings /></button>
        <button className="vd-export" onClick={() => setSheet('export')}>{S.export}</button>
      </header>

      <div className={'vd-viewer' + (viewH && !land ? ' manual' : '')} ref={viewer} onPointerDown={vDown} onPointerMove={vMove} onPointerUp={vUp} onPointerCancel={vUp} style={{ touchAction: 'none', height: viewH && !land ? viewH : undefined }}>
        <canvas ref={canvas} style={{ position: 'absolute', left: vbox.ox, top: vbox.oy, width: seq.width * vbox.s, height: seq.height * vbox.s }} />
        <span className="vd-badge">{seq.width}×{seq.height} · {seq.fps} fps</span>
        {pick && <span className="vd-pickhint">{S.pick}</span>}
        {!seq.clips.length && <button className="vd-emptyadd" onClick={() => setTab('media')}>{S.importMedia}</button>}
      </div>

      {!land && <div className="vd-split" data-ui role="separator" aria-label={S.resize} onDoubleClick={() => { setViewH(null); try { localStorage.removeItem('unwired.video.viewH'); } catch { /* */ } }}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const y0 = e.clientY, h0 = viewer.current?.clientHeight ?? 200; (e.currentTarget as any)._d = { y0, h0 }; }}
        onPointerMove={(e) => { const d = (e.currentTarget as any)._d; if (!d) return; const h = Math.max(120, Math.min(window.innerHeight - 220, d.h0 + e.clientY - d.y0)); setViewH(h); }}
        onPointerUp={(e) => { (e.currentTarget as any)._d = null; try { if (viewH) localStorage.setItem('unwired.video.viewH', String(Math.round(viewH))); } catch { /* */ } }} />}
      <div className="vd-transport" data-ui>
        <span className="vd-tc"><b>{fmtTC(t, seq.fps)}</b> / {fmtTC(dur, seq.fps)}</span>
        <span style={{ flex: 1 }} />
        <button className="vd-ib" aria-label={S.toStart} onClick={() => { const e = edits().filter((x) => x < t - 0.01).pop(); seek(e ?? 0); }}>⇤</button>
        <button className="vd-ib" aria-label={S.prevFrame} onClick={() => frame(-1)}>‹</button>
        <button className="vd-ib play" aria-label={playing ? S.pause : S.play} onClick={() => setPlaying((p) => !p)}>{playing ? <IconPause /> : <IconPlay />}</button>
        <button className="vd-ib" aria-label={S.nextFrame} onClick={() => frame(1)}>›</button>
        <button className="vd-ib" aria-label={S.toEnd} onClick={() => { const e = edits().find((x) => x > t + 0.01); seek(e ?? dur); }}>⇥</button>
      </div>

      <div className="vd-tools" data-ui>
        {tools.map(([k, n]) => <button key={k} className="vd-tool" aria-pressed={tool === k} title={S.toolHelp[k]} onClick={() => setTool(k)}>{k === 'blade' ? <IconScissors width={15} height={15} /> : k === 'select' ? <IconSelect width={15} height={15} /> : null}{n}</button>)}
        <button className="vd-tool" aria-pressed={magnet} onClick={() => setMagnet((m) => !m)}><IconMagnet width={15} height={15} />{S.magnet}</button>
        <button className="vd-tool" onClick={addMarker}>◆ {S.marker}</button>
        <button className="vd-tool" onClick={() => setSheet('markers')}>{S.markers} ({seq.markers.length})</button>
        <button className="vd-tool" onClick={() => setZoom(Math.max(4, Math.min(600, ((viewer.current?.clientWidth ?? 360) - 80) / Math.max(1, dur))))}>{S.zoomFit}</button>
        <button className="vd-tool" onClick={() => { setSeq(addTrack(seqRef.current, 'video'), 'track'); endGesture(); }}>{S.addTrackV}</button>
        <button className="vd-tool" onClick={() => { setSeq(addTrack(seqRef.current, 'audio'), 'track'); endGesture(); }}>{S.addTrackA}</button>
      </div>

      {seq.multicam && <MultiBar seq={seq} t={t} assets={assets} projectId={media.projectId} onSwitch={(k) => { setSeq(switchAngle(seqRef.current, tRef.current, k, assetsRef.current), 'angle'); endGesture(); }} />}
      <div className="vd-timeline" data-ui style={{ height: viewH && !land ? undefined : Math.min(tlH, Math.round(window.innerHeight * (tab ? 0.3 : 0.42))) }}>
        <VTimeline seq={seq} t={t} sel={sel} tool={tool} magnet={magnet} zoom={zoom} projectId={media.projectId} assets={assets} S={S}
          onZoom={setZoom} onSeek={seek} onSelect={setSel} onChange={setSeq} onEnd={endGesture} onTrack={(tr) => setSheet({ track: tr.id })} onHeight={setTlH} />
      </div>

      <div className="vd-dock">
        {tab && <div className="vd-panel" data-ui>{panel}</div>}
        <nav className="vd-tabs" data-ui>
          {TABS.map((k) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(tab === k && !land ? null : k)}>{S.tabs[k]}</button>)}
        </nav>
      </div>

      {busy && <div className="ai-busy vd-busy" role="status"><span className="spinner" />{busy}</div>}

      {sheet === 'export' && <ExportSheet seq={seq} media={media} t={t} name={proj.current?.name ?? 'video'} duck={seq.duck?.on ? duck.current : null} onClose={() => setSheet(null)} deliver={deliver} onSeq={(s) => { setSeq(s, 'inout'); endGesture(); }} />}
      {sheet === 'seq' && <SeqSheet seq={seq} onClose={() => setSheet(null)} onChange={(s) => { setSeq(s, 'seq'); endGesture(); }} />}
      {sheet === 'markers' && <Sheet title={S.markers} onClose={() => setSheet(null)}>
        <button className="list-row" onClick={addMarker}>◆ {S.marker} @ {fmtTC(t, seq.fps)}</button>
        {seq.markers.map((m, i) => <div key={i} className="vp-row" style={{ marginTop: 6 }}>
          <button className="vp-chip" onClick={() => seek(m.t)}>{fmtTC(m.t, seq.fps)}</button>
          <input className="vp-input" style={{ flex: 1 }} aria-label={S.markerName} value={m.name} onChange={(e) => setSeq({ ...seq, markers: seq.markers.map((x, j) => (j === i ? { ...x, name: e.target.value.slice(0, 60) } : x)) }, 'marker', `mk.${i}`)} onBlur={endGesture} />
          <button className="vp-chip" aria-label={S.deleteMarker} onClick={() => { setSeq({ ...seq, markers: seq.markers.filter((_, j) => j !== i) }, 'marker'); endGesture(); }}>✕</button>
        </div>)}
      </Sheet>}
      {trackSheet && <Sheet title={trackSheet.name} onClose={() => setSheet(null)}>
        <div className="vp-chips">
          <button className="vp-chip" aria-pressed={!!trackSheet.locked} onClick={() => setTrack(trackSheet, { locked: !trackSheet.locked })}>{S.track.lock}</button>
          {trackSheet.kind === 'video' && <button className="vp-chip" aria-pressed={!!trackSheet.hidden} onClick={() => setTrack(trackSheet, { hidden: !trackSheet.hidden })}>{S.track.hide}</button>}
          {trackSheet.kind === 'audio' && <button className="vp-chip" aria-pressed={!!trackSheet.muted} onClick={() => setTrack(trackSheet, { muted: !trackSheet.muted })}>{S.track.mute}</button>}
          <button className="vp-chip" aria-pressed={!!trackSheet.solo} onClick={() => setTrack(trackSheet, { solo: !trackSheet.solo })}>{S.track.solo}</button>
          <button className="vp-chip" onClick={() => { setSeq(removeTrack(seqRef.current, trackSheet.id), 'track'); endGesture(); setSheet(null); }}>{S.track.remove}</button>
        </div>
        {trackSheet.kind === 'audio' && <Slider id="trk-vol" label={S.trackVol} value={trackSheet.volume ?? 100} min={0} max={200} defaultValue={100} onChange={(v) => setSeq({ ...seqRef.current, tracks: seqRef.current.tracks.map((x) => (x.id === trackSheet.id ? { ...x, volume: v } : x)) }, 'tvol', 'tvol')} onEnd={endGesture} />}
      </Sheet>}
      {sheet === 'consent' && <div className="fc-consent vd-consent" role="dialog" aria-label={S.consentTitle}>
        <b>{S.consentTitle}</b><p>{S.consent}</p>
        <div className="pt-opt-row"><span style={{ flex: 1 }} /><button className="pt-chip" onClick={() => setSheet(null)}>{S.cancel}</button><button className="pt-chip primary" onClick={() => { captionConsent = true; setSheet(null); makeCaptions(); }}>{S.send}</button></div>
      </div>}
      {sheet === 'multicam' && <MulticamSheet assets={assets} onClose={() => setSheet(null)} onMake={(ids) => run(S.aiWorking, async () => {
        const angles = await syncAngles(media.projectId, ids.map((i) => assetsRef.current.find((a) => a.id === i)!), (p) => setBusy(`${S.multicam} ${Math.round(p * 100)}%`));
        const s0 = seqRef.current, v = s0.tracks.filter((x) => x.kind === 'video').pop()!.id, a = s0.tracks.find((x) => x.kind === 'audio')!.id;
        setSeq(buildMulticam(s0, angles, assetsRef.current, v, a, tRef.current), 'multicam'); endGesture(); setSheet(null); showToast(S.mcDone + ': ' + angles.map((x) => `${x.name} ${x.offset >= 0 ? '+' : ''}${x.offset.toFixed(2)} s`).join(', '));
      })} />}
      {sheet === 'motion' && <MotionPickSheet onClose={() => setSheet(null)} onPick={async (pid, name) => {
        const r = await storage.openProject(pid); const m = r.project.settings.motion as any; const d = Number(m?.duration) || 5;
        const s0 = seqRef.current, at = tRef.current, { s, id } = freeTrack(s0, 'video', at, at + d);
        let ss = s, tid = id; if (tid === s.tracks.filter((q) => q.kind === 'video').pop()?.id && s.clips.some((c) => c.track === tid)) { ss = addTrack(s, 'video'); tid = ss.tracks[0].id; }
        const c: VClip = { id: vid('c'), kind: 'motion', track: tid, name, motion: pid, start: at, dur: d, src: 0, speed: 1, srcDur: d, props: {}, fit: 'contain', effects: [], trans: null };
        setSeq(placeClip(ss, c), 'motion'); setSel(c.id); endGesture(); setSheet(null);
      }} />}
      {sheet === 'auto' && <AutoCutSheet projectId={media.projectId} assets={assets} onStore={storeFile} onClose={() => setSheet(null)} onDone={(s) => { setSeq(s, 'auto'); endGesture(); setSel(null); setT(0); setSheet(null); }} />}
      <input ref={srtIn} type="file" accept=".srt,text/plain" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f || f.size > 5e6) return;
        const cues = parseSrt(await f.text()); if (!cues.length) { showToast(S.capFail); return; }
        let ns = seqRef.current; let tr = ns.tracks.find((x) => x.name === 'CC');
        if (!tr) { ns = addTrack(ns, 'video'); ns = { ...ns, tracks: ns.tracks.map((x, i) => (i === 0 ? { ...x, name: 'CC' } : x)) }; tr = ns.tracks[0]; }
        const size = Math.round(Math.min(ns.width, ns.height) * 0.055);
        const caps = cues.map(([a, b, txt]) => { const c = textClip(tr!.id, a, txt, b - a, { weight: 700, box: true, boxColor: 'rgba(0,0,0,.55)' }, size); c.caption = true; c.props.y = { v: ns.height * 0.36 }; return c; });
        setSeq({ ...ns, clips: [...ns.clips.filter((c) => !(c.caption && c.track === tr!.id)), ...caps] }, 'srt'); endGesture(); showToast(S.capDone.replace('{n}', String(caps.length)));
      }} />
      <button className="vd-showui" aria-label={S.hideUi} onClick={() => setHideUi(false)} hidden={!hideUi}><IconMore /></button>
    </div>
  );
}

// ---------------- export ----------------
function ExportSheet({ seq, media, t, name, duck, onClose, deliver, onSeq }: { seq: VSeq; media: VMedia; t: number; name: string; duck: ((T: number) => number) | null; onClose: () => void; deliver: (b: Blob, n: string) => void; onSeq: (s: VSeq) => void }) {
  const S = useV();
  const short = Math.min(seq.width, seq.height);
  const opts = [480, 720, 1080, 1440, 2160].filter((h) => h <= Math.max(short, 1080));
  const [res, setRes] = useState(Math.min(1080, short));
  const [fps, setFps] = useState(seq.fps);
  const [q, setQ] = useState<'high' | 'normal' | 'small'>('normal');
  const [codec, setCodec] = useState<'avc' | 'hevc'>('avc');
  const [hevc, setHevc] = useState(false);
  const [range, setRange] = useState<'all' | 'io'>(seq.inOut ? 'io' : 'all');
  const [prog, setProg] = useState<{ d: number; n: number; ph: string } | null>(null);
  const [out, setOut] = useState<Blob | null>(null);
  const cancel = useRef({ cancel: false });
  useEffect(() => { void hevcSupported().then(setHevc); }, []);
  const k = res / short, W = Math.round(seq.width * k), H = Math.round(seq.height * k);
  const len = range === 'io' && seq.inOut ? seq.inOut[1] - seq.inOut[0] : seqDuration(seq);
  const est = (W * H * fps * (q === 'high' ? 0.2 : q === 'normal' ? 0.11 : 0.06) * (codec === 'hevc' ? 0.6 : 1) * len) / 8 + len * 24000;
  const go = async () => {
    cancel.current = { cancel: false }; setOut(null); setProg({ d: 0, n: 1, ph: 'audio' });
    try { const b = await exportSequence(seq, media, { height: H, fps, quality: q, codec, range: range === 'io' ? seq.inOut : null, duck: duck ?? undefined, signal: cancel.current, onProgress: (d, n, ph) => setProg({ d, n, ph }) }); setOut(b); }
    catch (e) { if ((e as Error).message !== 'cancelled') { logError('video-export', e); alert(String((e as Error).message)); } }
    finally { setProg(null); }
  };
  return (
    <Sheet title={S.exportTitle} onClose={() => { cancel.current.cancel = true; onClose(); }}>
      <h3 className="vp-h">{S.resolution}</h3>
      <div className="vp-chips">{opts.map((h) => <button key={h} className="vp-chip" aria-pressed={res === h} onClick={() => setRes(h)}>{h === 2160 ? '4K' : h === 1440 ? '2K' : `${h}p`}</button>)}</div>
      <h3 className="vp-h">{S.fps}</h3>
      <div className="vp-chips">{[24, 25, 30, 50, 60].map((f) => <button key={f} className="vp-chip" aria-pressed={fps === f} onClick={() => setFps(f)}>{f}</button>)}</div>
      <h3 className="vp-h">{S.quality}</h3>
      <div className="vp-chips">{(['high', 'normal', 'small'] as const).map((x) => <button key={x} className="vp-chip" aria-pressed={q === x} onClick={() => setQ(x)}>{x === 'high' ? S.qh : x === 'normal' ? S.qn : S.qs}</button>)}</div>
      <h3 className="vp-h">{S.codec}</h3>
      <div className="vp-chips"><button className="vp-chip" aria-pressed={codec === 'avc'} onClick={() => setCodec('avc')}>{S.h264}</button>{hevc && <button className="vp-chip" aria-pressed={codec === 'hevc'} onClick={() => setCodec('hevc')}>{S.hevc}</button>}</div>
      <h3 className="vp-h">{S.range}</h3>
      <div className="vp-chips">
        <button className="vp-chip" aria-pressed={range === 'all'} onClick={() => setRange('all')}>{S.rangeAll}</button>
        <button className="vp-chip" aria-pressed={range === 'io'} disabled={!seq.inOut} onClick={() => setRange('io')}>{S.rangeIO}{seq.inOut ? ` ${fmtTC(seq.inOut[0], seq.fps).slice(3)}–${fmtTC(seq.inOut[1], seq.fps).slice(3)}` : ''}</button>
        <button className="vp-chip" onClick={() => { const io: [number, number] = [t, Math.max(t + 0.5, seq.inOut?.[1] ?? seqDuration(seq))]; onSeq({ ...seq, inOut: io }); setRange('io'); }}>{S.setIn}</button>
        <button className="vp-chip" onClick={() => { const io: [number, number] = [Math.min(seq.inOut?.[0] ?? 0, t - 0.5), t]; onSeq({ ...seq, inOut: [Math.max(0, io[0]), io[1]] }); setRange('io'); }}>{S.setOut}</button>
        {seq.inOut && <button className="vp-chip" onClick={() => { onSeq({ ...seq, inOut: null }); setRange('all'); }}>{S.clearIO}</button>}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '8px 2px' }}>{W}×{H} · {S.estSize.replace('{s}', est > 1e9 ? (est / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(est / 1e6)) + ' MB')} · {S.exportNote}</p>
      {!prog && !out && <button className="btn btn-primary btn-block" onClick={() => void go()}><IconDownload width={18} height={18} /> {S.export} MP4</button>}
      {prog && <div className="vd-prog"><div style={{ width: `${(prog.d / Math.max(1, prog.n)) * 100}%` }} /><span>{prog.ph === 'audio' ? S.mixing : `${S.exporting} ${Math.round((prog.d / Math.max(1, prog.n)) * 100)}%`}</span><button className="pt-chip" onClick={() => { cancel.current.cancel = true; }}>{S.cancel}</button></div>}
      {out && <button className="btn btn-primary btn-block" onClick={() => deliver(out, `${name}.${out.type.includes('webm') ? 'webm' : 'mp4'}`)}>{S.share} / {S.save} ({(out.size / 1e6).toFixed(1)} MB)</button>}
      <div className="vp-chips" style={{ marginTop: 10 }}>
        <button className="vp-chip" onClick={async () => deliver(await exportStill(seq, media, t, H), `${name}-${fmtTC(t, seq.fps).replace(/:/g, '-')}.png`)}>{S.still}</button>
        <button className="vp-chip" onClick={async () => { const b = await exportSound(seq, media, duck ?? undefined); if (b) deliver(b, `${name}.${b.type === 'audio/wav' ? 'wav' : 'm4a'}`); }}>{S.soundOnly}</button>
        {seq.clips.some((c) => c.caption) && <button className="vp-chip" onClick={() => deliver(new Blob([toSrt(seq)], { type: 'application/x-subrip' }), `${name}.srt`)}>{S.exportSrt}</button>}
      </div>
    </Sheet>
  );
}

// ---------------- sequence settings ----------------
const ASPECT_LIST: [string, number, number][] = [['16:9', 1920, 1080], ['9:16', 1080, 1920], ['1:1', 1080, 1080], ['4:5', 1080, 1350], ['4:3', 1440, 1080], ['21:9', 2560, 1080], ['4K 16:9', 3840, 2160]];
function SeqSheet({ seq, onClose, onChange }: { seq: VSeq; onClose: () => void; onChange: (s: VSeq) => void }) {
  const S = useV();
  return (
    <Sheet title={S.seq} onClose={onClose}>
      <h3 className="vp-h">{S.aspect}</h3>
      <div className="vp-chips">{ASPECT_LIST.map(([n, w, h]) => <button key={n} className="vp-chip" aria-pressed={seq.width === w && seq.height === h} onClick={() => onChange({ ...seq, width: w, height: h })}>{n}</button>)}</div>
      <p className="muted" style={{ fontSize: 12 }}>{S.seqNote}</p>
      <h3 className="vp-h">{S.fps}</h3>
      <div className="vp-chips">{[24, 25, 30, 50, 60].map((f) => <button key={f} className="vp-chip" aria-pressed={seq.fps === f} onClick={() => onChange({ ...seq, fps: f })}>{f}</button>)}</div>
      <h3 className="vp-h">{S.bg}</h3>
      <input type="color" className="vp-color" value={seq.background} onChange={(e) => onChange({ ...seq, background: e.target.value })} />
    </Sheet>
  );
}

// ---------------- multicam ----------------
function MultiBar({ seq, t, assets, projectId, onSwitch }: { seq: VSeq; t: number; assets: Asset[]; projectId: string; onSwitch: (k: number) => void }) {
  const mc = seq.multicam!, cur = angleOf(seq, seq.clips.find((c) => c.track === mc.track && c.start <= t + 1e-3 && end(c) > t + 1e-3));
  const [, again] = useState(0);
  return (
    <div className="vd-multi" data-ui>
      {mc.angles.map((a, k) => {
        const as = assets.find((x) => x.id === a.asset), st = as ? stripOf(projectId, as, () => again((n) => n + 1)) : null;
        const m = t - (mc.origin ?? 0) + a.offset, i = st ? Math.max(0, Math.min(st.n - 1, Math.floor((m / st.dur) * st.n))) : 0;
        return <button key={k} className="vd-angle" aria-pressed={cur === k} onClick={() => onSwitch(k)}>
          {st && <canvas width={st.w} height={st.h} ref={(el) => { const g = el?.getContext('2d'); if (g) g.drawImage(st.bmp, i * st.w, 0, st.w, st.h, 0, 0, st.w, st.h); }} />}
          <span>{k + 1} · {a.name}</span></button>;
      })}
    </div>
  );
}
function MulticamSheet({ assets, onClose, onMake }: { assets: Asset[]; onClose: () => void; onMake: (ids: string[]) => void }) {
  const S = useV(); const vids = assets.filter((a) => a.kind === 'video'); const [ids, setIds] = useState<string[]>(vids.slice(0, 4).map((a) => a.id));
  return (
    <Sheet title={S.multicam} onClose={onClose}>
      <p className="muted" style={{ fontSize: 13, margin: '0 2px 8px' }}>{S.multicamNote}</p>
      <div className="vp-chips">{vids.map((a) => <button key={a.id} className="vp-chip" aria-pressed={ids.includes(a.id)} onClick={() => setIds((l) => (l.includes(a.id) ? l.filter((x) => x !== a.id) : l.length < 4 ? [...l, a.id] : l))}>▶ {a.name.slice(0, 26)}</button>)}</div>
      <button className="btn btn-ai btn-block" style={{ marginTop: 10 }} disabled={ids.length < 2} onClick={() => onMake(ids)}>{S.sync}</button>
    </Sheet>
  );
}
function MotionPickSheet({ onClose, onPick }: { onClose: () => void; onPick: (id: string, name: string) => void }) {
  const S = useV(); const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => { void storage.listProjects().then((l) => setList(l.filter((p) => p.workspace === 'animate'))); }, []);
  return (
    <Sheet title={S.motionClip} onClose={onClose}>
      {list && !list.length && <p className="vp-empty">{S.noMotion}</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{list?.map((p) => <button key={p.id} className="list-row" onClick={() => onPick(p.id, p.name)}>▶ {p.name}</button>)}</div>
    </Sheet>
  );
}
