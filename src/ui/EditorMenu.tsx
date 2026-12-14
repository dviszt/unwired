// The ⋯ menu of the editor, plus the small info and help sheets it opens.
import { useEffect } from 'react';
import { useT, formatBytes, formatDate, type MessageKey } from '../i18n';
import { IconDownload, IconEye, IconInfo, IconPresetAdd, IconCopy, IconPaste, IconPrevious, IconReset, IconHelp, IconCheck } from './icons';

export interface ViewOptions { histogram: boolean; clipping: boolean; compare: boolean; }
interface Props {
  top: string;
  view: ViewOptions;
  canPaste: boolean;
  canPrevious: boolean;
  readOnly: boolean;
  onClose: () => void;
  onAction: (a: 'export' | 'info' | 'preset' | 'copy' | 'paste' | 'previous' | 'reset' | 'help') => void;
  onView: (v: ViewOptions) => void;
}

export function EditorMenu({ top, view, canPaste, canPrevious, readOnly, onClose, onAction, onView }: Props) {
  const t = useT();
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const item = (a: Parameters<Props['onAction']>[0], Icon: (p: any) => JSX.Element, key: MessageKey, disabled = false) => (
    <button role="menuitem" className="menu-item" disabled={disabled} onClick={() => { onClose(); onAction(a); }}><Icon />{t(key)}</button>
  );
  const toggle = (k: keyof ViewOptions, key: MessageKey) => (
    <button role="menuitemcheckbox" aria-checked={view[k]} className="menu-item" onClick={() => onView({ ...view, [k]: !view[k] })} style={{ paddingLeft: 56, height: 46, fontSize: 15 }}>
      {t(key)}{view[k] && <IconCheck className="check" />}
    </button>
  );
  return (
    <>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 5 }} />
      <div className="menu" role="menu" aria-label={t('menu.title')} style={{ top }}>
        {item('export', IconDownload, 'menu.saveCopy')}
        <div className="menu-sep" />
        <div className="menu-item" style={{ height: 44, color: 'var(--text-muted)', fontSize: 14 }}><IconEye />{t('menu.view')}</div>
        {toggle('histogram', 'menu.view.histogram')}
        {toggle('clipping', 'menu.view.clipping')}
        {toggle('compare', 'menu.view.compare')}
        {item('info', IconInfo, 'menu.info')}
        <div className="menu-sep" />
        {item('preset', IconPresetAdd, 'menu.createPreset')}
        {item('copy', IconCopy, 'menu.copy')}
        {item('paste', IconPaste, 'menu.paste', !canPaste || readOnly)}
        {item('previous', IconPrevious, 'menu.previous', !canPrevious || readOnly)}
        {item('reset', IconReset, 'menu.resetAll', readOnly)}
        <div className="menu-sep" />
        {item('help', IconHelp, 'menu.help')}
      </div>
    </>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div style={{ display: 'flex', alignItems: 'center', height: 56 }}>
          <h2 style={{ margin: 0, flex: 1, fontSize: 17, fontWeight: 600 }}>{title}</h2>
          <button className="ed-done" onClick={onClose}>{t('common.done')}</button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', paddingBottom: 12 }}>{children}</div>
      </div>
    </div>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '12px 0', borderBottom: '1px solid #2A2D33', fontSize: 15 }}>
    <span className="muted">{k}</span><span style={{ textAlign: 'right', wordBreak: 'break-word' }}>{v}</span>
  </div>
);

export function InfoSheet({ name, file, mime, raw, width, height, size, created, output, onClose }: { output?: { w: number; h: number }; name: string; file: string; mime: string; raw: boolean; width?: number; height?: number; size?: number; created: number; onClose: () => void }) {
  const t = useT();
  const mp = width && height ? (width * height) / 1e6 : 0;
  return (
    <Sheet title={t('menu.info')} onClose={onClose}>
      <Row k={t('info.project')} v={name} />
      <Row k={t('info.file')} v={file} />
      <Row k={t('info.type')} v={raw ? 'RAW' : (mime.split('/')[1] || mime).toUpperCase()} />
      {width && height && <Row k={t('info.dimensions')} v={`${width} × ${height} px · ${new Intl.NumberFormat(t.lang, { maximumFractionDigits: 1 }).format(mp)} MP`} />}
      {output && <Row k={t('info.cropped')} v={`${output.w} × ${output.h} px · ${new Intl.NumberFormat(t.lang, { maximumFractionDigits: 1 }).format((output.w * output.h) / 1e6)} MP`} />}
      {size !== undefined && <Row k={t('info.size')} v={formatBytes(t.lang, size)} />}
      <Row k={t('info.created')} v={formatDate(t.lang, created)} />
    </Sheet>
  );
}

export function HelpSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const keys: MessageKey[] = ['help.tap', 'help.hold', 'help.doubleTapSlider', 'help.fine', 'help.typeValue', 'help.pinch', 'help.twoFinger', 'help.threeFinger', 'help.wheel', 'help.crop', 'help.wb', 'help.collapse', 'help.mask'];
  return (
    <Sheet title={t('menu.help')} onClose={onClose}>
      {keys.map((k) => <p key={k} style={{ margin: 0, padding: '11px 0', borderBottom: '1px solid #2A2D33', fontSize: 15, lineHeight: 1.4 }}>{t(k)}</p>)}
    </Sheet>
  );
}
