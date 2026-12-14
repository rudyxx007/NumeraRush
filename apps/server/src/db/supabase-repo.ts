import {
  BOT_PROFILES,
  type BotTier,
  type Difficulty,
  type MatchReplayDTO,
  MatchReplayDTOSchema,
  STARTING_ELO,
} from '@numera/shared';
import { type SupabaseClient, createClient } from '@supabase/supabase-js';
import { botMatchElo, pvpElo } from '../engine/elo';
import { isSupabaseConfigured } from '../env';
import { reportError } from '../observability';
import type { DailyLeaderboardRow, DailySolveInsert, IDailyRepo } from './daily-repo';

export interface LiveProgressInsert {
  id: string;
  room_code: string;
  user_id: string;
  player_name: string;
  is_bot: boolean;
  round_number: number;
  phase: string;
  moves_completed: number;
  moves_required: number;
  round_wins: number;
  score: number;
  updated_at: string;
}

export interface MatchResultInsert {
  match_id: string;
  room_code: string;
  user_id: string;
  player_name: string;
  is_bot: boolean;
  difficulty: Difficulty;
  score: number;
  rounds_won: number;
  total_rounds: number;
  avg_solve_ms: number;
  match_winner: boolean;
  played_at: string;
}

export interface MatchReplayInsert {
  match_id: string;
  room_code: string;
  mode: string;
  difficulty: Difficulty;
  total_rounds: number;
  winner_user_id: string | null;
  payload: MatchReplayDTO;
  created_at: string;
}

export interface EloParticipant {
  userId: string;
  playerName: string;
  isBot: boolean;
  score: number;
  roundsWon: number;
  avgSolveMs: number;
}

export interface RecordMatchEloParams {
  matchId: string;
  roomCode: string;
  winnerUserId: string | null;
  participants: EloParticipant[];
}

export interface EloSnapshot {
  eloBefore: number;
  eloAfter: number;
}

export interface ISupabaseRepo {
  verifyUserToken(jwt: string): Promise<{ userId: string } | null>;
  getPlayerElo(userId: string): Promise<number>;
  upsertLiveProgress(row: LiveProgressInsert): Promise<void>;
  deleteRoomLiveProgress(roomCode: string): Promise<void>;
  pruneStaleLiveProgress(olderThanIso: string): Promise<void>;
  insertMatchResults(rows: MatchResultInsert[]): Promise<void>;
  insertMatchReplay(row: MatchReplayInsert): Promise<void>;
  getMatchReplay(matchId: string): Promise<MatchReplayDTO | null>;
  recordMatchElo(params: RecordMatchEloParams): Promise<Record<string, EloSnapshot>>;
}

function toDailyRow(row: Record<string, unknown>): DailyLeaderboardRow {
  return {
    userId: String(row.user_id ?? ''),
    playerName: String(row.player_name ?? 'Player'),
    difficulty: (row.difficulty as Difficulty) ?? 'easy',
    solveMs: Number(row.solve_ms ?? 0),
    score: Number(row.score ?? 0),
    solvedAt: String(row.solved_at ?? ''),
  };
}

interface PlayerStatsRow {
  id: string;
  player_name: string | null;
  is_bot: boolean | null;
  elo_rating: number | null;
  matches_played: number | null;
  matches_won: number | null;
  fastest_solve_ms: number | null;
}

function botEloFromUserId(userId: string): number {
  const tier = userId.startsWith('bot:') ? (userId.slice(4) as BotTier) : null;
  if (tier && tier in BOT_PROFILES) {
    return BOT_PROFILES[tier].elo;
  }
  return STARTING_ELO;
}

/**
 * All DB access is best-effort: a transient Supabase failure is logged but must
 * never crash an in-memory match.
 */
export class SupabaseRepo implements ISupabaseRepo, IDailyRepo {
  private readonly client: SupabaseClient | null;
  private readonly devMode: boolean;

