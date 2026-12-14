# NumeraRush — Follow-ups & Future Work

Maintained running list. **Status tags:** `done` | `pending` | `pending-owner` | `idea`.
Updated 2026-12-14 after the production-hardening round (observability, abuse limits,
first-paint work, accessibility, graceful shutdown, migrations, backups), then the
retention round (replay viewer, shareable result cards, rate-limit countdown).

## A. Outstanding work (planned, not yet done)

### Pending owner / human steps
- [x] `done` Run `infra/supabase/002_daily_solves.sql` on project `aazwpxoapwnosbmjwwgx` — owner confirmed; table answers 200 to the service key.
- [ ] `pending-owner` Run `infra/supabase/003_match_replays.sql` on project `aazwpxoapwnosbmjwwgx` (or `pnpm migrate`). Replays stay empty until then.
- [ ] `pending-owner` Create the error-reporting project and set the env vars in Render and Vercel (steps in `docs/observability.md`).
- [ ] `pending-owner` Publish the GitHub Release `v0.1.0-demo` and attach the clip (notes drafted in `docs/release-notes-v0.1.0-demo.md`). The clip is already embedded in the README from a GitHub attachment.
- [ ] `pending-owner` Run the Antigravity review prompt (brief §19) over the shipped follow-ups.
- [ ] `pending-owner` Confirm quality of the README clip: audio-free, 10–15 s, readable on mobile.

### Completed (verified)
- [x] `done` UptimeRobot monitor on `https://numerarush.onrender.com/healthz` every 5 minutes — owner confirmed created.
- [x] `done` Live Supabase migration (`infra/supabase/001_init.sql`, incl. `record_match_elo_tx()`) — owner confirmed applied.
- [x] `done` README demo clip (lobby → bot duel → merge → Standings) + live demo link (`README.md`, commit `796b4e0`).
- [x] `done` Elo auto-matchmaking queue (`apps/server/src/engine/matchmaking.ts`, UI in `LobbyView`, commit `796b4e0`).
- [x] `done` Demo recording scripts exist (`e2e/demo.spec.ts`, `playwright.demo.config.ts`), so the CI guard now runs instead of skipping.
- [x] `done` Render `/healthz` exposes `activeConnections` + `memoryMb` (live check returns both).
- [x] `done` Local `apps/web/.env` uses `VITE_SUPABASE_PUBLISHABLE_KEY`; no code reads the old name.
- [x] `done` Solitary-round board no longer shows `/ 0 merges` and `target —` after the round closes (`room.lastTarget` / `lastMovesRequired`).

## B. Previously brainstormed ideas (brief §15) — status

| # | Idea | Status |
|---|------|--------|
| 1 | GIF fallback for clients that don't render `<video>` | `pending` |
| 2 | Mobile portrait clip (390×844) for social posts | `pending` |
| 3 | Dark + light variants of the clip (`prefers-color-scheme`) | `pending` |
| 4 | Social preview image (1200×630 OG) | `done` (real app screenshot) |
| 5 | "How it works" animated diagram above architecture | `pending` |
| 6 | Release notes on `v0.1.0-demo` | `done` (draft written; release not published yet) |
| 7 | Lighthouse / a11y pass on live site | `done` (perf 83, a11y 100, BP 100, SEO 91; pa11y 0) |
| 8 | Analytics (Plausible/Umami free tier) | `pending` |
| 9 | Auto-regenerate the clip in CI on every push | `pending` (workflow active on schedule; push trigger commented out) |

## C. New brainstormed ideas — ranked by value

Ranking key: **value** = impact on retention/growth × feasibility × fit with the arena identity. Tier 1 = do first.

### Tier 1 — Highest value
1. `done` **Elo-based auto-matchmaking queue** — shipped in `796b4e0`.
2. `done` **Daily solo puzzle + daily leaderboard** — deterministic UTC puzzle (`apps/server/src/engine/daily.ts`), `daily_solves` table, socket leaderboard. Needs `002_daily_solves.sql` on the live DB.
3. `done` **Mobile PWA + responsive polish** — manifest, offline shell, safe-area spacing, no side scroll at 390 px, mobile header fits.
4. `done` **Onboarding tutorial / first-run coach marks** — three steps, remembered in local storage, reopen from “How to play”.
5. `done` **Sound effects + haptics** — synthesized tones (no files), merge/solve/win/lose/deal cues, mute toggle.
6. `done` **Replay / match history viewer** — the server stores each round's move trace in `match_replays` (`003_match_replays.sql`), `GET_REPLAY` serves it, and `ReplayModal` steps through the board with arrow keys or the slider.
7. `done` **Practice mode with hints** — solo practice room plus one verified step at a time.
8. `done` **Shareable result cards** — `lib/result-card.ts` draws a 1200×630 PNG in the app's own colours; the share sheet is used when the browser accepts a file, with a PNG download as the fallback.
9. `done` **Observability in production** — Sentry-compatible reporter (server and web), structured request logs, `/metrics` counters, schema check in `/healthz`, alert recipe. See `docs/observability.md`.
10. `done` **Performance: cut LCP 4.0s** — fonts no longer block the first paint, arena and drawer load on demand, the PowerSync replica starts after first paint, and CI enforces a bundle budget (`pnpm size`).

