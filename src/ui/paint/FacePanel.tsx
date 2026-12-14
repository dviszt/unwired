// Face studio (FaceApp-style) inside the image editor: finds faces, then retouch, makeup, reshape, eyes & teeth,
// hair colour, light, glasses on the phone, plus generative looks (age, gender, smile, hairstyles, beard …) through
// the user's own Gemini key. Results go onto their own layers, so they can be hidden, masked or removed.
import { useEffect, useRef, useState } from 'react';
import { PaintDoc, ctxOf, newCanvas, type Rect } from '../../paint/doc';
import { renderFace, faceCrop, FACE_DEFAULTS, PERFECT, type FaceParams, type LightKind, type GlassesKind } from '../../paint/face';
import { aiFaces, aiSelectPixels, type Face } from '../../engine/aiClient';
import { AI_LOOKS, geminiEdit, geminiKey, promptOf, setGeminiKey, testKey, type AiLook } from '../../engine/gemini';
import { useLang } from '../../i18n';
import { Slider } from '../Slider';
import { logError } from '../../util/log';

type Tab = 'retouch' | 'makeup' | 'shape' | 'eyes' | 'hair' | 'light' | 'extras' | 'ai';
const T = {
  hu: { title: 'Arc', finding: 'Arcok keresése…', none: 'Nem találtam arcot a képen.', face: 'Arc', apply: 'Alkalmaz', cancel: 'Mégse', before: 'Eredeti', perfect: '✨ Tökéletesítés', reset: 'Alaphelyzet', working: 'Feldolgozás…',
    tabs: { retouch: 'Retus', makeup: 'Smink', shape: 'Formálás', eyes: 'Szem, fog', hair: 'Haj', light: 'Fény', extras: 'Kiegészítő', ai: 'AI átalakítás' },
    smooth: 'Bőrsimítás', blemish: 'Pattanás, folt', underEye: 'Szem alatti karikák', contour: 'Kontúr és highlight', teeth: 'Fogfehérítés', eyeBright: 'Szemfényesítés', eyeColor: 'Szemszín', eyeAmt: 'Szemszín erőssége', off: 'Ki',
    lips: 'Rúzs', gloss: 'Szájfény', blush: 'Pirosító', shadow: 'Szemhéjfesték', liner: 'Szemhéjtus', brows: 'Szemöldök',
    slim: 'Arc vékonyítása', chin: 'Áll', nose: 'Orr', eyes: 'Szemek mérete', lipsSize: 'Ajkak', smile: 'Szájszél emelése', forehead: 'Homlok',
    hair: 'Hajszín', hairAmt: 'Hajszín erőssége', hairNote: 'A haj felismerése a telefonon fut.', light: 'Portréfény', lightAmt: 'Erősség', bgBlur: 'Háttér elmosása (portré mód)', bgBlurDone: 'Háttér elmosva (új réteg)',
    lights: { none: 'Nincs', studio: 'Stúdió', window: 'Ablakfény', dramatic: 'Drámai', golden: 'Aranyóra', cool: 'Hideg' } as Record<LightKind, string>,
    glasses: 'Szemüveg', glassesKinds: { none: 'Nincs', round: 'Kerek', aviator: 'Pilóta', wayfarer: 'Wayfarer', cateye: 'Macskaszem' } as Record<GlassesKind, string>, tint: 'Napszemüveg sötétség', frame: 'Keret színe',
    groups: { age: 'Kor', gender: 'Nem', smile: 'Kifejezés', hair: 'Frizura', beard: 'Arcszőrzet', style: 'Stílus', bg: 'Háttér' } as Record<string, string>,
    custom: 'Saját kérés (pl. „adj neki vörös göndör hajat”)', run: 'Mehet', keyTitle: 'Gemini API-kulcs', keyHelp: 'A kulcsot az aistudio.google.com/apikey oldalon hozhatod létre. A Google AI Pro előfizetés önmagában nem ad API-hozzáférést: a kulcsos projekthez számlázást kell bekapcsolni, és a Pro-hoz járó havi Google Cloud kredit fedezheti a költséget. A kulcs csak ezen a telefonon tárolódik.', save: 'Mentés', test: 'Ellenőrzés', keyOk: 'A kulcs működik: {m}',
    consentTitle: 'A kép a Google-hoz kerül', consent: 'Ez az átalakítás a Google Gemini szolgáltatásával készül: az arc környéke feltöltődik a Google-hoz, a saját kulcsoddal. Csak olyan fotót küldj, amin a szereplők ebbe beleegyeztek.', send: 'Küldés', remember: 'Ebben a munkamenetben ne kérdezze újra',
    errs: { nokey: 'Előbb add meg a Gemini API-kulcsot.', badkey: 'A Gemini API-kulcs érvénytelen.', quota: 'Elfogyott a keret, vagy nincs bekapcsolva a számlázás a kulcs projektjében.', nomodel: 'Ezzel a kulccsal nem érhető el képszerkesztő Gemini-modell.' } as Record<string, string>,
    aiDone: 'Kész: új réteg', aiWorking: 'Gemini dolgozik…' },
  en: { title: 'Face', finding: 'Looking for faces…', none: 'No face found in this picture.', face: 'Face', apply: 'Apply', cancel: 'Cancel', before: 'Before', perfect: '✨ Perfect', reset: 'Reset', working: 'Working…',
    tabs: { retouch: 'Retouch', makeup: 'Makeup', shape: 'Reshape', eyes: 'Eyes, teeth', hair: 'Hair', light: 'Light', extras: 'Extras', ai: 'AI looks' },
    smooth: 'Smooth skin', blemish: 'Blemishes', underEye: 'Under-eye circles', contour: 'Contour & highlight', teeth: 'Whiten teeth', eyeBright: 'Brighten eyes', eyeColor: 'Eye colour', eyeAmt: 'Eye colour amount', off: 'Off',
    lips: 'Lipstick', gloss: 'Lip gloss', blush: 'Blush', shadow: 'Eyeshadow', liner: 'Eyeliner', brows: 'Brows',
    slim: 'Slim face', chin: 'Chin', nose: 'Nose', eyes: 'Eye size', lipsSize: 'Lips', smile: 'Lift mouth corners', forehead: 'Forehead',
    hair: 'Hair colour', hairAmt: 'Hair colour amount', hairNote: 'Hair is found on the phone.', light: 'Portrait light', lightAmt: 'Amount', bgBlur: 'Blur background (portrait mode)', bgBlurDone: 'Background blurred (new layer)',
    lights: { none: 'None', studio: 'Studio', window: 'Window', dramatic: 'Dramatic', golden: 'Golden hour', cool: 'Cool' },
    glasses: 'Glasses', glassesKinds: { none: 'None', round: 'Round', aviator: 'Aviator', wayfarer: 'Wayfarer', cateye: 'Cat-eye' }, tint: 'Sunglasses tint', frame: 'Frame colour',
    groups: { age: 'Age', gender: 'Gender', smile: 'Expression', hair: 'Hairstyle', beard: 'Facial hair', style: 'Style', bg: 'Background' },
    custom: 'Your own request (e.g. "give her red curly hair")', run: 'Go', keyTitle: 'Gemini API key', keyHelp: 'Create a key at aistudio.google.com/apikey. A Google AI Pro subscription alone gives no API access: turn on billing for the key\'s project; the monthly Google Cloud credit that comes with Pro can cover the cost. The key is stored only on this phone.', save: 'Save', test: 'Check', keyOk: 'The key works: {m}',
    consentTitle: 'The picture goes to Google', consent: 'This look is made with Google Gemini: the area around the face is uploaded to Google with your own key. Only send photos whose people agree to this.', send: 'Send', remember: 'Don\'t ask again this session',
    errs: { nokey: 'Add your Gemini API key first.', badkey: 'The Gemini API key is not valid.', quota: 'Out of quota, or billing is not on for the key\'s project.', nomodel: 'No Gemini image-editing model is available for this key.' } as Record<string, string>,
    aiDone: 'Done: new layer', aiWorking: 'Gemini at work…' }
};
let consentSession = false;
const COLORS = { lips: ['#b3243f', '#d6456b', '#8a1c3a', '#e07a6a', '#5a1a2a', '#c0506a'], blush: ['#e8657a', '#f08a7a', '#d86a9a', '#c87060'], shadow: ['#7a4a8a', '#5a3a2a', '#3a5a8a', '#b08050', '#2a2a2a'], eye: ['#3a7bd5', '#4caf50', '#8d5524', '#7e57c2', '#9e9e9e', '#00bcd4'], hair: ['#8a3b1e', '#d4a35a', '#2b1b14', '#c0392b', '#7b4bb5', '#e8e2d0', '#3a6bd8', '#e86aa0'] };