  constructor(config: { url?: string; secretKey?: string }) {
    this.devMode = !isSupabaseConfigured;
    if (this.devMode) {
      console.warn(
        '[supabase] Supabase not configured — running in dev mode (auth bypassed, DB writes are no-ops).',
      );
      this.client = null;
      return;
    }
    this.client = createClient(config.url as string, config.secretKey as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  /**
   * A failed write must never crash a match, but it must not disappear either:
   * it increments a counter, writes a structured log and reaches the reporter.
   */
  private fail(operation: 'read' | 'write', table: string, error: unknown): void {
    const wrapped =
      error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'unknown');
    reportError(wrapped, { area: 'database', operation, table, handled: true });
  }

  async verifyUserToken(jwt: string): Promise<{ userId: string } | null> {
    if (this.devMode) {
      // Dev mode: accept "dev:<userId>" tokens or use the token itself as userId.
      if (jwt.startsWith('dev:')) {
        const userId = jwt.slice(4).trim();
        return userId ? { userId } : null;
      }
      // Accept any non-empty token as a dev userId.
      if (jwt.trim().length > 0) {
        return { userId: jwt.trim() };
      }
      return null;
    }
    try {
      const { data, error } = await (this.client as SupabaseClient).auth.getUser(jwt);
      if (error || !data.user) {
        return null;
      }
      return { userId: data.user.id };
    } catch (error) {
      console.error('[supabase] verifyUserToken failed', error);
      return null;
    }
  }

  async getPlayerElo(userId: string): Promise<number> {
    if (this.devMode) {
      return STARTING_ELO;
    }
    try {
      const { data, error } = await (this.client as SupabaseClient)
        .from('player_stats')
        .select('elo_rating')
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        console.warn('[supabase] getPlayerElo read rejected', error.message);
        return STARTING_ELO;
      }
      const rating = (data as { elo_rating: number | null } | null)?.elo_rating;
      return typeof rating === 'number' && Number.isFinite(rating) ? rating : STARTING_ELO;
    } catch (error) {
      console.warn('[supabase] getPlayerElo threw', error);
      return STARTING_ELO;
    }
  }

  async upsertLiveProgress(row: LiveProgressInsert): Promise<void> {
    if (this.devMode) return;
    try {
      const { error } = await (this.client as SupabaseClient)
        .from('live_progress')
        .upsert(row, { onConflict: 'id' });
      if (error) this.fail('write', 'live_progress', error.message);
    } catch (error) {
      this.fail('write', 'live_progress', error);
    }
  }

  async deleteRoomLiveProgress(roomCode: string): Promise<void> {
    if (this.devMode) return;
    try {
      const { error } = await (this.client as SupabaseClient)
        .from('live_progress')
        .delete()
        .eq('room_code', roomCode);
      if (error) this.fail('write', 'live_progress', error.message);
    } catch (error) {
      this.fail('write', 'live_progress', error);
    }
  }

  async pruneStaleLiveProgress(olderThanIso: string): Promise<void> {
    if (this.devMode) return;
    try {
      const { error } = await (this.client as SupabaseClient)
        .from('live_progress')
        .delete()
        .lt('updated_at', olderThanIso);
      if (error) this.fail('write', 'live_progress', error.message);
    } catch (error) {
      this.fail('write', 'live_progress', error);
    }
  }

  async insertMatchResults(rows: MatchResultInsert[]): Promise<void> {
    if (this.devMode) return;
    if (rows.length === 0) return;
    try {
      const { error } = await (this.client as SupabaseClient).from('match_results').insert(rows);
      if (error) this.fail('write', 'match_results', error.message);
    } catch (error) {
      this.fail('write', 'match_results', error);
    }
  }

  async insertMatchReplay(row: MatchReplayInsert): Promise<void> {
    if (this.devMode) return;
    try {
      const { error } = await (this.client as SupabaseClient)
        .from('match_replays')
        .upsert(row, { onConflict: 'match_id' });
      if (error) this.fail('write', 'match_replays', error.message);
    } catch (error) {
      this.fail('write', 'match_replays', error);
    }
  }

  async getMatchReplay(matchId: string): Promise<MatchReplayDTO | null> {
    if (this.devMode) return null;
    try {
      const { data, error } = await (this.client as SupabaseClient)
        .from('match_replays')
        .select('payload')
        .eq('match_id', matchId)
        .maybeSingle();

      if (error) {
        this.fail('read', 'match_replays', error.message);
        return null;
      }
      const payload = (data as { payload?: unknown } | null)?.payload;
      const parsed = MatchReplayDTOSchema.safeParse(payload);
      return parsed.success ? parsed.data : null;
    } catch (error) {
      this.fail('read', 'match_replays', error);
      return null;
    }
  }

