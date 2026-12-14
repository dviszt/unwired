import { createRoot } from 'react-dom/client';
import './theme/fonts';
import './theme/global.css';
import { App } from './app/App';
import { logError } from './util/log';

window.addEventListener('error', (e) => logError('window', e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => logError('promise', e.reason));

createRoot(document.getElementById('root')!).render(<App />);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // Updates: check when the app opens, when it returns to the foreground and hourly. A new version takes over at once;
  // the page reloads only after the current project has been saved.
  import('virtual:pwa-register').then(({ registerSW }) => {
    registerSW({
      immediate: true,
      onRegisteredSW(_url, reg) {
        if (!reg) return;
        const check = () => { if (navigator.onLine) void reg.update().catch(() => {}); };
        setInterval(check, 60 * 60 * 1000);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      }
    });
  }).catch((err) => logError('sw', err));
}
