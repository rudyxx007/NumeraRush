-- NumeraRush — Supabase schema (Section 5.1)
-- Every synced table uses a text primary key (required by PowerSync).
-- Clients are strictly read-only; apps/server writes via the service role key.
-- This file is idempotent: it is safe to re-run against an existing project.

-- 1. Live Race Progress (one row per player per active room)
CREATE TABLE IF NOT EXISTS public.live_progress (
  id TEXT PRIMARY KEY, -- deterministic composite key: "${room_code}:${user_id}"
  room_code TEXT NOT NULL,
  user_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  round_number INTEGER NOT NULL DEFAULT 1,
  phase TEXT NOT NULL CHECK (phase IN ('waiting', 'playing', 'round_over', 'match_over')),
  moves_completed INTEGER NOT NULL DEFAULT 0,
  moves_required INTEGER NOT NULL DEFAULT 0,
  round_wins INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_live_progress_room ON public.live_progress(room_code);

-- 2. Match Results (one row per player per completed match)
CREATE TABLE IF NOT EXISTS public.match_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL,
  room_code TEXT NOT NULL,
  user_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'scott_wu')),
  score INTEGER NOT NULL,
  rounds_won INTEGER NOT NULL,
  total_rounds INTEGER NOT NULL,
  avg_solve_ms INTEGER NOT NULL DEFAULT 0,
  match_winner BOOLEAN NOT NULL DEFAULT FALSE,
  played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_match_results_played_at ON public.match_results(played_at DESC);

