# Operations

## Database migrations

SQL lives in `infra/supabase/` and every file is re-runnable (`CREATE TABLE IF
NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).

### Option A: run through the API

```bash
SUPABASE_ACCESS_TOKEN=sbp_xxx SUPABASE_PROJECT_REF=aazwpxoapwnosbmjwwgx pnpm migrate
```

`pnpm migrate` applies every `.sql` file in name order through the Supabase
Management API and stops at the first failure. Get the token from Supabase ->
Account -> Access Tokens. Add both variables to CI as secrets to run it on
deploy.

### Option B: paste into the SQL editor

Open the project -> SQL Editor -> paste `infra/supabase/001_init.sql`, run it,
then `002_daily_solves.sql`, then `003_match_replays.sql`. All are safe to run
twice.

`match_replays` is intentionally **not** in the `/healthz` required-table list:
a missing replay table costs one feature, not the game, and the probe must not
flip to 503 the moment this migration is pending. A failed replay write still
raises `numerarush_db_write_failures_total` and reaches the error reporter.

### Verify

```bash
curl -s https://numerarush.onrender.com/healthz | jq .database
```

Expect `"ok": true` and an empty `missing` list. A 503 means at least one
required table is absent and the response names it.

## Health endpoints

| Route | Purpose | Failure signal |
|---|---|---|
| `GET /healthz` | Tables, PowerSync reachability, rooms, connections, memory | 503 when a table or PowerSync check fails; 503 while shutting down |
| `GET /metrics` | Prometheus counters and gauges | Scrape for error-rate alerts |

The schema check is cached for 30 seconds. After a migration, wait 30 seconds
before you trust a green check.

## Deploys and shutdown

On `SIGTERM` the server:

1. marks itself shutting down, so `/healthz` answers 503 and the load balancer
   stops sending new traffic;
2. closes every WebSocket with code 1001 (`going away`), so clients reconnect;
3. waits for queued `live_progress` writes, then closes the HTTP server;
4. exits after at most 8 seconds.

Render sends `SIGTERM` and kills the process after about 30 seconds, so the 8
second cap is inside the window.

## Backup and restore

Supabase runs daily automatic backups on the Free plan with a shorter window
than paid plans. Do not rely on them alone.

### Nightly logical backup

Run from a machine with `pg_dump` (use the direct connection string from
Supabase -> Settings -> Database, not the pooler):

```bash
pg_dump "$SUPABASE_DB_URL" --no-owner --no-privileges -Fc \
  -f "numerarush-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

Keep the file off the database host (for example in cloud storage). The data is
small: four tables, all append-only except `player_stats` and `daily_solves`.

### Restore drill

Do this once per quarter, into a scratch project, never over production:

```bash
createdb numerarush_drill
pg_restore --no-owner --no-privileges -d numerarush_drill numerarush-YYYYMMDD.dump
psql numerarush_drill -c "select count(*) from player_stats;"
psql numerarush_drill -c "select count(*) from daily_solves;"
```

Then point a local server at the scratch project with `SUPABASE_URL` and
`SUPABASE_SECRET_KEY` and check that `/healthz` is green and the lobby loads.

### Recovery order

1. Restore `001_init.sql` and `002_daily_solves.sql` first: they create the
   tables and the `record_match_elo_tx` function.
2. Restore the dump with `pg_restore --data-only` if the schema already exists.
3. Re-check `/healthz`; it names any table that is still missing.
4. Check `player_stats` row count against the backup before you reopen the app.

### If the database is unreachable

The server keeps running: matches finish in memory and failed writes are logged
and counted, not retried. `/healthz` returns 503, so the monitor alerts. Fix the
database, then restart the server so `pruneStaleLiveProgress` and the schema
check run again.
