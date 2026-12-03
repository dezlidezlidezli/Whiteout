# Frostkettle — design and architecture contract

Frostkettle is an original cosy arcade/camp game for iPhone, shipped as an installable web app. It
uses its own name, characters, art, interface and audio, all generated in code. There are no ads, no
purchases, no energy, no wait-timers, no accounts and no network calls. Everything is earned by
playing. This document describes the game as it ships; read it before changing anything. The five
signature mechanics have their own spec in `docs/MECHANICS.md`.

## 1. Fantasy

The Long Night froze the valley. You are the **Kettlekeeper**, keeper of the last warm kettle. Out of
the storm shuffle the **Icebound**, villagers frozen pale blue. Feed them hot food at a counter and
they **thaw**: colour floods back, they leave **embers** (the currency) and walk to the **camp** to
live by the **Hearth**, if there is a home for them. Raising the Hearth melts the frost walls and opens
new yards. Rebuild the valley, carry a flame up Beacon Peak and relight the **Great Beacon** to end the
Long Night.

Tone: warm lights against cold blue dusk, chunky low-poly models, generous feedback, no pressure.
There is no fail state, no death, and nothing is ever lost.

## 2. Controls

- Portrait, one thumb. Touch anywhere and drag: a floating virtual joystick (`src/ui/joystick.ts`).
  Release to stop. Only the first finger steers. WASD and arrow keys work on desktop.
- **Everything else is automatic, by proximity.** There are no action buttons in the world, and none
  may be added. Picking up, putting down, cooking, serving, harvesting, paying pads, binning, digging,
  winding a capstan and taking up the flame all happen by standing near, standing still near, or
  moving through something.
- HUD (`src/ui/hud.ts`): ember count, Cosy meter, population pill (homes used / capacity), the
  current quest chip, a settings button, toasts and floating numbers. A ground arrow at the player's
  feet points at the current guide target (`src/view/arrow.ts`).

## 3. Core rules

**Carry stack.** The player carries a LIFO stack of mixed items, capacity `startCapacity` 6. Pack
pads add 3, 3, 4, 4, 5, 5 and 5 through the campaign (35 by the finale); the repeatable Open Season
`up_pack` adds 1 per level up to 24 levels. `maxCapacity` is 64. One item moves every
`transferInterval` 0.1 s (10 per second, faster with the `transferRate` modifier). Items are
`fish`, `stew`, `log`, `plank`, `smokedFish`, `ore`, `ingot` and `feast` (`src/data/items.ts`).

**Transfers** (`Sim.updateInteract`, one per tick of the cadence, in this order):

1. **Bin.** Every yard has a bin (station type `shelf`, a barrel). Standing still in its reach for
   `BIN_DELAY` 0.8 s throws the pack away, top item first, one per tick. It takes anything. Walking
   past never discards anything, and helpers ignore bins.
2. **Drop.** On a pad, materials the pad still needs go in first. Otherwise the nearest station in
   reach that has room for an item in the stack takes it (scanned from the top). While walking past,
   stations only fill to their soft cap and piles take nothing, so a pack meant for elsewhere is not
   emptied on the way. Standing still, a station accepts up to its cap **plus one full pack**, so a
   full pack is never refused at a station that is merely at its cap.
3. **Hand back.** Standing still with a full pack at a pile or processor hands back items of that
   station's own kind, to make room, unless the pack holds nothing else, the player took from that
   station during this visit, or the current quest or an open pad needs that item.
4. **Pick.** The nearest station in reach with something takeable gives the player one item. Walking
   past only tops up the kind already on top of the stack; pause to start a new kind. Nothing is
   picked up while the flame is held.

**Embers** are never carried. They pile up where they are earned and fly into the wallet when the
player is within `emberCollectRadius` 2.4 m.

**Station primitives** (all content is data built from these; types in `src/data/types.ts`):

