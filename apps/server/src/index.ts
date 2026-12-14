import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { SupabaseRepo } from './db/supabase-repo';
import { env } from './env';
import { RoomManager } from './rooms/room-manager';
import { parseAllowedOrigins } from './ws/origins';
import { registerWsHandler } from './ws/ws-handler';

const startedAtMs = Date.now();

const app = Fastify({
  logger: { level: env.NODE_ENV === 'production' ? 'info' : 'warn' },
  // Render terminates TLS in front of us; without this every request looks
  // like it came from the proxy's address and per-IP limits misfire.
  trustProxy: env.NODE_ENV === 'production',
});

const repo = new SupabaseRepo({
  url: env.SUPABASE_URL,
  secretKey: env.SUPABASE_SECRET_KEY,
});
const rooms = new RoomManager({ repo, dailyRepo: repo });
const allowedOrigins = parseAllowedOrigins(env.CORS_ORIGIN);

// Rows orphaned by a crash or a Render restart are unreadable anyway; clear them.
void repo.pruneStaleLiveProgress(new Date(Date.now() - 60 * 60 * 1000).toISOString());

await app.register(cors, {
  origin: allowedOrigins,
  credentials: false,
});
await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

app.get('/', async () => ({
  service: 'numerarush-server',
  status: 'ok',
  health: '/healthz',
}));

app.get('/healthz', async () => ({
  status: 'ok',
  activeRooms: rooms.activeRoomCount,
  activeConnections: wsMetrics.activeConnections,
  uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
  memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
}));

const wsMetrics = registerWsHandler(app, { repo, rooms, allowedOrigins });

const idleSweeper = setInterval(() => {
  rooms.sweepIdleRooms();
}, 60_000);
idleSweeper.unref();

const shutdown = async (signal: string): Promise<void> => {
  app.log.info(`Received ${signal}, shutting down`);
  clearInterval(idleSweeper);
  rooms.destroyAll();
  await app.close();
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
