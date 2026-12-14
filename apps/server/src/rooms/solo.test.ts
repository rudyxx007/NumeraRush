import { type Difficulty, type ServerMessage, fromInt, toCardDTO } from '@numera/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DailyLeaderboardRow, DailySolveInsert, IDailyRepo } from '../db/daily-repo';
import type {
  EloSnapshot,
  ISupabaseRepo,
  LiveProgressInsert,
  MatchReplayInsert,
  MatchResultInsert,
  RecordMatchEloParams,
} from '../db/supabase-repo';
import { dailyPuzzle, dayKey } from '../engine/daily';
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
      if (message?.type === type) return message as Extract<ServerMessage, { type: T }>;
    }
    return undefined;
  }
}

class FakeRepo implements ISupabaseRepo {
  readonly results: MatchResultInsert[] = [];
  readonly replays: MatchReplayInsert[] = [];
  eloCalls = 0;

  async verifyUserToken(jwt: string): Promise<{ userId: string } | null> {
    return jwt.startsWith('user:') ? { userId: jwt.slice(5) } : null;
  }

  async getPlayerElo(): Promise<number> {
    return 1200;
  }

  async upsertLiveProgress(_row: LiveProgressInsert): Promise<void> {}

  async deleteRoomLiveProgress(_roomCode: string): Promise<void> {}

  async pruneStaleLiveProgress(_olderThanIso: string): Promise<void> {}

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
      snapshots[participant.userId] = { eloBefore: 1200, eloAfter: 1200 };
    }
    return snapshots;
  }
}

class FakeDailyRepo implements IDailyRepo {
  readonly rows: DailySolveInsert[] = [];

  async recordDailySolve(row: DailySolveInsert): Promise<void> {
    this.rows.push(row);
  }

  async getDailyLeaderboard(
    day: string,
    difficulty: Difficulty,
    limit: number,
  ): Promise<DailyLeaderboardRow[]> {
    return this.rows
      .filter((row) => row.day === day && row.difficulty === difficulty)
      .sort((left, right) => left.solveMs - right.solveMs)
      .slice(0, limit)
      .map((row) => ({
        userId: row.userId,
        playerName: row.playerName,
        difficulty: row.difficulty,
        solveMs: row.solveMs,
        score: row.score,
        solvedAt: row.solvedAt,
      }));
  }

  async getDailySolve(
    day: string,
    difficulty: Difficulty,
    userId: string,
  ): Promise<DailyLeaderboardRow | null> {
    const row = this.rows.find(
      (entry) => entry.day === day && entry.difficulty === difficulty && entry.userId === userId,
    );
    return row
      ? {
          userId: row.userId,
          playerName: row.playerName,
          difficulty: row.difficulty,
          solveMs: row.solveMs,
          score: row.score,
          solvedAt: row.solvedAt,
        }
      : null;
  }
}

/** 6 * 4 = 24, 24 * 3 = 72, 72 / 2 = 36. */
function makePuzzle(): GeneratedPuzzle {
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
  const values = [6, 4, 3, 2];
  return {
    difficulty: 'easy',
    cards: values.map((value, index) => toCardDTO(`c_${index}`, fromInt(value), String(value))),
    target: 36,
    optimalExpr: '(((6 * 4) * 3) / 2)',
    optimalSteps: botMovePlan.map((move) => move.displayStep),
    botMovePlan,
  };
}

const managers: RoomManager[] = [];

function track(manager: RoomManager): RoomManager {
  managers.push(manager);
  return manager;
}

afterEach(() => {
  for (const manager of managers.splice(0)) manager.destroyAll();
});

describe('practice mode', () => {
  it('deals one round with no bot and answers hints in plan order', () => {
    const manager = track(
      new RoomManager({
        repo: new FakeRepo(),
        puzzleFactory: () => makePuzzle(),
        roomCodeFactory: () => 'abc123',
      }),
    );
    const socket = new FakeSocket();
    const room = manager.createRoom(
      { userId: 'u1', playerName: 'Ann', socket },
      { difficulty: 'easy', totalRounds: 3, mode: 'practice' },
    );

    expect(room?.phase).toBe('playing');
    expect(room?.totalRounds).toBe(1);
    expect(room?.players.size).toBe(1);

    manager.requestHint('u1');
    const first = socket.last('HINT');
    expect(first?.text).toBe('6 × 4 = 24');
    expect(first?.stepNumber).toBe(1);

    manager.handleMove('u1', {
      type: 'MAKE_MOVE',
      roundNumber: 1,
      cardAId: 'c_0',
      cardBId: 'c_1',
      operator: '*',
    });

    manager.requestHint('u1');
    expect(socket.last('HINT')?.stepNumber).toBe(2);
    expect(socket.last('HINT')?.text).toBe('24 × 3 = 72');
  });

  it('refuses hints outside practice', () => {
    const manager = track(
      new RoomManager({
        repo: new FakeRepo(),
        puzzleFactory: () => makePuzzle(),
        roomCodeFactory: () => 'abc124',
      }),
    );
    const socket = new FakeSocket();
    manager.createRoom(
      { userId: 'u2', playerName: 'Bo', socket },
      { difficulty: 'easy', totalRounds: 1, mode: 'bot', botTier: 'rookie' },
    );

    manager.requestHint('u2');
    expect(socket.last('ERROR')?.code).toBe('INVALID_MOVE');
  });
});

