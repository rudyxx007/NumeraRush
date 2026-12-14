# NumeraRush

**A real-time multiplayer mental-arithmetic arena.** Combine every card with `+ − × ÷` to hit the target before your rival does — with server-authoritative rules, exact `BigInt` rational math, and leaderboards served from an embedded SQLite replica in your browser.

[![CI](https://github.com/rudyxx007/NumeraRush/actions/workflows/ci.yml/badge.svg)](https://github.com/rudyxx007/NumeraRush/actions/workflows/ci.yml)

> **Live demo:** https://numera-rush.vercel.app

https://github.com/user-attachments/assets/1b38227e-d06a-4443-93b3-44c2de15ee73

## Architecture

NumeraRush runs on two deliberately separate paths:

- **Hot path (low latency):** browser ↔ WebSocket (`apps/server`) ↔ in-memory authoritative rule engine. Moves, timers, undo/reset, win detection, scoring, and Elo live only on the server. The browser can never declare a win.
- **Read / sync path (local-first):** `apps/server` writes with the Supabase secret key (service role) → Supabase Postgres (`live_progress`, `match_results`, `player_stats`) → PowerSync Edition 3 sync streams → embedded WASM SQLite (`@powersync/web`) in each browser. `LiveRacePanel` and `LeaderboardDrawer` read that local replica through `useQuery` from `@powersync/react`, so telemetry never polls REST.

```mermaid
flowchart LR
  subgraph Browser["Browser (local-first)"]
    UI[React + Zustand UI]
    WS[WebSocket client]
    Replica[(WASM SQLite\nPowerSync replica)]
    UI -->|moves / undo / ready| WS
    Replica -->|useQuery| UI
  end

  subgraph Server["apps/server (authoritative)"]
    Fastify[Fastify + /ws]
    Rooms[Room manager\nsync race guards]
    Engine[BigInt rule engine\npuzzle gen + Elo]
    Fastify --> Rooms --> Engine
  end

  WS <-->|JSON protocol| Fastify
  Rooms -->|service role writes| PG[(Supabase Postgres\nlive_progress · match_results · player_stats)]
  PG -->|logical replication| PS[PowerSync Cloud\nEdition 3 streams]
  PS -->|JWT auth + sync| Replica
```

## Engineering decisions & trade-offs

- **WebSockets for play, local SQLite for telemetry.** Gameplay needs strict ordering and sub-100 ms validation, so it stays in server memory. Progress bars and rankings tolerate a second of eventual consistency, so they replicate through PowerSync and render from local SQLite. This keeps the authoritative engine tiny and makes the leaderboard work offline.
- **Exact `BigInt` rationals instead of IEEE-754.** Card values are stored as normalized `{ num, den }` bigints. The classic trap `8 / (3 − 8/3)` evaluates to exactly `24`, and every move is reproducible from serialized decimal strings.
- **Constructive generation, not guess-and-check.** Puzzles are built by merging a random deal down to a single integer inside the difficulty's target window, rejecting oversized intermediates and division by zero. That guarantees 100% solvability (including 7-card `scott_wu`) and produces the verified solution trace used by both the bot runner and the round summary. Deterministic per-tier fallbacks mean generation can never throw.
- **Unique card IDs plus a synchronous round guard.** Cards are addressed by `c_0…`/`m_1…` IDs, so duplicate values cannot confuse a merge. `RoundState.resolved` is checked before any `await`; a simultaneous second winning move receives `STALE_ROUND` instead of double-awarding the round.
- **Server-side bots through the real pipeline.** Bots execute the same verified move plan through the same room manager, timers, Supabase writes, and Elo path as humans — including reversible detours and paced delays.
- **Anonymous auth, read-only clients.** Supabase anonymous sign-ins issue the JWT used for both WebSocket auth and PowerSync client auth. Clients only hold the publishable key and have SELECT-only RLS policies; the secret key (service role) never leaves the server.

## How to play

A round deals the same cards to both players, plus one target number. You reach the target by merging cards:

1. Pick a card.
2. Pick an operator: `+`, `−`, `×` or `÷`.
3. Pick a second card. The two merge into one new card.

You must use **every card** and land **exactly** on the target. No rounding, no leftovers. Pick the first card and the operator again to undo a merge. Reset the board and start the deal again at any time. The first player to hit the target wins the round. The faster solve scores more.

Cards are exact fractions, not decimals. A chain like `8 ÷ (3 − 8/3)` is exactly `24`, so a solve that looks only nearly right is wrong.

## Game modes

| Mode | What it does |
| --- | --- |
| **Ranked match** | Find an active player near your Elo. The search window starts at ±100 Elo and widens every 4 seconds; after 24 seconds it accepts any active player. |
| **Bot duel** | Play at once against Rookie (1000), Tactician (1300) or Grandmaster (1650). Bots solve through the same server pipeline as a human, with human-like delays. |
| **Private duel** | Create a room, share the six-character code or the invite link, and start when both players are ready. |

Choose a table before you start: **Easy** (4 cards, 60 s), **Medium** (5 cards, 75 s), **Hard** (6 cards, 90 s) or **Scott Wu** (7 cards, 120 s). Play 1, 3 or 5 rounds.

## Scoring and rating

- **Round points** = 1000 base + up to 1000 for speed left on the clock + a difficulty bonus (0 / 250 / 500 / 1000).
- **Match** goes to the player with more round points. Final rounds never offer another round.
- **Elo** starts at 1200, uses K = 32, and only the server writes it. A bot result moves your rating by at most 16 points, so bots cannot be farmed.
- **Standings** show every player's rating, and your row is highlighted.

## Built for a slow network

- **Reconnects are safe.** A dropped player has a 30-second grace window and rejoins the same match with the same score.
- **A sleeping server is not a wall.** The free backend sleeps when idle, so the page shows a practice merge on the real board while the instance wakes up.
- **Progress never polls.** The race bars and the Standings drawer read from an embedded SQLite copy in your browser.

## License

MIT — see [LICENSE](./LICENSE).
