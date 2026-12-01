// Old saves land on the right quest (all five mechanics on, as shipped): v1 (quest index only, two chain
// variants), v2 (quest id) at several points of the campaign.
import { describe, expect, it } from 'vitest';
import { ALL_MECHANICS, GAME_DATA, withMechanics } from '../src/data';
import { Sim } from '../src/sim';

const D = withMechanics(GAME_DATA, ALL_MECHANICS);
const V1 = ['q_fish', 'q_cook', 'q_serve3', 'q_pack1', 'q_kettleB', 'q_serve12', 'q_counterB', 'q_pop10', 'q_porter', 'q_beltA', 'q_crateB', 'q_pack2', 'q_pop25', 'q_cook_hire', 'q_hearth2', 'q_chop', 'q_fuel', 'q_sawmill', 'q_planks', 'q_cabin1', 'q_pack3', 'q_axe', 'q_pots', 'q_pop45', 'q_lumberjack', 'q_boots', 'q_cabin2', 'q_woodbelt', 'q_pop70', 'q_stoker', 'q_cabin3', 'q_hearth3', 'q_more'];

/** A sim that has played (by unlocking) up to just before quest `id`. */
function at(id: string): Sim {
  const sim = new Sim(D, { seed: 3 });
  const qi = D.quests.findIndex((q) => q.id === id);
  for (let i = 0; i < qi; i++) {
    const g = D.quests[i].goal;
    if (g.type === 'pad') sim.completePad(g.pad);
  }
  sim.state.quest.index = qi;
  sim.state.quest.id = id;
  return sim;
}

/** Strip a state back to a v1 save (quest index only, none of the later fields). */
function asV1(sim: Sim, v1Index: number, withAxe = true): string {
  const s = JSON.parse(sim.serialize()).state;
  for (const k of ['plough', 'rescue', 'skate', 'crank', 'flame', 'beacon', 'finale', 'tools', 'orders', 'nextOrderId', 'season', 'totals', 'layoutRev', 'guideUnload', 'homesFull', 'rehoused', 'popFloor']) delete s[k];
  s.version = 1;
  s.quest = { index: v1Index, base: 0 };
  if (!withAxe) delete s.pads.pad_axe;
  return JSON.stringify({ v: 1, state: s });
}
function asV2(sim: Sim): string {
  const s = JSON.parse(sim.serialize()).state;
  for (const k of ['plough', 'rescue', 'skate', 'crank', 'flame', 'popFloor', 'homesFull', 'rehoused']) delete s[k];
  s.version = 2;
  return JSON.stringify({ v: 2, state: s });
}

describe('old saves land on the right quest', () => {
  for (const id of ['q_serve3', 'q_counterB', 'q_hearth2', 'q_sawmill', 'q_pack3', 'q_pots', 'q_woodbelt', 'q_stoker', 'q_hearth3']) {
    it(`v1 at ${id}`, () => {
      const sim = at(id);
      const loaded = new Sim(D, { save: asV1(sim, V1.indexOf(id)) });
      expect(loaded.questProgress().id).toBe(id);
      loaded.advance(1);
      expect(loaded.guide()).not.toBeNull();
    });
  }
  it('v1 "more to come" lands on the first Frozen Lake quest', () => {
    const sim = at('q_lakefish');
    const loaded = new Sim(D, { save: asV1(sim, V1.indexOf('q_more')) });
    expect(loaded.questProgress().id).toBe('q_lakefish');
  });
  it('v1 from the first builds (no sharpened axe in the chain) maps by that chain', () => {
    const old = V1.filter((q) => q !== 'q_axe');
    for (const id of ['q_pots', 'q_lumberjack', 'q_stoker']) {
      const sim = at(id);
      const loaded = new Sim(D, { save: asV1(sim, old.indexOf(id), false) });
      expect(loaded.questProgress().id, id).toBe(id);
    }
  });
  for (const id of ['q_catch', 'q_hearth2', 'q_woodbelt', 'q_lakefish', 'q_hearth4', 'q_feast', 'q_beacon2']) {
    it(`v2 at ${id}`, () => {
      const sim = at(id);
      const loaded = new Sim(D, { save: asV2(sim) });
      // A mechanic quest inserted before it in v3 is not forced on an old save: it keeps its place.
      expect(loaded.questProgress().id).toBe(id);
      loaded.advance(1);
      expect(loaded.guide()).not.toBeNull();
    });
  }
  it('a save that lost its quest carries on after the last pad quest it finished', () => {
    const sim = at('q_sawmill');
    const raw = JSON.parse(asV1(sim, 0));
    delete raw.state.quest.index;
    const loaded = new Sim(D, { save: JSON.stringify(raw) });
    expect(loaded.questProgress().id).not.toBe('q_fish');
    expect(D.quests.findIndex((q) => q.id === loaded.questProgress().id)).toBeGreaterThanOrEqual(D.quests.findIndex((q) => q.id === 'q_hearth2'));
  });
});
