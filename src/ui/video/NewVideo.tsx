// New video (Library → "Videó szerkesztése"): an empty project, one that starts with footage, or an automatic edit in
// one of the styles. The automatic-edit sheet is also opened from inside the editor.
import { useRef, useState } from 'react';
import { useApp } from '../../commands/store';
import * as storage from '../../io/storage';
import { logError } from '../../util/log';
import { SCHEMA_VERSION, uid, type Asset, type Project } from '../../doc/model';
import { storeMedia } from '../../motion/build';
import { newSeq, mediaClip, placeClip, end } from '../../video/edit';
import { autoEdit, CUT_STYLES, ASPECTS, type CutStyle } from '../../video/autocut';
import type { VSeq } from '../../video/types';
import { useLang } from '../../i18n';
import { Sheet } from '../paint/PaintWidgets';
import { useV } from './vstrings';
import '../paint/paint.css';
import './video.css';

export function newVideoProject(name: string, seq: VSeq): Project {
  const now = Date.now();
  return { schemaVersion: SCHEMA_VERSION, id: uid('p'), name, created: now, modified: now, workspace: 'edit',
    compositions: [{ id: uid('c'), width: seq.width, height: seq.height, fps: seq.fps, duration: 0, colorSpace: 'srgb', layers: [] }],
    assets: [], settings: { video: seq } };
}

export function AutoCutSheet({ projectId, assets, onStore, onClose, onDone }: { projectId: string; assets: Asset[]; onStore: (f: File) => Promise<Asset>; onClose: () => void; onDone: (s: VSeq, used: Asset[]) => void }) {
  const S = useV(), lang = useLang((s) => (s.lang === 'en' ? 'en' : 'hu'));
  const [picked, setPicked] = useState<string[]>(() => assets.filter((a) => a.kind === 'video' || a.kind === 'photo').map((a) => a.id));
  const [list, setList] = useState<Asset[]>(assets);
  const [style, setStyle] = useState<CutStyle>(CUT_STYLES[0]);
  const [len, setLen] = useState<number | 'full'>(30);
  const [aspect, setAspect] = useState('9:16');
  const [music, setMusic] = useState<Asset | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const files = useRef<HTMLInputElement>(null), mfile = useRef<HTMLInputElement>(null);
  const chosen = list.filter((a) => picked.includes(a.id));
  const nv = chosen.filter((a) => a.kind === 'video').length, np = chosen.filter((a) => a.kind === 'photo').length;
  const make = async () => {
    setBusy(S.analyzing);
    try {
      const s = await autoEdit({ style, assets: chosen, length: len, aspect, music, title, lang, projectId, onProgress: (p, w) => setBusy(`${w === 'analyze' ? S.analyzing : w === 'beats' ? S.beats : S.building} ${Math.round(p * 100)}%`) });
      onDone(s, list);
    } catch (e) { logError('autocut', e); alert(String((e as Error).message)); } finally { setBusy(null); }
  };
  return (
    <Sheet title={S.auto} onClose={onClose} className="vd-auto">
      <p className="muted" style={{ fontSize: 13, margin: '0 2px 8px' }}>{S.autoDesc}</p>
      <button className="list-row" onClick={() => files.current?.click()}>+ {S.pickMedia}</button>
      {list.filter((a) => a.kind === 'video' || a.kind === 'photo').length > 0 && <div className="vp-chips" style={{ marginTop: 6 }}>
        {list.filter((a) => a.kind === 'video' || a.kind === 'photo').map((a) => <button key={a.id} className="vp-chip" aria-pressed={picked.includes(a.id)} onClick={() => setPicked((p) => (p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]))}>{a.kind === 'video' ? '▶ ' : '▣ '}{a.name.slice(0, 22)}</button>)}
      </div>}
      <p className="vp-h" style={{ marginTop: 6 }}>{S.picked.replace('{v}', String(nv)).replace('{p}', String(np))}</p>
      <h3 className="vp-h">{S.style}</h3>
      <div className="vd-styles">{CUT_STYLES.map((s) => (
        <button key={s.id} className="vd-style" aria-pressed={style.id === s.id} onClick={() => setStyle(s)}>
          <b>{s[lang]}</b><span className="tag">{lang === 'en' ? s.tagEn : s.tagHu}</span><span className="d">{lang === 'en' ? s.dEn : s.dHu}</span>
        </button>))}
      </div>
      <h3 className="vp-h">{S.length}</h3>
      <div className="vp-chips">{([15, 30, 60, 'full'] as const).map((l) => <button key={l} className="vp-chip" aria-pressed={len === l} onClick={() => setLen(l)}>{l === 'full' ? S.full : `${l} mp`}</button>)}</div>
      <h3 className="vp-h">{S.aspect}</h3>
      <div className="vp-chips">{Object.keys(ASPECTS).map((a) => <button key={a} className="vp-chip" aria-pressed={aspect === a} onClick={() => setAspect(a)}>{a}</button>)}</div>
      <h3 className="vp-h">{S.musicSrc}</h3>
      <div className="vp-chips"><button className="vp-chip" aria-pressed={!music} onClick={() => setMusic(null)}>{S.musicGen}</button><button className="vp-chip" aria-pressed={!!music} onClick={() => mfile.current?.click()}>{music ? '♪ ' + music.name.slice(0, 24) : S.musicFile}</button></div>
      <h3 className="vp-h">{S.title}</h3>
      <input className="vp-input" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
      <p className="muted" style={{ fontSize: 12, margin: '10px 2px' }}>{S.makeNote}</p>
      <button className="btn btn-ai btn-block" disabled={!chosen.length || !!busy} onClick={() => void make()}>{busy ?? S.make}</button>
      <input ref={files} type="file" accept="video/*,image/*" multiple hidden onChange={async (e) => {
        const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (!fs.length) return;
        setBusy(S.loading); try { const out: Asset[] = []; for (const f of fs) out.push(await onStore(f)); setList((l) => [...l, ...out]); setPicked((p) => [...p, ...out.map((a) => a.id)]); } finally { setBusy(null); }
      }} />
      <input ref={mfile} type="file" accept="audio/*" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        setBusy(S.loading); try { const a = await onStore(f); setList((l) => [...l, a]); setMusic(a); } finally { setBusy(null); }
      }} />
    </Sheet>
  );
}

