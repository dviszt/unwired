import { useState } from 'react';
import { useT, formatBytes } from '../i18n';
import type { ExportFormat } from '../engine/protocol';
import { Slider } from './Slider';

export interface ExportRequest { format: ExportFormat; maxSide: number; quality: number; }
interface Props {
  name: string;
  busy: { percent: number; phase: 'render' | 'encode' | 'decode' } | null;
  result: { file: File } | null;
  onStart: (r: ExportRequest) => void;
  onClose: () => void;
}

export function ExportSheet({ name, busy, result, onStart, onClose }: Props) {
  const t = useT();
  const [format, setFormat] = useState<ExportFormat>('jpeg');
  const [size, setSize] = useState(0);
  const [quality, setQuality] = useState(90);
  const canShare = !!result && typeof navigator.canShare === 'function' && navigator.canShare({ files: [result.file] });

  const share = async () => { if (result) { try { await navigator.share({ files: [result.file], title: name }); } catch { /* cancelled */ } } };
  const download = () => {
    if (!result) return;
    const url = URL.createObjectURL(result.file);
    const a = document.createElement('a');
    a.href = url; a.download = result.file.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  return (
    <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="exp-h">
        <div style={{ display: 'flex', alignItems: 'center', height: 56 }}>
          <h2 id="exp-h" style={{ margin: 0, flex: 1, fontFamily: 'var(--font-display)', fontWeight: 900, fontSize: 17 }}>{t('export.title')}</h2>
          <button className="btn btn-secondary" onClick={onClose} disabled={!!busy}>{t('common.done')}</button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, paddingTop: 8 }}>
          <Group label={t('export.format')} options={[['jpeg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP']]} value={format} onChange={(v) => setFormat(v as ExportFormat)} />
          <Group label={t('export.size')} options={[['0', t('export.size.original')], ['3840', '4K'], ['2048', '2K']]} value={String(size)} onChange={(v) => setSize(Number(v))} />
          {format !== 'png' && (
            <Slider id="exp-q" label={t('export.quality')} value={quality} min={10} max={100} defaultValue={90} onChange={setQuality} onEnd={() => {}} />
          )}
          <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>{t('export.note')} {t('export.metadataNote')}</p>
          {result ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ margin: 0, fontSize: 14 }} role="status">{t('export.done', { name: result.file.name, size: formatBytes(t.lang, result.file.size) })}</p>
              {canShare && <button className="btn btn-primary btn-block" onClick={share}>{t('export.share')}</button>}
              <button className={'btn btn-block ' + (canShare ? 'btn-secondary' : 'btn-primary')} onClick={download}>{t('export.download')}</button>
            </div>
          ) : (
            <button className="btn btn-primary btn-block" disabled={!!busy} onClick={() => onStart({ format, maxSide: size, quality: quality / 100 })}>
              {busy ? (busy.phase === 'decode' ? t('export.decoding') : busy.phase === 'encode' ? t('export.encoding') : t('export.rendering', { percent: busy.percent })) : t('export.start')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Group({ label, options, value, onChange }: { label: string; options: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h3 className="label-mono">{label}</h3>
      <div className="opt-row">
        {options.map(([v, l]) => <button key={v} className="opt" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}
      </div>
    </div>
  );
}
