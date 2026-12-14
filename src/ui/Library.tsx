import { useEffect, useRef, useState } from 'react';
import { useApp, PHOTO_TYPES } from '../commands/store';
import { isRawFile, RAW_EXTENSIONS } from '../io/raw';
import { useT, formatDate } from '../i18n';
import * as storage from '../io/storage';
import { logError } from '../util/log';
import { Wordmark, Mark } from './Brand';
import { NewCanvasSheet } from './paint/NewCanvas';
import { NewMotionSheet } from './motion/NewMotion';
import { NewVideoSheet } from './video/NewVideo';
import { IconSettings, IconSun, IconLayers, IconPlay, IconPlus, IconTrash, IconVideo } from './icons';

export function Library({ refreshKey }: { refreshKey: number }) {
  const t = useT();
  const { open, importPhoto, go, showToast } = useApp();
  const [items, setItems] = useState<(storage.ProjectSummary & { thumb?: string })[] | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCanvas, setNewCanvas] = useState(false);
  const [newMotion, setNewMotion] = useState(false);
  const [newVideo, setNewVideo] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = async () => {
    const list = await storage.listProjects();
    const withThumbs = await Promise.all(list.map(async (p) => {
      const b = await storage.readThumb(p.id);
      return { ...p, thumb: b ? URL.createObjectURL(b) : undefined };
    }));
    setItems((old) => { old?.forEach((o) => o.thumb && URL.revokeObjectURL(o.thumb)); return withThumbs; });
  };
  useEffect(() => { void load(); }, [refreshKey]);

  const onFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    let lastId: string | null = null;
    for (const f of Array.from(files)) {
      if (!PHOTO_TYPES.includes(f.type) && !isRawFile(f)) { showToast(t('error.unsupportedFile', { name: f.name, type: f.type || f.name.split('.').pop() || '?' })); continue; }
      try { lastId = await importPhoto(f); } catch (err) { logError('import', err); showToast(t('error.generic')); }
    }
    setBusy(false);
    if (input.current) input.current.value = '';
    if (lastId) await open(lastId); else await load();
  };

  const remove = async (id: string, name: string) => {
    setMenu(null);
    if (!window.confirm(t('library.delete.confirm', { name }))) return;
    await storage.deleteProject(id);
    await load();
  };

  return (
    <div className="app">
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 12px 4px 20px' }}>
        <h1 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
          <Mark size={30} /><Wordmark width={112} />
        </h1>
        <button className="icon-btn" aria-label={t('common.settings')} onClick={() => go('settings')} style={{ background: 'var(--surface-1)' }}><IconSettings /></button>
      </header>
      <p className="muted" style={{ margin: 0, padding: '4px 20px 16px' }}>{t('library.subtitle')}</p>

      <div style={{ flex: '1 1 auto', overflowY: 'auto', paddingBottom: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 20px' }}>
          <StartCard icon={<IconSun />} accent title={t('library.start.develop')} desc={t('library.start.develop.desc')} onClick={() => input.current?.click()} />
          <StartCard icon={<IconLayers />} title={t('library.start.compose')} desc={t('library.start.compose.desc')} onClick={() => setNewCanvas(true)} />
          <StartCard icon={<IconVideo />} title={t('library.start.video')} desc={t('library.start.video.desc')} onClick={() => setNewVideo(true)} />
          <StartCard icon={<IconPlay />} title={t('library.start.animate')} desc={t('library.start.animate.desc')} onClick={() => setNewMotion(true)} />
        </div>

        <h2 className="label-mono" style={{ padding: '24px 20px 12px' }}>{t('library.recent')}</h2>
        {items && items.length === 0 && <p className="muted" style={{ margin: 0, padding: '0 20px' }}>{t('library.empty')}</p>}
        <div className="lib-grid" style={{ display: 'grid', gap: 12, padding: '0 20px' }}>
          {items?.map((p) => (
            <div key={p.id} style={{ position: 'relative' }}>
              <button onClick={() => void open(p.id)} style={{ width: '100%', padding: 0, border: 0, background: 'none', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ display: 'block', width: '100%', aspectRatio: '160 / 110', borderRadius: 'var(--radius-md)', background: 'var(--surface-1)', overflow: 'hidden' }}>
                  {p.thumb && <img src={p.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingRight: 36 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                  <span className="muted" style={{ fontSize: 12 }}>{t('library.edited', { date: formatDate(t.lang, p.modified) })}</span>
                </span>
              </button>
              <button className="icon-btn" aria-label={t('library.delete')} onClick={() => setMenu(menu === p.id ? null : p.id)} style={{ position: 'absolute', right: -6, bottom: -6 }}><IconTrash width={18} height={18} /></button>
              {menu === p.id && (
                <button className="btn btn-danger" onClick={() => void remove(p.id, p.name)} style={{ position: 'absolute', right: 0, bottom: 44, background: 'var(--surface-0)', zIndex: 2 }}>{t('common.delete')}</button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div style={{ padding: '12px 20px 20px' }}>
        <button className="btn btn-primary btn-block" disabled={busy} onClick={() => input.current?.click()}><IconPlus width={20} height={20} />{t('library.import')}</button>
        {newCanvas && <NewCanvasSheet onClose={() => setNewCanvas(false)} />}
        {newMotion && <NewMotionSheet onClose={() => setNewMotion(false)} />}
        {newVideo && <NewVideoSheet onClose={() => setNewVideo(false)} />}
        <input ref={input} type="file" accept={[...PHOTO_TYPES, ...RAW_EXTENSIONS.map((e) => '.' + e)].join(',')} multiple hidden onChange={(e) => void onFiles(e.target.files)} />
      </div>
    </div>
  );
}

function StartCard({ icon, title, desc, accent, disabled, onClick }: { icon: React.ReactNode; title: string; desc: string; accent?: boolean; disabled?: boolean; onClick?: () => void }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px', border: 0, borderRadius: 'var(--radius-lg)', background: 'var(--surface-1)', textAlign: 'left', color: disabled ? 'var(--text-muted)' : 'var(--bone)' }}>
      <span style={{ width: 44, height: 44, flex: '0 0 44px', borderRadius: 'var(--radius-md)', background: accent ? 'var(--volt)' : 'var(--surface-2)', color: accent ? 'var(--on-volt)' : 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{icon}</span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontSize: 16, fontWeight: 600 }}>{title}</span>
        <span className="muted" style={{ fontSize: 13 }}>{desc}</span>
      </span>
    </button>
  );
}
