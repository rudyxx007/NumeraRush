import { PowerSyncDatabase, createConsoleLogger } from '@powersync/web';
import { PowerSyncConnector } from './powersync-connector';
import { AppSchema } from './powersync-schema';

export const powerSyncDb = new PowerSyncDatabase({
  schema: AppSchema,
  database: { dbFilename: 'numera-rush.sqlite', vfs: 'auto' },
  // Dev builds get console output for worker, auth and sync-stream errors; production stays quiet.
  ...(import.meta.env.DEV ? { logger: createConsoleLogger() } : {}),
});

let connection: Promise<void> | null = null;

/**
 * Connect once on startup. A failure (missing PowerSync/Supabase credentials)
 * must not break gameplay: the UI degrades to an empty local replica.
 */
function hasUsablePowerSyncUrl(value: string | undefined): boolean {
  if (!value || value.includes('<')) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * PowerSync SQLite runs on WebAssembly. Some headless environments have no
 * WebAssembly global, so the worker would throw before it can fail cleanly.
 * Treat that like a missing URL: warn once and degrade to empty panels.
 */
function hasWebAssembly(): boolean {
  return typeof WebAssembly !== 'undefined';
}

export function initPowerSync(): Promise<void> {
  const endpoint = import.meta.env.VITE_POWERSYNC_URL as string | undefined;
  if (!hasUsablePowerSyncUrl(endpoint)) {
    console.warn(
      '[powersync] No usable VITE_POWERSYNC_URL — live panels stay empty instead of retrying.',
    );
    return Promise.resolve();
  }

  if (!hasWebAssembly()) {
    console.warn(
      '[powersync] WebAssembly is not available — live panels stay empty instead of retrying.',
    );
    return Promise.resolve();
  }

  connection ??= (async () => {
    try {
      await powerSyncDb.connect(new PowerSyncConnector());
    } catch (error) {
      console.error('[powersync] failed to connect; live panels stay empty', error);
    }
  })();
  return connection;
}
