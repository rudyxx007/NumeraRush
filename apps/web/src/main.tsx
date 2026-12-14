import { PowerSyncContext } from '@powersync/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initObservability } from './lib/observability';
import { initPowerSync, powerSyncDb } from './lib/powersync-db';
import './index.css';

// Start error reporting before any React code can throw.
initObservability();

/**
 * The replica needs a worker and a WASM download. Start it after the first
 * paint, so the lobby is interactive before that work begins.
 */
function startReplicaWhenIdle(): void {
  const start = (): void => {
    void initPowerSync();
  };
  const schedule =
    window.requestIdleCallback ??
    ((callback: IdleRequestCallback) => window.setTimeout(() => callback({} as IdleDeadline), 800));
  schedule(start, { timeout: 2_500 });
}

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

window.addEventListener('load', startReplicaWhenIdle, { once: true });