| Primitive | Behaviour |
|---|---|
| `pile` | Holds items of one kind (`cap`, `start`, optional `refill` per second). With `accepts`, helpers and belts may deposit into it. Examples: `crateA`, `woodpile`, `fishRack`, `oreBin`, `shaftPile`. |
| `node` | Harvest node with a `tag` (`stream`, `pine`, `iceHole`, `ore`). Standing within `reach` works it automatically; each hit (`hitTime`, scaled by `speedMod`) yields `yieldPerHit` items into the stack, or onto the node's ground pile (up to `groundCap`) when the stack is full. After `hits` hits it is depleted (a tree falls) and regrows after `regrow` s. |
| `processor` | Input buffers → recipe → output buffer (`kettleA/B`, `sawmill`, `smokehouseA/B`, `forge`, `greatKitchen`). Works whenever it has inputs and output room. `operator`: `none`, `boost` (×`boost` while its operator helper works it) or `required`. `speedMod` names the global modifier that scales it. |
| `counter` | Holds one dish. Icebound queue in front (a packed crowd, `queueSlot`); one is served every `serveTime` s while stock lasts. Each served customer wanting `wantMin..wantMax` dishes thaws, pays `dishPrice × want` embers at `emberSpot`, and walks `exitPath` to camp. |
| `deposit` | Accepts listed items for a role: `fuel` (the Hearth) or `orders` (the Open Season notice board, which only takes what open orders still want). |
| `shelf` | The bin (see above). The type name is kept for save compatibility. |
| `pad` (`PadDef`) | Ember payment pad: stand on it to pay, at `max(padBaseRate 12, cost / padSecondsToFill 2.2)` embers/s, accelerating by `padAccel` 1.6 × seconds on it. Some also need `materials`, delivered from the stack. Pads appear when all `requires` pads are done and their area is open; `requiresPop` keeps a visible pad locked until the population is reached. Two pads on one spot show one at a time. `repeat` pads (Open Season) level up with cost × `growth`. Effects: `unlock`, `capacity`, `hire`, `hearth`, `mod`, `growth`, `tool`, `beacon`, `decorate`, `grant`. |
| helper (`HelperDef`) | Hired villager or sled dog with a role: `haul` (A to B), `harvest` (a node tag into a pile), `operate` (runs one processor by itself), `courier` (a fixed trail between depots, no collision), `crank` (walks a capstan). |
| link (`LinkDef`) | Conveyor: moves one item kind from a station to another every `interval` s, `travel` s on the belt, at most `maxOnBelt` items. The player standing at the source with room in the pack gets first pick. |

**Visible cooking.** Every working processor shows what goes in, what happens to it and what comes
out (`src/view/cooking.ts`): fish into the kettle and stew ladled out, logs through the saw blade,
fish turning in the smoke, ore glowing in the forge, stew and smoked fish into the kitchen cauldron.
Idle processors show nothing.

**Helpers.** 17 helpers in all (`HELPERS` in `src/data/world.ts`, `LATE_HELPERS` in
`src/data/late.ts`). Operators (`cook` on `kettleB`, `smoker` on `smokehouseB`, `chef` on
`greatKitchen`) take a whole station off the player's hands: they fetch its inputs from their `from`
stations, work it at the boosted speed, and with `to` carry its output to a counter. Helper speed is
scaled by `helperSpeed` and by Cosy; capacity by `helperCapacity`.

**No hoards.** Nothing automatic may pile up without bound. Helpers and belts respect hard caps
(`Sim.room(..., byHelper = true)`); a processor's output pauses at `max(outputCap, 60)`; node ground
piles stop at `groundCap`; the mine lift waits when the pit-head pile has no room for a cage;
Open Season keeps exactly `slots` orders. On load, any pile is trimmed to `max(60, 2 × cap)`.
`tests/hoard.test.ts` idles a fully staffed camp for 30 sim-minutes and checks every buffer.

**Hearth and warmth.** The Hearth sits at the camp centre (0, 0). Its level (1–5) is raised by a pad
(`pad_hearth2`..`pad_hearth5`, embers plus materials from level 3). The warm radius per level is
`warmRadius` [9, 18.5, 23, 28, 35] m: snow visibly melts inside it. Each level opens every area whose
`hearth` value it reaches, removing that area's frost wall. The Hearth also burns `log`s (a `fuel`
deposit, cap 40): each log gives `fuelPerLog` 24 s of fuel. While fuelled the camp is **Cosy**: dishes
pay ×`cosyMultiplier` 2 and helpers move ×`cosyHelperSpeed` 1.3. Running out only removes the bonus.

