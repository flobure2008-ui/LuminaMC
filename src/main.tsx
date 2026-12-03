import React from 'react';
import ReactDOM from 'react-dom/client';
import { LocaleProvider } from './i18n';
import { AppUpdates } from './AppUpdates';
import { App } from './App';
import './styles/glass.css';

if (window.luminaAPI?.lowPowerPreview === true) {
  document.documentElement.classList.add('lumina-low-power');
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <LocaleProvider><AppUpdates><App /></AppUpdates></LocaleProvider>
  </React.StrictMode>
);
