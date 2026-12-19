import React, { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { LocaleProvider } from './i18n';
import { AppUpdates } from './AppUpdates';
import { App } from './App';
import './styles/glass.css';

function StartupComplete() {
  useEffect(() => { document.getElementById('boot-screen')?.remove(); }, []);
  return null;
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <LocaleProvider><AppUpdates><App /></AppUpdates></LocaleProvider>
    <StartupComplete />
  </React.StrictMode>
);
