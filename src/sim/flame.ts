// Carry the flame (docs/MECHANICS.md §5). Stand still a moment at the Hearth or a lit brazier with an empty
// pack to take up the flame (both hands; no picking up while held); stand still at a source again to set it
// back.
//
// When it can be taken (flameOffered): only once the player has been introduced to it, i.e. from the moment the
// first flame quest (the Trail of Light) is the current quest onward, or while a Lantern Festival order is open;
// and only while there is something to light (the next trail brazier, the finished Beacon, festival lamps, or,
// after the introduction, an unlit yard brazier). Taking it must be deliberate: the player has to have stepped
// into the source's zone already empty-handed (`armed`); arriving with anything in the pack (delivering logs to
// the Hearth) disarms the take until they step out of the zone again, and setting the flame down disarms it too.
// Setting it down is forgiving: standing still (or pressing against the Hearth) anywhere within
// hearthRadius + SET_DOWN_MARGIN of the Hearth's centre sets it down. Outside warmth it gutters (about 24 s in the lowland, 4 s on the peak, faster in wind gaps); a lit brazier restores it. Carry it to
// unlit braziers to light them (the Trail of Light in order), to the finished Beacon's crown for the finale,
// and to festival lamps for Lantern Festival orders.

import { festivalLampLit } from './endless';
import { startFinale } from './finale';
import type { GameData } from '../data/types';
import type { Sim } from './sim';
import type { SimState } from './state';

export interface FlameState {
  held: boolean;
  level: number;
  lit: Record<string, true>;
  beaconLit: boolean;
  /** Festival lamps lit for the open Lantern Festival order. */
  lamps: Record<string, true>;
  /** Seconds standing still at a flame source (take / set down after TAKE_T). */
  stillT: number;
  evT: number;
  /** The player stepped into a source's zone with an empty pack (taking the flame is allowed while true). */
  armed: boolean;
}

export function createFlame(): FlameState {
  return { held: false, level: 0, lit: {}, beaconLit: false, lamps: {}, stillT: 0, evT: 0, armed: false };
}

const TAKE_T = 0.6;
/** Holding the flame, standing still this far beyond the Hearth's solid radius still sets it down (beyond
 * the take zone and comfortably beyond where pushing into the Hearth leaves the player). */
export const SET_DOWN_MARGIN = 2.5;
/** Outside Beacon Peak the flame lasts this many times longer in the cold. */
export const LOWLAND_FACTOR = 6;
const SOURCE_R = 2.2;
const LIGHT_R = 1.6;

/** How close to a source the player must stand to take or top up the flame (the Hearth grows with its level). */
export function sourceR(sim: Sim, id: string): number {
  return id === 'hearth' ? sim.hearthRadius() + 0.95 : SOURCE_R;
}

/** Is (x, z) warm (inside the Hearth's warm radius or by a lit brazier)? `margin` shrinks the radius. */
export function isWarm(sim: Sim, x: number, z: number, margin = 0): boolean {
  const h = sim.data.camp.hearth;
  if (Math.hypot(x - h.x, z - h.z) <= sim.warmRadius() - margin) return true;
  const st = sim.state.flame;
  for (const b of sim.data.mech.braziers) if (st.lit[b.id] && Math.hypot(b.x - x, b.z - z) <= sim.data.mech.brazierWarm) return true;
  return false;
}

/** Flame sources: the Hearth and every lit brazier in an open area. */
export function flameSources(sim: Sim): { id: string; x: number; z: number }[] {
  const st = sim.state.flame;
  const out = [{ id: 'hearth', x: sim.data.camp.hearth.x, z: sim.data.camp.hearth.z }];
  for (const b of sim.data.mech.braziers) if (st.lit[b.id] && sim.state.areasOpen[b.area]) out.push({ id: b.id, x: b.x, z: b.z });
  return out;
}

/** Next Trail of Light brazier to light (null when the trail is complete). */
export function nextTrail(sim: Sim) {
  const st = sim.state.flame;
  return sim.data.mech.braziers.filter((b) => b.kind === 'trail' && !st.lit[b.id]).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0] ?? null;
}

export const trailComplete = (sim: Sim) => nextTrail(sim) === null;
export const beaconReady = (sim: Sim) => sim.state.beacon >= 4 && trailComplete(sim) && !sim.state.flame.beaconLit;

/** Has the player been introduced to the flame? From the first flame quest (the Trail of Light) on. */
export function flameIntroduced(s: SimState, data: GameData): boolean {
  const i = data.quests.findIndex((q) => q.guide?.type === 'flame');
  if (i >= 0 && s.quest.index >= i) return true;
  return s.orders.some((o) => o.festival);
}

/** Within the forgiving set-down ring round the Hearth. */
export function inSetDownRing(sim: Sim, x: number, z: number): boolean {
  const h = sim.data.camp.hearth;
  return Math.hypot(h.x - x, h.z - z) <= sim.hearthRadius() + SET_DOWN_MARGIN;
}

