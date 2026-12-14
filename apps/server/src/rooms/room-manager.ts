import {
  BOT_PROFILES,
  type BotTier,
  type CardDTO,
  DAILY_LEADERBOARD_LIMIT,
  DIFFICULTIES,
  type Difficulty,
  type ErrorCode,
  type GameMode,
  INTER_ROUND_PAUSE_MS,
  LIVE_PROGRESS_CLEANUP_MS,
  MAX_PLAYERS,
  type MakeMoveMessage,
  type MatchReplayDTO,
  type MatchStandingDTO,
  type Operator,
  RECONNECT_GRACE_MS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_IDLE_GC_MS,
  type ResetBoardMessage,
  type RoomPlayerDTO,
  type RoundCount,
  STARTING_ELO,
  type ServerMessage,
  type UndoMoveMessage,
  liveProgressId,
  normalizeRoomCode,
  roundPoints,
} from '@numera/shared';
import { customAlphabet, nanoid } from 'nanoid';
import type { IDailyRepo } from '../db/daily-repo';
import type { ISupabaseRepo, LiveProgressInsert, MatchResultInsert } from '../db/supabase-repo';
import { type BotAction, startBotRunner } from '../engine/bot-runner';
import { dailyPuzzle, dayKey } from '../engine/daily';
import { nextHintStep } from '../engine/hints';
import { type QueueCandidate, queueTolerance, selectMatchPairs } from '../engine/matchmaking';
import { type GeneratedPuzzle, generatePuzzle } from '../engine/puzzle-generator';
import {
  EngineError,
  applyMove,
  createInitialBoard,
  resetBoard,
  undoMove,
} from '../engine/rule-engine';
import type { PlayerRuntime, RoomRuntime, RoundRuntime, SocketSink } from './types';

const roomCodeAlphabet = customAlphabet(ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH);
const MAX_ACTIVE_ROOMS = 500;
// The replay is a convenience, not an audit log: cap its size so one very long
// round cannot grow a room without bound.
const MAX_REPLAY_ROUNDS = 5;
const MAX_REPLAY_MOVES_PER_ROUND = 60;

export interface PlayerIdentity {
  userId: string;
  playerName: string;
  socket: SocketSink | null;
}

export interface CreateRoomInput {
  difficulty: Difficulty;
  totalRounds: RoundCount;
  mode: GameMode;
  botTier?: BotTier;
}

export interface JoinQueueInput {
  difficulty: Difficulty;
  totalRounds: RoundCount;
}

interface QueueEntry extends QueueCandidate {
  socket: SocketSink | null;
  lastTolerance: number | null;
}

export interface RoomManagerOptions {
  repo?: ISupabaseRepo;
  dailyRepo?: IDailyRepo;
  now?: () => number;
  random?: () => number;
  puzzleFactory?: (difficulty: Difficulty) => GeneratedPuzzle;
  roomCodeFactory?: () => string;
  reconnectTokenFactory?: () => string;
  matchIdFactory?: () => string;
  maxRooms?: number;
}

interface RoundOutcome {
  winnerUserId: string | null;
  winnerName: string | null;
  pointsAwarded: number;
  winningExpr: string | null;
}

interface MoveInput {
  cardAId: string;
  cardBId: string;
  operator: Operator;
}

export class RoomManager {
  private readonly rooms = new Map<string, RoomRuntime>();
  private readonly queue = new Map<string, QueueEntry>();
  // Recent replays, newest kept. A dev server has no database, and on a real
  // one this answers instantly and survives a slow Supabase read.
  private readonly replayCache = new Map<string, MatchReplayDTO>();
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private readonly sockets = new Map<string, SocketSink | null>();
  private readonly repo: ISupabaseRepo | undefined;
  private readonly dailyRepo: IDailyRepo | undefined;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly puzzleFactory: (difficulty: Difficulty) => GeneratedPuzzle;
  private readonly roomCodeFactory: () => string;
  private readonly reconnectTokenFactory: () => string;
  private readonly matchIdFactory: () => string;
  private readonly maxRooms: number;

  constructor(options: RoomManagerOptions = {}) {
    const random = options.random ?? Math.random;
    this.repo = options.repo;
    this.dailyRepo = options.dailyRepo;
    this.now = options.now ?? (() => Date.now());
    this.random = random;
    this.puzzleFactory =
      options.puzzleFactory ?? ((difficulty) => generatePuzzle(difficulty, random));
    this.roomCodeFactory = options.roomCodeFactory ?? (() => roomCodeAlphabet());
    this.reconnectTokenFactory = options.reconnectTokenFactory ?? (() => nanoid(24));
    this.matchIdFactory = options.matchIdFactory ?? (() => `match_${nanoid(12)}`);
    this.maxRooms = options.maxRooms ?? MAX_ACTIVE_ROOMS;
  }

  get activeRoomCount(): number {
    return this.rooms.size;
  }

  get queuedCount(): number {
    return this.queue.size;
  }

  getUserRoomCode(userId: string): string | null {
    return this.findRoomByUser(userId)?.code ?? null;
  }

  getRoom(roomCode: string): RoomRuntime | undefined {
    return this.rooms.get(normalizeRoomCode(roomCode));
  }

