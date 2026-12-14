import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { SupabaseRepo } from './db/supabase-repo';
import { env } from './env';
import { HealthProbe, REQUIRED_TABLES } from './health';
import { counters, initObservability, logEvent, renderMetrics, reportError } from './observability';
import { RoomManager } from './rooms/room-manager';
import { parseAllowedOrigins } from './ws/origins';
import { registerWsHandler } from './ws/ws-handler';

initObservability();

const startedAtMs = Date.now();
const SHUTDOWN_TIMEOUT_MS = 8_000;

const app = Fastify({
  logger: { level: env.NODE_ENV === 'production' ? 'info' : 'warn' },
  // Render terminates TLS in front of us; without this every request looks
  // like it came from the proxy's address and per-IP limits misfire.
  trustProxy: env.NODE_ENV === 'production',
  disableRequestLogging: true,
});

const repo = new SupabaseRepo({
  url: env.SUPABASE_URL,
  secretKey: env.SUPABASE_SECRET_KEY,
});
const rooms = new RoomManager({ repo, dailyRepo: repo });
const allowedOrigins = parseAllowedOrigins(env.CORS_ORIGIN);
const healthProbe = new HealthProbe({
  url: env.SUPABASE_URL,
  secretKey: env.SUPABASE_SECRET_KEY,
  powersyncUrl: env.POWERSYNC_URL,
});
let shuttingDown = false;

// Rows orphaned by a crash or a Render restart are unreadable anyway; clear them.
void repo.pruneStaleLiveProgress(new Date(Date.now() - 60 * 60 * 1000).toISOString());

app.addHook('onRequest', async (request) => {
  (request as unknown as { startedAt: number }).startedAt = Date.now();
});

// One structured line per request, with a stable shape for log search.
app.addHook('onResponse', async (request, reply) => {
  counters.httpRequests += 1;
  if (reply.statusCode >= 500) counters.http5xx += 1;
  const startedAt = (request as unknown as { startedAt?: number }).startedAt ?? Date.now();
  app.log.info({
    event: 'http_request',
    requestId: request.id,
    method: request.method,
    route: request.routeOptions?.url ?? request.url,
    status: reply.statusCode,
    durationMs: Date.now() - startedAt,
  });
});

app.setErrorHandler((error, request, reply) => {
  if (reply.statusCode < 500) {
    reply.send(error);
    return;
  }
  counters.http5xx += 1;
  reportError(error, { area: 'http', operation: request.method });
  void reply.code(500).send({ error: 'internal_error', requestId: request.id });
});

await app.register(cors, {
  origin: allowedOrigins,
  credentials: false,
});
await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

app.get('/', async () => ({
  service: 'numerarush-server',
  status: 'ok',
  health: '/healthz',
  metrics: '/metrics',
}));

app.get('/healthz', async (_request, reply) => {
  if (shuttingDown) {
    return reply.code(503).send({ status: 'shutting_down' });
  }

  const report = await healthProbe.check();
  const body = {
    status: report.ok ? 'ok' : 'degraded',
    activeRooms: rooms.activeRoomCount,
    activeConnections: wsMetrics.activeConnections,
    uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
    memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    database: report.database,
    powersync: report.powersync,
    checkedAt: report.checkedAt,
  };

  // A missing table or an unreachable replica must show up as a failed check,
  // so the uptime monitor goes red instead of the feature failing in silence.
  return reply.code(report.ok ? 200 : 503).send(body);
});

app.get('/metrics', async (_request, reply) => {
  void reply.type('text/plain; version=0.0.4; charset=utf-8');
  return renderMetrics({
    numerarush_active_rooms: rooms.activeRoomCount,
    numerarush_active_connections: wsMetrics.activeConnections,
    numerarush_memory_rss_bytes: process.memoryUsage().rss,
  });
});

const wsMetrics = registerWsHandler(app, { repo, rooms, allowedOrigins });

const idleSweeper = setInterval(() => {
  rooms.sweepIdleRooms();
}, 60_000);
idleSweeper.unref();

const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(idleSweeper);
  logEvent('shutdown_started', { signal });

  // Stop accepting work, tell clients to come back, then let the last DB
  // writes finish. Render sends SIGTERM and kills the process after ~30 s.
  wsMetrics.closeAll(1001, 'Server restarting');
  rooms.destroyAll();
  await Promise.race([
    (async () => {
      await rooms.drainProgress();
      await app.close();
    })(),
    new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS)),
  ]).catch((error: unknown) => {
    reportError(error, { area: 'shutdown' });
  });

  logEvent('shutdown_finished', { signal });
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(`NumeraRush server listening on ${env.HOST}:${env.PORT}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

// Report the schema state at boot, so a forgotten migration appears in the
// first log line instead of in a user's complaint. This never blocks startup.
void healthProbe.check().then((report) => {
  if (report.database.ok) {
    logEvent('schema_ok', { tables: REQUIRED_TABLES.length });
    return;
  }
  logEvent('schema_check_failed', {
    missingTables: report.database.missing,
    detail: report.database.detail,
  });
});
