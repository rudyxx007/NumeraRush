import type { AddressInfo } from 'node:net';
import websocket from '@fastify/websocket';
import type { ServerMessage } from '@numera/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

// `env.ts` validates PORT at import time; some shells export PORT=0.
vi.hoisted(() => {
  if (!process.env.PORT || Number(process.env.PORT) < 1) {
    process.env.PORT = '4000';
  }
});
import type {
  EloSnapshot,
  ISupabaseRepo,
  LiveProgressInsert,
  MatchResultInsert,
  RecordMatchEloParams,
} from '../db/supabase-repo';
import { RoomManager } from '../rooms/room-manager';
import { registerWsHandler } from './ws-handler';

const AUTH_TOKEN = 'test-token';
const AUTH_USER_ID = 'user-1';

class StubRepo implements ISupabaseRepo {
  async verifyUserToken(jwt: string): Promise<{ userId: string } | null> {
    return jwt === AUTH_TOKEN ? { userId: AUTH_USER_ID } : null;
  }

  async upsertLiveProgress(): Promise<void> {}

  async deleteRoomLiveProgress(): Promise<void> {}

  async pruneStaleLiveProgress(): Promise<void> {}

  async insertMatchResults(): Promise<void> {}

  async recordMatchElo(params: RecordMatchEloParams): Promise<Record<string, EloSnapshot>> {
    const snapshots: Record<string, EloSnapshot> = {};
    for (const participant of params.participants) {
      snapshots[participant.userId] = { eloBefore: 1200, eloAfter: 1200 };
    }
    return snapshots;
  }
}

type MessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

class TestClient {
  readonly socket: WebSocket;
  readonly messages: ServerMessage[] = [];
  private closeInfo: { code: number; reason: string } | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.on('message', (data: unknown) => {
      try {
        this.messages.push(JSON.parse(String(data)) as ServerMessage);
      } catch {
        return;
      }
      this.pump();
    });
    this.socket.on('close', (code: number, reason: Buffer) => {
      this.closeInfo = { code, reason: reason.toString() };
      this.pump();
    });
    // A socket closed mid-send must not surface as an unhandled emitter error.
    this.socket.on('error', () => {});
  }

  private pump(): void {
    for (const listener of [...this.listeners]) listener();
  }

  async opened(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      const onOpen = (): void => {
        cleanup();
        resolve();
      };
      const onError = (error: Error): void => {
        cleanup();
        reject(error);
      };
      const cleanup = (): void => {
        this.socket.off('open', onOpen);
        this.socket.off('error', onError);
      };
      this.socket.on('open', onOpen);
      this.socket.on('error', onError);
    });
  }

  send(message: Record<string, unknown>): void {
    this.socket.send(JSON.stringify(message));
  }

  async waitFor<T extends ServerMessage['type']>(type: T, timeoutMs = 2000): Promise<MessageOf<T>> {
    return await this.until(
      () => this.messages.find((message) => message.type === type) as MessageOf<T> | undefined,
      `message ${type}`,
      timeoutMs,
    );
  }

  async waitForMatch<T extends ServerMessage['type']>(
    type: T,
    predicate: (message: MessageOf<T>) => boolean,
    timeoutMs = 2000,
  ): Promise<MessageOf<T>> {
    return await this.until(
      () =>
        this.messages.find(
          (message) => message.type === type && predicate(message as MessageOf<T>),
        ) as MessageOf<T> | undefined,
      `matching ${type}`,
      timeoutMs,
    );
  }

  async waitForClose(timeoutMs = 2000): Promise<{ code: number; reason: string }> {
    return await this.until(() => this.closeInfo ?? undefined, 'socket close', timeoutMs);
  }

  hasError(codes: string[]): boolean {
    return this.messages.some(
      (message) => message.type === 'ERROR' && codes.includes(message.code),
    );
  }

  terminate(): void {
    this.socket.terminate();
  }

  private async until<V>(probe: () => V | undefined, label: string, timeoutMs: number): Promise<V> {
    const immediate = probe();
    if (immediate !== undefined) return immediate;

    return await new Promise<V>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting for ${label}`));
      }, timeoutMs);

      const check = (): void => {
        const value = probe();
        if (value !== undefined) {
          cleanup();
          resolve(value);
        }
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        this.listeners.delete(check);
      };

      this.listeners.add(check);
      check();
    });
  }
}

interface Harness {
  rooms: RoomManager;
  connect: () => Promise<TestClient>;
  dispose: () => Promise<void>;
}

async function startHarness(
  options: { authTimeoutMs?: number; maxConnectionsPerIp?: number } = {},
): Promise<Harness> {
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

  const repo = new StubRepo();
  const rooms = new RoomManager({ repo });
  registerWsHandler(app, { repo, rooms, allowedOrigins: ['*'], ...options });

  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  const clients: TestClient[] = [];

  return {
    rooms,
    connect: async () => {
      const client = new TestClient(`ws://127.0.0.1:${port}/ws`);
      clients.push(client);
      await client.opened();
      return client;
    },
    dispose: async () => {
      for (const client of clients) client.terminate();
      rooms.destroyAll();
      await app.close();
    },
  };
}