### Tier 2 — Medium value
11. `idea` **Spectator mode** — watch a duel in progress.
12. `idea` **Friends / invites / richer room links** — beyond the current `?room=` prefill.
13. `idea` **Ranked vs casual pools** with separate Elo.
14. `idea` **Elo seasons, decay, leaderboard filters** (weekly / all-time / friends).
15. `idea` **Profile pages** — stats, history, best solves.
16. `idea` **Achievements / badges / streaks**.
17. `idea` **Chat / emotes during a match**.
18. `done` **Accessibility deep pass** — live regions for the board and merge count, focus styles, reduced-motion rules, keyboard-only play, labelled controls.
19. `idea` **Manual dark/light toggle** — the theme follows the system today.
20. `done` **Keyboard shortcuts help overlay** (`?`), plus a header button.
21. `idea` **Load testing (k6)** for the WebSocket server.
22. `done` **Automated DB migrations** — `pnpm migrate` applies `infra/supabase/*.sql` through the Management API; `/healthz` verifies the result.
23. `idea` **Visual regression testing** (Playwright screenshot diffs).
24. `done` **Bundle size budget in CI** — `pnpm size`, entry limit 260 kB gzip.
25. `idea` **Security scanning** (CodeQL/Snyk) + dependency updates (Renovate/Dependabot).

### Tier 3 — Lower value / nice-to-have
26. `idea` **Tournaments / brackets**.
27. `idea` **Custom card sets / themes**.
28. `idea` **Timed vs untimed modes**, card-count variants.
29. `idea` **Custom puzzles** (pick the target and the cards).
30. `idea` **Classroom mode** (teacher creates a room, students join).
31. `idea` **Web push notifications** for invites.
32. `idea` **Offline practice** with the shared pure engine and no server.
33. `idea` **Localization / i18n**.
34. `idea` **Embeddable widget** (iframe) for other sites.
35. `idea` **Public API / SDK**.
36. `idea` **Admin dashboard**.
37. `idea` **Content moderation** for display names.
38. `done` **Rate limiting on anonymous play** — room creation per user and per IP, hints, daily reads and replays per user; every limit answers with `retryAfterMs` and the client shows a live countdown.
39. `idea` **Multi-region / edge server**.
40. `idea` **WebSocket compression**.
41. `done` **Graceful shutdown** — 503 on `/healthz`, WebSocket close 1001, queue drain, 8 s cap.
42. `done` **Deeper health checks** — the four required tables plus PowerSync reachability, 503 on failure.
43. `done` **Backup / restore runbook** — `docs/operations.md`.
44. `idea` **Staging environment**.
45. `idea` **Feature flags / A-B testing**.

## D. Ready to start now (no owner step, no new service)

Shipped in this round: practice hints (#7), daily puzzle (#2), tutorial (#4), PWA + responsive (#3), sound + haptics (#5).

Next, in value order, all code-only:

1. **Keyboard shortcuts overlay + accessibility deep pass** (#20, #18) — UI only, measurable with pa11y.
2. **LCP work** (#10) — measured baseline exists (4.0 s).
3. `done` **Replay / match history viewer** (#6) — needs `003_match_replays.sql` on the live DB.
4. `done` **Shareable result cards** (#8) — client-only, no owner step.
5. **Bundle + perf budgets in CI** (#24) and **visual regression** (#23) — one CI job each.
6. **Deeper health checks** (#42) and **graceful shutdown** (#41) — small server changes.
7. **Room-creation rate limiting** (#38) — mirrors the existing per-IP connection cap.

## E. Notes

- Items marked `done` are in `main` up to `796b4e0`.
- Tier 1 #2, #7 and #10 are the best value per hour: they reuse the server engine, need no new service, and hit retention and speed.
- Keep this file tracked if the team wants it public; it is safe to commit.