export function updateFlame(sim: Sim, dt: number): void {
  const st = sim.state.flame;
  const p = sim.state.player;
  const m = sim.data.mech;
  const srcs = flameSources(sim);
  const at = srcs.find((s) => Math.hypot(s.x - p.x, s.z - p.z) <= sourceR(sim, s.id)) ?? null;
  const atSource = !!at;
  // Arming: stepping into a source's zone empty-handed arms the take; anything in the pack there disarms it.
  if (!atSource) st.armed = p.stack.length === 0;
  else if (p.stack.length > 0) st.armed = false;
  // Pressing against the Hearth (or the brazier) counts as standing still.
  const h = sim.data.camp.hearth;
  const still = Math.hypot(p.vx, p.vz) < 0.4 || (at ? sim.pressedToward(at.x, at.z) : st.held && sim.pressedToward(h.x, h.z));
  // Holding it, the whole set-down ring round the Hearth counts as "at the Hearth".
  const zone = atSource || (st.held && inSetDownRing(sim, p.x, p.z));
  // Taking it up or setting it down needs a fresh pause: after either, step away before the next (no flicker).
  if (!still || !zone) st.stillT = 0;
  else if (st.stillT >= 0) st.stillT += dt;
  if (!st.held) {
    if (st.stillT >= TAKE_T && st.armed && p.stack.length === 0 && flameOffered(sim)) {
      st.held = true;
      st.level = 1;
      st.stillT = -1; // latched until the player moves
      sim.emit({ type: 'flameTaken' });
    }
    return;
  }
  // Standing at a source tops the flame up. It is set down only at the Hearth (anywhere in the ring round it),
  // or anywhere at a source once there is nothing left to light.
  if (st.stillT >= TAKE_T * 2 && (inSetDownRing(sim, p.x, p.z) || !flameOffered(sim))) {
    st.held = false;
    st.armed = false; // step out of the zone before taking it up again
    st.stillT = -1;
    sim.emit({ type: 'flameDown' });
    return;
  }
  // The flame burns down in the cold (faster in the wind); a festival lantern burns down anywhere.
  const festival = sim.state.orders.some((o) => o.festival);
  if (atSource) st.level = 1;
  else if (!isWarm(sim, p.x, p.z) || festival) {
    const wind = m.windGaps.some((r) => p.x >= r.x0 && p.x <= r.x1 && p.z >= r.z0 && p.z <= r.z1);
    // The mountain's cold bites (flameLife); the valley's milder cold burns it LOWLAND_FACTOR x slower.
    const peak = sim.data.areas.find((a) => a.id === 'beaconPeak')?.rects.some((r) => p.x >= r.x0 && p.x <= r.x1 && p.z >= r.z0 && p.z <= r.z1);
    const life = festival ? m.festivalLife : peak || wind ? m.flameLife : m.flameLife * LOWLAND_FACTOR;
    st.level -= (dt / life) * (wind ? m.windFactor : 1);
  }
  if (st.level <= 0) {
    st.level = 0;
    st.held = false;
    sim.emit({ type: 'flameOut' });
    return;
  }
  st.evT += dt;
  if (st.evT >= 0.5) {
    st.evT = 0;
    sim.emit({ type: 'flameLevel', v: st.level });
  }
  // Light unlit braziers (the trail only in order).
  const next = nextTrail(sim);
  for (const b of m.braziers) {
    if (st.lit[b.id] || !sim.state.areasOpen[b.area] || Math.hypot(b.x - p.x, b.z - p.z) > LIGHT_R) continue;
    if (b.kind === 'trail' && next?.id !== b.id) continue;
    st.lit[b.id] = true;
    sim.emit({ type: 'brazierLit', id: b.id });
    if (b.kind === 'yard') sim.state.mods.priceMul *= 1.03; // a little Cosier for good
    else {
      sim.addStat('trailLit', 1);
      if (trailComplete(sim)) sim.emit({ type: 'trailComplete' });
    }
  }
  // The finished Beacon's crown.
  if (beaconReady(sim) && Math.hypot(m.beacon.x - p.x, m.beacon.z - p.z) <= m.beacon.reach) {
    st.beaconLit = true;
    st.held = false;
    sim.addStat('beaconLit', 1);
    sim.emit({ type: 'beaconLit' });
    startFinale(sim);
    return;
  }
  // Lantern Festival lamps.
  if (sim.state.orders.some((o) => o.festival)) {
    for (const l of m.festivalLamps) {
      if (st.lamps[l.id] || Math.hypot(l.x - p.x, l.z - p.z) > 1.4) continue;
      st.lamps[l.id] = true;
      sim.emit({ type: 'brazierLit', id: l.id });
      festivalLampLit(sim);
    }
  }
}

/** Is there anything the flame could light right now? (taking it is pointless otherwise) */
export function wantsFlame(sim: Sim): boolean {
  const st = sim.state.flame;
  if (beaconReady(sim)) return true;
  const next = nextTrail(sim);
  if (next && sim.state.areasOpen[next.area]) return true;
  if (sim.data.mech.braziers.some((b) => b.kind === 'yard' && !st.lit[b.id] && sim.state.areasOpen[b.area])) return true;
  return sim.state.orders.some((o) => o.festival) && sim.data.mech.festivalLamps.some((l) => !st.lamps[l.id]);
}

/** Can the flame be taken up now: introduced (flameIntroduced) and something to light (wantsFlame). */
export function flameOffered(sim: Sim): boolean {
  return flameIntroduced(sim.state, sim.data) && wantsFlame(sim);
}
