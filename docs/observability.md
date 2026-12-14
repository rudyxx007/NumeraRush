# Observability

Goal: learn about a broken feature from an alert, not from a player. The uptime
monitor stayed green while the daily leaderboard was broken, because a missing
table only appeared as a failed write in a log nobody read.

## What the code already does

Server (`apps/server`):

- One JSON log line per HTTP request: `event: "http_request"`, `requestId`,
  `method`, `route`, `status`, `durationMs`.
- `reportError()` in `src/observability.ts` logs `event: "error"` and sends the
  exception to Sentry when `SENTRY_DSN` is set.
- Every swallowed database failure goes through `reportError()` with
  `area: "database"` and the table name, and increments a counter.
- WebSocket message, socket and shutdown errors are reported the same way.
- `GET /metrics` returns Prometheus text format, including
  `numerarush_http_5xx_total` and `numerarush_db_write_failures_total`.
- `GET /healthz` checks the four required tables and the PowerSync endpoint.
  It answers **503** when a table is missing, so the uptime monitor goes red.
  The result is cached for 30 seconds.
- Startup logs `schema_ok` or `schema_check_failed` with the missing table
  names, so a forgotten migration is visible in the first log line.

Web (`apps/web`):

- `initObservability()` in `src/lib/observability.ts` starts Sentry when
  `VITE_SENTRY_DSN` is set; without it, nothing is sent.
- The error boundary reports render errors, and production builds upload
  source maps only in CI, then delete the map files.

## Which service

Tested options in December 2026:

| Service | Errors | Logs | Metrics | Error-rate alert | Free tier |
|---|---|---|---|---|---|
| **Better Stack** | Sentry-compatible SDK, source maps, 90-day retention | 3 GB, 3 days | Yes | Threshold and anomaly | 100k errors/month, unlimited seats |
| Sentry | Best error triage | 5 GB | 5 GB | Metric monitors (20 on free) | 5k errors/month, 1 user |
| Grafana Cloud | Faro (weaker triage) | 50 GB, 14 days | Prometheus | PromQL rules | 50 GB logs, 3 users |
| PostHog | 100k errors/month | 10 GB | Basic | Issue and spike alerts | 1 project |

**Pick Better Stack** for this app. It is the only option that covers errors,
logs, metrics and error-rate alerts on one free tier with unlimited seats, and
its SDK is Sentry-compatible, so the code above needs no change. Use Sentry
instead if error triage quality matters more than the single free user.

### Is Grafana the more powerful choice?

Partly. Grafana is genuinely open source: Grafana OSS, Loki, Mimir, Tempo and
Alloy are free software, and you may self-host them. But free software is not a
free service: Grafana's own sizing guide asks for 2–4 GB of RAM and 2 cores for
the smallest useful stack, plus disk that grows with the logs. On Render that is
a paid instance, so "self-host Grafana" is not a zero-cost option.

Grafana Cloud Free (no card) is a real free tier: 10k active metric series,
50 GB of logs, 50 GB of traces, 14-day retention, Application Observability up
to 2,232 host hours per month, and Frontend Observability up to 50k sessions.
Its dashboards, PromQL alerting and log search are stronger than Better Stack's.
Two things hold it back *for this codebase*:

- Error tracking there is Faro (browser) and OpenTelemetry (server). That means
  replacing the Sentry SDK calls in `observability.ts` and adding a collector.
  The Faro path has no issue workflow like Sentry's: browser errors are grouped,
  server errors arrive as log lines and failed spans.
- It is two products to wire (Application + Frontend Observability) plus an
  Alloy/collector process, so there are more moving parts to keep alive.

So the honest summary is: Grafana Cloud is the stronger platform for metrics,
dashboards and log search, and the weaker fit for error triage of this app. If you
want it, the server already exposes Prometheus text at `/metrics`, so metrics
can be sent with Alloy today, and the error calls would need an OTel exporter.
Nothing in the app names Better Stack, so that swap stays possible.

## Setup steps

Steps 1-4 are done. Better Stack holds two Errors applications:

- `NumeraRush API` (platform `fastify_errors`), used by `SENTRY_DSN` on Render.
- `NumeraRush Web` (platform `react_errors`), used by `VITE_SENTRY_DSN` on Vercel.

Its Sentry-compatible DSN accepts normal Sentry envelopes, so the existing SDK
calls work unchanged. Neither app uses `SENTRY_AUTH_TOKEN`: that plugin uploads
source maps to sentry.io itself, so leave it unset to keep the build plain.

To repeat or move this setup:

1. Create a Better Stack account and an **Errors** project. Copy its DSN.
   (Or create a Sentry project; the steps are the same.)
2. Render, service `numerarush` -> Environment:
   - `SENTRY_DSN` = the DSN
   - `SENTRY_ENVIRONMENT` = `production`
   - `POWERSYNC_URL` = the same value as `VITE_POWERSYNC_URL`
3. Vercel, project `numera-rush` -> Settings -> Environment Variables:
   - `VITE_SENTRY_DSN` = the browser DSN
   - `VITE_SENTRY_ENVIRONMENT` = `production`
4. Redeploy both services.
5. Connect Render's log stream to Better Stack (Render -> Settings -> Log
   Streams -> HTTPS endpoint) if you want request logs in the same place.
6. Create the alerts:
   - **Uptime**: `https://numerarush.onrender.com/healthz` every 1 minute,
     alert after 2 failures. This now covers a missing table.
   - **Error rate**: `numerarush_http_5xx_total / numerarush_http_requests_total`
     above 2% for 5 minutes. Scrape `https://numerarush.onrender.com/metrics`.
   - **Failed writes**: `numerarush_db_write_failures_total` increased by more
     than 5 in 10 minutes. This is the alert that would have caught the missing
     `daily_solves` table on day one.
   - **Frontend**: any new error issue in the browser project.
7. Send every alert to email and to a chat channel you actually read.

### UptimeRobot today

The uptime monitor is `NumeraRush API` on `https://numerarush.onrender.com/healthz`,
checked every 5 minutes. The current UptimeRobot page has no separate
"Alert Contacts" page and no test button. Contacts live in the monitor edit page
under **Notifications and alerts**: tick **E-mail**, then **Save changes**. To
prove delivery without touching the real monitor, make a second monitor on a URL
that always fails, watch the e-mail arrive, then delete that monitor.

## Privacy

The SDK runs with default PII fields off and no request bodies. Player names are
the only personal data in a log line; user ids are anonymous Supabase ids.