  async recordDailySolve(row: DailySolveInsert): Promise<void> {
    if (this.devMode) return;
    try {
      const client = this.client as SupabaseClient;
      const { data, error } = await client
        .from('daily_solves')
        .select('solve_ms')
        .eq('day', row.day)
        .eq('user_id', row.userId)
        .eq('difficulty', row.difficulty)
        .maybeSingle();

      if (error) {
        this.fail('read', 'daily_solves', error.message);
        return;
      }

      const previous = (data as { solve_ms: number | null } | null)?.solve_ms;
      // Only a faster solve replaces the row; the player keeps the best time.
      if (typeof previous === 'number' && previous <= row.solveMs) return;

      const { error: upsertError } = await client.from('daily_solves').upsert(
        {
          day: row.day,
          user_id: row.userId,
          player_name: row.playerName,
          difficulty: row.difficulty,
          solve_ms: row.solveMs,
          score: row.score,
          solved_at: row.solvedAt,
        },
        { onConflict: 'day,user_id,difficulty' },
      );
      if (upsertError) this.fail('write', 'daily_solves', upsertError.message);
    } catch (error) {
      this.fail('write', 'daily_solves', error);
    }
  }

  async getDailyLeaderboard(
    day: string,
    difficulty: Difficulty,
    limit: number,
  ): Promise<DailyLeaderboardRow[]> {
    if (this.devMode) return [];
    try {
      const { data, error } = await (this.client as SupabaseClient)
        .from('daily_solves')
        .select('user_id, player_name, difficulty, solve_ms, score, solved_at')
        .eq('day', day)
        .eq('difficulty', difficulty)
        .order('solve_ms', { ascending: true })
        .order('solved_at', { ascending: true })
        .limit(limit);

      if (error) {
        this.fail('read', 'daily_solves', error.message);
        return [];
      }
      return ((data ?? []) as Array<Record<string, unknown>>).map(toDailyRow);
    } catch (error) {
      this.fail('read', 'daily_solves', error);
      return [];
    }
  }

  async getDailySolve(
    day: string,
    difficulty: Difficulty,
    userId: string,
  ): Promise<DailyLeaderboardRow | null> {
    if (this.devMode) return null;
    try {
      const { data, error } = await (this.client as SupabaseClient)
        .from('daily_solves')
        .select('user_id, player_name, difficulty, solve_ms, score, solved_at')
        .eq('day', day)
        .eq('difficulty', difficulty)
        .eq('user_id', userId)
        .maybeSingle();

      if (error || !data) return null;
      return toDailyRow(data as Record<string, unknown>);
    } catch (error) {
      this.fail('read', 'daily_solves', error);
      return null;
    }
  }

