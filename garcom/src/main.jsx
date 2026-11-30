import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import './estilos/app.css';

createRoot(document.getElementById('raiz')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/**
 * PWA (instalável, abre sem internet): só no build (em dev o Vite muda os arquivos o tempo todo)
 * e em página segura (https ou localhost; pela rede local em http o navegador não deixa).
 */
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', async () => {
    try {
      const registro = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
      await navigator.serviceWorker.ready;
      const urls = performance.getEntriesByType('resource').map((r) => r.name);
      (registro.active ?? navigator.serviceWorker.controller)?.postMessage({ tipo: 'cachear', urls });
    } catch {
      // sem worker: o app funciona online; a fila continua no IndexedDB
    }
  });
}
