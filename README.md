# Frostkettle

A cosy camp game about a copper kettle in a frozen valley. You catch fish, cook stew and serve it to
the Icebound, villagers frozen by the Long Night. Each one you feed thaws, pays you in embers and
moves into your camp. Spend the embers to build up five yards, raise the Hearth, and carry a flame up
the mountain to relight the Great Beacon.

Play it at **https://dezlidezlidezli.github.io/Whiteout/**

## How to play

Touch anywhere and drag to walk. That is the only control. Everything else happens by standing
near things: you pick up from crates, holes and kettles, put down at kettles and counters, pay for
build pads by standing on them, and work fishing holes, trees and ore veins by standing next to them.
There are no action buttons. If your pack is full of something you do not want, stand still beside
a bin (a barrel in every yard) for a moment and it is thrown away. A ground arrow always points at
the next useful thing to do.

## Put it on your iPhone

1. Open the link above in **Safari**.
2. Tap the **Share** button (the square with an arrow pointing up).
3. Scroll down and tap **Add to Home Screen**, then **Add**.
4. Open Frostkettle from its new icon. It runs fullscreen in portrait, like a normal app.

After the first launch it works without internet. New versions download in the background and
are applied the next time you open the app, or when you come back after a break of ten minutes or
more. Your game is never interrupted.

If an update changes the app's Home Screen details (its name, icon or launch screen), iOS keeps
showing the old ones until you delete the icon and add it again. Deleting the icon deletes its save,
so **export your save first** (see below) and import it after adding the icon again.

## Your save

- Progress saves automatically on your device every 10 seconds, and whenever you leave the app.
  The previous save is kept as a backup, and a save that cannot be loaded is set aside, never
  deleted.
- The app on your Home Screen and the Safari tab keep **separate** saves. Play from the Home Screen
  icon.
- To back up or move a save, open **Settings → Export** and keep the text code somewhere safe, such
  as Notes. Paste it back with **Settings → Import**. Import tolerates the spaces, line breaks and
  extra text that notes and messaging apps add.

## What is in it

- **Five yards** around a central camp, each behind a frost wall that melts when the Hearth is
  raised: Kettle Yard (fish and stew), Pinewood (logs and planks), Frozen Lake (smoked fish),
  Ironridge (ore, ingots and feasts) and Beacon Peak (the Great Beacon).
- **Helpers** you hire to fish, chop, mine, haul, run whole stations, or run sled-dog routes across
  the valley, so every chore can be automated.
- **A camp that grows**: villagers need homes. Tents rise by themselves as the Hearth grows; cabins
  and lodges are built. The pill at the top right shows homes used and homes available.
- **Five hands-on mechanics**: a snow plough, rescue walks with a lantern, ice skating on the lake,
  capstans you wind by walking in circles, and a flame you carry up the mountain.
- **A finale and an endless mode.** Lighting the Beacon ends the Long Night, then Open Season
  begins: caravan orders on a notice board, repeatable upgrades, camp decorations and a Journal.

## Promises

No ads, no purchases, no wait-timers and no accounts. The game makes no network calls: every model,
texture, sound and piece of music is generated in code, and the only request it ever sends is the
service worker asking its own site whether a new version exists. It works offline.

## Run it on a computer

You need Node.js 22.

```sh
npm install
npm run dev          # play at the address it prints (also works from a phone on the same Wi-Fi)
npm run typecheck    # TypeScript check
npm test             # vitest: sim tests, layout audit, headless campaign bots (several minutes)
npm run build        # typecheck + production build in dist/
node scripts/serve-subpath.cjs   # serve dist/ at http://localhost:4176/Whiteout/ like GitHub Pages
```

Offline support (the service worker) only runs in the production build, never in `npm run dev`.

Browser tests use the globally installed Playwright and a running dev server, for example
`npm run dev -- --port 5173 --strictPort` and then `node tests/e2e/smoke.cjs`. The other scripts are
`tests/e2e/phases.cjs`, `tests/e2e/mechanics.cjs`, `tests/e2e/labels.cjs`, `tests/e2e/ios.cjs` and `tests/e2e/late/{late,crank,flame,smallphone}.cjs`.
Set `FK_URL` for another address and `FK_SHOTS` for a screenshot folder.

Useful URL parameters: `?debug=1` (diagnostics overlay; five quick taps on the population pill also
open it), `?debug=collision` (draws every solid), `?autoplay=1` (the built-in bot plays), `?seed=N`
(a separate save slot for that seed), `?fresh=1`, `?timescale=N`, `?skiptitle`.

## How deploys work

`.github/workflows/deploy.yml` runs on every push to `main` and to the development branch
`claude/whiteout-survival-game-kxixxo`, and on manual runs: `npm ci`, `npm test`, `npm run build`,
then it publishes `dist/` to GitHub Pages. A push whose head commit message starts with `WIP` is not
built or deployed. There is a single site, so whichever branch deployed last is the one you play.

One-time setup on GitHub:

1. **Settings → Pages**: under "Build and deployment", set **Source** to **GitHub Actions**.
2. Optional, to let the development branch deploy: **Settings → Environments → github-pages →
   Deployment branches and tags → Add deployment branch or tag rule**, enter
   `claude/whiteout-survival-game-kxixxo` and save. Until then its deploy step is refused without
   failing the run.

To publish again without pushing anything: **Actions → Deploy to GitHub Pages → Run workflow**.

The version shown on the title screen and in Settings is `v0.1.<number of commits> · <short commit
id>`, set at build time in `vite.config.ts`.

## Where things live

- `docs/DESIGN.md`: the design and architecture contract. Read it first.
- `docs/MECHANICS.md`: the five signature mechanics, as shipped.
- `src/sim/`: the game simulation (pure TypeScript, deterministic). `src/data/`: all content.
- `src/view/`: Three.js rendering; `src/view/models/`: procedural models. `src/audio/`: procedural
  sound and music. `src/ui/`: the HUD, title screen, Settings, Journal and credits.
- `src/platform/`: saving, quality settings, pause and resume, the service worker hookup.
- `tests/`: vitest suites and the headless bot; `tests/e2e/`: Playwright browser tests.
- `gallery.html` and `audio-test.html`: a model gallery and a soundboard for development.
- App icons and iPhone launch images: `node scripts/make-icons.cjs` (artwork in
  `scripts/icon-art.cjs`). The service worker is generated at build time by the `fk-pwa` plugin in
  `vite.config.ts` from `scripts/sw-template.js`; registration is in `src/platform/pwa.ts`.