  createRoom(identity: PlayerIdentity, input: CreateRoomInput): RoomRuntime | null {
    if (this.rooms.size >= this.maxRooms) {
      this.sendErrorToSocket(
        identity.socket,
        'SERVER_FULL',
        'Server is at room capacity, please retry shortly',
      );
      return null;
    }

    this.leaveQueue(identity.userId, true);
    this.detachExisting(identity.userId);

    const timestamp = this.now();
    const solo = input.mode === 'practice' || input.mode === 'daily';
    const room: RoomRuntime = {
      code: this.nextRoomCode(),
      mode: input.mode,
      botTier: input.mode === 'bot' ? (input.botTier ?? 'rookie') : null,
      difficulty: input.difficulty,
      // A solo round always runs once; the board, not a scoreboard, is the test.
      totalRounds: solo ? 1 : input.totalRounds,
      currentRound: 0,
      phase: 'waiting',
      players: new Map(),
      round: null,
      lastTarget: null,
      lastMovesRequired: 0,
      replayRounds: [],
      createdAt: timestamp,
      lastActivityAt: timestamp,
      transitionTimer: null,
      cleanupTimer: null,
      progressQueue: Promise.resolve(),
    };
    this.rooms.set(room.code, room);

    this.sockets.set(identity.userId, identity.socket);
    const host = this.createHumanPlayer(identity, solo || input.mode === 'bot');
    room.players.set(host.userId, host);

    if (input.mode === 'bot') {
      const bot = this.createBotPlayer(room.botTier ?? 'rookie');
      room.players.set(bot.userId, bot);
    }

    this.broadcastRoomState(room);
    if (input.mode === 'bot' || solo) {
      this.startRound(room, 1);
    } else {
      this.persistProgress(room);
    }

    return room;
  }

  joinRoom(roomCode: string, identity: PlayerIdentity): RoomRuntime | null {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) {
      this.sendErrorToSocket(identity.socket, 'ROOM_NOT_FOUND', 'That room code does not exist');
      return null;
    }

    const existing = room.players.get(identity.userId);
    if (existing) {
      return this.attachSocket(room, existing, identity.socket);
    }

    if (room.players.size >= MAX_PLAYERS) {
      this.sendErrorToSocket(identity.socket, 'ROOM_FULL', 'That room already has two players');
      return null;
    }

    if (room.phase !== 'waiting') {
      this.sendErrorToSocket(identity.socket, 'ROOM_FULL', 'That match is already in progress');
      return null;
    }

    // A player may only hold a seat in one room: joining another room releases
    // the previous seat (including any live-progress row it owned).
    this.leaveQueue(identity.userId, true);
    this.detachExisting(identity.userId);

