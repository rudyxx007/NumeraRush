import {
  ClientMessageSchema,
  type ErrorCode,
  STARTING_ELO,
  type ServerMessage,
} from '@numera/shared';
import type { FastifyInstance } from 'fastify';
import type { ISupabaseRepo } from '../db/supabase-repo';
import { env } from '../env';
import type { RoomManager } from '../rooms/room-manager';
import type { SocketSink } from '../rooms/types';

const RATE_LIMIT_MAX_MESSAGES = 30;
const RATE_LIMIT_WINDOW_MS = 1000;
const RATE_LIMIT_MAX_STRIKES = 3;
const DEFAULT_AUTH_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_CONNECTIONS_PER_IP = 20;

interface ConnectionState {
  userId: string | null;
  playerName: string;
  elo: number;
  roomCode: string | null;
}

export interface WsHandlerDeps {
  repo: ISupabaseRepo;
  rooms: RoomManager;
  allowedOrigins: string[];
  authTimeoutMs?: number;
  maxConnectionsPerIp?: number;
}

export interface WsMetrics {
  readonly activeConnections: number;
}

/**
 * Authenticated WebSocket route. Messages are handled strictly in order: auth
 * resolves before any queued gameplay message is processed, and gameplay
 * messages are rejected until AUTH succeeds.
 */
