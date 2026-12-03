// Frame pacing (src/platform/pacing.ts): the game clock must follow real time at any display rate,
// with dropped frames and timestamp jitter, and snap clean frames to exact multiples of the period.
import { describe, expect, it } from 'vitest';
import { FramePacer } from '../src/platform/pacing';

function run(hz: number, drop: number, jitterMs: number, frames = 4000) {
  const p = new FramePacer();
  let seed = 99;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  let real = 0;
  let game = 0;
  const period = 1 / hz;
  for (let i = 0; i < frames; i++) {
    let d = period;
    if (rnd() < drop) d += period;
    d += ((rnd() * 2 - 1) * jitterMs) / 1000;
    const g = p.step(d);
    if (i >= 300) {
      real += d;
      game += g;
    }
  }
  return { ratio: game / real, refresh: p.refresh };
}

describe('FramePacer', () => {
  it.each([
    [60, 0, 0],
    [60, 0, 1],
    [60, 0.1, 1],
    [60, 0.25, 0.5],
    [60, 0.5, 0.5],
    [30, 0, 1.5],
    [120, 0, 0.5],
    [120, 0.15, 0.5],
  ])('%d Hz, %f dropped, %f ms jitter keeps real-time speed and learns the period', (hz, drop, jitter) => {
    const r = run(hz, drop, jitter);
    expect(Math.abs(r.ratio - 1)).toBeLessThan(0.003);
    expect(Math.abs(r.refresh * hz - 1)).toBeLessThan(0.02);
  });

  it('gives clean frames exactly one period', () => {
    const p = new FramePacer();
    for (let i = 0; i < 200; i++) p.step(1 / 60 + (i % 2 ? 0.0006 : -0.0006));
    for (let i = 0; i < 50; i++) p.step(1 / 60);
    expect(p.step(1 / 60)).toBeCloseTo(1 / 60, 6);
  });

  it('clamps long stalls and ignores zero deltas', () => {
    const p = new FramePacer();
    expect(p.step(8)).toBe(0.1);
    expect(p.step(0)).toBe(0);
  });
});
