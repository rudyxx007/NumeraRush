import { type Difficulty, type ServerMessage, fromInt, toCardDTO } from '@numera/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EloSnapshot,
  ISupabaseRepo,
  LiveProgressInsert,
  MatchReplayInsert,
  MatchResultInsert,
  RecordMatchEloParams,
} from '../db/supabase-repo';
import type { GeneratedPuzzle, SolutionMove } from '../engine/puzzle-generator';
import { RoomManager } from './room-manager';
import type { SocketSink } from './types';

class FakeSocket implements SocketSink {
  readonly messages: ServerMessage[] = [];

  send(data: string): void {
    this.messages.push(JSON.parse(data) as ServerMessage);
  }

  last<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> | undefined {
    for (let index = this.messages.length - 1; index >= 0; index -= 1) {
      const message = this.messages[index];
      if (message?.type === type) {
        return message as Extract<ServerMessage, { type: T }>;
      }
    }
    return undefined;
  }

  count(type: ServerMessage['type']): number {
    return this.messages.filter((message) => message.type === type).length;
  }
}

class MockRepo implements ISupabaseRepo {
  readonly progress = new Map<string, LiveProgressInsert>();
  readonly results: MatchResultInsert[] = [];
  readonly replays: MatchReplayInsert[] = [];
  readonly deletedRooms: string[] = [];
  readonly prunedBefore: string[] = [];
  eloCalls = 0;

  async verifyUserToken(jwt: string): Promise<{ userId: string } | null> {
    return jwt.startsWith('user:') ? { userId: jwt.slice(5) } : null;
  }

  async getPlayerElo(): Promise<number> {
    return 1200;
  }

  async upsertLiveProgress(row: LiveProgressInsert): Promise<void> {
    this.progress.set(row.id, row);
  }

  async deleteRoomLiveProgress(roomCode: string): Promise<void> {
    this.deletedRooms.push(roomCode);
  }

  async pruneStaleLiveProgress(olderThanIso: string): Promise<void> {
    this.prunedBefore.push(olderThanIso);
  }

  async insertMatchResults(rows: MatchResultInsert[]): Promise<void> {
    this.results.push(...rows);
  }

  async insertMatchReplay(row: MatchReplayInsert): Promise<void> {
    this.replays.push(row);
  }

  async getMatchReplay(): Promise<null> {
    return null;
  }

  async recordMatchElo(params: RecordMatchEloParams): Promise<Record<string, EloSnapshot>> {
    this.eloCalls += 1;
    const snapshots: Record<string, EloSnapshot> = {};
    for (const participant of params.participants) {
      const eloBefore = participant.isBot ? 1000 : 1200;
      const eloAfter = params.winnerUserId === participant.userId ? eloBefore + 16 : eloBefore - 16;
      snapshots[participant.userId] = { eloBefore, eloAfter };
    }
    return snapshots;
  }
}

/** 6 * 4 = 24, 24 * 3 = 72, 72 / 2 = 36. */
function makePuzzle(): GeneratedPuzzle {
  const values = [6, 4, 3, 2];
  const cards = values.map((value, index) =>
    toCardDTO(`c_${index}`, fromInt(value), String(value)),
  );
  const botMovePlan: SolutionMove[] = [
    {
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '*',
      resultCardId: 'm_1',
      displayStep: '6 * 4 = 24',
    },
    {
      cardAId: 'm_1',
      cardBId: 'c_2',
      operator: '*',
      resultCardId: 'm_2',
      displayStep: '24 * 3 = 72',
    },
    {
      cardAId: 'm_2',
      cardBId: 'c_3',
      operator: '/',
      resultCardId: 'm_3',
      displayStep: '72 / 2 = 36',
    },
  ];
  return {
    difficulty: 'easy' satisfies Difficulty,
    cards,
    target: 36,
    optimalExpr: '(((6 * 4) * 3) / 2)',
    optimalSteps: botMovePlan.map((move) => move.displayStep),
    botMovePlan,
  };
}

function makeManager(repo: MockRepo, roomCode = 'abc123'): RoomManager {
  return new RoomManager({
    repo,
    puzzleFactory: makePuzzle,
    random: () => 0.5,
    roomCodeFactory: () => roomCode,
  });
}