  async recordMatchElo(params: RecordMatchEloParams): Promise<Record<string, EloSnapshot>> {
    if (this.devMode) {
      // In dev mode, return starting Elo for everyone (no persistence).
      const result: Record<string, EloSnapshot> = {};
      for (const participant of params.participants) {
        result[participant.userId] = { eloBefore: STARTING_ELO, eloAfter: STARTING_ELO };
      }
      return result;
    }
    const fallback: Record<string, EloSnapshot> = {};
    for (const participant of params.participants) {
      fallback[participant.userId] = { eloBefore: STARTING_ELO, eloAfter: STARTING_ELO };
    }

    try {
      // Single-statement path: row locks plus read-modify-write inside one
      // transaction, so concurrent match completions cannot clobber counters.
      const { data: rpcData, error: rpcError } = await (this.client as SupabaseClient).rpc(
        'record_match_elo_tx',
        {
          p_winner_user_id: params.winnerUserId,
          p_participants: params.participants,
        },
      );

      if (!rpcError && Array.isArray(rpcData)) {
        const snapshots: Record<string, EloSnapshot> = {};
        for (const row of rpcData as Array<{
          user_id: string;
          elo_before: number | null;
          elo_after: number | null;
        }>) {
          snapshots[row.user_id] = {
            eloBefore: row.elo_before ?? STARTING_ELO,
            eloAfter: row.elo_after ?? STARTING_ELO,
          };
        }
        return snapshots;
      }

      if (rpcError) {
        console.warn(
          '[supabase] record_match_elo_tx failed, falling back to non-atomic upsert',
          rpcError.message,
        );
      }

      const ids = params.participants.map((participant) => participant.userId);
      const { data, error } = await (this.client as SupabaseClient)
        .from('player_stats')
        .select(
          'id, player_name, is_bot, elo_rating, matches_played, matches_won, fastest_solve_ms',
        )
        .in('id', ids);

      if (error) this.fail('read', 'player_stats', error.message);

      const existingRows = new Map<string, PlayerStatsRow>();
      for (const row of (data ?? []) as PlayerStatsRow[]) {
        existingRows.set(row.id, row);
      }

      const before = new Map<string, number>();
      for (const participant of params.participants) {
        const existing = existingRows.get(participant.userId);
        before.set(
          participant.userId,
          existing?.elo_rating ??
            (participant.isBot ? botEloFromUserId(participant.userId) : STARTING_ELO),
        );
      }

      const after = new Map<string, number>();
      for (const participant of params.participants) {
        after.set(participant.userId, before.get(participant.userId) ?? STARTING_ELO);
      }

      const humans = params.participants.filter((participant) => !participant.isBot);
      const bots = params.participants.filter((participant) => participant.isBot);

      if (humans.length === 1 && bots.length === 1) {
        const human = humans[0];
        const bot = bots[0];
        if (human && bot) {
          const outcome =
            params.winnerUserId === null
              ? 'draw'
              : params.winnerUserId === human.userId
                ? 'a'
                : 'b';
          const result = botMatchElo(
            before.get(human.userId) ?? STARTING_ELO,
            before.get(bot.userId) ?? STARTING_ELO,
            outcome,
          );
          after.set(human.userId, result.human.eloAfter);
          after.set(bot.userId, result.bot.eloAfter);
        }
      } else if (humans.length === 2) {
        const [playerA, playerB] = humans;
        if (playerA && playerB) {
          const outcome =
            params.winnerUserId === null
              ? 'draw'
              : params.winnerUserId === playerA.userId
                ? 'a'
                : 'b';
          const result = pvpElo(
            before.get(playerA.userId) ?? STARTING_ELO,
            before.get(playerB.userId) ?? STARTING_ELO,
            outcome,
          );
          after.set(playerA.userId, result.a.eloAfter);
          after.set(playerB.userId, result.b.eloAfter);
        }
      }

      const snapshots: Record<string, EloSnapshot> = {};

      for (const participant of params.participants) {
        const eloBefore = before.get(participant.userId) ?? STARTING_ELO;
        const eloAfter = after.get(participant.userId) ?? eloBefore;
        snapshots[participant.userId] = { eloBefore, eloAfter };

        const existing = existingRows.get(participant.userId);
        const previousFastest = existing?.fastest_solve_ms ?? null;
        const fastestSolveMs = participant.isBot
          ? previousFastest
          : participant.avgSolveMs > 0
            ? Math.min(previousFastest ?? Number.MAX_SAFE_INTEGER, participant.avgSolveMs)
            : previousFastest;

        const row = {
          id: participant.userId,
          player_name: participant.playerName,
          is_bot: participant.isBot,
          elo_rating: participant.isBot ? eloBefore : eloAfter,
          matches_played: (existing?.matches_played ?? 0) + 1,
          matches_won:
            (existing?.matches_won ?? 0) + (params.winnerUserId === participant.userId ? 1 : 0),
          fastest_solve_ms: fastestSolveMs === Number.MAX_SAFE_INTEGER ? null : fastestSolveMs,
          updated_at: new Date().toISOString(),
        };

        const { error: upsertError } = await (this.client as SupabaseClient)
          .from('player_stats')
          .upsert(row, { onConflict: 'id' });
        if (upsertError) this.fail('write', 'player_stats', upsertError.message);
      }

      return snapshots;
    } catch (error) {
      this.fail('write', 'player_stats', error);
      return fallback;
    }
  }
}
