// Headless bot: plays the campaign through the public sim API only and records time-to-milestone.
// It plays all five areas to the finale, then `endlessMinutes` of Open Season.

import { ALL_MECHANICS, GAME_DATA as SHIPPED_DATA, withMechanics, type GameData } from '../src/data';
import { Autopilot, Sim, STEP } from '../src/sim';

/** Every signature mechanic on (the same as the shipped data today; explicit so this run does not depend on the flags). */
const GAME_DATA = withMechanics(SHIPPED_DATA, ALL_MECHANICS);

export interface Milestone {
  t: number;
  what: string;
}

export interface BotResult {
  milestones: Milestone[];
  /** Reached the finale ('done') and played the requested endless time (or ran out of content for short runs). */
  finished: boolean;
  time: number;
  sim: Sim;
  /** Longest gap between two consecutive campaign milestones (pads/quests), seconds, up to the finale. */
  longestGap: number;
  /** Where the longest gap ended. */
  longestGapAt: string;
  /** Longest stretch (s) with no guidance target while the campaign wanted one. */
  longestNoGuide: number;
  /** Human-readable timing report. */
  report: string;
  /** End times per area (Hearth level-ups; area 5 ends when the finale starts). */
  area1End: number;
  area2End: number;
  area3End: number;
  area4End: number;
  area5End: number;
  /** Finale reached 'done' (Open Season begins). */
  finaleDone: number;
  ordersDone: number;
  upgradesBought: number;
  decorations: number;
  /** First Icebound thawed / first pad bought (s). */
  firstThaw: number;
  firstPad: number;
}

/**
 * A slower, human-like policy modelled on the hand-driven playtest's touch player (qa4 player2.cjs): it reads the
 * guide only every few tenths of a second (reaction time), pushes the stick straight at the next nav waypoint
 * (no steering round stations it passes), eases off near the target, lets go once inside the target's reach
 * (overshooting by its reaction time), and wiggles sideways when it notices it has not moved.
 */
export class CasualPlayer {
  private t = 0;
  private nextRead = 0;
  private g: ReturnType<Sim['guide']> = null;
  private mx = 0;
  private mz = 0;
  private lastPos: { x: number; z: number; t: number } | null = null;
  private wiggle = 0;
  private wiggleDir = 1;
  private rnd: () => number;
  /** Reaction scale: 1 = the tester's touch loop (reads every ~0.3–0.6 s, pauses ~0.5 s at each target). */
  constructor(seed = 7, private slow = Number((globalThis as any).process?.env?.CASUAL_SLOW ?? 1)) {
    let r = seed * 7919 + 13;
    this.rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
  }
  update(sim: Sim, dt: number): void {
    this.t += dt;
    if (this.t < this.nextRead) {
      sim.setMove(this.mx, this.mz);
      return;
    }
    const p = sim.state.player;
    this.g = sim.guide();
    const g = this.g;
    if (!g) {
      this.set(sim, 0, 0, 0.3);
      return;
    }
    const d = Math.hypot(g.x - p.x, g.z - p.z);
    const arrive = Math.max(0.5, g.reach - 0.05);
    if (d < arrive) {
      this.lastPos = null;
      this.set(sim, 0, 0, (0.3 + this.rnd() * 0.2) * this.slow);
      return;
    }
    const w = sim.navFromPlayer(g.x, g.z);
    let dx = w.x - p.x;
    let dz = w.z - p.z;
    const L = Math.hypot(dx, dz) || 1;
    dx /= L;
    dz /= L;
    if (this.wiggle > 0) {
      const ox = -dz * this.wiggleDir;
      const oz = dx * this.wiggleDir;
      dx = ox + dx * 0.3;
      dz = oz + dz * 0.3;
      this.wiggle--;
    }
    const near = d < 4.5;
    const mag = near ? Math.max(17, Math.min(50, 8 + d * 10)) / 50 : 1;
    const l2 = Math.hypot(dx, dz) || 1;
    if (this.lastPos) {
      const el = this.t - this.lastPos.t;
      if (el > 1.2) {
        if (Math.hypot(p.x - this.lastPos.x, p.z - this.lastPos.z) < 0.35 * el) {
          this.wiggle = 3;
          this.wiggleDir = -this.wiggleDir;
        }
        this.lastPos = { x: p.x, z: p.z, t: this.t };
      }
    } else this.lastPos = { x: p.x, z: p.z, t: this.t };
    this.set(sim, (dx / l2) * mag, (dz / l2) * mag, ((near ? 0.15 : 0.3) + this.rnd() * 0.15) * this.slow);
  }
  private set(sim: Sim, x: number, z: number, wait: number): void {
    this.mx = x;
    this.mz = z;
    sim.setMove(x, z);
    this.nextRead = this.t + wait;
  }
}