export function NewVideoSheet({ onClose }: { onClose: () => void }) {
  const S = useV();
  const { open, showToast } = useApp();
  const [aspect, setAspect] = useState('16:9');
  const [auto, setAuto] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const name = () => `${S.newVideo} ${new Date().toLocaleDateString()}`;
  const create = async (seq: VSeq) => { const p = newVideoProject(name(), seq); await storage.saveProject(p); return p; };
  const empty = async () => { setBusy(true); try { const [w, h] = ASPECTS[aspect]; const p = await create(newSeq(w, h)); await open(p.id); onClose(); } catch (e) { logError('newvideo', e); showToast(String(e)); } finally { setBusy(false); } };
  const fromFiles = async (fs: File[]) => {
    setBusy(true);
    try {
      const [w, h] = ASPECTS[aspect];
      const p = await create(newSeq(w, h)); let s = p.settings.video as VSeq; const assets: Asset[] = [];
      for (const f of fs) {
        const a = await storeMedia(p.id, f); assets.push(a);
        const c = mediaClip(a as any, a.kind === 'audio' ? 'A1' : 'V1', 0);
        c.start = Math.max(0, ...s.clips.filter((x) => x.track === c.track).map(end)); if (c.kind === 'audio') c.role = 'music';
        s = placeClip(s, c);
      }
      // a project that starts with portrait footage becomes portrait
      const first = assets.find((a) => a.kind === 'video' || a.kind === 'photo');
      if (first?.width && first.height && aspect === '16:9' && first.height > first.width) { s = { ...s, width: 1080, height: 1920 }; }
      await storage.saveProject({ ...p, assets, settings: { video: s }, compositions: [{ ...p.compositions[0], width: s.width, height: s.height }] });
      await open(p.id); onClose();
    } catch (e) { logError('newvideo', e); showToast(String(e)); } finally { setBusy(false); }
  };
  const startAuto = async () => { setBusy(true); try { const [w, h] = ASPECTS['9:16']; setAuto(await create(newSeq(w, h))); } finally { setBusy(false); } };
  if (auto) {
    let stored: Asset[] = [];
    return <AutoCutSheet projectId={auto.id} assets={[]} onStore={async (f) => { const a = await storeMedia(auto.id, f); stored = [...stored, a]; return a; }}
      onClose={() => { void storage.deleteProject(auto.id); setAuto(null); }}
      onDone={async (s, used) => { await storage.saveProject({ ...auto, modified: Date.now(), assets: used, settings: { video: s }, compositions: [{ ...auto.compositions[0], width: s.width, height: s.height }] }); await open(auto.id); onClose(); void stored; }} />;
  }
  return (
    <Sheet title={S.newVideo} onClose={onClose}>
      <h3 className="vp-h">{S.aspect}</h3>
      <div className="vp-chips">{Object.keys(ASPECTS).map((a) => <button key={a} className="vp-chip" aria-pressed={aspect === a} onClick={() => setAspect(a)}>{a}</button>)}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
        <button className="list-row" disabled={busy} onClick={() => files.current?.click()}>▶ {S.fromMedia}</button>
        <button className="list-row" disabled={busy} onClick={() => void empty()}>□ {S.emptyProject}</button>
        <button className="list-row ai" disabled={busy} onClick={() => void startAuto()}>✦ {S.auto}<span className="muted" style={{ fontSize: 12, marginLeft: 'auto' }}>{CUT_STYLES.length} {S.style.toLowerCase()}</span></button>
      </div>
      <input ref={files} type="file" accept="video/*,image/*,audio/*" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) void fromFiles(fs); }} />
    </Sheet>
  );
}
