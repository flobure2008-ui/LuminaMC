import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles/glass.css';

if (window.luminaAPI?.lowPowerPreview === true) {
  document.documentElement.classList.add('lumina-low-power');
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
