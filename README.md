# Gambit Hall

A 3D online chess game for the browser: Next.js, Three.js, PostgreSQL, Stockfish.
It runs in desktop and Android browsers and can be installed as a web app.

## Scope: what this is and is not
This is the **web** game. The original brief also asked for a custom C++20/bgfx engine, a native
Windows client and a native Android client. **None of those exist in this repository.** The build
environment had no Java, Android SDK, CMake or Windows cross-compiler, so they could not be built or
tested, and no untested shells or placeholder workflows are included.

Deliberate deviations:
- Rendering uses three.js (a rendering library), not a custom native engine.
- Realtime uses Server-Sent Events plus POST requests, not WebSockets. Vercel now supports WebSockets,
  but its Next.js upgrade API cannot be exercised outside Vercel.
- The server is TypeScript. Python is limited to an offline analytics report.
- **PostgreSQL is an external dependency on Vercel.** Vercel has no first-party Postgres; use a
  Marketplace provider (for example Neon or Supabase). Their pricing and limits apply.

## Features
- Accounts: scrypt password hashes, hashed session tokens, recovery codes, rate limits, origin checks.
- Online: matchmaking, private room codes, friend challenges, spectating, reconnection, server clocks,
  server-side move validation, draw offers and claims, resign, abort, game chat.
- Rules: all standard moves; threefold and fifty-move claims; automatic fivefold, 75-move,
  stalemate, insufficient material and timeout handling.
- Elo per category (bullet, blitz, rapid, classical), applied once inside the finishing transaction.
  At most five rated games per pair per day.
- Social: search, requests, blocking, reporting, private messages with sent/delivered/read, notifications,
  profiles, leaderboards, history.
- Stockfish: six levels, hints, game review (evaluations, blunders, mistakes, missed tactics, opening name,
  PGN/FEN import and export).
- Graphics: five environments, three boards, five piece sets, LOW to ULTRA profiles, adaptive resolution,
  render-on-demand, instancing, FPS/GPU/memory overlay, 2D fallback board, keyboard play.
- Admin dashboard and offline play against the computer (production builds, after one online visit).

## Structure
```
src/lib/chess/     shared rules, Elo, time controls, analysis maths
src/lib/server/    auth, games, social, HTTP safety
src/app/api/       REST router, event stream, health check
src/db/            Drizzle schema
src/engine/        renderer, materials, pieces, environments, audio, Stockfish worker
src/components/    UI
server/python/     analytics and suspicious-activity report
tests/             unit and end-to-end tests
public/engine/     Stockfish WASM (GPL-3.0)
```

## Run locally
```
npm ci
echo 'DATABASE_URL=postgresql://user:pass@localhost:5432/app_db' > .env
npx drizzle-kit push        # drizzle.config.json points at the local database
npm run build && npm start
```

## Test
```
node --test tests/unit/rules.test.ts
python3 -m unittest discover -s server/python
npm run build && scripts/e2e.sh     # needs psql; use a disposable database with no other traffic
DATABASE_URL=... python3 server/python/report.py --record
```

## Deploy to Vercel (not yet performed or verified)
1. Create the project and attach a Marketplace Postgres. Use its **pooled** connection string as `DATABASE_URL`.
2. Apply the schema: `npx drizzle-kit push --dialect=postgresql --schema=./src/db/schema.ts --url="<url>"`.
3. Keep Fluid compute enabled. The event stream closes after 280 s and the browser reconnects.
4. Optional admin access: register, read "Account ID" on your profile, set `ADMIN_USER_IDS=<id>`.
5. For GitHub Actions deploys add secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, and turn
   off Vercel's own Git auto-deploy so releases go through tests.

## Test results (build sandbox)
- 17 unit tests (including perft on five standard positions), 2 Python tests, 14 end-to-end API tests: pass.
- Headless Chromium: AI game and review, matchmaking with two users (desktop and emulated Pixel 7),
  friends, chat, notifications, challenge, promotion by 3D click, profile, settings, offline AI: pass.
- The GitHub Actions workflow has **never been run**.

## Measurements
Sandbox only (4 cores, software WebGL, localhost). These are **not** hardware performance results.
- Splash to home screen: about 1.3 s, about 1.4 MB transferred (mostly the chess engine).
- No WebGL draw calls during 3 s of idle.
- Move visible to the opponent: about 0.5 s (the server polls every 500 ms).
- The 30/60 FPS targets have **not** been measured on any real device.

## Known limitations
- No email verification or email password reset (no mail provider). Losing both password and recovery
  code loses the account.
- Each open game view polls the database about twice a second. Fine for small audiences; for larger ones
  move to Postgres LISTEN/NOTIFY or a pub/sub service and re-estimate cost.
- Flag falls in unattended games are applied when the game is next accessed.
- IP rate limits rely on proxy headers (set by Vercel; spoofable if self-hosted without a proxy).
- Anti-cheat is server validation plus heuristic flags. It does not detect engine assistance reliably.
- The lite Stockfish network is weaker than full Stockfish.
- Leaving the computer-game screen discards the unfinished game.
- `npm run lint` reports 15 errors and 3 warnings from React-compiler lint rules (refs read during
  render, state set in effects). Types, build and tests pass; CI does not run lint.
- Not implemented: occlusion culling, distance-based LOD (detail follows the profile), compressed
  textures, asset streaming, browser VSync control.
- Not tested: real phones, Windows, Safari, Firefox, screen readers, load testing, device rotation,
  independent security review.
- `npm audit --omit=dev` reports 0 issues; development tooling has advisories (including one critical
  in `cross-spawn`), which do not ship to players.

## Remaining work
Deploy and verify on Vercel; test on real Windows and Android hardware; email verification; if native
clients are still wanted, build them against this server API in a toolchain-equipped environment.
