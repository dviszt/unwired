// Launch animation (brand manual › Mozgás). About 1.8 s; the bar shows loading if it takes longer.
import { useEffect, useState } from 'react';
import { WORDMARK_VIEWBOX, wordmarkAnimated } from './brand';
import { useT } from '../i18n';
import './splash.css';

export function Splash({ loaded, onDone }: { loaded: boolean; onDone: () => void }) {
  const t = useT();
  const [animDone, setAnimDone] = useState(false);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => setScale(Math.max(window.innerWidth / 390, window.innerHeight / 844));
    fit(); window.addEventListener('resize', fit);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setAnimDone(true), reduce ? 0 : 1800);
    return () => { window.removeEventListener('resize', fit); clearTimeout(timer); };
  }, []);
  useEffect(() => { if (animDone && loaded) onDone(); }, [animDone, loaded, onDone]);
  return (
    <div className="uw-root" role="status" aria-label={t('splash.loading')}>
      <div className="uw" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <svg aria-hidden="true" viewBox="-4 -10 124 128" className="uw-markpos"><path className="uw-draw" pathLength={1} d="M11 0V66a37 37 0 0 0 74 0V20" stroke="#D4FF3A" strokeWidth={22} fill="none" /></svg>
        <div className="uw-b">
          <svg aria-hidden="true" viewBox="-4 -10 124 128" className="uw-markpos" style={{ overflow: 'visible' }}>
            <path d="M11 0V66a37 37 0 0 0 74 0V52" stroke="#0B0B0F" strokeWidth={22} fill="none" />
            <path className="uw-piece" d="M85 52V19.7" stroke="#6B4DFF" strokeWidth={22} fill="none" />
            <path className="uw-spark" d="M110 44l14 6M112 28l16-2M104 12l10-12" stroke="#0B0B0F" strokeWidth={4} fill="none" />
          </svg>
          <svg aria-hidden="true" viewBox={WORDMARK_VIEWBOX} fill="none" strokeWidth={20} className="uw-word" dangerouslySetInnerHTML={{ __html: wordmarkAnimated('#0B0B0F', '#6B4DFF') }} />
          <p className="uw-fade uw-tag">Edit anywhere.<br />No strings attached.</p>
          <svg aria-hidden="true" viewBox="0 0 390 20" className="uw-bar">
            <path d="M115 10H275" stroke="#0B0B0F" strokeOpacity={0.18} strokeWidth={6} fill="none" />
            <path className={loaded ? '' : 'uw-load'} pathLength={1} d="M115 10H275" stroke="#0B0B0F" strokeWidth={6} fill="none" style={loaded ? { strokeDasharray: 'none' } : undefined} />
          </svg>
          <span className="uw-fade uw-cap">{t('splash.loading')}</span>
        </div>
      </div>
    </div>
  );
}
