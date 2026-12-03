import React from 'react';
import ReactDOM from 'react-dom/client';
import { LocaleProvider } from './i18n';
import { AppUpdates } from './AppUpdates';
import { App } from './App';
import './styles/glass.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <LocaleProvider><AppUpdates><App /></AppUpdates></LocaleProvider>
  </React.StrictMode>
);
