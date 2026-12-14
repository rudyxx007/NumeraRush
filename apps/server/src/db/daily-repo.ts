import type { Difficulty } from '@numera/shared';

export interface DailySolveInsert {
  day: string;
  userId: string;
  playerName: string;
  difficulty: Difficulty;
  solveMs: number;
  score: number;
  solvedAt: string;
}

export interface DailyLeaderboardRow {
  userId: string;
  playerName: string;
  difficulty: Difficulty;
  solveMs: number;
  score: number;
  solvedAt: string;
}

/** One row per player, day and tier; only the fastest solve is kept. */
export interface IDailyRepo {
  recordDailySolve(row: DailySolveInsert): Promise<void>;
  getDailyLeaderboard(
    day: string,
    difficulty: Difficulty,
    limit: number,
  ): Promise<DailyLeaderboardRow[]>;
  getDailySolve(
    day: string,
    difficulty: Difficulty,
    userId: string,
  ): Promise<DailyLeaderboardRow | null>;
}
