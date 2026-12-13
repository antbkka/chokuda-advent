import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/globals.css';
import './styles/cities.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/boxes.css';
import './styles/brand.css';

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
