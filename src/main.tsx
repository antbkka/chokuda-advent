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
import './styles/adaptive-fixes.css';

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

const rootElement = document.getElementById('root')!;

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
