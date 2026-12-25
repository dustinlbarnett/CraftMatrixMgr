import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import '@fontsource-variable/dm-sans/opsz.css';
import '@fontsource-variable/dm-sans/opsz-italic.css';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/outfit';
import App from './App.tsx';
import './index.css';

if (import.meta.env.PROD) {
  registerSW({immediate: true});
} else if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      if (registration.active?.scriptURL.includes('dev-sw.js') || registration.installing?.scriptURL.includes('dev-sw.js') || registration.waiting?.scriptURL.includes('dev-sw.js')) {
        void registration.unregister();
      }
    }
  });
  if ('caches' in window) {
    void caches.keys().then((keys) => {
      for (const key of keys) {
        if (key.startsWith('workbox-')) {
          void caches.delete(key);
        }
      }
    });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
