import * as Sentry from '@sentry/react';

/**
 * PowerSync's WASM SQLite worker throws `WebAssembly is not defined` in
 * headless CI browsers. That worker runs before our own startup guard, and
 * the app already degrades to empty live panels, so this one error is noise.
 */
const IGNORED_PATTERNS = ['WebAssembly is not defined'];

/**
 * The browser sends errors only when a DSN is configured (Vercel env var).
 * Any Sentry-compatible service works, including Better Stack.
 */
export function initObservability(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return;

  Sentry.init({
    dsn,
    environment:
      (import.meta.env.VITE_SENTRY_ENVIRONMENT as string | undefined) || import.meta.env.MODE,
    release: (import.meta.env.VITE_SENTRY_RELEASE as string | undefined) || undefined,
    tracesSampleRate: 0.1,
    // The demo-clip workflow and CI run headless browsers against production.
    // Their errors are test noise, not player errors, so drop them here.
    beforeSend(event) {
      const headers = event.request?.headers ?? {};
      const userAgent = headers['user-agent'] ?? headers['User-Agent'] ?? '';
      if (userAgent.includes('HeadlessChrome')) return null;
      const message = event.exception?.values?.[0]?.value ?? event.message ?? '';
      if (IGNORED_PATTERNS.some((pattern) => message.includes(pattern))) return null;
      return event;
    },
  });
}

export function captureError(error: unknown, context: Record<string, string> = {}): void {
  console.error('[ui] error', error, context);
  Sentry.captureException(error, { tags: context });
}
