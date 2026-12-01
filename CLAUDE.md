# Frostkettle

Original cosy arcade/camp game, installable web app for iPhone. TypeScript + Three.js + Vite.
**Read `docs/DESIGN.md` before changing anything** — it is the design and architecture contract.
The five signature mechanics are specified in `docs/MECHANICS.md`.

## Commands

- `npm run dev` — dev server (pass `-- --port <n>`)
- `npm run typecheck` — tsc
- `npm test` — vitest: sim tests, layout audit, soft-lock and hoard checks, headless campaign bots
  (several minutes; run a single file with `npx vitest run tests/<file>.test.ts`)
- `npm run build` — typecheck + production build to `dist/`
- Browser tests: `node tests/e2e/smoke.cjs` (and the other scripts in `tests/e2e/`) against a running
  dev server (`FK_URL`, default `http://localhost:5173/`)

## Rules

- `src/sim` and `src/data` are pure TypeScript: no three.js, no DOM, deterministic, seeded RNG.
- View code imports models only from `src/view/models/index.ts` and audio only from
  `src/audio/index.ts`; those exported signatures are a fixed contract.
- No external assets, fonts, CDNs or network calls. No ads, purchases or wait-timers, ever.
- Relative URLs only (the app is served from a sub-path on GitHub Pages).
- No action buttons in the world: everything happens by proximity, standing still or movement.
  A player's drop must never be refused in a way that can strand them; every state needs a useful
  action and a guide target (`tests/softlock.test.ts`).
- Walls are the only blockers. Collision and navigation come only from drawn solids; area `rects`
  are metadata and must never confine movement. Anything drawn solid must be solid, and nothing
  else.
- Nothing automatic may pile up without bound: helpers, belts and lifts respect caps
  (`tests/hoard.test.ts`).
- The layout audit (`tests/layout.test.ts`) must stay at zero problems. Bump `LAYOUT_REV` in
  `src/data/layout.ts` whenever world placement changes.
- Saves must never break: bump `SAVE_VERSION` and add a migration in `src/sim/save.ts` for format
  changes, and default new state in `normalizeState`.
- Commits whose message starts with `WIP` are skipped by CI and never deployed. Never start a release
  commit message with `WIP`.
- Chromium + Playwright are preinstalled globally (`require('playwright')` from a `.cjs` script
  works anywhere). Never `npm install playwright` or run `playwright install`.
- Verify visual work with real screenshots at an iPhone viewport (390×844, deviceScaleFactor 2 or 3).
