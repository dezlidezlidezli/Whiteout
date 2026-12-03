// Regressions from the hand-driven playtest (real touch joystick, fresh save): the flame is never taken by
// accident, a held flame can always be set down where the guide stops, pressing into a station picks up,
// the arrow does not swing between equal targets, purchases announce what was bought, and pick-ups and
// set-downs work for a slower, human-like player too.
import { describe, expect, it } from 'vitest';
import { ALL_MECHANICS, GAME_DATA, withMechanics } from '../src/data';
import type { ItemKind } from '../src/data';
import { Autopilot, Sim, STEP } from '../src/sim';
import { inSetDownRing } from '../src/sim/flame';
import { CasualPlayer } from './bot';

const D = withMechanics(GAME_DATA, ALL_MECHANICS);
const TRAIL = D.quests.findIndex((q) => q.id === 'q_trail');
const H = D.camp.hearth;

/** A sim played (by unlocking) up to just before quest `id`, that quest current. */
function at(id: string, seed = 3): Sim {
  const sim = new Sim(D, { seed });
  const qi = D.quests.findIndex((q) => q.id === id);
  for (let i = 0; i < qi; i++) {
    const g = D.quests[i].goal;
    if (g.type === 'pad') sim.completePad(g.pad);
  }
  sim.state.quest.index = qi;
  sim.state.quest.id = id;
  sim.state.quest.base = 0;
  return sim;
}

function tp(sim: Sim, x: number, z: number): void {
  const p = sim.state.player;
  p.x = p.px = x;
  p.z = p.pz = z;
  p.vx = p.vz = 0;
}

/** Walk (stick at full tilt) towards (x, z) for up to `s` seconds, stopping inside `stop` metres. */
function walkTo(sim: Sim, x: number, z: number, stop: number, s = 10): void {
  for (let t = 0; t < s; t += STEP) {
    const p = sim.state.player;
    const d = Math.hypot(x - p.x, z - p.z);
    if (d <= stop) break;
    const w = sim.navFromPlayer(x, z);
    const l = Math.hypot(w.x - p.x, w.z - p.z) || 1;
    sim.setMove((w.x - p.x) / l, (w.z - p.z) / l);
    sim.step();
  }
  sim.setMove(0, 0);
}

describe('the flame is never taken by accident', () => {
  // Deliver logs to the Hearth and stand still there, at every stage before the Trail of Light.
  const stages = ['q_fish', 'q_kettleB', 'q_hearth2', 'q_fuel', 'q_stoker', 'q_hearth3', 'q_lakeCounterA', 'q_greatKitchen', 'q_feast'];
  for (const id of stages.filter((q) => D.quests.some((x) => x.id === q))) {
    it(`${id}: delivering logs, then standing still at the Hearth, empty-handed or not`, () => {
      const sim = at(id);
      sim.state.player.capacity = 12;
      const r = sim.hearthRadius();
      for (const ang of [0, 1.3, 2.6, 4.0, 5.2]) {
        sim.state.player.stack = Array.from({ length: 8 }, () => 'log' as ItemKind);
        tp(sim, H.x + Math.cos(ang) * (r + 6), H.z + Math.sin(ang) * (r + 6));
        walkTo(sim, H.x, H.z, r + 0.6);
        for (let k = 0; k < 8 * 60; k++) sim.step();
        expect(sim.state.flame.held, `${id} at ${ang}: after delivering`).toBe(false);
        // Step out and come back empty-handed: still nothing (the flame has not been introduced).
        tp(sim, H.x + Math.cos(ang) * (r + 6), H.z + Math.sin(ang) * (r + 6));
        sim.state.player.stack = [];
        walkTo(sim, H.x, H.z, r + 0.6);
        for (let k = 0; k < 4 * 60; k++) sim.step();
        expect(sim.state.flame.held, `${id} at ${ang}: empty-handed`).toBe(false);
      }
    });
  }

  it('from the Trail of Light on: delivering logs never hands over the flame; stepping out and back in empty does', () => {
    const sim = at('q_trail');
    sim.state.player.capacity = 12;
    const r = sim.hearthRadius();
    sim.state.player.stack = Array.from({ length: 6 }, () => 'log' as ItemKind);
    tp(sim, H.x + r + 6, H.z);
    walkTo(sim, H.x, H.z, r + 0.6);
    for (let k = 0; k < 8 * 60; k++) sim.step();
    expect(sim.state.player.stack.length).toBe(0);
    expect(sim.state.flame.held).toBe(false);
    // The guide says to step out and back in, and following it takes the flame.
    expect(sim.guide()?.reason).toBe('flameStepOut');
    const bot = new Autopilot();
    for (let k = 0; k < 20 * 60 && !sim.state.flame.held; k++) {
      bot.update(sim, STEP);
      sim.step();
    }
    expect(sim.state.flame.held).toBe(true);
  });

  it('an old save holding a flame taken by accident before the Trail of Light lets go of it on load', () => {
    const sim = at('q_fuel');
    sim.state.flame.held = true;
    sim.state.flame.level = 1;
    const loaded = new Sim(D, { save: sim.serialize() });
    expect(loaded.state.flame.held).toBe(false);
    const later = at('q_trail');
    later.state.flame.held = true;
    later.state.flame.level = 1;
    expect(new Sim(D, { save: later.serialize() }).state.flame.held).toBe(true);
  });
});

