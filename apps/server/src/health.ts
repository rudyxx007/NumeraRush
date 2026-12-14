import { type SupabaseClient, createClient } from '@supabase/supabase-js';
import { isSupabaseConfigured } from './env';
import { counters, logEvent } from './observability';

/**
 * Tables the server writes to. A missing table used to fail silently: the
 * uptime monitor stayed green while the daily leaderboard stayed empty.
 */
export const REQUIRED_TABLES = [
  'player_stats',
  'match_results',
  'live_progress',
  'daily_solves',
] as const;

export interface CheckResult {
  ok: boolean;
  detail: string;
}

export interface HealthReport {
  ok: boolean;
  database: CheckResult & { missing: string[] };
  powersync: CheckResult;
  checkedAt: string;
  cached: boolean;
}

export interface HealthProbeOptions {
  url: string;
  secretKey: string;
  powersyncUrl: string;
  timeoutMs?: number;
  cacheMs?: number;
  now?: () => number;
}

const DEFAULT_TIMEOUT_MS = 4_000;
const DEFAULT_CACHE_MS = 30_000;

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Checks the live database and the PowerSync endpoint. Results are cached so a
 * monitor that pings every few seconds does not turn into a load test.
 */
export class HealthProbe {
  private readonly client: SupabaseClient | null;
  private readonly powersyncUrl: string;
  private readonly timeoutMs: number;
  private readonly cacheMs: number;
  private readonly now: () => number;
  private cached: HealthReport | null = null;
  private cachedAt = 0;

  constructor(options: HealthProbeOptions) {
    this.powersyncUrl = options.powersyncUrl.trim();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.cacheMs = options.cacheMs ?? DEFAULT_CACHE_MS;
    this.now = options.now ?? (() => Date.now());
    this.client = isSupabaseConfigured
      ? createClient(options.url, options.secretKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;
  }

  async check(): Promise<HealthReport> {
    const at = this.now();
    if (this.cached && at - this.cachedAt < this.cacheMs) {
      return { ...this.cached, cached: true };
    }

    const database = await this.checkDatabase();
    const powersync = await this.checkPowerSync();
    const report: HealthReport = {
      ok: database.ok && powersync.ok,
      database,
      powersync,
      checkedAt: new Date(at).toISOString(),
      cached: false,
    };

    if (!report.ok) {
      counters.dbChecksFailed += 1;
      logEvent('health_check_failed', {
        missingTables: database.missing,
        database: database.detail,
        powersync: powersync.detail,
      });
    }

    this.cached = report;
    this.cachedAt = at;
    return report;
  }

  private async checkDatabase(): Promise<HealthReport['database']> {
    const client = this.client;
    if (!client) {
      return { ok: true, detail: 'skipped: Supabase is not configured (dev mode)', missing: [] };
    }

    const missing: string[] = [];
    const failures: string[] = [];

    for (const table of REQUIRED_TABLES) {
      try {
        const { error } = await withTimeout(
          (async () => client.from(table).select('*', { head: true, count: 'exact' }).limit(1))(),
          this.timeoutMs,
        );
        if (error) {
          missing.push(table);
          failures.push(`${table}: ${error.message}`);
        }
      } catch (error) {
        missing.push(table);
        failures.push(`${table}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (missing.length === 0) {
      return { ok: true, detail: `all ${REQUIRED_TABLES.length} tables reachable`, missing };
    }
    return { ok: false, detail: failures.join('; '), missing };
  }

  private async checkPowerSync(): Promise<CheckResult> {
    if (!this.powersyncUrl) {
      return { ok: true, detail: 'skipped: POWERSYNC_URL is not set' };
    }
    try {
      const response = await fetch(this.powersyncUrl, {
        method: 'HEAD',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      // Any HTTP answer below 500 means the service is listening.
      if (response.status >= 500) {
        return { ok: false, detail: `PowerSync returned HTTP ${response.status}` };
      }
      return { ok: true, detail: `PowerSync answered HTTP ${response.status}` };
    } catch (error) {
      return {
        ok: false,
        detail: `PowerSync unreachable: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}
