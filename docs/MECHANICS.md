# Frostkettle — signature mechanics

Five hands-on mechanics layered on top of `docs/DESIGN.md`. They follow the same laws: one thumb,
no buttons, everything by proximity and movement, no fail states, nothing is ever lost, no
wait-timers. Each is introduced by quests in the main chain, has an upgrade or automation path, and
is covered by unit tests and the campaign bot.

This document describes what ships. Numbers come from `MECH` in `src/data/mechanics.ts` (coordinates
there are area-local; `placeAreas` in `src/data/layout.ts` moves them into the world) and from the
sim modules `src/sim/plough.ts`, `rescue.ts`, `skate.ts`, `crank.ts` and `flame.ts`.

## Switches

`src/data/mechflags.ts` defines one flag per mechanic: `plough`, `rescue`, `skate`, `crank`,
`flame`. All five are on in the shipped game (`SHIPPED_MECHANICS`, applied to `GAME_DATA` in
`src/data/index.ts`). `withMechanics(data, flags)` derives a configuration from the full data with
the listed mechanics on and the rest removed: their pads, quests, stations, decor, helpers and
`MECH` arrays are stripped, pads that required a removed pad inherit its requirements, and a removed
pad's `unlock` and `grant` effects are dropped. A switched-off mechanic's update never runs
(`Sim.step`), so it is inert and invisible. Placement is identical in every configuration, so saves
load in any of them (`anchorQuest` moves a save off a quest that does not exist there). With the
flame off, the finished Beacon lights itself; with the plough off, the villagers buried under snow
are removed.

In development, `?mech=plough,skate` (or `?mech=all`) keeps only the listed mechanics on, and
`window.__fk.cheat.mechanics(...)` switches them at runtime.

Every mechanic's state lives under one key of `SimState` (`plough`, `rescue`, `skate`, `crank`,
`flame`), is serialised with the save, and is filled in with defaults for older saves by
`normalizeState` (save version 3 added them).

---

## 1. Snow plough — Pinewood and Frozen Lake (`plough`)

Deep drifts fill two side lots. Push a plough through them to carve them open and find what is
buried.

- **Deep-snow zones** (`MECH.deepSnow`): `dsPine` in Pinewood (12 × 40 cells, reward 250 embers) and
  `dsLake` in the north-east corner of the Frozen Lake (12 × 16 cells, reward 600). Cells are
  `MECH.cell` 0.5 m. Each zone's cleared cells are stored as a bitset (32 cells per number) with a
  count. Zones only matter once their area is open. They never lie on a helper home, courier trail
  or the lake ice.
- **Wading.** Without the plough, deep snow just ahead of or under the player slows them to
  `wade` 45 % speed. Helpers are not affected.
- **The plough.** `pad_plough` in Pinewood (400 embers + 10 planks, after `pad_woodbelt`) grants tier
  1. Moving inside a zone automatically pushes it: speed 80 % (`ploughSpeed[0]`), clearing every cell
  within `bladeRadius` 0.8 m of the player (a 1.6 m swath) permanently. `pad_ploughBlade` in
  Ironridge (1700 embers + 6 ingots, after `pad_mineLift`) grants tier 2: 1.2 m radius (2.4 m swath)
  at full speed.
- **Finds** (`MECH.finds`, five per zone) are revealed when the cell under them is cleared: an ember
  cache (150 and 300 embers), a buried crate (a `pile` station: 12 planks in Pinewood, 12 smoked fish
  at the lake), two lost villagers per zone (see §2), and a landmark (`lm_pineStatue`,
  `lm_lakeSculpture`).
- **Completion.** Clearing 100 % of a zone pays its reward as an ember pile at the zone's centre.
- **Quests.** `q_plough` (build the plough), `q_ploughLot` (clear 150 cells, guided to the nearest
  deep cell of `dsPine`).
- **Events.** `ploughStart` / `ploughStop` (once per push, with a 0.35 s grace),
  `snowCleared {zone, cells}` (batched every 0.15 s), `findRevealed {find, kind, x, z}`,
  `zoneCleared {zone}`. Stats: `snowCells`, `zonesCleared`.
- **View** (`src/view/plough.ts`): instanced snow cells rebuilt per zone when its version changes,
  snow banks at freshly cleared edges, the player wading or pushing the plough.

## 2. Rescue walks — every area from Pinewood (`rescue`)

Not everyone made it to a counter. Take a lantern out into the cold and bring them home.

- **Lost villagers** (`MECH.villagers`): 24 named characters with one line of flavour each, six in
  each of Pinewood, Frozen Lake, Ironridge and Beacon Peak. Four (two per plough zone) are buried
  under deep snow and can only be dug out once a plough find reveals them. A villager can be dug out
  once their area is open.
- **The lantern.** `pad_lantern` in camp (530 embers, after `pad_stoker`) grants tier 1: glow radius
  6 m, up to 3 followers. `pad_lantern2` (2600 embers, after `pad_hearth4`) grants tier 2: 9 m, 6
  followers (`MECH.glow`, `MECH.maxFollowers`). The lantern glows whenever the player is outside
  warmth (with 0.5 m of hysteresis).