export interface PanelHistory { undo: () => void; redo: () => void }
export function FacePanel({ doc, onClose, onToast, onBusy, onLayer, onFocus, history, hidden, onSliding }: { hidden: boolean; onSliding: (on: boolean) => void; doc: PaintDoc; onClose: () => void; onToast: (s: string) => void; onBusy: (s: string | null) => void; onLayer: (id: string) => void; onFocus: (r: Rect, panelHeight: number, panelWidth: number) => void; history: { current: PanelHistory | null } }) {
  const lang = useLang((s) => s.lang), S = T[lang === 'en' ? 'en' : 'hu'];
  const [faces, setFaces] = useState<Face[] | null>(null);
  const [fi, setFi] = useState(0);
  const [tab, setTab] = useState<Tab>('retouch');
  const [p, setP] = useState<FaceParams>(FACE_DEFAULTS);
  const [before, setBefore] = useState(false);
  const [sliding, setSliding] = useState<string | null>(null);
  const slide = (k: string | null) => { setSliding(k); onSliding(!!k); };
  const panel = useRef<HTMLDivElement>(null);
  // undo / redo of slider changes while the panel is open (the top-bar buttons drive it)
  const past = useRef<FaceParams[]>([]), future = useRef<FaceParams[]>([]), lastPush = useRef(0), cur = useRef(p); cur.current = p;
  const change = (next: FaceParams | ((x: FaceParams) => FaceParams)) => {
    const now = performance.now();
    if (now - lastPush.current > 500) { past.current.push(cur.current); if (past.current.length > 100) past.current.shift(); future.current = []; }
    lastPush.current = now;
    setP(next);
  };
  useEffect(() => {
    history.current = {
      undo: () => { const x = past.current.pop(); if (!x) return; future.current.push(cur.current); lastPush.current = 0; setP(x); },
      redo: () => { const x = future.current.pop(); if (!x) return; past.current.push(cur.current); lastPush.current = 0; setP(x); }
    };
    return () => { history.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [hairMask, setHairMask] = useState<{ m: Float32Array; w: number; h: number } | null>(null);
  const [key, setKey] = useState(geminiKey());
  const [custom, setCustom] = useState('');
  const [ask, setAsk] = useState<{ look: AiLook | string } | null>(null);
  const [remember, setRemember] = useState(false);
  const applied = useRef(new Set<string>());
  const sess = useRef<{ layer: string; rect: Rect; base: Cnv2; small: ImageData; k: number } | null>(null);
  type Cnv2 = OffscreenCanvas;
  // find faces on the picture as it is now
  useEffect(() => {
    let gone = false;
    (async () => {
      onBusy(S.finding);
      try {
        const k = Math.min(1, 1600 / Math.max(doc.W, doc.H)), w = Math.round(doc.W * k), h = Math.round(doc.H * k);
        const c = newCanvas(w, h), g = ctxOf(c); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(doc.composite, 0, 0, w, h);
        const r = await aiFaces(new Uint8Array(g.getImageData(0, 0, w, h).data.buffer), w, h);
        if (gone) return;
        const fs = r.faces.map((f) => ({ ...f, box: f.box.map((v) => v / k) as Face['box'], pts: f.pts.map((v) => v / k) }));
        setFaces(fs);
        if (!fs.length) onToast(S.none);
      } catch (e) { logError('faces', e); onToast(String(e instanceof Error ? e.message : e)); setFaces([]); } finally { onBusy(null); }
    })();
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const face = faces?.[fi] ?? null;
  // start a session for the chosen face: a layer on top, and a small copy of the area for fast previews
  useEffect(() => {
    if (!face) return;
    const top = [...doc.meta.layers].reverse().find((l) => !l.parent);
    const id = doc.addLayer({ name: `${S.face} ${fi + 1}` }, top?.id);
    if (!id) return;
    const rect = faceCrop(face.box, doc.W, doc.H), base = newCanvas(rect.w, rect.h);
    ctxOf(base).drawImage(doc.flatten(true), rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
    const k = Math.min(1, 900 / Math.max(rect.w, rect.h)), sw = Math.round(rect.w * k), sh = Math.round(rect.h * k);
    const sm = newCanvas(sw, sh); ctxOf(sm).drawImage(base, 0, 0, sw, sh);
    sess.current = { layer: id, rect, base, small: ctxOf(sm).getImageData(0, 0, sw, sh), k };
    setHairMask(null);
    const fr = faceCrop(face.box, doc.W, doc.H, 1.5);
    requestAnimationFrame(() => onFocus(fr, panel.current?.offsetHeight ?? 300, panel.current?.offsetWidth ?? 0));
    return () => { doc.overrides.delete(id); if (!applied.current.has(id) && doc.layer(id)) doc.remove(id); doc.invalidate(); sess.current = null; };
  }, [face]); // eslint-disable-line react-hooks/exhaustive-deps
  const ptsIn = (k: number, r: Rect) => face!.pts.map((v, i) => (v - (i % 2 ? r.y : r.x)) * k);
  // live preview
  useEffect(() => {
    const s = sess.current; if (!s || !face) return;
    const id = requestAnimationFrame(() => {
      if (before || isDefault(p)) { doc.overrides.set(s.layer, newCanvas(1, 1)); doc.invalidate(s.rect); return; }
      const hm = hairMask ? resample(hairMask, s.small.width, s.small.height) : null;
      const out = renderFace(s.small, ptsIn(s.k, s.rect), p, hm);
      const ov = newCanvas(doc.W, doc.H), t = newCanvas(out.width, out.height); ctxOf(t).putImageData(out, 0, 0);
      const g = ctxOf(ov); g.imageSmoothingQuality = 'high'; g.drawImage(featherEdge(t), s.rect.x, s.rect.y, s.rect.w, s.rect.h);
      doc.overrides.set(s.layer, ov); doc.invalidate(s.rect);
    });
    return () => cancelAnimationFrame(id);
  }, [p, hairMask, face, before]); // eslint-disable-line react-hooks/exhaustive-deps
  // hair mask on first use of hair colour
  useEffect(() => {
    if (!p.hairAmt || hairMask || !sess.current) return;
    const s = sess.current, k = Math.min(1, 1024 / Math.max(s.rect.w, s.rect.h)), w = Math.round(s.rect.w * k), h = Math.round(s.rect.h * k);
    const c = newCanvas(w, h); ctxOf(c).drawImage(s.base, 0, 0, w, h);
    onBusy(S.working);
    aiSelectPixels(new Uint8Array(ctxOf(c).getImageData(0, 0, w, h).data.buffer), w, h, 'people', undefined, [{ parts: ['hair'] }])
      .then(async (r) => { const b = await createImageBitmap(await (await fetch(r.image)).blob()); const mc = newCanvas(w, h); ctxOf(mc).drawImage(b, 0, 0); b.close(); const d = ctxOf(mc).getImageData(0, 0, w, h).data, m = new Float32Array(w * h); for (let i = 0; i < m.length; i++) m[i] = d[i * 4] / 255; setHairMask({ m, w, h }); })
      .catch((e) => onToast(String(e))).finally(() => onBusy(null));
  }, [p.hairAmt]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    const s = sess.current; if (!s || !face) return;
    onBusy(S.working); await new Promise((r) => setTimeout(r, 30));
    try {
      const k = Math.min(1, 2048 / Math.max(s.rect.w, s.rect.h)), w = Math.round(s.rect.w * k), h = Math.round(s.rect.h * k);
      const c = newCanvas(w, h); ctxOf(c).drawImage(s.base, 0, 0, w, h);
      const out = renderFace(ctxOf(c).getImageData(0, 0, w, h), ptsIn(k, s.rect), p, hairMask ? resample(hairMask, w, h) : null);
      const t = newCanvas(w, h); ctxOf(t).putImageData(out, 0, 0);
      const layer = s.layer, rect = s.rect, fe = featherEdge(t);
      doc.overrides.delete(layer); applied.current.add(layer);
      doc.editPixels(layer, 'layer', rect, 'face.apply', (g) => { g.imageSmoothingQuality = 'high'; g.drawImage(fe, rect.x, rect.y, rect.w, rect.h); });
      sess.current = null; onLayer(layer); onClose();
    } catch (e) { logError('face-apply', e); onToast(String(e)); } finally { onBusy(null); }
  };
  const blurBackground = async () => {
    onBusy(S.working);
    try {
      const k = Math.min(1, 1024 / Math.max(doc.W, doc.H)), w = Math.round(doc.W * k), h = Math.round(doc.H * k);
      const flat = doc.flatten(true), c = newCanvas(w, h); ctxOf(c).drawImage(flat, 0, 0, w, h);
      const r = await aiSelectPixels(new Uint8Array(ctxOf(c).getImageData(0, 0, w, h).data.buffer), w, h, 'background');
      const b = await createImageBitmap(await (await fetch(r.image)).blob());
      const out = newCanvas(doc.W, doc.H), g = ctxOf(out);
      g.filter = `blur(${Math.max(4, Math.max(doc.W, doc.H) / 120)}px)`; g.drawImage(flat, 0, 0); g.filter = 'none';
      const m = newCanvas(doc.W, doc.H), mg = ctxOf(m); mg.drawImage(b, 0, 0, doc.W, doc.H); b.close();
      const md = mg.getImageData(0, 0, doc.W, doc.H); for (let i = 0; i < md.data.length; i += 4) { md.data[i + 3] = md.data[i]; } mg.putImageData(md, 0, 0);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(m, 0, 0);
      const top = [...doc.meta.layers].reverse().find((l) => !l.parent);
      const id = doc.addLayer({ name: S.bgBlur }, sess.current?.layer ? doc.meta.layers[doc.meta.layers.findIndex((l) => l.id === sess.current!.layer) - 1]?.id : top?.id, out);
      if (id) onToast(S.bgBlurDone);
    } catch (e) { onToast(String(e)); } finally { onBusy(null); }
  };
  // ---- Gemini ----
  const runAi = async (look: AiLook | string) => {
    const s = sess.current; if (!s || !face) return;
    if (!geminiKey()) { onToast(S.errs.nokey); return; }
    onBusy(S.aiWorking);
    try {
      const r = faceCrop(face.box, doc.W, doc.H, 2.6), k = Math.min(1, 1536 / Math.max(r.w, r.h)), w = Math.round(r.w * k), h = Math.round(r.h * k);
      const c = newCanvas(w, h); ctxOf(c).drawImage(doc.flatten(true), r.x, r.y, r.w, r.h, 0, 0, w, h);
      const blob = await geminiEdit(await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 }), promptOf(look));
      const bmp = await createImageBitmap(blob);
      const t = newCanvas(w, h), tg = ctxOf(t), sc = Math.max(w / bmp.width, h / bmp.height);
      tg.imageSmoothingQuality = 'high'; tg.drawImage(bmp, (w - bmp.width * sc) / 2, (h - bmp.height * sc) / 2, bmp.width * sc, bmp.height * sc); bmp.close();
      const fe = featherEdge(t);
      const name = typeof look === 'string' ? look.slice(0, 30) : look[lang === 'en' ? 'en' : 'hu'];
      const id = doc.addLayer({ name: `AI · ${name}` }, s.layer);
      if (id) doc.editPixels(id, 'layer', r, 'face.ai', (g) => { g.imageSmoothingQuality = 'high'; g.drawImage(fe, r.x, r.y, r.w, r.h); });
      onToast(S.aiDone);
    } catch (e) { const m = (e as Error).message; logError('gemini', e); onToast(S.errs[m] ?? m); } finally { onBusy(null); }
  };
  const want = (look: AiLook | string) => { if (consentSession) void runAi(look); else setAsk({ look }); };

  const set = (q: Partial<FaceParams>) => change((x) => ({ ...x, ...q }));
  const sl = (k: keyof FaceParams, label: string, min = 0, max = 100) => <Slider key={k} id={`fc-${k}`} label={label} value={p[k] as number} min={min} max={max} defaultValue={FACE_DEFAULTS[k] as number}
    hidden={!!sliding && sliding !== k} onActive={(on) => slide(on ? k : null)} onChange={(v) => set({ [k]: v } as Partial<FaceParams>)} onEnd={() => {}} />;
  const sw = (list: string[], cur: string | null, pick: (c: string) => void) => <div className="pt-swatches" style={{ gridTemplateColumns: 'repeat(8, 1fr)', padding: '2px 0 6px' }}>{list.map((c) => <button key={c} style={{ background: c, boxShadow: cur === c ? '0 0 0 2px #fff' : undefined }} aria-label={c} onClick={() => pick(c)} />)}<input type="color" value={cur ?? '#888888'} onChange={(e) => pick(e.target.value)} aria-label="+" /></div>;
  const groups = [...new Set(AI_LOOKS.map((l) => l.group))];
  return (
    <div className={'pt-filter fc-panel' + (sliding ? ' sliding' : '') + (hidden && !sliding ? ' away' : '')} data-ui ref={panel}>
      <div className="fc-head">
        <button className="fc-ico" aria-label={S.cancel} onClick={onClose}>✕</button>
        <b>{S.title}</b>
        {faces && faces.length > 1 && faces.map((_, i) => <button key={i} className="pt-chip" aria-pressed={fi === i} onClick={() => setFi(i)}>{i + 1}</button>)}
        <span style={{ flex: 1 }} />
        {face && <button className="pt-chip fc-before" aria-pressed={before} onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)} onPointerCancel={() => setBefore(false)} onContextMenu={(e) => e.preventDefault()}>{S.before}</button>}
        <button className="fc-ico ok" aria-label={S.apply} disabled={!face} onClick={() => void apply()}>✓</button>
      </div>
      {face && <>
        <div className="pt-filter-body fc-body">
          {tab === 'retouch' && <>
            <div className="pt-opt-row"><button className="pt-chip primary" onClick={() => change({ ...FACE_DEFAULTS, ...PERFECT, glasses: p.glasses, glassesColor: p.glassesColor, glassesTint: p.glassesTint })}>{S.perfect}</button><button className="pt-chip" onClick={() => change(FACE_DEFAULTS)}>{S.reset}</button></div>
            {sl('smooth', S.smooth)}{sl('blemish', S.blemish)}{sl('underEye', S.underEye)}{sl('contour', S.contour)}
          </>}
          {tab === 'makeup' && <>
            {sl('lipsAmt', S.lips)}{sw(COLORS.lips, p.lips, (c) => set({ lips: c, lipsAmt: p.lipsAmt || 60 }))}{sl('gloss', S.gloss)}
            {sl('blushAmt', S.blush)}{sw(COLORS.blush, p.blush, (c) => set({ blush: c, blushAmt: p.blushAmt || 50 }))}
            {sl('shadowAmt', S.shadow)}{sw(COLORS.shadow, p.shadow, (c) => set({ shadow: c, shadowAmt: p.shadowAmt || 50 }))}
            {sl('liner', S.liner)}{sl('brows', S.brows)}
          </>}
          {tab === 'shape' && <>{sl('slim', S.slim, -100, 100)}{sl('chin', S.chin, -100, 100)}{sl('nose', S.nose, -100, 100)}{sl('eyes', S.eyes, -100, 100)}{sl('lipsSize', S.lipsSize, -100, 100)}{sl('smile', S.smile, -100, 100)}{sl('forehead', S.forehead, -100, 100)}</>}
          {tab === 'eyes' && <>
            {sl('teeth', S.teeth)}{sl('eyeBright', S.eyeBright)}
            <h3 className="pt-sub">{S.eyeColor}</h3>
            <div className="pt-opt-row"><button className="pt-chip" aria-pressed={!p.eyeColor} onClick={() => set({ eyeColor: null })}>{S.off}</button></div>
            {sw(COLORS.eye, p.eyeColor, (c) => set({ eyeColor: c }))}{p.eyeColor && sl('eyeAmt', S.eyeAmt)}
          </>}
          {tab === 'hair' && <>{sl('hairAmt', S.hairAmt)}{sw(COLORS.hair, p.hair, (c) => set({ hair: c, hairAmt: p.hairAmt || 70 }))}<p className="muted" style={{ fontSize: 12 }}>{S.hairNote}</p></>}
          {tab === 'light' && <>
            <div className="pt-blends">{(Object.keys(S.lights) as LightKind[]).map((k) => <button key={k} className="pt-chip" aria-pressed={p.light === k} onClick={() => set({ light: k })}>{S.lights[k]}</button>)}</div>
            {p.light !== 'none' && sl('lightAmt', S.lightAmt)}
            <button className="list-row" style={{ marginTop: 8 }} onClick={() => void blurBackground()}>{S.bgBlur}</button>
          </>}
          {tab === 'extras' && <>
            <h3 className="pt-sub">{S.glasses}</h3>
            <div className="pt-blends">{(Object.keys(S.glassesKinds) as GlassesKind[]).map((k) => <button key={k} className="pt-chip" aria-pressed={p.glasses === k} onClick={() => set({ glasses: k })}>{S.glassesKinds[k]}</button>)}</div>
            {p.glasses !== 'none' && <><h3 className="pt-sub">{S.frame}</h3>{sw(['#1a1a1a', '#8a6a3a', '#c0c0c8', '#d4af37', '#b3243f', '#3a6bd8'], p.glassesColor, (c) => set({ glassesColor: c }))}{sl('glassesTint', S.tint)}</>}
          </>}
          {tab === 'ai' && <>
            {!key && <div className="fc-key">
              <b>{S.keyTitle}</b><p className="muted" style={{ fontSize: 12, margin: '4px 0' }}>{S.keyHelp}</p>
              <KeyEntry S={S} onSaved={(k) => setKey(k)} onToast={onToast} />
            </div>}
            {key && <>
              {groups.map((g) => <div key={g}><h3 className="pt-sub">{S.groups[g]}</h3><div className="pt-blends">{AI_LOOKS.filter((l) => l.group === g).map((l) => <button key={l.id} className="pt-chip" onClick={() => want(l)}>{l[lang === 'en' ? 'en' : 'hu']}</button>)}</div></div>)}
              <h3 className="pt-sub">{S.custom}</h3>
              <div className="pt-opt-row"><input className="pt-name" value={custom} maxLength={300} onChange={(e) => setCustom(e.target.value)} style={{ flex: 1 }} /><button className="pt-chip primary" disabled={!custom.trim()} onClick={() => want(custom.trim())}>{S.run}</button></div>
              <button className="pt-chip" onClick={() => { setGeminiKey(''); setKey(''); }}>{S.keyTitle}: ✕</button>
            </>}
          </>}
        </div>
        <div className="mo-tabs fc-tabs">{(Object.keys(S.tabs) as Tab[]).map((x) => <button key={x} aria-pressed={tab === x} onClick={() => setTab(x)}>{S.tabs[x]}</button>)}</div>
      </>}
      {ask && <div className="fc-consent" role="dialog" aria-label={S.consentTitle}>
        <b>{S.consentTitle}</b><p>{S.consent}</p>
        <label className="mo-check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {S.remember}</label>
        <div className="pt-opt-row"><span style={{ flex: 1 }} /><button className="pt-chip" onClick={() => setAsk(null)}>{S.cancel}</button><button className="pt-chip primary" onClick={() => { if (remember) consentSession = true; const l = ask.look; setAsk(null); void runAi(l); }}>{S.send}</button></div>
      </div>}
    </div>
  );
}

function KeyEntry({ S, onSaved, onToast }: { S: (typeof T)['hu']; onSaved: (k: string) => void; onToast: (s: string) => void }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="pt-opt-row">
      <input className="pt-name" type="password" autoComplete="off" placeholder="AIza…" value={v} onChange={(e) => setV(e.target.value.trim())} style={{ flex: 1 }} />
      <button className="pt-chip primary" disabled={busy || v.length < 20} onClick={async () => { setBusy(true); setGeminiKey(v); try { const m = await testKey(); onToast(S.keyOk.replace('{m}', m)); onSaved(v); } catch (e) { const m = (e as Error).message; setGeminiKey(''); onToast(S.errs[m] ?? m); } finally { setBusy(false); } }}>{S.save}</button>
    </div>
  );
}

const isDefault = (p: FaceParams) => (Object.keys(FACE_DEFAULTS) as (keyof FaceParams)[]).every((k) => {
  const d = FACE_DEFAULTS[k];
  // colours only matter when their amount is on
  return (typeof d === 'string' && k !== 'light' && k !== 'glasses') || p[k] === d || (k === 'eyeAmt' && !p.eyeColor) || (k === 'lightAmt' && p.light === 'none') || (k === 'glassesColor' || k === 'glassesTint') && p.glasses === 'none';
});
function resample(h: { m: Float32Array; w: number; h: number }, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = h.m[Math.min(h.h - 1, Math.floor((y * h.h) / H)) * h.w + Math.min(h.w - 1, Math.floor((x * h.w) / W))];
  return out;
}
/** Soft edges, so a face layer blends into the picture below. */
function featherEdge(c: OffscreenCanvas): OffscreenCanvas {
  const w = c.width, h = c.height, f = Math.max(2, Math.round(Math.min(w, h) * 0.06)), m = newCanvas(w, h), g = ctxOf(m);
  g.drawImage(c, 0, 0);
  g.globalCompositeOperation = 'destination-in';
  const t = newCanvas(w, h), tg = ctxOf(t); tg.filter = `blur(${f / 2}px)`; tg.fillStyle = '#fff'; tg.fillRect(f, f, w - 2 * f, h - 2 * f);
  g.drawImage(t, 0, 0);
  return m;
}
