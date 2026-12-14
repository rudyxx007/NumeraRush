-- NumeraRush — daily puzzle solves
-- Run after 001_init.sql in the Supabase SQL editor.
-- The game server is the only writer; browsers read the leaderboard over the
-- game socket, so no client policy is needed.

CREATE TABLE IF NOT EXISTS public.daily_solves (
  day DATE NOT NULL,
  user_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'scott_wu')),
  solve_ms INTEGER NOT NULL CHECK (solve_ms >= 0),
  score INTEGER NOT NULL DEFAULT 0,
  solved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, user_id, difficulty)
);

CREATE INDEX IF NOT EXISTS daily_solves_rank_idx
  ON public.daily_solves (day, difficulty, solve_ms);

ALTER TABLE public.daily_solves ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.daily_solves FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.daily_solves TO service_role;
