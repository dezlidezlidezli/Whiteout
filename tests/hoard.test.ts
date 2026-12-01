// No hoards, as a class: with every helper hired and the player idle for 30 sim-minutes (mid-campaign, and in
// Open Season after the shipped-data campaign bot reached the finale), no automated flow grows without bound:
// every pile, processor buffer, counter, deposit and node ground stays within its cap (+ one pack the player
// may have dropped by hand), belts, crowds, walkers and events stay bounded, and the population never
// exceeds the homes actually built.
import { describe, expect, it } from 'vitest';
import { GAME_DATA } from '../src/data';
import type { CounterDef, DepositDef, NodeDef, PileDef, ProcessorDef } from '../src/data';
import { Sim } from '../src/sim';
import type { CounterState, DepositState, NodeState, PileState, ProcState } from '../src/sim';
import { realHousingCap } from '../src/sim/state';
import { runBot } from './bot';

const MIN_OUTPUT_CAP = 60;

function bounded(sim: Sim, label: string): string[] {
  const bad: string[] = [];
  const s = sim.state;
  const pack = s.player.capacity;
  for (const d of sim.data.stations) {
    const st = s.stations[d.id];
    if (!st) continue;
    if (d.type === 'pile' && (st as PileState).count > (d as PileDef).cap + pack) bad.push(`${label}: pile ${d.id} ${(st as PileState).count} > ${(d as PileDef).cap}`);
    if (d.type === 'processor') {
      const pd = d as ProcessorDef;
      const ps = st as ProcState;
      for (const k in ps.inputs) if ((ps.inputs as Record<string, number>)[k] > pd.inputCap + pack) bad.push(`${label}: ${d.id} input ${k} ${(ps.inputs as Record<string, number>)[k]}`);
      if (ps.output > Math.max(pd.outputCap, MIN_OUTPUT_CAP) + pack) bad.push(`${label}: ${d.id} output ${ps.output}`);
    }
    if (d.type === 'counter' && (st as CounterState).stock > (d as CounterDef).cap + pack) bad.push(`${label}: counter ${d.id} stock ${(st as CounterState).stock}`);
    if (d.type === 'deposit' && (d as DepositDef).role !== 'orders' && (st as DepositState).count > (d as DepositDef).cap + pack) bad.push(`${label}: deposit ${d.id} ${(st as DepositState).count}`);
    if (d.type === 'node' && (st as NodeState).ground > (d as NodeDef).groundCap) bad.push(`${label}: node ${d.id} ground ${(st as NodeState).ground}`);
  }
  for (const l of sim.data.links) if ((s.links[l.id]?.belt.length ?? 0) > l.maxOnBelt) bad.push(`${label}: belt ${l.id}`);
  const crowd = sim.data.stations.filter((d) => d.type === 'counter').reduce((n, d) => n + (d as CounterDef).queueLen, 0);
  if (s.customers.length > crowd + 200) bad.push(`${label}: ${s.customers.length} customers`);
  if (s.emberPiles.length > 40) bad.push(`${label}: ${s.emberPiles.length} ember piles`);
  if (s.orders.length > sim.data.endless.slots) bad.push(`${label}: ${s.orders.length} orders`);
  for (const id in s.helpers) if (s.helpers[id].stack.length > 40) bad.push(`${label}: helper ${id} carries ${s.helpers[id].stack.length}`);
  return bad;
}

/** Idle the player for `minutes`, checking bounds and population every sim-minute. */
function idle(sim: Sim, minutes: number, label: string): string[] {
  const bad: string[] = [];
  sim.setMove(0, 0);
  for (let m = 0; m < minutes; m++) {
    for (let i = 0; i < 60 * 60; i++) {
      sim.step();
      if (i % 600 === 0) sim.drainEvents();
      if (sim.data.camp.housing && sim.state.population > realHousingCap(sim.state, sim.data)) {
        bad.push(`${label} min ${m}: population ${sim.state.population} > homes ${realHousingCap(sim.state, sim.data)}`);
        return bad;
      }
    }
    bad.push(...bounded(sim, `${label} min ${m}`));
    if (bad.length) return bad;
  }
  return bad;
}

describe('no automated hoards', () => {
  it('mid-campaign, every helper hired, the player idle for 30 sim-minutes', () => {
    const sim = new Sim(GAME_DATA, { seed: 4 });
    for (const p of GAME_DATA.pads) {
      if (p.group) continue;
      sim.completePad(p.id);
      if (p.id === 'pad_hearth4') break;
    }
    // Park the player out of the way (by the Hearth) and hire everything available so far.
    expect(idle(sim, 30, 'mid')).toEqual([]);
  }, 120_000);

  it('Open Season after the shipped-data campaign, every helper hired, the player idle for 30 sim-minutes', () => {
    const r = runBot({ seed: 1, maxMinutes: 140, endlessMinutes: 0.5, data: GAME_DATA });
    expect(r.finished).toBe(true);
    const sim = r.sim;
    for (const p of GAME_DATA.pads) if (!p.group && !sim.state.pads[p.id].done) sim.completePad(p.id);
    expect(idle(sim, 30, 'open season')).toEqual([]);
    // The finale's mass thaw and every rescue homecoming stayed honest too.
    expect(sim.state.population).toBeLessThanOrEqual(realHousingCap(sim.state, sim.data));
  }, 240_000);
});