export function registerWsHandler(app: FastifyInstance, deps: WsHandlerDeps): WsMetrics {
  const authTimeoutMs = deps.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
  const maxConnectionsPerIp = deps.maxConnectionsPerIp ?? DEFAULT_MAX_CONNECTIONS_PER_IP;
  const connectionsByIp = new Map<string, number>();
  let totalConnections = 0;

  app.get('/ws', { websocket: true }, (socket, request) => {
    const origin = request.headers.origin;
    if (
      env.NODE_ENV === 'production' &&
      origin !== undefined &&
      !deps.allowedOrigins.includes('*') &&
      !deps.allowedOrigins.includes(origin)
    ) {
      socket.close(1008, 'Origin not allowed');
      return;
    }

    // Idle sockets are cheap for a client to open and expensive for us to hold;
    // cap them per address before paying for any per-connection state.
    const clientIp = request.ip || 'unknown';
    if ((connectionsByIp.get(clientIp) ?? 0) >= maxConnectionsPerIp) {
      socket.close(1008, 'Too many connections');
      return;
    }
    connectionsByIp.set(clientIp, (connectionsByIp.get(clientIp) ?? 0) + 1);
    totalConnections += 1;

    const state: ConnectionState = {
      userId: null,
      playerName: '',
      elo: STARTING_ELO,
      roomCode: null,
    };

    const authTimer = setTimeout(() => {
      if (!state.userId) socket.close(1008, 'Authentication timeout');
    }, authTimeoutMs);

    const sink: SocketSink = {
      send: (data: string) => {
        // 1 === WebSocket.OPEN
        if (socket.readyState === 1) socket.send(data);
      },
    };

    const send = (message: ServerMessage): void => sink.send(JSON.stringify(message));
    const fail = (code: ErrorCode, message: string): void => send({ type: 'ERROR', code, message });

    // Sliding window: 30 messages per second, and three consecutive breaches
    // close the connection outright.
    const recentMessages: number[] = [];
    let rateStrikes = 0;
    const allowMessage = (): boolean => {
      const now = Date.now();
      while (recentMessages.length > 0 && now - (recentMessages[0] ?? 0) >= RATE_LIMIT_WINDOW_MS) {
        recentMessages.shift();
      }
      if (recentMessages.length >= RATE_LIMIT_MAX_MESSAGES) {
        rateStrikes += 1;
        if (rateStrikes >= RATE_LIMIT_MAX_STRIKES) {
          socket.close(1008, 'Rate limit exceeded');
        }
        return false;
      }
      rateStrikes = 0;
      recentMessages.push(now);
      return true;
    };

    const handleMessage = async (raw: unknown): Promise<void> => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        fail('BAD_PAYLOAD', 'Messages must be JSON encoded');
        return;
      }

      const result = ClientMessageSchema.safeParse(parsed);
      if (!result.success) {
        fail('BAD_PAYLOAD', 'Unrecognised or malformed message payload');
        return;
      }

      const message = result.data;

      if (message.type === 'PING') {
        // Heartbeats work before AUTH so cold or idle clients stay attached.
        send({ type: 'PONG' });
        return;
      }

      if (message.type === 'AUTH') {
        const user = await deps.repo.verifyUserToken(message.token);
        if (!user) {
          fail('UNAUTHORIZED', 'Invalid or expired session token');
          return;
        }
        const elo = await deps.repo.getPlayerElo(user.userId);
        clearTimeout(authTimer);
        state.userId = user.userId;
        state.playerName = message.playerName;
        state.elo = elo;
        send({ type: 'AUTH_OK', userId: user.userId, playerName: message.playerName, elo });
        return;
      }

      const userId = state.userId;
      if (!userId) {
        fail('UNAUTHORIZED', 'Authenticate before sending gameplay messages');
        return;
      }

      switch (message.type) {
        case 'CREATE_ROOM': {
          const room = deps.rooms.createRoom(
            { userId, playerName: state.playerName, socket: sink },
            {
              difficulty: message.difficulty,
              totalRounds: message.totalRounds,
              mode: message.mode,
              botTier: message.botTier,
            },
          );
          if (room) state.roomCode = room.code;
          break;
        }
        case 'JOIN_ROOM': {
          const room = deps.rooms.joinRoom(message.roomCode, {
            userId,
            playerName: state.playerName,
            socket: sink,
          });
          if (room) state.roomCode = room.code;
          break;
        }
        case 'RECONNECT_ROOM': {
          const reconnected = deps.rooms.reconnect(
            message.roomCode,
            message.reconnectToken,
            sink,
            userId,
          );
          if (reconnected) {
            state.userId = reconnected.userId;
            state.roomCode = reconnected.roomCode;
          }
          break;
        }
        case 'SET_READY':
          deps.rooms.setReady(userId, message.ready);
          break;
        case 'SET_NAME':
          state.playerName = message.playerName;
          deps.rooms.updatePlayerName(userId, message.playerName);
          break;
        case 'JOIN_QUEUE': {
          const elo = await deps.repo.getPlayerElo(userId);
          state.elo = elo;
          const room = deps.rooms.joinQueue(
            { userId, playerName: state.playerName, socket: sink, elo },
            { difficulty: message.difficulty, totalRounds: message.totalRounds },
          );
          if (room) state.roomCode = room.code;
          break;
        }
        case 'LEAVE_QUEUE':
          deps.rooms.leaveQueue(userId);
          break;
        case 'REQUEST_HINT':
          deps.rooms.requestHint(userId);
          break;
        case 'GET_DAILY':
          await deps.rooms.sendDailyLeaderboard(userId, message.difficulty);
          break;
        case 'MAKE_MOVE': {
          const activeRoomCode = state.roomCode ?? deps.rooms.getUserRoomCode(userId);
          if (!activeRoomCode) {
            fail('ROOM_NOT_FOUND', 'Join a room before making moves');
            break;
          }
          state.roomCode = activeRoomCode;
          deps.rooms.handleMove(userId, message);
          break;
        }
        case 'UNDO_MOVE':
          deps.rooms.handleUndo(userId, message);
          break;
        case 'RESET_BOARD':
          deps.rooms.handleReset(userId, message);
          break;
        case 'REMATCH':
          deps.rooms.rematch(userId);
          break;
        case 'LEAVE_ROOM':
          deps.rooms.leaveRoom(userId);
          state.roomCode = null;
          break;
        default:
          break;
      }
    };

    let queue: Promise<void> = Promise.resolve();

    socket.on('message', (raw: unknown) => {
      if (!allowMessage()) {
        fail('RATE_LIMITED', 'Too many messages, slow down');
        return;
      }
      queue = queue
        .then(() => handleMessage(raw))
        .catch((error: unknown) => {
          console.error('[ws] message handler failed', error);
        });
    });

    socket.on('close', () => {
      clearTimeout(authTimer);
      const remaining = (connectionsByIp.get(clientIp) ?? 1) - 1;
      if (remaining <= 0) {
        connectionsByIp.delete(clientIp);
      } else {
        connectionsByIp.set(clientIp, remaining);
      }
      totalConnections -= 1;

      if (state.userId) {
        deps.rooms.handleDisconnect(state.userId, sink);
      }
    });
  });

  return {
    get activeConnections(): number {
      return totalConnections;
    },
  };
}
