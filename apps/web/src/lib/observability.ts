import * as Sentry from '@sentry/react';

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
  });
}

export function captureError(error: unknown, context: Record<string, string> = {}): void {
  console.error('[ui] error', error, context);
  Sentry.captureException(error, { tags: context });
}