function solveRound(manager: RoomManager, userId: string, roundNumber = 1): void {
  manager.handleMove(userId, {
    type: 'MAKE_MOVE',
    roundNumber,
    cardAId: 'c_0',
    cardBId: 'c_1',
    operator: '*',
  });
  manager.handleMove(userId, {
    type: 'MAKE_MOVE',
    roundNumber,
    cardAId: 'm_1',
    cardBId: 'c_2',
    operator: '*',
  });
  manager.handleMove(userId, {
    type: 'MAKE_MOVE',
    roundNumber,
    cardAId: 'm_2',
    cardBId: 'c_3',
    operator: '/',
  });
}

function flushMicrotasks(): Promise<void> {
  return Promise.resolve().then(() => Promise.resolve());
}

/** Persistence is queued per room; drain the chain before asserting rows. */
async function drainProgress(manager: RoomManager, roomCode = 'ABC123'): Promise<void> {
  await manager.getRoom(roomCode)?.progressQueue;
  await flushMicrotasks();
}

describe('RoomManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('runs a complete PvP match with authoritative scoring and Elo persistence', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    const room = manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    if (!room) throw new Error('room was not created');

    expect(room.code).toBe('ABC123');
    expect(room.phase).toBe('waiting');
    const waitingState = hostSocket.last('ROOM_STATE');
    expect(waitingState?.roomCode).toBe('ABC123');
    expect(waitingState?.reconnectToken.length).toBeGreaterThan(0);

    expect(
      manager.joinRoom('abc123', { userId: 'u2', playerName: 'Guest', socket: guestSocket }),
    ).toBe(room);

    manager.setReady('u1', true);
    manager.setReady('u2', true);

    const playingState = hostSocket.last('ROOM_STATE');
    expect(playingState?.phase).toBe('playing');
    expect(playingState?.cards).toHaveLength(4);
    expect(playingState?.movesRequired).toBe(3);
    expect(guestSocket.last('ROOM_STATE')?.target).toBe(36);

    solveRound(manager, 'u1');

    expect(hostSocket.last('BOARD_UPDATE')?.movesCompleted).toBe(3);
    const roundOver = hostSocket.last('ROUND_OVER');
    expect(roundOver).toBeDefined();
    expect(roundOver?.winnerUserId).toBe('u1');
    expect(roundOver?.winnerName).toBe('Host');
    expect(roundOver?.pointsAwarded).toBe(2000);
    expect(roundOver?.winningExpr).toBe('(((6 * 4) * 3) / 2)');
    expect(roundOver?.optimalSteps).toEqual(['6 * 4 = 24', '24 * 3 = 72', '72 / 2 = 36']);
    expect(roundOver?.scores.u1).toBe(2000);
    expect(roundOver?.scores.u2).toBe(0);
    expect(roundOver?.roundWins.u1).toBe(1);
    expect(guestSocket.last('ROUND_OVER')?.winnerUserId).toBe('u1');

    await drainProgress(manager);
    expect(repo.progress.get('ABC123:u1')?.score).toBe(2000);
    expect(repo.progress.get('ABC123:u1')?.moves_completed).toBe(3);

    await vi.advanceTimersByTimeAsync(5000);
    await drainProgress(manager);

    const matchOver = hostSocket.last('MATCH_OVER');
    expect(matchOver).toBeDefined();
    expect(matchOver?.winnerUserId).toBe('u1');
    expect(matchOver?.standings).toHaveLength(2);
    expect(matchOver?.standings[0]?.userId).toBe('u1');
    expect(matchOver?.standings[0]?.eloBefore).toBe(1200);
    expect(matchOver?.standings[0]?.eloAfter).toBe(1216);
    expect(matchOver?.standings[1]?.eloAfter).toBe(1184);

    expect(repo.eloCalls).toBe(1);
    expect(repo.results).toHaveLength(2);
    expect(repo.results[0]?.match_winner).toBe(true);
    expect(repo.results[1]?.match_winner).toBe(false);
    expect(repo.progress.get('ABC123:u1')?.phase).toBe('match_over');

    // The replay is written with the result, and its trace is in move order.
    expect(repo.replays).toHaveLength(1);
    const replay = repo.replays[0];
    expect(replay?.match_id).toBe(matchOver?.matchId);
    expect(replay?.winner_user_id).toBe('u1');
    expect(replay?.payload.rounds).toHaveLength(1);
    expect(replay?.payload.rounds[0]?.target).toBe(36);
    expect(replay?.payload.rounds[0]?.moves.map((move) => move.resultDisplay)).toEqual([
      '24',
      '72',
      '36',
    ]);
    expect(replay?.payload.rounds[0]?.moves.map((move) => move.userId)).toEqual(['u1', 'u1', 'u1']);
    expect(replay?.payload.rounds[0]?.winnerUserId).toBe('u1');
    expect(replay?.payload.players[0]?.eloAfter).toBe(1216);

    await vi.advanceTimersByTimeAsync(60_000);
    await drainProgress(manager);
    expect(repo.deletedRooms).toContain('ABC123');
  });

  it('sends ROUND_OVER exactly once when both players win on the same tick', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    manager.joinRoom('ABC123', { userId: 'u2', playerName: 'Guest', socket: guestSocket });
    manager.setReady('u1', true);
    manager.setReady('u2', true);

    manager.handleMove('u1', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '*',
    });
    manager.handleMove('u2', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '*',
    });
    manager.handleMove('u1', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'm_1',
      cardBId: 'c_2',
      operator: '*',
    });
    manager.handleMove('u2', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'm_1',
      cardBId: 'c_2',
      operator: '*',
    });

    manager.handleMove('u1', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'm_2',
      cardBId: 'c_3',
      operator: '/',
    });
    manager.handleMove('u2', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'm_2',
      cardBId: 'c_3',
      operator: '/',
    });

    expect(hostSocket.count('ROUND_OVER')).toBe(1);
    expect(guestSocket.count('ROUND_OVER')).toBe(1);

    const roundOver = hostSocket.last('ROUND_OVER');
    expect(roundOver?.winnerUserId).toBe('u1');
    expect(roundOver?.scores.u2).toBe(0);

    const staleError = guestSocket.messages.find(
      (message) => message.type === 'ERROR' && message.code === 'STALE_ROUND',
    );
    expect(staleError).toBeDefined();
    expect(guestSocket.last('ROUND_OVER')?.scores.u1).toBe(2000);

    await vi.advanceTimersByTimeAsync(5000);
    await flushMicrotasks();
    expect(repo.results).toHaveLength(2);
  });

  it('restores the exact mid-round board after a disconnect and reconnect', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    manager.joinRoom('ABC123', { userId: 'u2', playerName: 'Guest', socket: guestSocket });
    manager.setReady('u1', true);
    manager.setReady('u2', true);

    const reconnectToken = hostSocket.last('ROOM_STATE')?.reconnectToken;
    expect(reconnectToken).toBeTruthy();

    manager.handleMove('u1', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '*',
    });

    manager.handleDisconnect('u1');
    expect(guestSocket.last('ROOM_STATE')?.players.find((p) => p.userId === 'u1')?.connected).toBe(
      false,
    );

    const restoredSocket = new FakeSocket();
    const reconnected = manager.reconnect('abc123', reconnectToken ?? '', restoredSocket);
    expect(reconnected).toEqual({ userId: 'u1', roomCode: 'ABC123' });

    const restoredState = restoredSocket.last('ROOM_STATE');
    expect(restoredState?.phase).toBe('playing');
    expect(restoredState?.cards.map((card) => card.id)).toEqual(['c_2', 'c_3', 'm_1']);
    expect(restoredState?.movesCompleted).toBe(1);
    expect(restoredState?.canUndo).toBe(true);

    manager.handleUndo('u1', { type: 'UNDO_MOVE', roundNumber: 1 });
    expect(restoredSocket.last('BOARD_UPDATE')?.cards).toHaveLength(4);
  });

  it('forfeits a player whose 30s reconnect window expires', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 3, mode: 'pvp' },
    );
    manager.joinRoom('ABC123', { userId: 'u2', playerName: 'Guest', socket: guestSocket });
    manager.setReady('u1', true);
    manager.setReady('u2', true);

    manager.handleDisconnect('u1');
    await vi.advanceTimersByTimeAsync(30_000);
    await flushMicrotasks();

    const matchOver = guestSocket.last('MATCH_OVER');
    expect(matchOver?.winnerUserId).toBe('u2');
    expect(repo.results).toHaveLength(2);
    expect(repo.results.find((row) => row.user_id === 'u2')?.match_winner).toBe(true);
    expect(repo.results.find((row) => row.user_id === 'u1')?.match_winner).toBe(false);
    expect(repo.eloCalls).toBe(1);
  });

  it('awards Elo and records both match_results rows when a PvP player forfeits mid-round', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 3, mode: 'pvp' },
    );
    manager.joinRoom('ABC123', { userId: 'u2', playerName: 'Guest', socket: guestSocket });
    manager.setReady('u1', true);
    manager.setReady('u2', true);

    manager.leaveRoom('u1');
    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();

    expect(repo.eloCalls).toBe(1);
    expect(repo.results).toHaveLength(2);
    expect(repo.results.find((row) => row.user_id === 'u2')?.match_winner).toBe(true);
    expect(repo.results.find((row) => row.user_id === 'u1')?.match_winner).toBe(false);

    const matchOver = guestSocket.last('MATCH_OVER');
    expect(matchOver?.winnerUserId).toBe('u2');
    expect(manager.getRoom('ABC123')?.players.has('u1')).toBe(false);
  });

  it('detaches a player from their previous room when joining another room', () => {
    const repo = new MockRepo();
    const roomCodes = ['rooma1', 'roomb2'];
    const manager = new RoomManager({
      repo,
      puzzleFactory: makePuzzle,
      random: () => 0.5,
      roomCodeFactory: () => roomCodes.shift() ?? 'spare1',
    });

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: new FakeSocket() },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    manager.createRoom(
      { userId: 'u2', playerName: 'Other', socket: new FakeSocket() },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );

    const joined = manager.joinRoom('roomb2', {
      userId: 'u1',
      playerName: 'Host',
      socket: new FakeSocket(),
    });

    expect(joined?.code).toBe('ROOMB2');
    expect(manager.getRoom('ROOMA1')).toBeUndefined();
    expect(manager.getRoom('ROOMB2')?.players.has('u1')).toBe(true);
  });

  it('rejects reconnect if authenticatedUserId does not match the token owner', () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    manager.joinRoom('ABC123', { userId: 'u2', playerName: 'Guest', socket: guestSocket });

    const hostToken = hostSocket.last('ROOM_STATE')?.reconnectToken ?? '';
    const thiefSocket = new FakeSocket();

    expect(manager.reconnect('abc123', hostToken, thiefSocket, 'u2')).toBeNull();
    expect(thiefSocket.last('ERROR')?.code).toBe('UNAUTHORIZED');

    const restoredSocket = new FakeSocket();
    expect(manager.reconnect('abc123', hostToken, restoredSocket, 'u1')).toEqual({
      userId: 'u1',
      roomCode: 'ABC123',
    });
  });

  it('runs a bot match end-to-end and the idle human loses', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo, 'bot123');
    const hostSocket = new FakeSocket();

    const room = manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'bot', botTier: 'rookie' },
    );
    if (!room) throw new Error('room was not created');

    expect(room.phase).toBe('playing');
    expect(room.players.size).toBe(2);
    expect(room.botTier).toBe('rookie');
    expect(hostSocket.last('ROOM_STATE')?.players.find((p) => p.isBot)?.playerName).toBe(
      'Rookie Bot',
    );

    await flushMicrotasks();
    expect(repo.progress.get('BOT123:bot:rookie')).toBeDefined();

    await vi.advanceTimersByTimeAsync(10_000);
    await flushMicrotasks();
    expect(repo.progress.get('BOT123:bot:rookie')?.moves_completed).toBe(1);

    await vi.advanceTimersByTimeAsync(90_000);
    await flushMicrotasks();

    expect(hostSocket.count('ROUND_OVER')).toBe(1);
    expect(hostSocket.last('ROUND_OVER')?.winnerUserId).toBe('bot:rookie');

    const matchOver = hostSocket.last('MATCH_OVER');
    expect(matchOver?.winnerUserId).toBe('bot:rookie');
    expect(matchOver?.standings.find((s) => s.userId === 'u1')?.score).toBe(0);
    expect(repo.eloCalls).toBe(1);
    expect(repo.progress.get('BOT123:u1')?.phase).toBe('match_over');
  });

  it('rejects a move from a stale round without corrupting state', () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    manager.joinRoom('ABC123', { userId: 'u2', playerName: 'Guest', socket: guestSocket });
    manager.setReady('u1', true);
    manager.setReady('u2', true);

    manager.handleMove('u2', {
      type: 'MAKE_MOVE',
      roundNumber: 99,
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '*',
    });

    const error = guestSocket.messages.find((message) => message.type === 'ERROR');
    expect(error?.code).toBe('STALE_ROUND');
    expect(guestSocket.last('BOARD_UPDATE')).toBeUndefined();
    expect(guestSocket.last('ROOM_STATE')?.movesCompleted).toBe(0);
  });

  it('ignores a close event from a socket replaced by a reconnect', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const oldSocket = new FakeSocket();
    const guestSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: oldSocket },
      { difficulty: 'easy', totalRounds: 3, mode: 'pvp' },
    );
    manager.joinRoom('ABC123', { userId: 'u2', playerName: 'Guest', socket: guestSocket });
    manager.setReady('u1', true);
    manager.setReady('u2', true);

    const reconnectToken = oldSocket.last('ROOM_STATE')?.reconnectToken ?? '';
    const newSocket = new FakeSocket();
    expect(manager.reconnect('abc123', reconnectToken, newSocket)).toEqual({
      userId: 'u1',
      roomCode: 'ABC123',
    });

    manager.handleDisconnect('u1', oldSocket);

    const player = manager.getRoom('ABC123')?.players.get('u1');
    expect(player?.connected).toBe(true);
    expect(player?.socket).toBe(newSocket);

    await vi.advanceTimersByTimeAsync(30_000);
    await flushMicrotasks();

    expect(guestSocket.last('MATCH_OVER')).toBeUndefined();
    expect(manager.getRoom('ABC123')?.players.has('u1')).toBe(true);
  });

  it('refuses to create rooms past capacity and reports SERVER_FULL', () => {
    const repo = new MockRepo();
    const manager = new RoomManager({
      repo,
      puzzleFactory: makePuzzle,
      random: () => 0.5,
      roomCodeFactory: () => 'cap001',
      maxRooms: 1,
    });
    const firstSocket = new FakeSocket();
    const secondSocket = new FakeSocket();

    const first = manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: firstSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    expect(first).not.toBeNull();

    const second = manager.createRoom(
      { userId: 'u2', playerName: 'Other', socket: secondSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );

    expect(second).toBeNull();
    expect(manager.activeRoomCount).toBe(1);
    expect(secondSocket.last('ERROR')?.code).toBe('SERVER_FULL');
  });

  it('propagates a live display-name change to the room and persisted progress', async () => {
    const repo = new MockRepo();
    const manager = makeManager(repo);
    const hostSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );

    manager.updatePlayerName('u1', 'Renamed');

    const state = hostSocket.last('ROOM_STATE');
    expect(state?.players.find((player) => player.userId === 'u1')?.playerName).toBe('Renamed');

    await drainProgress(manager);
    expect(repo.progress.get('ABC123:u1')?.player_name).toBe('Renamed');

    manager.updatePlayerName('missing-user', 'Ghost');
    await drainProgress(manager);
    expect(repo.progress.get('ABC123:u1')?.player_name).toBe('Renamed');
  });

  it('emits OPPONENT_PROGRESS symmetrically for bot moves and bot undos', async () => {
    const repo = new MockRepo();
    // random() = 0.0 triggers the bot's initial detour (+ then undo) on rookie tier.
    const manager = new RoomManager({
      repo,
      puzzleFactory: makePuzzle,
      random: () => 0.0,
      roomCodeFactory: () => 'sym123',
    });
    const hostSocket = new FakeSocket();

    manager.createRoom(
      { userId: 'u1', playerName: 'Host', socket: hostSocket },
      { difficulty: 'easy', totalRounds: 1, mode: 'bot', botTier: 'rookie' },
    );

    // Advance past rookie minDelayMs (6500ms) -> detour move emits 1/3
    await vi.advanceTimersByTimeAsync(6500);
    await flushMicrotasks();
    expect(hostSocket.last('OPPONENT_PROGRESS')).toEqual({
      type: 'OPPONENT_PROGRESS',
      userId: 'bot:rookie',
      movesCompleted: 1,
      movesRequired: 3,
    });

    // Advance past DETOUR_PAUSE_MS (1500ms) -> bot undo emits 0/3
    await vi.advanceTimersByTimeAsync(1500);
    await flushMicrotasks();
    expect(hostSocket.last('OPPONENT_PROGRESS')).toEqual({
      type: 'OPPONENT_PROGRESS',
      userId: 'bot:rookie',
      movesCompleted: 0,
      movesRequired: 3,
    });

    // Advance past another 6500ms -> bot performs real move 1/3
    await vi.advanceTimersByTimeAsync(6500);
    await flushMicrotasks();
    expect(hostSocket.last('OPPONENT_PROGRESS')?.movesCompleted).toBe(1);
  });

  it('emits OPPONENT_PROGRESS on human undo and reset in PvP rooms', () => {
    const repo = new MockRepo();
    const manager = makeManager(repo, 'pvp123');
    const pvpHost = new FakeSocket();
    const pvpGuest = new FakeSocket();

    manager.createRoom(
      { userId: 'p1', playerName: 'P1', socket: pvpHost },
      { difficulty: 'easy', totalRounds: 1, mode: 'pvp' },
    );
    manager.joinRoom('PVP123', { userId: 'p2', playerName: 'P2', socket: pvpGuest });
    manager.setReady('p1', true);
    manager.setReady('p2', true);

    manager.handleMove('p1', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '+',
    });
    expect(pvpGuest.last('OPPONENT_PROGRESS')?.movesCompleted).toBe(1);

    manager.handleUndo('p1', { type: 'UNDO_MOVE', roundNumber: 1 });
    expect(pvpGuest.last('OPPONENT_PROGRESS')?.movesCompleted).toBe(0);

    manager.handleMove('p1', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '+',
    });
    expect(pvpGuest.last('OPPONENT_PROGRESS')?.movesCompleted).toBe(1);

    manager.handleReset('p1', { type: 'RESET_BOARD', roundNumber: 1 });
    expect(pvpGuest.last('OPPONENT_PROGRESS')?.movesCompleted).toBe(0);
  });

  it('auto-matches queued active players by Elo immediately and expands tolerance on sweep', () => {
    let clock = 1000;
    let codeSeq = 0;
    const manager = new RoomManager({
      repo: new MockRepo(),
      now: () => clock,
      puzzleFactory: makePuzzle,
      roomCodeFactory: () => `AUTO9${++codeSeq}`,
    });

    const p1 = new FakeSocket();
    const p2 = new FakeSocket();
    const p3 = new FakeSocket();

    // First player enters queue (Elo 1200)
    expect(
      manager.joinQueue(
        { userId: 'u1', playerName: 'Ada', socket: p1, elo: 1200 },
        { difficulty: 'easy', totalRounds: 1 },
      ),
    ).toBeNull();
    expect(manager.queuedCount).toBe(1);
    expect(p1.last('QUEUE_STATUS')).toMatchObject({
      queued: true,
      elo: 1200,
      tolerance: 100,
    });

    // Distant Elo (1450 -> gap 250 > 100) holds in queue instead of immediate match
    expect(
      manager.joinQueue(
        { userId: 'u2', playerName: 'Euler', socket: p2, elo: 1450 },
        { difficulty: 'easy', totalRounds: 1 },
      ),
    ).toBeNull();
    expect(manager.queuedCount).toBe(2);

    // Close Elo (1240 -> gap 40 <= 100) pairs immediately with Ada, leaving Euler queued
    const matched = manager.joinQueue(
      { userId: 'u3', playerName: 'Gauss', socket: p3, elo: 1240 },
      { difficulty: 'easy', totalRounds: 1 },
    );
    expect(matched).not.toBeNull();
    expect(manager.queuedCount).toBe(1);
    expect(p1.last('QUEUE_STATUS')?.queued).toBe(false);
    expect(p3.last('QUEUE_STATUS')?.queued).toBe(false);
    expect(p1.last('ROOM_STATE')?.phase).toBe('playing');
    expect(p3.last('ROOM_STATE')?.players).toHaveLength(2);

    // Cancel Euler and verify clean queue removal
    expect(manager.leaveQueue('u2')).toBe(true);
    expect(manager.queuedCount).toBe(0);
    expect(p2.last('QUEUE_STATUS')?.queued).toBe(false);

    // Re-queue two distant players and verify sweepQueue pairs them once tolerance widens to ±300
    manager.joinQueue(
      { userId: 'u4', playerName: 'Noether', socket: p1, elo: 1000 },
      { difficulty: 'medium', totalRounds: 3 },
    );
    manager.joinQueue(
      { userId: 'u5', playerName: 'Hilbert', socket: p2, elo: 1280 },
      { difficulty: 'medium', totalRounds: 3 },
    );
    expect(manager.queuedCount).toBe(2);

    clock += 4000;
    expect(manager.sweepQueue()).toBe(0);
    expect(p1.last('QUEUE_STATUS')?.tolerance).toBe(200);

    clock += 4000;
    expect(manager.sweepQueue()).toBe(1);
    expect(manager.queuedCount).toBe(0);

    manager.destroyAll();
  });
});