- **Digging.** Standing within 1.4 m of a diggable villager for `digTime` 1.5 s digs them out, if
  there is room for another follower. They join the line as a **follower**.
- **The line.** Followers trail one another about 1 m apart at the player's pace. A follower that
  ends up outside the glow stops and **waits** where they are; when the glow reaches them again they
  rejoin. Nothing can go wrong.
- **Home.** A follower or waiting villager inside any warmth (the Hearth's warm radius, 1 m less, or
  within `brazierWarm` 1 m of a lit brazier) goes home: population +1 (each rescued villager also
  brings their own home, see DESIGN §3), `rescueBonus` 60 embers, stat `rescued`. Finding everyone in
  an area pays `areaFoundBonus` 400. Finding all 24 unlocks `allFound`, which raises the camp
  `monument`. The lantern pad also raises the `foundBoard` in camp; the Journal's Found page lists
  everyone (x / 24).
- **Whiteout fringe** (`src/view/rescue.ts`): mist layers close in around the player outside warmth;
  the lantern's glow and any warmth stay clear. Atmosphere only, never gameplay.
- **Quests.** `q_lantern`, `q_rescue` (lead one villager home). The guide leads to warmth while
  anyone follows, else to the nearest waiting villager, else the nearest diggable one, else to the
  deep snow still hiding someone.
- **Events.** `lanternOn` / `lanternOff`, `digStart {id}`, `rescued {id}`, `followerWait {id}`,
  `followerHome {id}`, `areaAllFound {area}`, `allFound`.

## 3. Ice skating — Frozen Lake (`skate`)

The lake is a rink. Glide.

- **Ice** (`MECH.ice`): one rounded sheet in the middle of the Frozen Lake yard, about 17.6 × 14.8 m
  (three overlapping rectangles, `RINK`). Ice counts only while the lake is open and the cell is not
  under deep snow. The nine ice-fishing holes stand on its north and east rims, each on a **grip
  mat** (radius 1.3 m) where movement is normal, so standing to fish is never a fight with the ice.
- **Momentum** (`skateVelocity`). On ice the player's velocity eases toward the stick direction
  instead of snapping to it. Top speed is `iceTop` 1.5× normal (1.75× with sharpened skates).
  Released, the player glides to a stop in about 1.5 s (rate 2.0); pushing against the glide brakes
  quickly (6.0); otherwise speed builds at 2.6 (3.4 with skates). Hitting a solid at more than 2 m/s
  bounces the player back gently (velocity × −0.35).
- **Fish leaps.** While skating faster than 3 m/s, a leap spawns every 1.0–2.2 s, 3.5–5 m ahead along
  the player's line and up to 0.8 m to either side (at most three at once, only on ice). Each lasts
  2.6 s. Passing within 1.1 m of one at more than 2.5 m/s catches it: a fish goes onto the stack if
  there is room and the flame is not held (otherwise it is let go with a splash, but the catch still
  counts). Catches within 4 s of each other build a combo; a leap that expires uncaught resets it.
  Stats: `fishLeaps`, plus `harvest.fish` for a kept fish.
- **Sharpened skates.** `pad_skates` in Ironridge (1850 embers + 6 ingots, after `pad_forge`).
- **Quest.** `q_skate` (catch one leaping fish). The guide points at the nearest leap, otherwise
  back and forth along `skateLane` to build speed.
- **Events.** `skateStart`, `skateStop`, `fishLeapSpawn {id, x, z}`, `fishLeapCatch {combo, x, z,
  kept}`, `skateBounce`.
- **View** (`src/view/skate.ts`): blades and skating pose, carving trails, the leap telegraph and
  arcing fish; the camera looks further ahead while gliding.

## 4. Crank by circling — Ironridge (`crank`)

Walk the capstan round.

- **Capstans** (`MECH.cranks`): `capBellows` and `capLift`, each with a ring from `inner` 1.2 m to
  `outer` 2.8 m around it. While the player is inside the ring, the change of their angle around the
  centre winds it, in either direction; reversing direction costs 30 % of that movement. Eight
  `crankNotch` events per turn; `crankTurn` and stat `crankTurns` per whole turn.
- **Forge bellows** (`pad_bellows`, 1200 embers, after `pad_forge`). Each turn adds 0.25 **blast**
  (0–1); blast decays by 1/25 per second (full to nothing in 25 s). The forge runs at `1 + 2 × blast`
  speed (`procBoost`): 1× on its own, up to 3×. A booster, never a requirement. Event `blast {level}`
  at each tenth.
- **Mine lift** (`pad_mineLift`, 1700 embers, after `pad_miner`; unlocks the capstan, the lift frame
  and the pit-head pile `shaftPile`, cap 60). Every 2 turns hauls a cage of 6 ore into the pile. If the
  pile has less than 6 free, the cage waits at the top until there is room, so it never overfills.
  Event `liftArrive {n}`, stat `liftCages`.