-- 3. Persistent Player Elo & Career Stats
CREATE TABLE IF NOT EXISTS public.player_stats (
  id TEXT PRIMARY KEY, -- Supabase auth.uid() or 'bot:rookie' | 'bot:tactician' | 'bot:grandmaster'
  player_name TEXT NOT NULL,
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  elo_rating INTEGER NOT NULL DEFAULT 1200,
  matches_played INTEGER NOT NULL DEFAULT 0,
  matches_won INTEGER NOT NULL DEFAULT 0,
  fastest_solve_ms INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Row Level Security: Clients are strictly READ-ONLY
ALTER TABLE public.live_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated_read_live_progress" ON public.live_progress;
CREATE POLICY "authenticated_read_live_progress" ON public.live_progress
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "authenticated_read_match_results" ON public.match_results;
CREATE POLICY "authenticated_read_match_results" ON public.match_results
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "authenticated_read_player_stats" ON public.player_stats;
CREATE POLICY "authenticated_read_player_stats" ON public.player_stats
  FOR SELECT TO authenticated USING (TRUE);

-- 5. Explicit table privileges (fresh projects do not inherit sane defaults)
REVOKE ALL ON TABLE public.live_progress, public.match_results, public.player_stats FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.live_progress, public.match_results, public.player_stats FROM authenticated;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT SELECT ON TABLE public.live_progress, public.match_results, public.player_stats TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.live_progress, public.match_results, public.player_stats TO service_role;

-- 6. Atomic Elo / career-stats transaction
-- Row locks plus read-modify-write in a single statement: concurrent match
-- completions can no longer overwrite matches_played / matches_won / Elo.
CREATE OR REPLACE FUNCTION public.record_match_elo_tx(
  p_winner_user_id TEXT,
  p_participants JSONB
)
RETURNS TABLE (user_id TEXT, elo_before INTEGER, elo_after INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_id TEXT;
  v_name TEXT;
  v_is_bot BOOLEAN;
  v_avg_ms INTEGER;
  v_default_elo INTEGER;
  v_human_count INTEGER := 0;
  v_bot_count INTEGER := 0;
  v_a_id TEXT;
  v_b_id TEXT;
  v_a_elo INTEGER;
  v_b_elo INTEGER;
  v_expected DOUBLE PRECISION;
  v_actual DOUBLE PRECISION;
  v_raw_delta INTEGER;
  v_delta INTEGER;
  v_a_after INTEGER;
  v_b_after INTEGER;
BEGIN
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_participants) ORDER BY value->>'userId'
  LOOP
    v_id := v_item->>'userId';
    v_name := v_item->>'playerName';
    v_is_bot := COALESCE((v_item->>'isBot')::BOOLEAN, FALSE);
    v_default_elo := CASE v_id
      WHEN 'bot:rookie' THEN 1000
      WHEN 'bot:tactician' THEN 1300
      WHEN 'bot:grandmaster' THEN 1650
      ELSE 1200
    END;

    INSERT INTO public.player_stats (id, player_name, is_bot, elo_rating, matches_played, matches_won)
    VALUES (v_id, v_name, v_is_bot, v_default_elo, 0, 0)
    ON CONFLICT (id) DO NOTHING;
  END LOOP;

  PERFORM id FROM public.player_stats
  WHERE id IN (SELECT value->>'userId' FROM jsonb_array_elements(p_participants))
  ORDER BY id
  FOR UPDATE;

  SELECT COUNT(*) FILTER (WHERE NOT COALESCE((value->>'isBot')::BOOLEAN, FALSE)),
         COUNT(*) FILTER (WHERE COALESCE((value->>'isBot')::BOOLEAN, FALSE))
  INTO v_human_count, v_bot_count
  FROM jsonb_array_elements(p_participants);

  IF v_human_count = 1 AND v_bot_count = 1 THEN
    SELECT value->>'userId' INTO v_a_id FROM jsonb_array_elements(p_participants) WHERE NOT COALESCE((value->>'isBot')::BOOLEAN, FALSE) LIMIT 1;
    SELECT value->>'userId' INTO v_b_id FROM jsonb_array_elements(p_participants) WHERE COALESCE((value->>'isBot')::BOOLEAN, FALSE) LIMIT 1;
    SELECT elo_rating INTO v_a_elo FROM public.player_stats WHERE id = v_a_id;
    SELECT elo_rating INTO v_b_elo FROM public.player_stats WHERE id = v_b_id;

    v_expected := 1.0 / (1.0 + POWER(10.0, (v_b_elo - v_a_elo)::DOUBLE PRECISION / 400.0));
    v_actual := CASE WHEN p_winner_user_id IS NULL THEN 0.5 WHEN p_winner_user_id = v_a_id THEN 1.0 ELSE 0.0 END;
    v_raw_delta := ROUND(32.0 * (v_actual - v_expected))::INTEGER;
    v_delta := LEAST(16, GREATEST(-16, v_raw_delta));
    v_a_after := v_a_elo + v_delta;
    v_b_after := v_b_elo;
  ELSIF v_human_count = 2 THEN
    SELECT value->>'userId' INTO v_a_id FROM jsonb_array_elements(p_participants) ORDER BY value->>'userId' LIMIT 1;
    SELECT value->>'userId' INTO v_b_id FROM jsonb_array_elements(p_participants) ORDER BY value->>'userId' OFFSET 1 LIMIT 1;
    SELECT elo_rating INTO v_a_elo FROM public.player_stats WHERE id = v_a_id;
    SELECT elo_rating INTO v_b_elo FROM public.player_stats WHERE id = v_b_id;

    v_expected := 1.0 / (1.0 + POWER(10.0, (v_b_elo - v_a_elo)::DOUBLE PRECISION / 400.0));
    v_actual := CASE WHEN p_winner_user_id IS NULL THEN 0.5 WHEN p_winner_user_id = v_a_id THEN 1.0 ELSE 0.0 END;
    v_delta := ROUND(32.0 * (v_actual - v_expected))::INTEGER;
    v_a_after := v_a_elo + v_delta;
    v_b_after := v_b_elo - v_delta;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_participants)
  LOOP
    v_id := v_item->>'userId';
    v_name := v_item->>'playerName';
    v_is_bot := COALESCE((v_item->>'isBot')::BOOLEAN, FALSE);
    v_avg_ms := COALESCE((v_item->>'avgSolveMs')::INTEGER, 0);

    SELECT ps.elo_rating INTO elo_before FROM public.player_stats ps WHERE ps.id = v_id;
    elo_after := CASE
      WHEN v_id = v_a_id THEN COALESCE(v_a_after, elo_before)
      WHEN v_id = v_b_id THEN COALESCE(v_b_after, elo_before)
      ELSE elo_before
    END;

    UPDATE public.player_stats ps
    SET
      player_name = v_name,
      elo_rating = CASE WHEN v_is_bot THEN elo_before ELSE elo_after END,
      matches_played = ps.matches_played + 1,
      matches_won = ps.matches_won + CASE WHEN p_winner_user_id = v_id THEN 1 ELSE 0 END,
      fastest_solve_ms = CASE
        WHEN v_is_bot OR v_avg_ms <= 0 THEN ps.fastest_solve_ms
        WHEN ps.fastest_solve_ms IS NULL THEN v_avg_ms
        ELSE LEAST(ps.fastest_solve_ms, v_avg_ms)
      END,
      updated_at = NOW()
    WHERE ps.id = v_id;

    user_id := v_id;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.record_match_elo_tx(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_match_elo_tx(TEXT, JSONB) TO service_role;

-- 7. PowerSync Logical Replication Publication (MANDATORY)
DROP PUBLICATION IF EXISTS powersync;
CREATE PUBLICATION powersync FOR TABLE
  public.live_progress,
  public.match_results,
  public.player_stats;
