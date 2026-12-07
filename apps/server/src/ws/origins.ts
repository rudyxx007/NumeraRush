/**
 * Browsers send an Origin without a trailing slash, so a dashboard value like
 * `https://app.example/` never matches unless it is normalized. Accepts a
 * comma-separated list and keeps `*` as-is.
 */
export function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}