export function runBot(opts: { seed?: number; maxMinutes?: number; endlessMinutes?: number; verbose?: boolean; data?: GameData; casual?: boolean; stopAtHearth?: number } = {}): BotResult {
  const sim = new Sim(opts.data ?? GAME_DATA, { seed: opts.seed ?? 1 });
  const bot = opts.casual ? new CasualPlayer(opts.seed ?? 1) : new Autopilot();
  const maxT = (opts.maxMinutes ?? 240) * 60;
  const endlessT = (opts.endlessMinutes ?? 20) * 60;
  const milestones: Milestone[] = [];
  const ends: Record<number, number> = {};
  let area5End = -1;
  let finaleDone = -1;
  let finished = false;
  let noGuide = 0;
  let firstThaw = -1;
  let firstPad = -1;
  let longestNoGuide = 0;
  while (sim.state.time < maxT) {
    bot.update(sim, STEP);
    sim.step(STEP);
    const t = sim.state.time;
    for (const e of sim.drainEvents()) {
      if (e.type === 'thaw' && firstThaw < 0) firstThaw = t;
      if (e.type === 'padComplete' && firstPad < 0) firstPad = t;
      if (e.type === 'padComplete') milestones.push({ t, what: `pad ${e.pad}` });
      else if (e.type === 'questComplete') milestones.push({ t, what: `quest ${e.quest}` });
      else if (e.type === 'hearthUp') {
        milestones.push({ t, what: `HEARTH L${e.level}` });
        ends[e.level - 1] = t;
        if (opts.stopAtHearth && e.level >= opts.stopAtHearth) finished = true;
      } else if (e.type === 'beaconStage') milestones.push({ t, what: `BEACON stage ${e.stage}` });
      else if (e.type === 'finale') {
        milestones.push({ t, what: `FINALE ${e.phase}` });
        if (e.phase === 'lighting') area5End = t;
        if (e.phase === 'done') finaleDone = t;
      } else if (e.type === 'orderComplete') milestones.push({ t, what: `order ${e.item} +${e.reward}` });
      else if (e.type === 'upgrade') milestones.push({ t, what: `upgrade ${e.pad} L${e.level}` });
      else if (e.type === 'decorate') milestones.push({ t, what: `decorate ${e.ids[0]}` });
    }
    const q = sim.data.quests[sim.state.quest.index];
    const wants = q && q.goal.type !== 'never' && q.guide?.type !== 'none';
    if (sim.state.tick % 30 === 0) {
      if (wants && !sim.guide()) {
        noGuide += 30 * STEP;
        longestNoGuide = Math.max(longestNoGuide, noGuide);
      } else noGuide = 0;
    }
    if (finished) break;
    if (finaleDone >= 0 && t >= finaleDone + endlessT) {
      finished = true;
      break;
    }
    if (!q) break;
  }
  let longestGap = 0;
  let longestGapAt = '';
  let last = 0;
  for (const m of milestones) {
    if (finaleDone >= 0 && m.t > finaleDone) break;
    if (m.t - last > longestGap) {
      longestGap = m.t - last;
      longestGapAt = `${fmt(m.t)} ${m.what}`;
    }
    last = m.t;
  }
  const st = sim.state.stats;
  const r: BotResult = {
    milestones, finished, time: sim.state.time, sim, longestGap, longestGapAt, longestNoGuide,
    area1End: ends[1] ?? -1, area2End: ends[2] ?? -1, area3End: ends[3] ?? -1, area4End: ends[4] ?? -1, area5End, finaleDone,
    ordersDone: st.ordersDone ?? 0, upgradesBought: st.upgrades ?? 0, decorations: st.decorations ?? 0, report: '', firstThaw, firstPad,
  };
  const lines = milestones
    .filter((m) => !m.what.startsWith('quest') && !m.what.startsWith('order'))
    .map((m) => `${fmt(m.t)}  ${m.what}`);
  const span = (a: number, b: number) => (a >= 0 && b >= 0 ? fmt(b - a) : '--:--');
  lines.push(
    `Area 1 Kettle Yard ${fmt(r.area1End)} | Area 2 Pinewood +${span(r.area1End, r.area2End)} | ` +
      `Area 3 Frozen Lake +${span(r.area2End, r.area3End)} | Area 4 Ironridge +${span(r.area3End, r.area4End)} | ` +
      `Area 5 Beacon Peak +${span(r.area4End, r.area5End)} | finale done ${fmt(finaleDone)}`,
    `Open Season (${fmt(finaleDone >= 0 ? sim.state.time - finaleDone : 0)}): ${r.ordersDone} orders, ` +
      `${r.upgradesBought} upgrades, ${r.decorations} decorations, season ${sim.state.season}`,
    `first thaw ${fmt(firstThaw)}, first purchase ${fmt(firstPad)}; longest campaign gap ${longestGap.toFixed(0)} s (ending ${longestGapAt}); longest no-guide ${longestNoGuide.toFixed(1)} s; ` +
      `pop ${sim.state.population}; embers earned ${st.embersEarned ?? 0}`,
  );
  r.report = lines.join('\n');
  if (opts.verbose) for (const m of milestones) console.log(`${fmt(m.t)}  ${m.what}`);
  return r;
}

export function fmt(t: number): string {
  if (t < 0) return '--:--';
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}` : `${m}:${s.toString().padStart(2, '0')}`;
}