    this.sockets.set(identity.userId, identity.socket);
    const player = this.createHumanPlayer(identity, false);
    room.players.set(player.userId, player);
    this.touch(room);
    this.broadcastRoomState(room);
    this.persistProgress(room);
    this.maybeStartPvp(room);
    return room;
  }

  reconnect(
    roomCode: string,
    reconnectToken: string,
    socket: SocketSink,
    authenticatedUserId?: string,
  ): { userId: string; roomCode: string } | null {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) {
      this.sendErrorToSocket(socket, 'ROOM_NOT_FOUND', 'That room is no longer available');
      return null;
    }

    let player: PlayerRuntime | undefined;
    for (const candidate of room.players.values()) {
      if (
        !candidate.isBot &&
        candidate.reconnectToken === reconnectToken &&
        (authenticatedUserId === undefined || candidate.userId === authenticatedUserId)
      ) {
        player = candidate;
        break;
      }
    }

    if (!player) {
      this.sendErrorToSocket(socket, 'UNAUTHORIZED', 'Invalid reconnect token for this room');
      return null;
    }

    this.attachSocket(room, player, socket);
    return { userId: player.userId, roomCode: room.code };
  }

  joinQueue(identity: PlayerIdentity & { elo: number }, input: JoinQueueInput): RoomRuntime | null {
    this.detachExisting(identity.userId);
    this.queue.delete(identity.userId);
    this.sockets.set(identity.userId, identity.socket);

    const timestamp = this.now();
    const initialTolerance = queueTolerance(0);
    const entry: QueueEntry = {
      userId: identity.userId,
      playerName: identity.playerName,
      elo: identity.elo,
      difficulty: input.difficulty,
      totalRounds: input.totalRounds,
      enqueuedAtMs: timestamp,
      socket: identity.socket,
      lastTolerance: initialTolerance,
    };
    this.queue.set(identity.userId, entry);

    const matchedRoom = this.matchFromQueue(timestamp, identity.userId);
    if (matchedRoom) {
      if (this.queue.size === 0) this.stopQueueTimer();
      return matchedRoom;
    }

    if (this.queue.has(identity.userId)) {
      this.sendTo(entry.socket, {
        type: 'QUEUE_STATUS',
        queued: true,
        difficulty: entry.difficulty,
        totalRounds: entry.totalRounds,
        elo: entry.elo,
        tolerance: entry.lastTolerance,
        queuedAtMs: entry.enqueuedAtMs,
      });
      this.ensureQueueTimer();
    }
    return null;
  }

  leaveQueue(userId: string, notify = true): boolean {
    const entry = this.queue.get(userId);
    if (!entry) return false;
    this.queue.delete(userId);
    if (this.queue.size === 0) {
      this.stopQueueTimer();
    }
    if (notify) {
      this.sendTo(entry.socket, { type: 'QUEUE_STATUS', queued: false });
    }
    return true;
  }

  /** Evaluates queued players with expanding Elo windows; returns matches formed. */
  sweepQueue(now: number = this.now()): number {
    if (this.queue.size === 0) {
      this.stopQueueTimer();
      return 0;
    }

    const pairs = selectMatchPairs([...this.queue.values()], now);
    let matched = 0;
    for (const [first, second] of pairs) {
      if (this.createMatchedRoom(first, second, now)) {
        matched += 1;
      }
    }

    for (const entry of this.queue.values()) {
      const tolerance = queueTolerance(now - entry.enqueuedAtMs);
      if (tolerance !== entry.lastTolerance) {
        entry.lastTolerance = tolerance;
        this.sendTo(entry.socket, {
          type: 'QUEUE_STATUS',
          queued: true,
          difficulty: entry.difficulty,
          totalRounds: entry.totalRounds,
          elo: entry.elo,
          tolerance,
          queuedAtMs: entry.enqueuedAtMs,
        });
      }
    }

    if (this.queue.size === 0) {
      this.stopQueueTimer();
    }
    return matched;
  }

  private matchFromQueue(now: number, targetUserId: string): RoomRuntime | null {
    const pairs = selectMatchPairs([...this.queue.values()], now);
    let targetRoom: RoomRuntime | null = null;
    for (const [first, second] of pairs) {
      const room = this.createMatchedRoom(first, second, now);
      if (room && (first.userId === targetUserId || second.userId === targetUserId)) {
        targetRoom = room;
      }
    }
    return targetRoom;
  }

  private createMatchedRoom(
    first: QueueEntry,
    second: QueueEntry,
    timestamp: number,
  ): RoomRuntime | null {
    if (this.rooms.size >= this.maxRooms) {
      this.queue.delete(first.userId);
      this.queue.delete(second.userId);
      this.sendErrorToSocket(
        first.socket,
        'SERVER_FULL',
        'Server is at room capacity, please retry shortly',
      );
      this.sendErrorToSocket(
        second.socket,
        'SERVER_FULL',
        'Server is at room capacity, please retry shortly',
      );
      return null;
    }

    this.queue.delete(first.userId);
    this.queue.delete(second.userId);

    const room: RoomRuntime = {
      code: this.nextRoomCode(),
      mode: 'pvp',
      botTier: null,
      difficulty: first.difficulty,
      totalRounds: first.totalRounds,
      currentRound: 0,
      phase: 'waiting',
      players: new Map(),
      round: null,
      lastTarget: null,
      lastMovesRequired: 0,
      replayRounds: [],
      createdAt: timestamp,
      lastActivityAt: timestamp,
      transitionTimer: null,
      cleanupTimer: null,
      progressQueue: Promise.resolve(),
    };
    this.rooms.set(room.code, room);

    const playerA = this.createHumanPlayer(first, true);
    const playerB = this.createHumanPlayer(second, true);
    room.players.set(playerA.userId, playerA);
    room.players.set(playerB.userId, playerB);

    this.sendTo(first.socket, { type: 'QUEUE_STATUS', queued: false });
    this.sendTo(second.socket, { type: 'QUEUE_STATUS', queued: false });
    this.startRound(room, 1);
    return room;
  }

  private ensureQueueTimer(): void {
    if (this.queueTimer) return;
    this.queueTimer = setInterval(() => {
      this.sweepQueue();
    }, 2000);
    this.queueTimer.unref?.();
  }

  private stopQueueTimer(): void {
    if (!this.queueTimer) return;
    clearInterval(this.queueTimer);
    this.queueTimer = null;
  }

  setReady(userId: string, ready: boolean): void {
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;

    player.ready = ready;
    this.touch(room);
    this.broadcastRoomState(room);
    this.maybeStartPvp(room);
    this.persistProgress(room);
  }

  /** Mirror a live display-name edit into the room, queue, peers, and replica rows. */
  updatePlayerName(userId: string, playerName: string): void {
    const queued = this.queue.get(userId);
    if (queued) {
      queued.playerName = playerName;
    }
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;

    player.playerName = playerName;
    this.touch(room);
    this.broadcastRoomState(room);
    this.persistProgress(room);
  }

  handleMove(userId: string, message: MakeMoveMessage): void {
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;

    const round = room.round;
    // Synchronous guard: no await before this check, so a simultaneous winning
    // move from the other player can never double-resolve the round.
    if (
      room.phase !== 'playing' ||
      !round ||
      round.resolved ||
      round.roundNumber !== message.roundNumber
    ) {
      this.sendError(player, 'STALE_ROUND', 'This round has already been resolved');
      return;
    }

    this.applyPlayerMove(room, player, message, message.roundNumber, true);
  }

  handleUndo(userId: string, message: UndoMoveMessage): void {
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;
    const round = room.round;

    if (
      room.phase !== 'playing' ||
      !round ||
      round.resolved ||
      round.roundNumber !== message.roundNumber
    ) {
      this.sendError(player, 'STALE_ROUND', 'This round has already been resolved');
      return;
    }

    if (player.board.history.length === 0) {
      this.sendError(player, 'INVALID_MOVE', 'There is no move to undo');
      return;
    }

    player.board = undoMove(player.board);
    player.movesCompleted = player.board.history.length;
    this.publishBoardChange(room, player, round.roundNumber, true);
    this.persistProgress(room);
  }

  handleReset(userId: string, message: ResetBoardMessage): void {
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;
    const round = room.round;

    if (
      room.phase !== 'playing' ||
      !round ||
      round.resolved ||
      round.roundNumber !== message.roundNumber
    ) {
      this.sendError(player, 'STALE_ROUND', 'This round has already been resolved');
      return;
    }

    player.board = resetBoard(player.board);
    player.movesCompleted = 0;
    this.publishBoardChange(room, player, round.roundNumber, true);
    this.persistProgress(room);
  }

  /** Practice-only: reveal the next verified move that still fits this board. */
  requestHint(userId: string): void {
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;

    if (room.mode !== 'practice') {
      this.sendError(player, 'INVALID_MOVE', 'Hints are only available in practice rounds');
      return;
    }

    const round = room.round;
    if (room.phase !== 'playing' || !round) {
      this.sendError(player, 'STALE_ROUND', 'This round is not open for hints');
      return;
    }

    const hint = nextHintStep(round.puzzle.botMovePlan, player.board.cards);
    this.sendTo(player.socket, {
      type: 'HINT',
      roundNumber: round.roundNumber,
      stepNumber: hint?.stepNumber ?? 0,
      text: hint
        ? hint.text
        : 'This board no longer matches the sample path. Reset the board to follow the hints.',
      cardAId: hint?.cardAId ?? null,
      cardBId: hint?.cardBId ?? null,
      done: hint === null,
    });
  }

  /** Answers a replay request; null means the match is not stored. */
  async sendReplay(userId: string, matchId: string): Promise<void> {
    const socket = this.sockets.get(userId) ?? null;
    if (!socket) return;
    const stored = this.repo ? await this.repo.getMatchReplay(matchId) : null;
    const replay = stored ?? this.replayCache.get(matchId) ?? null;
    this.sendTo(socket, { type: 'REPLAY_STATE', replay });
  }

  /** Sends the caller today's fastest solves for one tier. */
  async sendDailyLeaderboard(userId: string, difficulty: Difficulty): Promise<void> {
    const socket = this.sockets.get(userId) ?? null;
    if (!socket) return;

    const day = dayKey(this.now());
    const [rows, mine] = this.dailyRepo
      ? await Promise.all([
          this.dailyRepo.getDailyLeaderboard(day, difficulty, DAILY_LEADERBOARD_LIMIT),
          this.dailyRepo.getDailySolve(day, difficulty, userId),
        ])
      : [[], null];

    this.sendTo(socket, {
      type: 'DAILY_STATE',
      day,
      difficulty,
      leaderboard: rows.map((row) => ({
        userId: row.userId,
        playerName: row.playerName,
        solveMs: row.solveMs,
        score: row.score,
        solvedAt: row.solvedAt,
      })),
      yourBestMs: mine?.solveMs ?? null,
    });
  }

  private async recordDailySolve(
    userId: string,
    playerName: string,
    difficulty: Difficulty,
    solveMs: number,
    score: number,
  ): Promise<void> {
    const repo = this.dailyRepo;
    if (!repo) return;
    try {
      await repo.recordDailySolve({
        day: dayKey(this.now()),
        userId,
        playerName,
        difficulty,
        solveMs,
        score,
        solvedAt: new Date(this.now()).toISOString(),
      });
    } catch (error) {
      console.error('[rooms] recordDailySolve failed', error);
    }
    await this.sendDailyLeaderboard(userId, difficulty);
  }

  rematch(userId: string): void {
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;

    if (room.phase !== 'match_over') {
      this.sendError(player, 'INVALID_MOVE', 'Rematch is only available after a match ends');
      return;
    }

    this.clearRoomTimers(room);
    room.currentRound = 0;
    room.round = null;
    room.phase = 'waiting';

    for (const contestant of room.players.values()) {
      contestant.score = 0;
      contestant.roundWins = 0;
      contestant.totalSolveMs = 0;
      contestant.solveCount = 0;
      contestant.movesCompleted = 0;
      contestant.board = createInitialBoard([]);
      contestant.ready = contestant.isBot || room.mode === 'bot';
    }

    room.replayRounds = [];
    this.broadcastRoomState(room);
    this.persistProgress(room);

    if (room.mode === 'bot' || room.mode === 'practice' || room.mode === 'daily') {
      this.startRound(room, 1);
    } else {
      this.maybeStartPvp(room);
    }
  }

  leaveRoom(userId: string): void {
    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player) return;

    this.sockets.delete(userId);

    if (player.graceTimer) {
      clearTimeout(player.graceTimer);
      player.graceTimer = null;
    }

    // A mid-match departure is a forfeit, not an escape hatch: keep the player
    // in the roster until finalizeMatch has rated both participants, then drop
    // the seat. Deleting first would silently skip Elo and match_results.
    if (room.phase === 'playing' || room.phase === 'round_over') {
      player.connected = false;
      player.socket = null;
      this.touch(room);

      const round = room.round;
      if (round) {
        round.resolved = true;
        this.clearRoundTimers(round);
      }
      void this.finalizeMatch(room.code, userId);
      return;
    }

    room.players.delete(userId);
    this.sockets.delete(userId);
    this.touch(room);

    if (this.humanCount(room) === 0) {
      this.destroyRoom(room.code);
      return;
    }

    this.broadcastRoomState(room);
    this.persistProgress(room);
  }

  handleDisconnect(userId: string, socket?: SocketSink): void {
    const queued = this.queue.get(userId);
    if (queued && (socket === undefined || queued.socket === socket)) {
      this.leaveQueue(userId, false);
    }

    const room = this.findRoomByUser(userId);
    const player = room?.players.get(userId);
    if (!room || !player || player.isBot) return;

    // A socket that already lost the race to a newer connection must never tear
    // down the live one or start a grace timer for it.
    if (socket !== undefined && player.socket !== socket) return;

    player.connected = false;
    player.socket = null;
    this.sockets.delete(userId);
    this.touch(room);

    if (room.phase === 'waiting') {
      this.leaveRoom(userId);
      return;
    }

    if (player.graceTimer) {
      clearTimeout(player.graceTimer);
    }
    player.graceTimer = setTimeout(() => {
      player.graceTimer = null;
      this.expireGrace(room.code, userId);
    }, RECONNECT_GRACE_MS);

    this.broadcastRoomState(room);
    this.persistProgress(room);
  }

  /** Tear every room down: used during shutdown so no timer fires afterwards. */
  destroyAll(): void {
    this.stopQueueTimer();
    this.queue.clear();
    for (const roomCode of [...this.rooms.keys()]) {
      this.destroyRoom(roomCode);
    }
  }

  /** Wait for the persistence queues, so a shutdown does not drop the last writes. */
  async drainProgress(): Promise<void> {
    await Promise.allSettled([...this.rooms.values()].map((room) => room.progressQueue));
  }

  /** Drop rooms that have been idle for 15 minutes. */
  sweepIdleRooms(now: number = this.now()): number {
    let removed = 0;
    for (const room of [...this.rooms.values()]) {
      if (now - room.lastActivityAt >= ROOM_IDLE_GC_MS) {
        this.destroyRoom(room.code);
        removed += 1;
      }
    }
    return removed;
  }

  /* ---------------------------------------------------------------- */
  /* Runtime plumbing                                                  */
  /* ---------------------------------------------------------------- */

  private createHumanPlayer(identity: PlayerIdentity, ready: boolean): PlayerRuntime {
    return {
      userId: identity.userId,
      playerName: identity.playerName,
      isBot: false,
      ready,
      connected: identity.socket !== null,
      score: 0,
      roundWins: 0,
      totalSolveMs: 0,
      solveCount: 0,
      reconnectToken: this.reconnectTokenFactory(),
      socket: identity.socket,
      board: createInitialBoard([]),
      movesCompleted: 0,
      graceTimer: null,
    };
  }

  private createBotPlayer(tier: BotTier): PlayerRuntime {
    const profile = BOT_PROFILES[tier];
    return {
      userId: profile.id,
      playerName: profile.name,
      isBot: true,
      ready: true,
      connected: true,
      score: 0,
      roundWins: 0,
      totalSolveMs: 0,
      solveCount: 0,
      reconnectToken: this.reconnectTokenFactory(),
      socket: null,
      board: createInitialBoard([]),
      movesCompleted: 0,
      graceTimer: null,
    };
  }

  private nextRoomCode(): string {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const code = normalizeRoomCode(this.roomCodeFactory());
      if (code.length === ROOM_CODE_LENGTH && !this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Unable to allocate an unused room code');
  }

  private detachExisting(userId: string): void {
    if (this.findRoomByUser(userId)) {
      this.leaveRoom(userId);
    }
  }

  private findRoomByUser(userId: string): RoomRuntime | undefined {
    for (const room of this.rooms.values()) {
      if (room.players.has(userId)) return room;
    }
    return undefined;
  }

  private attachSocket(
    room: RoomRuntime,
    player: PlayerRuntime,
    socket: SocketSink | null,
  ): RoomRuntime {
    if (player.graceTimer) {
      clearTimeout(player.graceTimer);
      player.graceTimer = null;
    }
    player.socket = socket;
    player.connected = socket !== null;
    this.sockets.set(player.userId, socket);
    this.touch(room);
    this.sendRoomState(room, player);
    this.broadcastRoomState(room, player.userId);
    this.persistProgress(room);
    return room;
  }

  private touch(room: RoomRuntime): void {
    room.lastActivityAt = this.now();
  }

  private humanCount(room: RoomRuntime): number {
    let count = 0;
    for (const player of room.players.values()) {
      if (!player.isBot) count += 1;
    }
    return count;
  }

  private maybeStartPvp(room: RoomRuntime): void {
    if (room.mode !== 'pvp' || room.phase !== 'waiting') return;
    const players = [...room.players.values()];
    if (players.length < MAX_PLAYERS) return;
    if (!players.every((player) => player.ready)) return;
    this.startRound(room, 1);
  }

  private startRound(room: RoomRuntime, roundNumber: number): void {
    const puzzle =
      room.mode === 'daily'
        ? dailyPuzzle(dayKey(this.now()), room.difficulty)
        : this.puzzleFactory(room.difficulty);
    const preset = DIFFICULTIES[room.difficulty];
    const startedAtMs = this.now();

    if (room.transitionTimer) {
      clearTimeout(room.transitionTimer);
      room.transitionTimer = null;
    }
    if (room.round) {
      this.clearRoundTimers(room.round);
    }

    const round: RoundRuntime = {
      roundNumber,
      puzzle,
      target: puzzle.target,
      movesRequired: puzzle.cards.length - 1,
      roundDurationMs: preset.roundDurationMs,
      startedAtMs,
      deadlineMs: startedAtMs + preset.roundDurationMs,
      resolved: false,
      timer: null,
      botRunner: null,
    };

    room.round = round;
    room.currentRound = roundNumber;
    room.lastTarget = round.target;
    room.lastMovesRequired = round.movesRequired;
    if (room.replayRounds.length < MAX_REPLAY_ROUNDS) {
      room.replayRounds.push({
        roundNumber,
        target: round.target,
        cards: puzzle.cards.map(({ id, display, expr }) => ({ id, display, expr })),
        winnerUserId: null,
        winningExpr: null,
        moves: [],
        startedAtMs,
      });
    }
    room.phase = 'playing';
    this.touch(room);

    for (const player of room.players.values()) {
      player.board = createInitialBoard(puzzle.cards);
      player.movesCompleted = 0;
    }

    round.timer = setTimeout(
      () => this.handleRoundTimeout(room.code, roundNumber),
      preset.roundDurationMs,
    );

    this.broadcastRoomState(room);
    this.persistProgress(room);

    if (room.mode === 'bot') {
      this.startBotForRound(room);
    }
  }

  private startBotForRound(room: RoomRuntime): void {
    const round = room.round;
    if (!round) return;
    const bot = [...room.players.values()].find((player) => player.isBot);
    if (!bot) return;

    round.botRunner = startBotRunner({
      botTier: room.botTier ?? 'rookie',
      plan: round.puzzle.botMovePlan,
      getAvailableCards: () => bot.board.cards,
      onAction: (action) => this.onBotAction(room.code, round.roundNumber, bot.userId, action),
      rand: this.random,
    });
  }

  private onBotAction(
    roomCode: string,
    roundNumber: number,
    botUserId: string,
    action: BotAction,
  ): void {
    const room = this.rooms.get(roomCode);
    const round = room?.round;
    const bot = room?.players.get(botUserId);
    if (!room || !round || !bot) return;
    if (room.phase !== 'playing' || round.resolved || round.roundNumber !== roundNumber) return;

    if (action.type === 'move') {
      this.applyPlayerMove(room, bot, action.move, roundNumber, false);
      return;
    }

    bot.board = undoMove(bot.board);
    bot.movesCompleted = bot.board.history.length;
    this.publishBoardChange(room, bot, roundNumber, false);
    this.persistProgress(room);
  }

  /** Keep the move trace small and strictly ordered for the replay viewer. */
  private recordReplayMove(
    room: RoomRuntime,
    player: PlayerRuntime,
    move: MoveInput,
    mergedCard: CardDTO,
    startedAtMs: number,
  ): void {
    const replayRound = room.replayRounds[room.replayRounds.length - 1];
    if (!replayRound || replayRound.roundNumber !== room.currentRound) return;
    if (replayRound.moves.length >= MAX_REPLAY_MOVES_PER_ROUND) return;

    replayRound.moves.push({
      userId: player.userId,
      cardAId: move.cardAId,
      cardBId: move.cardBId,
      operator: move.operator,
      resultId: mergedCard.id,
      resultDisplay: mergedCard.display,
      resultExpr: mergedCard.expr,
      atMs: Math.max(0, this.now() - startedAtMs),
    });
  }

  private publishBoardChange(
    room: RoomRuntime,
    player: PlayerRuntime,
    roundNumber: number,
    notifySelf: boolean,
  ): void {
    this.touch(room);
    if (notifySelf) {
      this.sendBoardUpdate(player, roundNumber);
    }
    this.sendOpponentProgress(room, player);
  }

  private applyPlayerMove(
    room: RoomRuntime,
    player: PlayerRuntime,
    move: MoveInput,
    roundNumber: number,
    notify: boolean,
  ): boolean {
    const round = room.round;
    if (!round || round.resolved || round.roundNumber !== roundNumber || room.phase !== 'playing') {
      return false;
    }

    try {
      const result = applyMove(
        player.board,
        round.target,
        move.cardAId,
        move.cardBId,
        move.operator,
      );
      player.board = result.nextState;
      player.movesCompleted = result.movesCompleted;
      this.recordReplayMove(room, player, move, result.mergedCard, round.startedAtMs);
      this.publishBoardChange(room, player, round.roundNumber, notify);

      if (result.isWin) {
        this.resolveWin(room, player, result.winningExpr);
      } else {
        this.persistProgress(room);
      }
      return true;
    } catch (error) {
      if (notify && error instanceof EngineError) {
        this.sendError(player, error.code, error.message);
        return false;
      }
      if (!(error instanceof EngineError)) {
        console.error('[rooms] unexpected move failure', error);
      }
      return false;
    }
  }

  private resolveWin(room: RoomRuntime, player: PlayerRuntime, winningExpr: string | null): void {
    const round = room.round;
    if (!round || round.resolved) return;

    round.resolved = true;
    this.clearRoundTimers(round);

    const preset = DIFFICULTIES[room.difficulty];
    const timestamp = this.now();
    const points = roundPoints(
      round.deadlineMs - timestamp,
      preset.roundDurationMs,
      preset.difficultyBonus,
    );

    player.score += points;
    player.roundWins += 1;
    player.totalSolveMs += Math.max(0, timestamp - round.startedAtMs);
    player.solveCount += 1;
    const replayRound = room.replayRounds[room.replayRounds.length - 1];
    if (replayRound && replayRound.roundNumber === round.roundNumber) {
      replayRound.winnerUserId = player.userId;
      replayRound.winningExpr = winningExpr;
    }
    room.phase = 'round_over';
    this.touch(room);

    this.broadcastRoundOver(room, {
      winnerUserId: player.userId,
      winnerName: player.playerName,
      pointsAwarded: points,
      winningExpr,
    });
    this.persistProgress(room);

    if (room.mode === 'daily' && !player.isBot) {
      void this.recordDailySolve(
        player.userId,
        player.playerName,
        room.difficulty,
        Math.max(0, timestamp - round.startedAtMs),
        points,
      );
    }

    this.scheduleTransition(room);
  }

  private handleRoundTimeout(roomCode: string, roundNumber: number): void {
    const room = this.rooms.get(roomCode);
    const round = room?.round;
    if (!room || !round || round.resolved || round.roundNumber !== roundNumber) return;

    round.resolved = true;
    this.clearRoundTimers(round);
    room.phase = 'round_over';
    this.touch(room);

    this.broadcastRoundOver(room, {
      winnerUserId: null,
      winnerName: null,
      pointsAwarded: 0,
      winningExpr: null,
    });
    this.persistProgress(room);
    this.scheduleTransition(room);
  }

  private scheduleTransition(room: RoomRuntime): void {
    if (room.transitionTimer) {
      clearTimeout(room.transitionTimer);
    }
    room.transitionTimer = setTimeout(() => {
      room.transitionTimer = null;
      if (room.phase !== 'round_over') return;
      if (room.currentRound >= room.totalRounds) {
        void this.finalizeMatch(room.code);
        return;
      }
      this.startRound(room, room.currentRound + 1);
    }, INTER_ROUND_PAUSE_MS);
  }

  private async finalizeMatch(roomCode: string, forfeitedUserId?: string): Promise<void> {
    const room = this.rooms.get(roomCode);
    if (!room || room.phase === 'match_over') return;

    room.phase = 'match_over';
    if (room.round) {
      room.round.resolved = true;
      this.clearRoundTimers(room.round);
    }
    room.round = null;
    this.touch(room);

    const standingsBase = [...room.players.values()].map((player) => ({
      userId: player.userId,
      playerName: player.playerName,
      isBot: player.isBot,
      score: player.score,
      roundsWon: player.roundWins,
      avgSolveMs: player.solveCount > 0 ? Math.round(player.totalSolveMs / player.solveCount) : 0,
    }));

    standingsBase.sort(
      (left, right) => right.score - left.score || right.roundsWon - left.roundsWon,
    );

    let winnerUserId: string | null;
    if (forfeitedUserId !== undefined) {
      // The player who walked away always loses, even at 0-0 with the higher score.
      const remaining = [...room.players.values()].find(
        (candidate) => candidate.userId !== forfeitedUserId,
      );
      winnerUserId = remaining ? remaining.userId : null;
    } else {
      const bestScore = standingsBase.reduce((best, standing) => Math.max(best, standing.score), 0);
      const leaders = standingsBase.filter((standing) => standing.score === bestScore);
      const winner = leaders.length === 1 ? leaders[0] : undefined;
      winnerUserId = winner ? winner.userId : null;
    }
    const matchId = this.matchIdFactory();
    const solo = room.mode === 'practice' || room.mode === 'daily';

    let eloMap: Record<string, { eloBefore: number; eloAfter: number }> = {};
    if (this.repo && solo) {
      // A solo round never moves the rating: show the player their current one.
      const human = standingsBase.find((standing) => !standing.isBot);
      if (human) {
        const elo = await this.repo.getPlayerElo(human.userId);
        eloMap[human.userId] = { eloBefore: elo, eloAfter: elo };
      }
    } else if (this.repo) {
      try {
        eloMap = await this.repo.recordMatchElo({
          matchId,
          roomCode: room.code,
          winnerUserId,
          participants: standingsBase,
        });
      } catch (error) {
        console.error('[rooms] recordMatchElo failed', error);
      }
    }

    const standings: MatchStandingDTO[] = standingsBase.map((standing) => {
      const elo = eloMap[standing.userId];
      return {
        ...standing,
        eloBefore: elo?.eloBefore ?? STARTING_ELO,
        eloAfter: elo?.eloAfter ?? STARTING_ELO,
      };
    });

    const message: ServerMessage = {
      type: 'MATCH_OVER',
      matchId,
      winnerUserId,
      standings,
    };
    this.broadcast(room, message);
    this.persistProgress(room);

    if (this.repo && !solo) {
      const playedAt = new Date(this.now()).toISOString();
      const rows: MatchResultInsert[] = standings.map((standing) => ({
        match_id: matchId,
        room_code: room.code,
        user_id: standing.userId,
        player_name: standing.playerName,
        is_bot: standing.isBot,
        difficulty: room.difficulty,
        score: standing.score,
        rounds_won: standing.roundsWon,
        total_rounds: room.totalRounds,
        avg_solve_ms: standing.avgSolveMs,
        match_winner: winnerUserId === standing.userId,
        played_at: playedAt,
      }));

      try {
        await this.repo.insertMatchResults(rows);
      } catch (error) {
        console.error('[rooms] insertMatchResults failed', error);
      }
    }

    // The replay is opt-in reading material, so a failed write never blocks the
    // match result. It is stored for solo rounds too, where it is most useful.
    // The in-memory cache fills with or without a database, so a dev server
    // (and the e2e suite) can answer replay requests too.
    {
      const createdAt = new Date(this.now()).toISOString();
      const replay: MatchReplayDTO = {
        matchId,
        roomCode: room.code,
        mode: room.mode,
        difficulty: room.difficulty,
        totalRounds: room.totalRounds,
        winnerUserId,
        createdAt,
        players: standings.map((standing) => ({
          userId: standing.userId,
          playerName: standing.playerName,
          isBot: standing.isBot,
          score: standing.score,
          roundsWon: standing.roundsWon,
          eloBefore: standing.eloBefore,
          eloAfter: standing.eloAfter,
        })),
        rounds: room.replayRounds.map((round) => ({
          roundNumber: round.roundNumber,
          target: round.target,
          cards: round.cards,
          winnerUserId: round.winnerUserId,
          winningExpr: round.winningExpr,
          moves: round.moves,
        })),
      };

      this.replayCache.set(matchId, replay);
      if (this.replayCache.size > 50) {
        const oldest = this.replayCache.keys().next().value;
        if (oldest) this.replayCache.delete(oldest);
      }

      try {
        await this.repo?.insertMatchReplay({
          match_id: matchId,
          room_code: room.code,
          mode: room.mode,
          difficulty: room.difficulty,
          total_rounds: room.totalRounds,
          winner_user_id: winnerUserId,
          payload: replay,
          created_at: createdAt,
        });
      } catch (error) {
        console.error('[rooms] insertMatchReplay failed', error);
      }
    }

    // Elo and results are recorded for the forfeiter first; only now is the
    // seat released so the room can be collected if nobody is left.
    if (forfeitedUserId !== undefined) {
      room.players.delete(forfeitedUserId);
    }
    if (this.humanCount(room) === 0) {
      this.destroyRoom(room.code);
      return;
    }

    this.scheduleLiveProgressCleanup(room);
  }

  private scheduleLiveProgressCleanup(room: RoomRuntime): void {
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
    }
    const repo = this.repo;
    room.cleanupTimer = setTimeout(() => {
      room.cleanupTimer = null;
      if (repo) {
        this.enqueueProgress(room, async () => {
          await repo.deleteRoomLiveProgress(room.code);
        });
      }
    }, LIVE_PROGRESS_CLEANUP_MS);
  }

  private expireGrace(roomCode: string, userId: string): void {
    const room = this.rooms.get(roomCode);
    const player = room?.players.get(userId);
    if (!room || !player || player.connected) return;
    this.leaveRoom(userId);
  }

  private destroyRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    this.clearRoomTimers(room);
    this.rooms.delete(roomCode);
    const repo = this.repo;
    if (repo) {
      // Queued behind any in-flight upserts so a deleted room can never be
      // resurrected by a write that was already on the wire.
      this.enqueueProgress(room, async () => {
        await repo.deleteRoomLiveProgress(roomCode);
      });
    }
  }

  private clearRoundTimers(round: RoundRuntime): void {
    if (round.timer) {
      clearTimeout(round.timer);
      round.timer = null;
    }
    if (round.botRunner) {
      round.botRunner.stop();
      round.botRunner = null;
    }
  }

  private clearRoomTimers(room: RoomRuntime): void {
    if (room.transitionTimer) {
      clearTimeout(room.transitionTimer);
      room.transitionTimer = null;
    }
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }
    if (room.round) {
      this.clearRoundTimers(room.round);
    }
    for (const player of room.players.values()) {
      if (player.graceTimer) {
        clearTimeout(player.graceTimer);
        player.graceTimer = null;
      }
    }
  }

  private buildRoomState(room: RoomRuntime, player: PlayerRuntime): ServerMessage {
    const round = room.round;
    const players: RoomPlayerDTO[] = [...room.players.values()].map((contestant) => ({
      userId: contestant.userId,
      playerName: contestant.playerName,
      isBot: contestant.isBot,
      ready: contestant.ready,
      connected: contestant.connected,
      score: contestant.score,
      roundWins: contestant.roundWins,
      movesCompleted: contestant.movesCompleted,
    }));

    return {
      type: 'ROOM_STATE',
      roomCode: room.code,
      reconnectToken: player.reconnectToken,
      mode: room.mode,
      botTier: room.botTier,
      difficulty: room.difficulty,
      phase: room.phase,
      totalRounds: room.totalRounds,
      currentRound: room.currentRound,
      serverTimeMs: this.now(),
      deadlineMs: round && !round.resolved ? round.deadlineMs : null,
      // After the last round closes, keep the dealt target and merge count so a
      // solo board never flips to "—" and "/ 0 merges" behind the summary.
      target: round ? round.target : room.lastTarget,
      movesRequired: round ? round.movesRequired : room.lastMovesRequired,
      players,
      cards: player.board.cards,
      canUndo: player.board.history.length > 0,
      movesCompleted: player.movesCompleted,
    };
  }

  private sendRoomState(room: RoomRuntime, player: PlayerRuntime): void {
    this.sendTo(player.socket, this.buildRoomState(room, player));
  }

  private broadcastRoomState(room: RoomRuntime, exceptUserId?: string): void {
    for (const player of room.players.values()) {
      if (player.userId === exceptUserId) continue;
      this.sendRoomState(room, player);
    }
  }

  private broadcastRoundOver(room: RoomRuntime, outcome: RoundOutcome): void {
    const round = room.round;
    if (!round) return;

    const scores: Record<string, number> = {};
    const roundWins: Record<string, number> = {};
    for (const player of room.players.values()) {
      scores[player.userId] = player.score;
      roundWins[player.userId] = player.roundWins;
    }

    this.broadcast(room, {
      type: 'ROUND_OVER',
      roundNumber: round.roundNumber,
      winnerUserId: outcome.winnerUserId,
      winnerName: outcome.winnerName,
      pointsAwarded: outcome.pointsAwarded,
      winningExpr: outcome.winningExpr,
      optimalExpr: round.puzzle.optimalExpr,
      optimalSteps: round.puzzle.optimalSteps,
      scores,
      roundWins,
      nextRoundAtMs: this.now() + INTER_ROUND_PAUSE_MS,
    });
  }

  private sendBoardUpdate(player: PlayerRuntime, roundNumber: number): void {
    this.sendTo(player.socket, {
      type: 'BOARD_UPDATE',
      roundNumber,
      cards: player.board.cards,
      canUndo: player.board.history.length > 0,
      movesCompleted: player.movesCompleted,
    });
  }

  private sendOpponentProgress(room: RoomRuntime, mover: PlayerRuntime): void {
    const round = room.round;
    if (!round) return;

    for (const player of room.players.values()) {
      if (player.userId === mover.userId) continue;
      this.sendTo(player.socket, {
        type: 'OPPONENT_PROGRESS',
        userId: mover.userId,
        movesCompleted: mover.movesCompleted,
        movesRequired: round.movesRequired,
      });
    }
  }

  private broadcast(room: RoomRuntime, message: ServerMessage): void {
    const payload = JSON.stringify(message);
    for (const player of room.players.values()) {
      player.socket?.send(payload);
    }
  }

  private sendTo(socket: SocketSink | null, message: ServerMessage): void {
    socket?.send(JSON.stringify(message));
  }

  private sendError(player: PlayerRuntime, code: ErrorCode, message: string): void {
    this.sendErrorToSocket(player.socket, code, message);
  }

  private sendErrorToSocket(socket: SocketSink | null, code: ErrorCode, message: string): void {
    if (!socket) return;
    socket.send(JSON.stringify({ type: 'ERROR', code, message } satisfies ServerMessage));
  }

  /**
   * Serialize every write for one room. Snapshot rows are built synchronously
   * by callers, then chained per room so a slow upsert can never overwrite a
   * newer one (or land after the room's delete).
   */
  private enqueueProgress(room: RoomRuntime, task: () => Promise<void>): void {
    room.progressQueue = room.progressQueue.then(task).catch((error: unknown) => {
      console.error('[rooms] progress persistence task failed', error);
    });
  }

  private persistProgress(room: RoomRuntime): void {
    const repo = this.repo;
    if (!repo) return;

    const updatedAt = new Date(this.now()).toISOString();
    const rows: LiveProgressInsert[] = [];
    for (const player of room.players.values()) {
      rows.push({
        id: liveProgressId(room.code, player.userId),
        room_code: room.code,
        user_id: player.userId,
        player_name: player.playerName,
        is_bot: player.isBot,
        round_number: room.currentRound,
        phase: room.phase,
        moves_completed: player.movesCompleted,
        moves_required: room.round?.movesRequired ?? 0,
        round_wins: player.roundWins,
        score: player.score,
        updated_at: updatedAt,
      });
    }

    this.enqueueProgress(room, async () => {
      await Promise.all(rows.map((row) => repo.upsertLiveProgress(row)));
    });
  }
}