describe('daily mode', () => {
  it('deals the shared daily puzzle and records the solve', async () => {
    const repo = new FakeRepo();
    const daily = new FakeDailyRepo();
    let now = Date.UTC(2026, 11, 9, 12, 0, 0);

    const manager = track(
      new RoomManager({
        repo,
        dailyRepo: daily,
        now: () => now,
        roomCodeFactory: () => 'day123',
      }),
    );
    const socket = new FakeSocket();
    const room = manager.createRoom(
      { userId: 'u1', playerName: 'Ann', socket },
      { difficulty: 'easy', totalRounds: 1, mode: 'daily' },
    );

    const expected = dailyPuzzle(dayKey(now), 'easy');
    expect(room?.round?.target).toBe(expected.target);

    for (const move of expected.botMovePlan) {
      now += 1000;
      manager.handleMove('u1', {
        type: 'MAKE_MOVE',
        roundNumber: 1,
        cardAId: move.cardAId,
        cardBId: move.cardBId,
        operator: move.operator,
      });
    }

    await vi.waitFor(() => expect(daily.rows).toHaveLength(1));
    const row = daily.rows[0];
    expect(row?.day).toBe('2026-12-09');
    expect(row?.userId).toBe('u1');
    expect(row?.difficulty).toBe('easy');
    expect(row?.solveMs).toBeGreaterThan(0);

    await vi.waitFor(() => expect(socket.last('DAILY_STATE')).toBeDefined());
    expect(socket.last('DAILY_STATE')?.leaderboard).toHaveLength(1);
    expect(socket.last('DAILY_STATE')?.yourBestMs).toBe(row?.solveMs);
  });

  it('never writes Elo or match results for a solo round', { timeout: 12_000 }, async () => {
    const repo = new FakeRepo();
    let now = Date.UTC(2026, 11, 9, 9, 0, 0);
    const manager = track(
      new RoomManager({
        repo,
        dailyRepo: new FakeDailyRepo(),
        now: () => now,
        roomCodeFactory: () => 'day124',
      }),
    );
    const socket = new FakeSocket();
    manager.createRoom(
      { userId: 'u3', playerName: 'Cy', socket },
      { difficulty: 'easy', totalRounds: 1, mode: 'practice' },
    );
    const room = manager.getRoom('day124');
    const plan = room?.round?.puzzle.botMovePlan ?? [];
    const dealtTarget = room?.round?.target ?? 0;
    const dealtMoves = room?.round?.movesRequired ?? 0;
    for (const move of plan) {
      now += 500;
      manager.handleMove('u3', {
        type: 'MAKE_MOVE',
        roundNumber: 1,
        cardAId: move.cardAId,
        cardBId: move.cardBId,
        operator: move.operator,
      });
    }

    await vi.waitFor(() => expect(socket.last('MATCH_OVER')).toBeDefined(), { timeout: 10_000 });
    expect(repo.eloCalls).toBe(0);
    expect(repo.results).toHaveLength(0);
    const standings = socket.last('MATCH_OVER')?.standings ?? [];
    expect(standings).toHaveLength(1);
    expect(standings[0]?.eloAfter).toBe(1200);

    // A state sent after the round closed (a rename here) must keep the dealt
    // target and merge count, so the board never reads "—" and "/ 0".
    manager.updatePlayerName('u3', 'Cy2');
    const finalState = socket.last('ROOM_STATE');
    expect(finalState?.phase).toBe('match_over');
    expect(dealtMoves).toBeGreaterThan(0);
    expect(finalState?.target).toBe(dealtTarget);
    expect(finalState?.movesRequired).toBe(dealtMoves);
  });
});
