import { BALANCE } from './balance';
import { ITEMS, RECIPES } from './items';
import { QUESTS } from './quests';
import { DRESSING } from './dressing';
import { MECH, mechDecor, mechStations } from './mechanics';
import { ENDLESS, FINALE, LATE_DECOR, LATE_HELPERS, LATE_LANES, LATE_LINKS, LATE_PADS, LATE_STATIONS } from './late';
import { applyPropSolids, PROP_SOLID } from './declutter';
import { buildValley, growFringe } from './fringe';
import { fitAll } from './solids';
import { openGaps } from './clearance';
import { wallSolids } from './dressing';
import { growForest, LAYOUT_REV, packTents, placeAreas } from './layout';
export { tentLevel, wallGoneBy } from './layout';
import { ALL_MECHANICS, NO_MECHANICS, SHIPPED_MECHANICS, withMechanics } from './mechflags';
import type { GameData } from './types';
import { AREAS, CAMP, DECOR, GATES, HELPERS, LINKS, PADS, PLAYER_START, STATIONS, WALLS } from './world';

export * from './types';
export { applyPropSolids, declutter, FLAT_DECOR, PROP_SOLID, FOOTPRINT, FROST_SOLID_HALF, FROST_WALL_HALF, NATURAL_DECOR, TOLERANCE, segDist } from './declutter';
export { ITEM_KINDS, ITEMS, RECIPES } from './items';
export { ORDER_BOARD } from './late';
export { MECH } from './mechanics';
export type { MechDef } from './mechanics';
export { DRESSING, EDGE_HALF, edgeCircles, wallSolids } from './dressing';
export { ALL_MECHANICS, anchorQuest, fullDataOf, MECHANIC_IDS, NO_MECHANICS, SHIPPED_MECHANICS, withMechanics } from './mechflags';
export type { MechanicId } from './mechflags';
export type { AreaDressing, FloorType, XZ } from './dressing';

/** The full campaign content bundle. Areas 3–5 and Open Season (./late.ts) are appended to the base arrays. */
// NOTE: `declutter` (./declutter.ts) is not applied yet: any change to tent/decor solids currently
// tips the campaign bot into a stall in Ironridge, which must be fixed first (see tests/layout.test.ts).
const AUTHORED: GameData = {
  items: ITEMS,
  recipes: RECIPES,
  balance: BALANCE,
  areas: AREAS,
  walls: WALLS,
  gates: GATES,
  stations: [...STATIONS, ...LATE_STATIONS, ...mechStations()],
  decor: [...DECOR, ...LATE_DECOR, ...mechDecor()],
  pads: [...PADS, ...LATE_PADS],
  helpers: [...HELPERS, ...LATE_HELPERS],
  links: [...LINKS, ...LATE_LINKS],
  quests: QUESTS,
  camp: CAMP,
  playerStart: PLAYER_START,
  endless: ENDLESS,
  finale: FINALE,
  dressing: DRESSING,
  layoutRev: LAYOUT_REV,
  bounds: { x0: -60, x1: 60, z0: -90, z1: 45 },
  mech: MECH,
  mechanics: { ...ALL_MECHANICS },
};

/** Every area placed at its world offset, tent plots packed into the camp, the forest grown around it all
 * (with every mechanic switched on; placement is shared by all configurations). */
const FULL_DATA: GameData = (() => {
  const { data, lanes } = placeAreas(AUTHORED, LATE_LANES);
  const tentSpots = packTents(data, data.camp.tentAt.length);
  const camp = { ...data.camp, tentSpots, tentAt: data.camp.tentAt.slice(0, tentSpots.length) };
  const placed0 = { ...data, camp };
  // The valley: an organic, solid tree line hugging the yards, crowds and lanes, and the storm fringe inside it.
  const wallBoxes = placed0.dressing.flatMap((a) => wallSolids([{ ...a, edges: a.edges }]).map((b) => ({ ...b, area: a.area })));
  const valley = buildValley(placed0, wallBoxes);
  const solidR = (m: string) => (m === 'fallenLog' ? 1.75 : (PROP_SOLID[m] ?? 0.5));
  const fringe = growFringe({ ...placed0, decor: applyPropSolids(placed0.decor) }, valley, wallBoxes, solidR);
  const dressing = placed0.dressing.map((a) =>
    a.area !== 'camp'
      ? a
      : {
          ...a,
          floors: [...a.floors, ...fringe.dressing.floors],
          clutterZones: [...a.clutterZones, ...fringe.dressing.clutterZones],
          landmarks: [...a.landmarks, ...fringe.dressing.landmarks],
          edges: [...(a.edges ?? []), ...valley.loops.map((points) => ({ kind: 'trees' as const, solid: true, points }))],
        },
  );
  const placed = { ...placed0, dressing, bounds: valley.bounds };
  // Small props: one collision rule per model (solid with a small radius, or clearly walk-through).
  // Buildings and big props: collision fitted to what is drawn at walking height (footprint.ts).
  const fitted = fitAll(applyPropSolids([...placed.decor, ...fringe.decor, ...growForest(placed, lanes, valley.loops)]), placed.stations);
  // Gaps between solids: walkable with margin or visibly closed, never in between (clearance.ts).
  return openGaps({ ...placed, decor: fitted.decor, stations: fitted.stations });
})();

/**
 * The shipped game data. Each signature mechanic (plough, rescue, skate, crank, flame) is switched on
 * in SHIPPED_MECHANICS once the view draws it; turn any of them on or off with
 * `withMechanics(GAME_DATA, { plough: true, ... })` (works from any configuration).
 */
export const GAME_DATA: GameData = withMechanics(FULL_DATA, SHIPPED_MECHANICS);
