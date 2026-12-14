import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../commands/store';
import { initStorage } from '../io/storage';
import { takeSharedFiles } from '../io/inbox';
import { detectCaps, type DeviceCaps } from '../util/caps';
import { logError } from '../util/log';
import { useT } from '../i18n';
import { Splash } from '../ui/Splash';
import { Library } from '../ui/Library';
import { Develop } from '../ui/Develop';
import { Paint } from '../ui/paint/Paint';
import { Video } from '../ui/video/Video';
import { Motion } from '../ui/motion/Motion';
import { Settings, SPLASH_KEY } from '../ui/Settings';

export function App() {
  const t = useT();
  const screen = useApp((s) => s.screen);
  const toast = useApp((s) => s.toast);
  const [loaded, setLoaded] = useState(false);
  const [caps, setCaps] = useState<DeviceCaps | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [showSplash, setShowSplash] = useState(() => { try { return localStorage.getItem(SPLASH_KEY) !== 'off'; } catch { return true; } });

  useEffect(() => {
    document.documentElement.lang = t.lang;
    (async () => {
      try {
        await initStorage();
        setCaps(await detectCaps());
        if (new URLSearchParams(location.search).get('share') === '1') {
          history.replaceState(null, '', location.pathname);
          const files = await takeSharedFiles();
          const { importPhoto, open } = useApp.getState();
          let last: string | null = null;
          for (const f of files) { try { last = await importPhoto(f); } catch (err) { logError('share-import', err); } }
          if (last) await open(last);
        }
      } catch (err) { logError('startup', err); }
      setLoaded(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // System back: workspace → Library, Library → leave the app.
  useEffect(() => {
    if (screen !== 'library') {
      window.history.pushState({ uw: screen }, '');
      const onPop = () => { const s = useApp.getState(); if (s.screen === 'develop' || s.screen === 'paint' || s.screen === 'motion' || s.screen === 'video') void s.close(); else s.go('library'); };
      window.addEventListener('popstate', onPop);
      return () => window.removeEventListener('popstate', onPop);
    }
    setRefresh((n) => n + 1);
  }, [screen]);

  const done = useCallback(() => setShowSplash(false), []);

  return (
    <>
      {loaded && screen === 'library' && <Library refreshKey={refresh} />}
      {loaded && screen === 'develop' && <Develop caps={caps} />}
      {loaded && screen === 'paint' && <Paint />}
      {loaded && screen === 'motion' && <Motion />}
      {loaded && screen === 'video' && <Video />}
      {loaded && screen === 'settings' && <Settings caps={caps} />}
      {showSplash && <Splash loaded={loaded} onDone={done} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}
