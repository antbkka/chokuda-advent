import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { init, miniApp } from '@telegram-apps/sdk-react';
import './styles/tokens.css';
import './styles/globals.css';
import './styles/cities.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/boxes.css';
import './styles/brand.css';

// Initialize Telegram independently of initData. Telegram can briefly expose
// the WebApp bridge before launch parameters are populated on iOS resume.
try {
  init();
} catch (error) {
  console.warn('Telegram SDK initialization failed.', error);
}
try {
  miniApp.mount();
} catch (error) {
  console.warn('Telegram Mini App mount failed.', error);
}
try {
  miniApp.ready();
} catch (error) {
  console.warn('Telegram early-ready signal failed.', error);
}

// Telegram on iOS can preserve a suspended WKWebView when the Mini App is
// closed and opened again. Refresh only when that WebView is actually resumed.
if (typeof window !== 'undefined' && window.Telegram?.WebApp) {
  let hiddenAt: number | null = null;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    if (hiddenAt !== null) {
      const wasHiddenFor = Date.now() - hiddenAt;
      hiddenAt = null;
      if (wasHiddenFor > 1_500) window.location.reload();
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload();
  });
}

const rootElement = document.getElementById('root')!;

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
