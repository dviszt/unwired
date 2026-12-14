import { geminiKey, setGeminiKey, testKey } from '../engine/gemini';
import { useEffect, useState } from 'react';
import { useApp } from '../commands/store';
import { useLang, useT, formatBytes } from '../i18n';
import * as storage from '../io/storage';
import { readLog } from '../util/log';
import type { DeviceCaps } from '../util/caps';
import { IconBack } from './icons';

export const SPLASH_KEY = 'unwired.splash';
export const VERSION = '2.2.2';
const LICENSES: [string, string][] = [
  ['React', 'MIT'], ['Zustand', 'MIT'], ['Workbox', 'MIT'], ['Vite', 'MIT'],
  ['Inter', 'SIL OFL 1.1'], ['Unbounded', 'SIL OFL 1.1'], ['JetBrains Mono', 'SIL OFL 1.1'], ['libraw-wasm', 'ISC'], ['LibRaw', 'LGPL 2.1 / CDDL 1.0'], ['ONNX Runtime Web', 'MIT'], ['U²-Net-p', 'Apache 2.0'], ['DeepLabV3 (TF models)', 'Apache 2.0'], ['MediaPipe Selfie Multiclass', 'Apache 2.0'], ['MI-GAN (Picsart)', 'MIT'], ['EfficientDet-Lite0', 'Apache 2.0'], ['MediaPipe Face Mesh', 'Apache 2.0'], ['ag-psd', 'MIT'], ['mp4-muxer', 'MIT']
];

export function Settings({ caps }: { caps: DeviceCaps | null }) {
  const t = useT();
  const { lang, setLang } = useLang();
  const { go, showToast } = useApp();
  const [splash, setSplash] = useState(() => { try { return localStorage.getItem(SPLASH_KEY) !== 'off'; } catch { return true; } });
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => { void storage.storageEstimate().then(setEst); }, []);

  const toggleSplash = (on: boolean) => { setSplash(on); try { localStorage.setItem(SPLASH_KEY, on ? 'on' : 'off'); } catch { /* ignore */ } };
  const clear = async () => { await storage.clearCaches(); setEst(await storage.storageEstimate()); showToast(t('settings.storage.cleared')); };
  const saveLog = () => {
    const blob = new Blob([readLog() || '(empty)\n'], { type: 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'unwired-log.txt'; a.click();
  };

  const row = (k: string, v: string) => (
    <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--surface-2)', fontSize: 14 }}>
      <span className="muted">{k}</span><span className="mono" style={{ textAlign: 'right', fontSize: 13 }}>{v}</span>
    </div>
  );

  return (
    <div className="app">
      <header className="hdr">
        <button className="icon-btn" aria-label={t('common.back')} onClick={() => go('library')}><IconBack /></button>
        <h1 className="hdr-title display">{t('settings.title')}</h1>
      </header>
      <div style={{ flex: '1 1 auto', overflowY: 'auto', padding: '4px 20px 32px', display: 'flex', flexDirection: 'column', gap: 24 }}>
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="label-mono">{t('settings.language')}</h2>
          <div className="opt-row" role="group" aria-label={t('settings.language')}>
            <button className="opt" aria-pressed={lang === 'hu'} onClick={() => setLang('hu')} lang="hu">{t('settings.language.hu')}</button>
            <button className="opt" aria-pressed={lang === 'en'} onClick={() => setLang('en')} lang="en">{t('settings.language.en')}</button>
          </div>
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="label-mono">{t('settings.splash')}</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{t('settings.splash.desc')}</p>
          <div className="opt-row">
            <button className="opt" aria-pressed={splash} onClick={() => toggleSplash(true)}>{t('settings.on')}</button>
            <button className="opt" aria-pressed={!splash} onClick={() => toggleSplash(false)}>{t('settings.off')}</button>
          </div>
        </section>

        <GeminiSection lang={t.lang} />

        <section>
          <h2 className="label-mono" style={{ marginBottom: 4 }}>{t('settings.storage')}</h2>
          {est && row(t('settings.storage'), t('settings.storage.used', { used: formatBytes(t.lang, est.usage), quota: formatBytes(t.lang, est.quota) }))}
          <p className="muted" style={{ fontSize: 13, margin: '10px 0' }}>
            {storage.usingMemory ? t('error.notSecure') : storage.persistent ? t('settings.storage.persisted') : t('settings.storage.notPersisted')}
          </p>
          <button className="btn btn-secondary" onClick={() => void clear()}>{t('settings.storage.clearCache')}</button>
        </section>

        {caps && (
          <section>
            <h2 className="label-mono" style={{ marginBottom: 4 }}>{t('settings.device')}</h2>
            {row(t('device.tier'), caps.tier)}
            {row(t('device.renderer'), 'WebGL2 · ' + (caps.gpu || '?'))}
            {row(t('device.webgpu'), caps.webgpu ? `${t('device.yes')} · ${caps.webgpuAdapter ?? ''}` : t('device.no'))}
            {row(t('device.maxTexture'), `${caps.maxTexture} px`)}
            {row(t('device.memory'), caps.memoryGB ? `${caps.memoryGB} GB` : '?')}
            {row(t('device.cores'), String(caps.cores))}
            {row(t('device.codecs'), caps.encoders.filter((e) => e.ok).map((e) => e.codec).join(', ') || t('device.no'))}
          </section>
        )}

        <section>
          <h2 className="label-mono" style={{ marginBottom: 4 }}>{t('settings.about')}</h2>
          {row('UnWired', t('settings.version', { version: VERSION }))}
          <h3 style={{ fontSize: 14, margin: '14px 0 4px' }}>{t('settings.licenses')}</h3>
          {LICENSES.map(([n, l]) => row(n, l))}
          <button className="btn btn-secondary" style={{ marginTop: 14 }} onClick={saveLog}>{t('settings.log')}</button>
        </section>
      </div>
    </div>
  );
}

