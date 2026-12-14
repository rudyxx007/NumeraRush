import * as Sentry from '@sentry/node';
import { env } from './env';

/**
 * One place for every signal the server emits.
 *
 * Sentry (or any Sentry-compatible service, such as Better Stack) is optional:
 * without SENTRY_DSN the reporter stays local and only writes structured logs,
 * so local runs and tests need no account.
 */
export const counters = {
  httpRequests: 0,
  http5xx: 0,
  wsErrors: 0,
  dbWriteFailures: 0,
  dbReadFailures: 0,
  dbChecksFailed: 0,
};

export function initObservability(): void {
  if (!env.SENTRY_DSN) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV,
    release: process.env.RENDER_GIT_COMMIT ?? undefined,
    tracesSampleRate: 0.1,
  });
}

/** JSON on one line, so a log search can find it and count it. */
export function logEvent(event: string, fields: Record<string, unknown> = {}): void {
  try {
    console.log(JSON.stringify({ event, time: new Date().toISOString(), ...fields }));
  } catch {
    console.log(`[log] ${event}`);
  }
}

export function reportError(
  error: unknown,
  context: { area: string; operation?: string; table?: string; handled?: boolean } = {
    area: 'server',
  },
): void {
  const message = error instanceof Error ? error.message : String(error);

  if (context.area === 'database') {
    if (context.operation === 'read') counters.dbReadFailures += 1;
    else counters.dbWriteFailures += 1;
  }
  if (context.area === 'ws') counters.wsErrors += 1;

  logEvent('error', {
    area: context.area,
    operation: context.operation ?? null,
    table: context.table ?? null,
    message,
  });

  Sentry.captureException(error, {
    tags: {
      area: context.area,
      ...(context.operation ? { operation: context.operation } : {}),
      ...(context.table ? { table: context.table } : {}),
    },
  });
}

/** Prometheus text format: scrape it, chart it, alert on the ratio. */
export function renderMetrics(extra: Record<string, number> = {}): string {
  const lines: string[] = [];
  const add = (name: string, help: string, value: number): void => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name} ${value}`);
  };

  add('numerarush_uptime_seconds', 'Seconds since the process started', process.uptime());
  add('numerarush_http_requests_total', 'HTTP requests served', counters.httpRequests);
  add('numerarush_http_5xx_total', 'HTTP responses with status 500 or higher', counters.http5xx);
  add('numerarush_ws_errors_total', 'WebSocket errors caught by the handler', counters.wsErrors);
  add(
    'numerarush_db_write_failures_total',
    'Database write failures that were logged and swallowed',
    counters.dbWriteFailures,
  );
  add(
    'numerarush_db_read_failures_total',
    'Database read failures that were logged and swallowed',
    counters.dbReadFailures,
  );
  add(
    'numerarush_db_check_failures_total',
    'Failed startup and health schema checks',
    counters.dbChecksFailed,
  );
  for (const [name, value] of Object.entries(extra)) {
    add(name, 'Server gauge', value);
  }

  return `${lines.join('\n')}\n`;
}
