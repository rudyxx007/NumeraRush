import type {
  BotTier,
  Difficulty,
  GameMode,
  Operator,
  ReplayCardDTO,
  RoomPhase,
} from '@numera/shared';
import type { GeneratedPuzzle } from '../engine/puzzle-generator';
import type { PlayerBoardState } from '../engine/rule-engine';

export interface SocketSink {
  send(data: string): void;
}

export interface PlayerRuntime {
  userId: string;
  playerName: string;
  isBot: boolean;
  ready: boolean;
  connected: boolean;
  score: number;
  roundWins: number;
  totalSolveMs: number;
  solveCount: number;
  reconnectToken: string;
  socket: SocketSink | null;
  board: PlayerBoardState;
  movesCompleted: number;
  graceTimer: ReturnType<typeof setTimeout> | null;
}

export interface RoundRuntime {
  roundNumber: number;
  puzzle: GeneratedPuzzle;
  target: number;
  movesRequired: number;
  roundDurationMs: number;
  startedAtMs: number;
  deadlineMs: number;
  resolved: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  botRunner: { stop: () => void } | null;
}

export interface ReplayMoveRuntime {
  userId: string;
  cardAId: string;
  cardBId: string;
  operator: Operator;
  resultId: string;
  resultDisplay: string;
  resultExpr: string;
  atMs: number;
}

export interface ReplayRoundRuntime {
  roundNumber: number;
  target: number;
  cards: ReplayCardDTO[];
  winnerUserId: string | null;
  winningExpr: string | null;
  moves: ReplayMoveRuntime[];
  startedAtMs: number;
}

export interface RoomRuntime {
  code: string;
  mode: GameMode;
  botTier: BotTier | null;
  difficulty: Difficulty;
  totalRounds: number;
  currentRound: number;
  phase: RoomPhase;
  players: Map<string, PlayerRuntime>;
  round: RoundRuntime | null;
  /** Last dealt target, kept after the round closes so the board still reads true. */
  lastTarget: number | null;
  /** Last dealt merge count, kept for the same reason. */
  lastMovesRequired: number;
  /** Move trace for the replay viewer, in round order. */
  replayRounds: ReplayRoundRuntime[];
  createdAt: number;
  lastActivityAt: number;
  transitionTimer: ReturnType<typeof setTimeout> | null;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  progressQueue: Promise<void>;
}
