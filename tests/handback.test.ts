// Hand-back rules at every pile and processor, and the guide never parks the player at a station where
// nothing happens (the forge stall: a full pack of ingots handed back, then the forge refused to give any).
import { describe, expect, it } from 'vitest';
import { ALL_MECHANICS, GAME_DATA, withMechanics } from '../src/data';
import type { ItemKind, StationDef } from '../src/data';
import { Autopilot, Sim } from '../src/sim';

const D = withMechanics(GAME_DATA, ALL_MECHANICS);
const outputOf = (d: StationDef): ItemKind | null => (d.type === 'pile' ? d.item : d.type === 'processor' ? D.recipes[d.recipe].output : null);

function late(seed = 1): Sim {
  const sim = new Sim(D, { seed });
  for (const p of D.pads) {
    if (p.group) continue;
    sim.completePad(p.id);
    if (p.id === 'pad_feastBeltB') break;
  }
  return sim;
}
function standAt(sim: Sim, d: StationDef): void {
  const p = sim.state.player;
  // Just inside its reach, on the side towards the area's focus (never inside a wall).
  const a = D.areas.find((x) => x.id === d.area)!;
  const dx = a.focus.x - d.x;
  const dz = a.focus.z - d.z;
  const l = Math.hypot(dx, dz) || 1;
  p.x = p.px = d.x + (dx / l) * (d.reach - 0.45);
  p.z = p.pz = d.z + (dz / l) * (d.reach - 0.45);
  p.vx = p.vz = 0;
  sim.setMove(0, 0);
}

describe('hand-back never strands the player', () => {
  const stations = D.stations.filter((d) => (d.type === 'processor' || (d.type === 'pile' && d.accepts)) && outputOf(d));
  it('covers every processor', () => {
    expect(stations.filter((d) => d.type === 'processor').length).toBeGreaterThanOrEqual(6);
  });
  for (const d of stations) {
    it(`${d.id}: a full pack of its own goods is never swallowed; after a hand-back it gives again`, () => {
      const sim = late();
      const kind = outputOf(d)!;
      const p = sim.state.player;
      // 1. Nothing but its own goods: standing still keeps them.
      standAt(sim, d);
      p.stack = Array(p.capacity).fill(kind);
      sim.advance(3);
      expect(p.stack.filter((x) => x === kind).length, 'own goods kept').toBeGreaterThanOrEqual(p.capacity - 1);
      expect(p.returning).toBeNull();
      // 2. Needed by the current quest: never handed back either.
      const qi = D.quests.findIndex((q) => (q.guide as { item?: string } | undefined)?.item === kind);
      if (qi >= 0) {
        sim.state.quest.index = qi;
        sim.state.quest.id = D.quests[qi].id;
        const junk: ItemKind = kind === 'feast' ? 'ore' : 'feast';
        p.stack = [...Array(p.capacity - 4).fill(kind), ...Array(4).fill(junk)];
        sim.advance(3);
        expect(p.stack.filter((x) => x === kind).length, 'quest goods kept').toBeGreaterThanOrEqual(p.capacity - 5);
      }
      // 3. Junk on top of a few of its goods (not needed): handed back, then the station gives again at once.
      sim.state.quest.index = D.quests.findIndex((q) => q.id === 'q_dawn');
      const st = sim.state.stations[d.id] as { output?: number; count?: number };
      if (st.output !== undefined) st.output = 30;
      else st.count = 30;
      const other: ItemKind = kind === 'stew' ? 'ore' : 'stew';
      p.stack = [...Array(p.capacity - 3).fill(other), ...Array(3).fill(kind)];
      standAt(sim, d);
      let lockedFor = 0;
      for (let i = 0; i < 60 * 6; i++) {
        sim.step();
        if (p.returning === d.id) lockedFor++;
      }
      expect(lockedFor, 'hand-back finishes quickly').toBeLessThan(60 * 2);
      expect(p.returning).toBeNull();
    });
  }

  it('the forge stall: full pack at the forge on "Forge 6 ingots" keeps making progress', () => {
    const sim = late(2);
    const forge = sim.stationDefs.get('forge')!;
    const qi = D.quests.findIndex((q) => q.id === 'q_ingots');
    sim.state.quest.index = qi;
    sim.state.quest.id = 'q_ingots';
    sim.state.quest.base = sim.state.stats['craft.ingot'] ?? 0;
    (sim.state.stations.forge as { output: number }).output = 64;
    const p = sim.state.player;
    p.stack = Array(p.capacity).fill('ingot');
    standAt(sim, forge);
    sim.advance(2);
    expect(p.stack.length).toBe(p.capacity); // nothing swallowed
    const bot = new Autopilot();
    let still = 0;
    let worst = 0;
    let lastKey = '';
    for (let i = 0; i < 60 * 120 && sim.questProgress().id === 'q_ingots'; i++) {
      bot.update(sim, 1 / 60);
      sim.step();
      const g = sim.guide();
      const key = `${g?.id}:${p.stack.join()}:${sim.questProgress().cur}:${Math.round(p.x)}:${Math.round(p.z)}`;
      still = key === lastKey ? still + 1 : 0;
      worst = Math.max(worst, still);
      lastKey = key;
    }
    expect(worst / 60, 'seconds parked with nothing happening').toBeLessThan(10);
    expect(sim.questProgress().id).not.toBe('q_ingots');
  }, 60_000);
});