describe('a held flame can always be set down where the guide stops', () => {
  for (const level of [3, 4, 5]) {
    for (const [name, mk] of [['autopilot', () => new Autopilot()], ['casual player', () => new CasualPlayer(5)]] as const) {
      it(`Hearth radius of level ${level}, ${name}, from all round the camp`, () => {
        for (const ang of [0, 0.8, 1.6, 2.4, 3.2, 4.0, 4.8, 5.6]) {
          const sim = at(D.quests[TRAIL + 1].id);
          sim.setHearth(level);
          sim.state.flame.held = true;
          sim.state.flame.level = 1;
          const d = sim.hearthRadius() + 7;
          tp(sim, H.x + Math.cos(ang) * d, H.z + Math.sin(ang) * d);
          const g = sim.guide();
          expect(g?.reason, `guide while holding at ${ang}`).toBe('flameSetDown');
          const bot = mk();
          let t = 0;
          for (; t < 30 && sim.state.flame.held; t += STEP) {
            bot.update(sim, STEP);
            sim.step();
          }
          expect(sim.state.flame.held, `level ${level} from ${ang}: still holding after ${t.toFixed(1)} s`).toBe(false);
        }
      });
    }
  }

  it('pushing the stick into the Hearth (sliding round it) sets it down too, and the ring is generous', () => {
    for (const level of [1, 3, 4, 5]) {
      const sim = at(D.quests[TRAIL + 1].id);
      sim.setHearth(level);
      sim.state.flame.held = true;
      sim.state.flame.level = 1;
      const r = sim.hearthRadius();
      tp(sim, H.x + r + 3, H.z + 0.7);
      // Never let go of the stick: push at the centre, a little off-axis, so the player slides round.
      for (let k = 0; k < 6 * 60 && sim.state.flame.held; k++) {
        const p = sim.state.player;
        const l = Math.hypot(H.x - p.x, H.z - p.z) || 1;
        sim.setMove((H.x - p.x) / l + 0.25 * ((H.z - p.z) / l), (H.z - p.z) / l - 0.25 * ((H.x - p.x) / l));
        sim.step();
      }
      expect(sim.state.flame.held, `level ${level}`).toBe(false);
      // Where the tester came to rest (2.37 m from the centre at level 1): inside the ring.
      expect(inSetDownRing(sim, H.x + 2.37, H.z)).toBe(true);
      expect(inSetDownRing(sim, H.x + r + 2.3, H.z)).toBe(true);
    }
  });
});

describe('pressing against a station counts as standing still', () => {
  it('pushing into the kettle with an empty pack picks up stew; walking past at speed with fish does not', () => {
    const sim = at('q_serve12');
    const k = sim.stationDefs.get('kettleA')!;
    const st = sim.state.stations.kettleA as { output: number };
    st.output = 6;
    // Push straight into it from 3 m away and never let go of the stick.
    tp(sim, k.x + 3, k.z + 0.3);
    sim.state.player.stack = [];
    for (let k2 = 0; k2 < 3 * 60; k2++) {
      const p = sim.state.player;
      const l = Math.hypot(k.x - p.x, k.z - p.z) || 1;
      sim.setMove((k.x - p.x) / l, (k.z - p.z) / l);
      sim.step();
    }
    expect(sim.state.player.stack.filter((x) => x === 'stew').length).toBeGreaterThan(0);
    // Walking past (tangentially, full speed) with fish on top: no new kind is picked up.
    const s2 = at('q_serve12');
    const st2 = s2.state.stations.kettleA as { output: number; inputs: Record<string, number> };
    st2.output = 6;
    st2.inputs = { fish: 10 };
    s2.state.player.stack = ['fish'];
    tp(s2, k.x - 4, k.z + 1.4);
    for (let k2 = 0; k2 < 1.6 * 60; k2++) {
      s2.setMove(1, 0);
      s2.step();
    }
    expect(s2.state.player.stack.includes('stew')).toBe(false);
  });
});

describe('the arrow keeps its target', () => {
  it('standing (and shuffling) between the two kettles, the guide does not swing between them', () => {
    const sim = at('q_serve12');
    sim.completePad('pad_kettleB');
    for (const id of ['kettleA', 'kettleB']) (sim.state.stations[id] as { output: number }).output = 5;
    const a = sim.stationDefs.get('kettleA')!;
    const b = sim.stationDefs.get('kettleB')!;
    const mx = (a.x + b.x) / 2;
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) {
      tp(sim, mx + Math.sin(i * 0.7) * 0.4, a.z + 3.5);
      ids.push(sim.guide()?.id ?? 'none');
    }
    const switches = ids.filter((x, i) => i > 0 && x !== ids[i - 1]).length;
    expect(switches, ids.join(' ')).toBe(0);
  });
});

describe('purchases announce what was bought', () => {
  it('grants emit a grant event (never a stand-in toolUpgrade); tool pads carry their label and real level', () => {
    for (const [pad, what] of [['pad_plough', 'plough'], ['pad_lantern', 'lantern'], ['pad_skates', 'skates']] as const) {
      const sim = new Sim(D, { seed: 1 });
      sim.drainEvents();
      sim.completePad(pad);
      const ev = sim.drainEvents();
      expect(ev.some((e) => e.type === 'toolUpgrade'), pad).toBe(false);
      const g = ev.find((e) => e.type === 'grant');
      expect(g && g.type === 'grant' && g.id).toBe(what);
      expect(g && g.type === 'grant' && g.label).toBe(D.pads.find((p) => p.id === pad)!.label);
    }
    const sim = new Sim(D, { seed: 1 });
    sim.drainEvents();
    sim.completePad('pad_axe');
    const tu = sim.drainEvents().find((e) => e.type === 'toolUpgrade');
    expect(tu && tu.type === 'toolUpgrade' && tu.label).toBe(D.pads.find((p) => p.id === 'pad_axe')!.label);
    expect(tu && tu.type === 'toolUpgrade' && tu.level).toBe(1);
  });
});