describe('WebSocket handler', () => {
  let harness: Harness | null = null;

  afterEach(async () => {
    await harness?.dispose();
    harness = null;
  });

  it('replies PONG to PING before AUTH', async () => {
    harness = await startHarness();
    const client = await harness.connect();

    client.send({ type: 'PING' });

    const pong = await client.waitFor('PONG');
    expect(pong.type).toBe('PONG');
  });

  it('rejects CREATE_ROOM before AUTH with UNAUTHORIZED', async () => {
    harness = await startHarness();
    const client = await harness.connect();

    client.send({
      type: 'CREATE_ROOM',
      difficulty: 'easy',
      totalRounds: 1,
      mode: 'bot',
      botTier: 'rookie',
    });

    const error = await client.waitFor('ERROR');
    expect(error.code).toBe('UNAUTHORIZED');
  });

  it('authenticates, then creates a bot room and receives ROOM_STATE', async () => {
    harness = await startHarness();
    const client = await harness.connect();

    client.send({ type: 'AUTH', token: AUTH_TOKEN, playerName: 'Tester' });
    const authOk = await client.waitFor('AUTH_OK');
    expect(authOk.userId).toBe(AUTH_USER_ID);
    expect(authOk.playerName).toBe('Tester');

    client.send({
      type: 'CREATE_ROOM',
      difficulty: 'easy',
      totalRounds: 1,
      mode: 'bot',
      botTier: 'rookie',
    });
    // A bot room broadcasts the waiting state, then the dealt round.
    const state = await client.waitForMatch('ROOM_STATE', (message) => message.phase === 'playing');

    expect(state.mode).toBe('bot');
    expect(state.roomCode).toHaveLength(6);
    expect(state.players).toHaveLength(2);
    expect(state.target).not.toBeNull();
    expect(state.cards.length).toBeGreaterThan(0);
  });

  it('rate-limits a flooding client and closes it with 1008', async () => {
    harness = await startHarness();
    const client = await harness.connect();

    for (let index = 0; index < 40; index += 1) {
      client.send({ type: 'PING' });
    }

    const closeInfo = await client.waitForClose(4000);
    expect(closeInfo.code).toBe(1008);
    expect(client.hasError(['RATE_LIMITED'])).toBe(true);
  });

  it('closes an unauthenticated socket after the auth timeout', async () => {
    harness = await startHarness({ authTimeoutMs: 60 });
    const client = await harness.connect();

    const closeInfo = await client.waitForClose(2000);
    expect(closeInfo.code).toBe(1008);
    expect(closeInfo.reason).toContain('Authentication timeout');
  });
});
