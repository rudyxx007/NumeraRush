-- NumeraRush — match replays
-- Run after 002_daily_solves.sql in the Supabase SQL editor.
-- The game server is the only writer and the only reader: a replay is served
-- over the game socket, so browsers need no policy or table privilege.

CREATE TABLE IF NOT EXISTS public.match_replays (
  match_id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  mode TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'scott_wu')),
  total_rounds INTEGER NOT NULL,
  winner_user_id TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS match_replays_created_at_idx
  ON public.match_replays (created_at DESC);

ALTER TABLE public.match_replays ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.match_replays FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.match_replays TO service_role;
