import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';
import { registerWebMcpTools } from './utils/webMcp';

// Activa las hojas de estilo de fuentes sin usar onload inline (compatible con CSP)
document.querySelectorAll<HTMLLinkElement>('link[data-async-style]').forEach((link) => {
  link.media = 'all';
});

const rootEl = document.getElementById('root') as HTMLElement;
const app = (
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

if (rootEl.hasChildNodes()) {
  ReactDOM.hydrateRoot(rootEl, app);
} else {
  ReactDOM.createRoot(rootEl).render(app);
}

registerWebMcpTools();