function GeminiSection({ lang }: { lang: string }) {
  const hu = lang !== 'en';
  const [has, setHas] = useState(!!geminiKey());
  const [v, setV] = useState('');
  const [msg, setMsg] = useState('');
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 className="label-mono">Gemini API</h2>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>{hu ? 'Saját kulccsal használható AI-arcátalakításokhoz (kor, nem, mosoly, frizura…). Kulcs: aistudio.google.com/apikey. A Google AI Pro előfizetés önmagában nem ad API-hozzáférést: kapcsold be a számlázást a kulcs projektjében; a Pro-hoz járó havi Google Cloud kredit fedezheti. A kulcs csak ezen az eszközön tárolódik, és csak a Google API-jához kerül.' : 'Your own key for AI face looks (age, gender, smile, hairstyle…). Get one at aistudio.google.com/apikey. A Google AI Pro subscription alone gives no API access: turn on billing for the key\'s project; the monthly Google Cloud credit that comes with Pro can cover it. The key stays on this device and is sent only to Google\'s API.'}</p>
      {has ? <div className="opt-row"><span className="muted" style={{ flex: 1, fontSize: 13 }}>{hu ? 'Kulcs megadva' : 'Key saved'} ✓</span><button className="btn btn-secondary" onClick={() => { setGeminiKey(''); setHas(false); setMsg(''); }}>{hu ? 'Kulcs törlése' : 'Remove key'}</button></div>
        : <div className="opt-row"><input type="password" autoComplete="off" placeholder="AIza…" value={v} onChange={(e) => setV(e.target.value.trim())} style={{ flex: 1, height: 44, borderRadius: 10, border: '1px solid #3a3e46', background: '#101114', color: 'var(--bone)', padding: '0 10px' }} />
          <button className="btn btn-primary" disabled={v.length < 20} onClick={async () => { setGeminiKey(v); try { const m = await testKey(); setHas(true); setV(''); setMsg((hu ? 'Működik: ' : 'Works: ') + m); } catch (e) { setGeminiKey(''); setMsg(String((e as Error).message)); } }}>{hu ? 'Mentés' : 'Save'}</button></div>}
      {msg && <p className="muted" style={{ margin: 0, fontSize: 12 }}>{msg}</p>}
    </section>
  );
}
