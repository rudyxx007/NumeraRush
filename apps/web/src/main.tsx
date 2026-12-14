import { PowerSyncContext } from '@powersync/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initPowerSync, powerSyncDb } from './lib/powersync-db';
import './index.css';

void initPowerSync();

// Production only: a stale service worker during local development is a trap.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Offline support is optional; the app works without it.
    });
  });
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root container #root is missing from index.html');
}

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <PowerSyncContext.Provider value={powerSyncDb}>
        <App />
      </PowerSyncContext.Provider>
    </ErrorBoundary>
  </StrictMode>,
);
