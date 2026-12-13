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

const rootElement = document.getElementById('root')!;
rootElement.dataset.appMounted = 'true';

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