**Camp and housing.** Population is the number of villagers **housed** in camp
(`CAMP.housing` in `world.ts`): capacity = `base` 8 + `perTent` 5 per tent + `perCabin` 12 per cabin
(`cabin1`..`cabin5`, built from pads) + one home per rescued villager. When a thawed villager arrives
and the camp is full, a tent rises by itself if the Hearth level allows more (`tentsPerLevel`
[4, 8, 11, 14, 16]); otherwise the villager passes through (`passedThrough` stat) and a throttled
`homesFull` event (every 30 s) tells the HUD what to build next. Nobody is ever evicted. The pill shows
used / capacity; `src/sim/housing.ts` provides `housingInfo` for it. Tent plots are packed into the
free camp ground at load time (`packTents` in `src/data/layout.ts`).

**Quests.** A linear chain of 102 quests (`src/data/quests.ts`, `src/data/quests_late.ts`) gives
direction. Goals are a stat delta counted from the quest's start, a pad, a Hearth level, a
population, or `never` (the final Open Season quest). Rewards are embers. The first quests are the
tutorial: no text walls and no modal popups, only a short hint toast.

**Guidance.** `src/sim/guide.ts` computes one target for the ground arrow for every state of every
quest, including detours (unload junk at a bin, set down the flame, step out of a station's zone).
The same function drives the autopilot (`src/sim/autopilot.ts`), so "the arrow always leads
somewhere useful" is tested headlessly. Paths follow the nav map (section 7).

**No soft-locks.** Every state must leave a useful action. A full pack can always go somewhere (a
station's one-pack slack, a bin). The guide always has a target. Tests build awkward random states
in every combination of mechanics and check that the autopilot makes progress.

## 4. Areas and progression

One continuous valley. The camp is at the origin; five walled yards sit around it, each opened by a
Hearth level. Screen "up" is −Z (the camera looks from +Z). Each area is authored in its own
coordinates and placed by a rigid offset (`AREA_OFFSET` in `src/data/layout.ts`).

1. **Kettle Yard** (Hearth 1, south of camp). Fishing is here from the very start: three fishing
   holes on a frozen stream (`streamHole0..2`, the third cut by `pad_crateB`) and a fish crate
   (`crateA`) holding a one-off stock of 6 fish that never refills. Kettles (`kettleA`, `kettleB`)
   turn fish into stew; two counters serve stew. The game starts with 18 Icebound already queued.
   Pads: bigger packs, second kettle, second counter, iron ladles, fisher, porter, another fishing
   hole, stew conveyor, cook, then `pad_hearth2`. Some hires need a population (`requiresPop`).
2. **Pinewood** (Hearth 2, west). A grove of 18 pines gives logs. Logs fuel the Hearth (Cosy). The
   sawmill turns 1 log into 2 planks; planks build cabins and later pads. Lumberjacks, a log
   conveyor, a stoker (woodpile to Hearth and sawmill), sharper axe, copper pots, warm boots, three
   camp cabins. The snow plough and the rescue lantern are introduced here. `pad_hearth3` needs 30
   planks.
3. **Frozen Lake** (Hearth 3, east). A large rink of lake ice with nine ice holes on its north and
   east rims (3 fish per hit). Smokehouses: 2 fish + 1 log → 2 smoked fish. Two lakeside counters
   with large standing crowds (`spawnPer`, `startCrowd`). Fisher, porter, smoker, sled-dog courier
   (logs from Pinewood along a fixed trail), ice auger, a lodge. Skating is introduced here. The
   Open Season notice board and market stand on the east shore. `pad_hearth4` needs planks and
   smoked fish.
4. **Ironridge** (Hearth 4, north). Nine ore veins. Forge: 2 ore + 1 log → 1 ingot. Ingots buy
   tools (steel pick, steel axe, steel kettles), packs, sharpened skates, the wide plough blade and
   Beacon parts. The Great Kitchen turns stew + smoked fish into feasts, served at two feast
   counters (the priciest dish). Capstans for the forge bellows and the mine lift. Miner, winder,
   kitchen porter, two more sled-dog routes, a miners' lodge. `pad_hearth5` needs planks, ingots and
   feasts.
5. **Beacon Peak** (Hearth 5, far north). The Great Beacon is built in four stages by pads
   (`pad_beacon1..4`: planks, ingots, logs, embers). A Trail of Light of seven braziers climbs the peak
   between rock barriers. With all four stages built the Beacon stands dark until the player carries
   the flame to its crown.

Dish prices: stew 3, smoked fish 5, feast 12 embers, plus `pricePlus`, times `priceMul`, times 2 when
Cosy. Late counters' customers want one or two dishes.

**Finale** (`src/sim/finale.ts`, view in `src/view/late/finale.ts`). Lighting the Beacon starts
`lighting` (`lightingTime` 5 s), then `dawn` (`dawnTime` 9 s): every area opens, the warm radius
grows to 120 m (the whole map), every queued Icebound thaws and pays, and 5000 embers pile up at the
Beacon. Then `done`, which is permanent: a credits card with the player's own numbers, and Open
Season starts. The sim never stops or locks input during the finale.

**Open Season** (endless, `src/sim/endless.ts`). After the finale:

- Caravans post orders on the notice board (`orderBoard`): always three open, never two for the same
  item, drawn from eight goods with base quantities and per-unit values (`ENDLESS` in `late.ts`). A
  filled order pays at once and is replaced on the same step. Every four orders the season level
  rises, growing quantities by 12 % and rewards by 8 % per level (quantity capped at 3× base).
- The **Lantern Festival** order (with the flame mechanic): light six festival lamps around the camp
  and yards with a carried flame. At most one per season, never straight after another.
- Six repeatable upgrade pads at the lake market (`up_pack`, `up_boots`, `up_helpers`,
  `up_helperPack`, `up_cook`, `up_price`) with diminishing `growth` effects, and six one-off camp
  decoration pads (`deco_*`).
- The Journal (`src/ui/late/journal.ts`): Stats, Valley and Found pages, shown once the Beacon is
  started. There are never any timers.

Pacing target: about 2–3 hours to the finale for a person. The bot (which is faster) must reach it
in 75–120 sim-minutes with per-area bounds checked in `tests/bot.test.ts` and
`tests/bot-shipped.test.ts`, and never go more than about 3 minutes without an unlock or quest.

## 5. Signature mechanics

Five hands-on mechanics, all switched on in the shipped game (`SHIPPED_MECHANICS` in
`src/data/mechflags.ts`): snow plough, rescue walks, ice skating, crank by circling, carry the flame.
Each is a sim module with its state under one key, data in `src/data/mechanics.ts`, and a view module.
`withMechanics(data, flags)` derives a configuration with any of them removed completely (pads,
quests, stations, decor, helpers, zones); saves move freely between configurations. The full spec is
`docs/MECHANICS.md`.

## 6. Feel and presentation

- Items fly in arcs; the stack sways with spring lag and leans into turns; pickup pitch rises with
  stack height.
- Thaw moment: the icy shell cracks off, colour floods in, an ember burst.
- Pads fill like a liquid gauge, show their cost and a miniature of what they build.
- Hearth level-up: a warm ring rolls outward, snow melts behind it, the frost wall shatters.
- Camera (`src/view/camera.ts`): fixed 50° pitch perspective follow, look-ahead, pulls back for tall
  stacks and when skating, short cinematic pans to newly opened areas (skipped by touching).
- Snowfall, footprints, warm point lights, an aurora sky, a whiteout fringe in the cold, generative
  music moods per area, ambience beds.
- Scenery between the camera and the player is dithered away (`src/view/occlude.ts`).

## 7. World, collision and navigation

**Walls are the only blockers.** Movement and navigation are limited only by drawn solids. There
are no invisible walkable rectangles. The solid set (`Sim.solids()` and `Sim.allSolids()`) is:

- yard palisades and fences from `data.dressing` (0.3 m thick, with gaps), and natural edges marked
  `solid` (rocks, ice shelf, tree line; `EDGE_HALF` 0.4 m);
- the valley's outer tree line, a closed organic loop generated by `buildValley` in
  `src/data/fringe.ts`, and the storm-fringe obstacles inside it (pine clumps, boulders, fallen logs),
  solid exactly where drawn, with lanes at least 2 m wide (`growFringe`);
- one frost-wall ice plug in each closed yard's gateway (`WALLS`, `FROST_SOLID_HALF` 0.8 m deep), until
  that area opens;
- station footprints (`solid`) of unlocked stations; counters are always solid because they fill a
  gap in a yard wall; standing trees and veins while alive;
- decor `solid`s; small props follow one rule per model (`PROP_SOLID` in `src/data/declutter.ts`:
  solid with a fixed radius, or 0 for walk-through posts and lamps); buildings and big props
  (cabins, Great Kitchen, forge, sawmill, smokehouses, pit-head pile, notice board, found board,
  monument, wind-gap fins, sleds, mine lift, fallen logs) get boxes fitted to their measured
  walking-height footprint (`src/data/footprint.ts`, `src/data/solids.ts`; such props stand at quarter
  turns); the Hearth's radius grows with its level (`HEARTH_SOLID_R`); raised tents (`TENT_SOLID_R`
  1.15 m); the Open Season caravan at `endless.caravan` once the season starts.

Whatever is drawn solid is solid, and nothing else is. Area `rects` in `AreaDef` are metadata only
(debug view, "which area is this", tent packing, forest placement, the flame's mountain check); they
confine nothing. The player moves with `moveCircle` (slides along solids). Helpers steer and push out
of solids; couriers run fixed trails with no collision; Icebound walk their queue and exit paths
directly.

**Nav map** (`src/sim/navgrid.ts`): a 0.5 m grid over `data.bounds` (the bounding box of the outer
tree line), rasterised from the solid set only and rebuilt when it changes. A distance field from the
target is string-pulled to the farthest visible waypoint. It drives the arrow and autopilot
(`Sim.navFromPlayer`), the layout tests' reachability checks, and `Sim.rescueStuck`, which moves a
player or helper left inside a solid or a sealed yard by a loaded save to the nearest reachable cell.

**Layout rules** (`src/data/layout.ts`, `declutter.ts`, `dressing.ts`, `fringe.ts`). Every yard is a
compact walled loop opening towards the camp, with an arch and a path at each gateway (`GATES`).
Counters sit in gaps of the outer palisade with the crowd massed beyond. Nothing may visibly stand
inside anything else; `FOOTPRINT` holds visual radii per model for this. Flat decor (`FLAT_DECOR`)
may overlap anything, natural scatter (`NATURAL_DECOR`) may overlap other natural scatter. Bump
`LAYOUT_REV` (currently 10) whenever world placement changes: saves from another layout revision are
re-seated on load (player to the start, helpers home, walkers home, ember piles to their counters).

**The layout audit** (`tests/layout.test.ts`) runs on the shipped data and with every mechanic on. It
checks that walls are the only blockers (closed yards sealed, the valley sealed by its barrier), every
wall end meets something, every station, pad and node is reachable once its area opens, every camera
view of reachable ground shows something, every gate has a centred arch and path, small props follow
one solid rule, and `findProblems()` finds **zero** overlaps, wall or conveyor intrusions, or things
hidden behind tall buildings. It must stay at zero.

## 8. Architecture

```
index.html            canvas#game + div#ui, safe-area CSS variables, splash, PWA meta tags
src/main.ts           boot: sim + view + HUD + platform glue, fixed-step loop, window.__fk
src/sim/              PURE TypeScript game logic (see rules below)
src/data/             Declarative content: items, recipes, areas, stations, pads, helpers, links,
                      quests, balance, dressing, mechanics data, placement and the valley fringe
src/view/             Three.js rendering; src/view/late/ holds the late-game presentation
                      (Beacon, finale, market, couriers, crank, flame, tools, mood)
src/view/models/      Procedural model factories (fixed contract in index.ts)
src/audio/            Procedural WebAudio sfx, music and ambience (fixed contract in index.ts)
src/ui/               DOM HUD, title screen, settings, debug overlay; src/ui/late/ holds the
                      orders tracker, Journal and credits card
src/platform/         Save storage, lifecycle, quality, frame stats, PWA, build version
src/gallery/, src/audiotest/   development pages (gallery.html, audio-test.html)
tests/                vitest suites, the headless bot, Playwright e2e scripts in tests/e2e/
scripts/              icon and launch-image generation, sw-template.js, a sub-path static server
```

Rules:

- **Sim/view separation is mandatory.** `src/sim` and `src/data` use no three.js, no DOM, no
  `Date.now` and no `Math.random`. The RNG is seeded and lives in the state (`src/sim/rng.ts`). They
  run under Node in vitest. All state is plain serialisable JSON.
- The sim's public API (`src/sim/index.ts`): `new Sim(data, { seed, save })`, `setMove(x, z)`,
  `step(dt)`, `advance(s)`, `state`, `drainEvents()`, `serialize()`, `load()`, `guide()`,
  `questProgress()`, plus queries such as `padRemaining`, `warmRadius`, `housingCap`. Events
  (`src/sim/events.ts`) cover items (`pickup`, `drop`, `craft`, `serve`, `binned`), customers
  (`spawn`, `thaw`, `arrive`, `passThrough`), embers, pads, unlocks, hires, the Hearth, areas,
  quests, nodes, tents, homes, couriers, tools, upgrades, decorations, the Beacon and finale, orders
  and seasons, and every mechanic.
- The view reads sim state every frame and drains events for effects and audio. It never mutates the
  sim except through `setMove` (and the debug cheats).
- View code imports models only from `src/view/models/index.ts` and audio only from
  `src/audio/index.ts`; those exported signatures are a fixed contract.
- Fixed sim timestep 1/60 s with an accumulator; the view interpolates. At most 4 steps per frame;
  a backlog is dropped rather than fast-forwarded.
- World units are metres; ground is the XZ plane; +Y up. `playerSpeed` 5.2 m/s.
- No runtime network access. No external assets, fonts or CDNs. Relative URLs only (`base: './'`).
- Debug hook: `window.__fk = { sim, view, cheat, events }` (cheats: embers, pads, skip quest,
  teleport, time scale, fast-forward, quality, mechanics, bench, and late-game cheats from
  `src/view/late/cheats.ts`). URL parameters: `?seed=`, `?timescale=`, `?autoplay=1`, `?fresh=1`,
  `?skiptitle`, `?debug=1`, `?debug=collision`, `?mech=<list>|all` (development only: lists the
  mechanics to keep on, all others off).

## 9. Saves

- `localStorage` key `frostkettle.save.<slot>` (slot `main`, or `seed<N>` with `?seed=`). Each write
  keeps the previous save as `.bak`. Autosave every 10 s and on `visibilitychange` (hidden),
  `pagehide`, `beforeunload` and `fk-before-update`.
- Format: `{ v: SAVE_VERSION, state }`, currently version 3. `migrate()` (`src/sim/save.ts`) runs
  keyed migrations: 1 → 2 (late areas, finale, Open Season; quest index re-anchored by id) and 2 → 3
  (signature mechanics, housed population).
- **Repairs on load** (`normalizeState` in `src/sim/state.ts`, then `Sim.load`): fill state for
  content added later; open areas the Hearth level allows; default any missing mechanic state; keep
  the Trail of Light lit for a save past the finale; cap a v2 population to homes built (the rest
  count as passed through, explained once by the HUD); trim hoarded piles; re-seat on a `LAYOUT_REV`
  change; keep villagers already housed above capacity (`popFloor`); re-anchor the quest by id (a lost
  quest resumes after the last finished pad quest); send a save with four Beacon stages but no finale
  back to "carry the flame"; drop held or festival state of switched-off mechanics; refresh pads; move
  anyone stuck in a solid or sealed yard.
- Boot (`src/main.ts`, `loadChecked`): a save is loaded into a probe sim and stepped before use. If it
  fails, the backup is tried; if that fails, the save is moved aside to `.broken` and a new game
  starts. A save is never destroyed; "New game" keeps the old one as `.reset-backup`.
- Export/import in Settings: `encodeSaveCode` gives `FK1:` + base64 of the JSON. `decodeSaveCode` is
  tolerant: it accepts raw JSON, finds the code inside surrounding text, ignores spaces, line breaks and
  invisible characters, accepts URL-safe characters and missing padding, and gives one friendly error
  for anything else. An import switches over only if the new save loads and renders.

## 10. Performance and settings

- Quality tiers (Settings, `src/platform/quality.ts`): **Smooth** (0: no shadows, no antialias,
  device pixel ratio capped at 1.5), **Balanced** (1: shadows 1024, DPR cap 1.75) and **Pretty**
  (2: shadows 2048, DPR cap 2), or **Auto**. Auto starts phones on Balanced and desktops on Pretty,
  and `AutoQuality` lowers only the render resolution (never the tier) after three slow seconds,
  judged against the display's own refresh rate.
- **Snowfall**: Off, Light (default) or Full.
- Debug overlay (`src/ui/debug.ts`): `?debug=1` or five quick taps on the population pill. Shows frame
  times, draw calls, triangles and the crowd; can toggle the collision overlay (`src/view/debugcol.ts`).
- Items, crowds, props and scatter are instanced; static yard dressing is merged per area and material.
  Crowd bodies and items outside the view are not sent to the GPU; yard dressing casts shadows through
  36 m tiles; small props do not cast. Models carry no hidden faces (undersides, buried caps), and static
  glows are baked into the body mesh so most props are one draw.
  The fixed-step loop is paced by `src/platform/pacing.ts` (`FramePacer`): it learns the display interval
  from the low part of recent frame times, snaps deltas to whole intervals and pays the snapping error
  back gradually, so dropped frames neither speed the game up nor cause double steps
  (`tests/pacing.test.ts`).
  Targets: 60 fps on recent iPhones, under about 150 draw calls and 300k triangles in view. With a
  176-villager Open Season save every measured view was within those targets (v0.1.163). The smoke
  test checks at most 4 sim steps per frame and per-frame JavaScript p95 under 8 ms.

## 11. iPhone and PWA

- Installable from Safari "Add to Home Screen": manifest, Apple meta tags, standalone portrait
  display, opaque black status bar, icons including a 180×180 apple-touch-icon, launch images for
  current iPhones (`scripts/make-icons.cjs`).
- Offline via a service worker generated at build time by the `fk-pwa` plugin in `vite.config.ts`
  from `scripts/sw-template.js`; it precaches every emitted file and is versioned by their content.
  `src/platform/pwa.ts` registers it, applies a waiting update at the next launch or after a break of
  10 minutes or more (saving first via `fk-before-update`), and polls every 30 minutes.
- Safe areas (`env(safe-area-inset-*)` as CSS variables), `100dvh`, no scroll, zoom, selection,
  callouts, double-tap zoom or pull-to-refresh.
- Audio unlocks on first touch; sim and audio pause when hidden; the view rebuilds after WebGL context
  loss.
- Version label `v0.1.<commit count> · <short hash>` (`vite.config.ts`, `src/platform/version.ts`) on
  the title screen and in Settings. CI checks out full history so the count is right.

## 12. Testing

`npm test` runs vitest over `tests/**/*.test.ts` (16 files):

- **Sim rules**: `sim.test.ts` (collision, stack, stations, counters, pads, helpers, links, nodes,
  Hearth, quests, saves, save-code import), `late.test.ts` (stream fishing, late areas, Beacon and
  finale, Open Season, bins, deadlock regressions, layout basics, v2 saves), `mechanics.test.ts`
  (all five mechanics, housing, collision feel, v3 saves), `housing.test.ts`, `handback.test.ts`,
  `hoard.test.ts`, `questfit.test.ts` (every collect quest fits the pack), `migrate.test.ts`.
- **Configurations**: `mechflags.test.ts` (every mechanic combination is self-consistent; saves
  move between them).
- **Layout audit**: `layout.test.ts` (section 7).
- **Soft-locks**: `softlock.test.ts` (all 32 mechanic combinations, each scrambled into an awkward
  state at two of five checkpoints).
- **Campaign bots**: `bot.test.ts` (every mechanic on, plus a determinism check),
  `bot-shipped.test.ts` (shipped data), `robust-a.test.ts` and `robust-b.test.ts` (randomly
  perturbed layouts, `tests/perturb.ts`). The bot (`tests/bot.ts`) plays only through the public
  sim API via `Autopilot`, then 20 minutes of Open Season, and reports time to each milestone.
- **Audio**: `tests/audio/node-safety.test.ts` (the audio module is safe under Node).

Browser tests (Playwright, preinstalled globally; run against a dev server): `tests/e2e/smoke.cjs`
(iPhone viewport, touch joystick, autoplay, save on update, pause, resize, context loss, frame budget,
zero console errors), `tests/e2e/phases.cjs` (crowd drawing in every game phase, gate arches),
`tests/e2e/mechanics.cjs`, `tests/e2e/labels.cjs` (pad labels never overlap the HUD or each other),
`tests/e2e/late/late.cjs`, `crank.cjs`, `flame.cjs`, `smallphone.cjs` (credits button, orders tracker
and finished-save import on 375×667 to 430×932 screens), `tests/e2e/ios.cjs` (frame pacing at 30/60/120 Hz
with dropped frames, a cancelled or stale touch, keyboard scroll reset, a full storage area, a WebGL
context that never returns, a stalled audio clock; its audio check needs the dev server), and
`tests/audio/measure.cjs` (offline audio measurements). Visual work is verified with real screenshots
at 390×844, device scale factor 2 or 3.

CI (`.github/workflows/deploy.yml`) runs `npm ci`, `npm test` and `npm run build` on pushes to `main`
and the development branch, then deploys `dist/` to GitHub Pages. Commits whose message starts with
`WIP` are skipped entirely, so a release commit must never start with `WIP`.
