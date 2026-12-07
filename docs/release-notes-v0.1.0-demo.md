# NumeraRush v0.1.0-demo — Release Notes

**Release date:** (fill in on publish)
**Tag:** `v0.1.0-demo`

## Highlights

- **Live demo is up:** https://numera-rush.vercel.app — play a bot duel in your browser, no sign-up.
- **12-second gameplay clip** added to the README (lobby → bot duel → merge → Standings), hosted on this release.
- **Production deployment hardened:** Supabase anonymous auth via the publishable key, normalized WebSocket origin handling (trailing slashes), single-flight anonymous sign-in, and a Render keep-warm strategy via an external uptime monitor.

## What's in this release

- Web app (Vite/React) deployed on Vercel, backed by the Fastify WebSocket server on Render.
- Authoritative `BigInt` rational rule engine, server-side bots through the real pipeline, Elo, and PowerSync-backed local SQLite leaderboards.
- Cold-start warm-up table (practice merge) so a sleeping backend never blocks play.
- README demo link + embedded `<video>`.

## Links

- Live app: https://numera-rush.vercel.app
- Server health: https://numerarush.onrender.com/healthz
- Repository: https://github.com/rudyxx007/NumeraRush
- Demo clip asset: `numera-rush-demo.mp4` (attached to this release)

## Notes

- The demo clip is regenerated periodically; see `.github/workflows/demo-clip.yml` for the automation.
- Free-tier hosting: Render free web service (750 instance hours/month) kept warm by an UptimeRobot monitor pinging `/healthz` every 5 minutes.