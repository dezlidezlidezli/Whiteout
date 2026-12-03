// Frame pacing for the fixed-step loop: learns the display's refresh interval (60 Hz, 120 Hz
// ProMotion, 30 Hz in Low Power Mode) and snaps noisy rAF deltas to whole multiples of it so motion
// advances evenly every frame, while a small drift correction keeps the long-run game clock equal
// to real time.
//
// Why not a plain moving average of dt: dropped frames (dt = 2x the period) pull an average upwards;
// every normal frame then snaps to the inflated value and the whole game runs fast (6 % at 10 %
// dropped frames, 13 % at 25 %), with a periodic double sim step (judder). The period is estimated
// from the low part of the dt distribution instead, which dropped frames never reach.
// No allocation per frame.

const WINDOW = 48;
/** Recompute the period every this many accepted samples. */
const EVERY = 12;

export class FramePacer {
  /** Estimated display refresh interval, seconds. */
  refresh = 1 / 60;
  private ring = new Float64Array(WINDOW);
  private sorted = new Float64Array(WINDOW);
  private n = 0;
  private i = 0;
  private since = 0;
  /** Real time not yet given to the game (raw minus snapped), seconds; paid back gradually. */
  private debt = 0;

  /** Forget timing history after a pause (the next frame's delta is meaningless). */
  reset(): void {
    this.debt = 0;
  }

  /**
   * Takes the raw delta between two rAF timestamps (seconds) and returns the delta the game should
   * advance by. Long stalls (> 0.1 s) are clamped; the time beyond that is dropped, never replayed.
   */
  step(raw: number): number {
    if (!(raw > 0)) return 0;
    if (raw > 0.004 && raw < 0.05) this.learn(raw);
    if (raw > 0.1) {
      this.debt = 0;
      return 0.1;
    }
    const r = this.refresh;
    let dt = raw;
    const mult = Math.max(1, Math.round(raw / r));
    if (Math.abs(raw - mult * r) < r * 0.25) dt = mult * r;
    // Drift correction: snapping must not change the long-run rate (the estimate can be a little
    // off, and real displays are not exactly 60.000 Hz). Pay back a tenth of the debt per frame.
    this.debt += raw - dt;
    const lim = r * 2;
    if (this.debt > lim) this.debt = lim;
    else if (this.debt < -lim) this.debt = -lim;
    const pay = this.debt * 0.1;
    this.debt -= pay;
    return Math.max(0, dt + pay);
  }

  private learn(dt: number): void {
    this.ring[this.i] = dt;
    this.i = (this.i + 1) % WINDOW;
    if (this.n < WINDOW) this.n++;
    if (++this.since < EVERY || this.n < 16) return;
    this.since = 0;
    const n = this.n;
    const s = this.sorted;
    for (let k = 0; k < n; k++) s[k] = this.ring[k];
    const view = n === WINDOW ? s : s.subarray(0, n);
    view.sort();
    // The base period is the low part of the distribution (dropped frames are 2x, 3x...). Average the
    // samples near the 30th percentile so timestamp jitter does not bias the estimate.
    const p = view[Math.floor(n * 0.3)];
    let sum = 0;
    let cnt = 0;
    for (let k = 0; k < n; k++) {
      const v = view[k];
      if (v > p * 0.8 && v < p * 1.25) {
        sum += v;
        cnt++;
      }
    }
    if (cnt >= 6) this.refresh = sum / cnt;
  }
}