- **Automation.** `pad_winder` (2700 embers, after `pad_mineLift`) hires the `winder` (helper role
  `crank`), who walks the lift's ring at a steady pace. The bellows have no helper.
- **Quests.** `q_pump` (4 turns of the bellows), `q_lift` (two cages). The guide puts the player on
  the ring and then keeps a point a little ahead around it.
- **View** (`src/view/late/crank.ts`): push bars swing with whoever walks the ring, the cage rises,
  the bellows breathe and the forge fire brightens with blast.

## 5. Carry the flame — Beacon Peak and the finale (`flame`)

The Great Beacon cannot be lit with a spark. Its fire is carried from the Hearth, up the mountain.

- **Taking it.** Standing still for 0.6 s within 2.2 m of a flame source (the Hearth, or any lit
  brazier in an open area) with an **empty pack** takes up the flame, but only while there is
  something it could light and only once the player has been introduced to it (from the Trail of
  Light quest on, or while a Lantern Festival order is open). Taking it is deliberate: the player
  must have stepped into the source's circle already empty-handed (`flame.armed`); arriving with
  anything in the pack (delivering logs) does not hand it over until they step out and back in.
  Pressing the stick into the source counts as standing still. Both hands hold it: nothing is picked
  up, harvested or kept from a fish leap while it is held. `flame.level` is 0–1.
- **Setting it down.** Standing still (or pressing against the Hearth) for 1.2 s anywhere within
  `hearthRadius + SET_DOWN_MARGIN` (2.5 m) of the Hearth's centre (or at any source once there is
  nothing left to light) sets it down. After taking or setting down, the player must move before the
  next one, so it never flickers.
- **Guttering.** At a source the flame is restored to full. Outside warmth it burns down: on Beacon
  Peak a full flame lasts `flameLife` 4 s; elsewhere in the valley it lasts `LOWLAND_FACTOR` 6 times
  longer (24 s); inside a wind gap it burns `windFactor` 2.4 times faster on top of the mountain
  rate. Inside warmth it does not burn down. At 0 it goes out (`flameOut`) and is simply gone: walk
  back to a source and take it again. Nothing else is lost.
- **Braziers** (`MECH.braziers`). Bringing a lit flame within 1.6 m of an unlit brazier in an open
  area lights it for good; it becomes a flame source and a small pocket of warmth (1 m).
  - **Trail of Light**: seven `trail` braziers up Beacon Peak, lit strictly in order (`nextTrail`).
    Rock barriers (`peakBarrierRocks`) force a side passage at each of two crossings; the narrow
    middle gaps are the two **wind gaps**, a risky short-cut. A trail leg is tuned to use about half a
    flame. Stat `trailLit`; `trailComplete` after the seventh.
  - **Yard braziers**: one optional brazier in each of Kettle Yard, Pinewood, Frozen Lake and
    Ironridge. Lighting one multiplies dish prices by 1.03 for good (`mods.priceMul`).
- **Finale.** With all four Beacon stages built and the trail complete, carrying the flame within
  `beacon.reach` 3.4 m of the Beacon lights it (`beaconLit`, stat `beaconLit`) and starts the finale
  (`startFinale`). The flame is consumed.
- **Lantern Festival** (Open Season). An occasional order asks the player to light the six festival
  lamps spread around the camp and yards (`MECH.festivalLamps`, within 1.4 m each). While it is open
  the carried flame burns down anywhere, warmth included, lasting `festivalLife` 16 s, so the journey
  needs relighting on the way. It pays `festivalReward` 620 embers, growing 8 % per season level. At
  most one per season and never straight after another.
- **Quests.** `q_trail` (light all seven), `q_lightBeacon` (carry the flame to the Beacon). The guide
  first has the player empty their hands (put each item where it is used, on a pad that needs it, or
  in a bin), then takes them to the source nearest the goal, and sends them back to the nearest
  source first whenever the flame would not last to the goal. Holding the flame when the quest does
  not need it, the guide leads to the Hearth to set it down.
- **Events.** `flameTaken`, `flameDown`, `flameLevel {v}` (every 0.5 s), `flameOut`,
  `brazierLit {id}` (also for festival lamps), `trailComplete`, `beaconLit`.
- **View** (`src/view/late/flame.ts`, `src/view/late/groundfx.ts`): the held flame, braziers, wind
  gap streamers, festival lamps and melted rings round lit braziers.

---

## Integration rules

- Each mechanic is a small, data-driven sim module with its state under one key, serialised,
  defaulted for older saves, covered by `tests/mechanics.test.ts`, and exercised by the bot: with
  every mechanic on, the bot must plough, rescue, skate, crank and carry the flame to finish the
  campaign (`tests/bot.test.ts`, `tests/bot-shipped.test.ts`).
- Every configuration of the five switches must be self-consistent (`tests/mechflags.test.ts`) and
  free of soft-locks (`tests/softlock.test.ts`: every state has a useful action and the guide always
  has a target).
- The mechanics add options and delight, not length for its own sake. The campaign target stays
  about 2–3 hours for a person.
