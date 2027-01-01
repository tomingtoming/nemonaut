// Adaptive render-cost governor. Pure (no three.js, no DOM): fed one timestamp per rendered frame, it
// walks an index along a "ladder" of ever cheaper settings (0 = full quality) so that the rolling mean
// frame time stays within the budget. The render pipeline maps the index to a resolution scale and a
// bloom level count. On the direct path only the 3D canvas changes size, never its CSS box.
//  - Frames are averaged over a window; a window is judged only when it is complete.
//  - A gap longer than `gapMs` (hidden tab, a load hitch) and settle() (scene change, resize) discard the
//    window and start a hold during which nothing is measured.
//  - Over budget for `overWindows` windows in a row → a descent starts: one step down per window until the
//    frame is within budget. Frame intervals are quantised by vsync (33.3 ms stays 33.3 ms until the work
//    fits in 16.7 ms), so one step that changes nothing proves nothing: only when `probeDepth` steps in a
//    row bought less than `minGain` is the frame taken to be limited by something other than pixels (CPU
//    bound, or the display capped at 30 Hz). Those steps are then undone and stepping down is frozen for
//    a while, longer each time.
//  - Frame intervals are quantised by vsync, so headroom cannot be measured; stepping up is a probe. After
//    `upAfterMs` of windows under `comfortMs` one step up is tried; if the next windows go over budget it is
//    taken back and the wait before the next probe doubles (at least `probeRetryMs`), so a frame sitting
//    just under a vsync boundary does not flicker between two rates.
export type GovernorOptions = {
  /** Mean frame time, ms, above which a window counts as over budget. */
  budgetMs: number;
  /** Mean frame time, ms, below which a window counts toward stepping up. */
  comfortMs: number;
  /** Length of one averaging window, ms. */
  windowMs: number;
  /** Hold after settle() or a gap, ms. */
  settleMs: number;
  /** Hold after the governor itself changed the level (target reallocation), ms. */
  changeHoldMs: number;
  /** A frame interval above this, ms, is a gap, not a slow frame. */
  gapMs: number;
  /** Consecutive windows over budget before a step down. */
  overWindows: number;
  /** A descent must lower the mean frame time by at least this fraction to count as helping. */
  minGain: number;
  /** Steps down in a row that may bring no gain before the descent is undone. */
  probeDepth: number;
  /** Shortest wait before a step up is tried again after one failed, ms. */
  probeRetryMs: number;
  /** First freeze after a useless step down, ms; doubles up to `maxWaitMs`. */
  freezeMs: number;
  /** First wait under `comfortMs` before a step up, ms; doubles after a failed probe up to `maxWaitMs`. */
  upAfterMs: number;
  maxWaitMs: number;
};
export const GOVERNOR_DEFAULTS: GovernorOptions = {
  budgetMs: 22,
  comfortMs: 17.6,
  windowMs: 1500,
  settleMs: 3000,
  changeHoldMs: 500,
  gapMs: 250,
  overWindows: 2,
  minGain: 0.05,
  probeDepth: 3,
  probeRetryMs: 30000,
  freezeMs: 60000,
  upAfterMs: 10000,
  maxWaitMs: 600000
};
// A steady 30 Hz is enough on a touch screen. Allow a little jitter around 33.3 ms. A device
// managing 40+ fps can try a sharper picture. Short windows let slow devices get there sooner,
// but still ignore loading and require two consecutive slow windows before spending any detail.
export const TOUCH_GOVERNOR: Partial<GovernorOptions> = {
  budgetMs: 34.5,
  comfortMs: 24,
  windowMs: 1000,
  settleMs: 2000,
  gapMs: 1000,
  // At 20 fps the display can hide all gains until shadows shrink or bloom goes away.
  // Try all five touch steps (including the plain skin) before ruling out the GPU.
  probeDepth: 5
};
/** One rung of the pipeline's ladder. */
export type RenderLevel = {
  scale: number;
  bloomLevels: number;
  ao: boolean;
  /** The craft's skin is drawn by its plain shader (skin-economy.ts), where it fills enough of the picture. */
  plainSkin?: true;
};
/**
 * The ladder for a pipeline: resolution scale from 1 down to `minScale` first, then fewer bloom levels,
 * then no bloom. Rung 0 is always full quality. Ambient occlusion is only on rung 0: it goes together with
 * the first resolution step, not on a rung of its own, because its small gain alone would read as "this
 * step bought nothing" and freeze the ladder above the steps that do help. With `skin` the craft gives up the fine
 * work of its skin after the first resolution step, before the picture gets blurred any further.
 */
export function renderLadder(bloomLevels: number, minScale = 0.6, ao = false, skin = false): RenderLevel[] {
  const ladder: RenderLevel[] = [];
  for (const scale of [1, 0.85, 0.72, 0.6])
    if (scale >= minScale) ladder.push({scale, bloomLevels, ao: ao && ladder.length === 0});
  const floor = ladder[ladder.length - 1].scale;
  if (minScale <= 0.5) {
    // On touch, fold the bloom cuts into the last two resolution steps. Even a device
    // bottlenecked by the scene gets to try the last step before the descent is undone.
    ladder[ladder.length - 1].bloomLevels = Math.min(3, bloomLevels);
    ladder.push({scale: 0.5, bloomLevels: 0, ao: false});
  } else {
    if (bloomLevels > 3) ladder.push({scale: floor, bloomLevels: 3, ao: false});
    if (bloomLevels > 0) ladder.push({scale: floor, bloomLevels: 0, ao: false});
  }
  if (skin && ladder.length > 1) {
    ladder.splice(2, 0, {...ladder[1]});
    for (const level of ladder.slice(2)) level.plainSkin = true;
  }
  return ladder;
}
export class RenderGovernor {
  /** Current rung, 0 (full quality) to `steps - 1`. */
  level = 0;
  readonly steps: number;
  readonly options: GovernorOptions;
  private last: number | null = null;
  private holdUntil = 0;
  private windowStart: number | null = null;
  private sum = 0;
  private count = 0;
  private over = 0;
  private comfortSince: number | null = null;
  /** While stepping down: the last rung that was known to help (or the start) and the mean there. */
  private descent: {level: number; mean: number} | null = null;
  /** True while the windows after a step up decide whether it stays. */
  private probing = false;
  private frozenUntil = 0;
  private freezeMs: number;
  private upAfterMs: number;
  constructor(steps: number, options: Partial<GovernorOptions> = {}) {
    this.steps = Math.max(1, Math.floor(steps));
    this.options = {...GOVERNOR_DEFAULTS, ...options};
    this.freezeMs = this.options.freezeMs;
    this.upAfterMs = this.options.upAfterMs;
  }
  /** Begins again at full quality, knowing nothing: a measurement of its own (perf-course.ts). */
  restart(now: number): void {
    this.level = 0;
    this.newScene(now);
  }
  /** Keep the current level, but a CPU-bound workshop says nothing about the next flight. */
  newScene(now: number): void {
    this.descent = null;
    this.probing = false;
    this.frozenUntil = 0;
    this.freezeMs = this.options.freezeMs;
    this.upAfterMs = this.options.upAfterMs;
    this.settle(now);
  }
  /** Discards the running window and holds: call on a scene change or a resize. */
  settle(now: number, holdMs = this.options.settleMs): void {
    this.holdUntil = Math.max(this.holdUntil, now + holdMs);
    this.windowStart = null;
    this.sum = this.count = 0;
    this.over = 0;
    this.comfortSince = null;
  }
  /** One rendered frame at `now` (ms, monotonic). Returns true when `level` changed. */
  frame(now: number): boolean {
    const o = this.options,
      dt = this.last === null ? null : now - this.last;
    this.last = now;
    if (dt === null || !(dt >= 0) || dt > o.gapMs) {
      this.settle(now);
      return false;
    }
    if (now < this.holdUntil) return false;
    if (this.windowStart === null) {
      this.windowStart = now;
      return false;
    }
    this.sum += dt;
    this.count++;
    if (now - this.windowStart < o.windowMs) return false;
    const mean = this.sum / this.count;
    this.windowStart = now;
    this.sum = this.count = 0;
    return this.judge(mean, now);
  }
  private change(by: number, now: number): boolean {
    this.level += by;
    this.over = 0;
    this.comfortSince = null;
    this.holdUntil = now + this.options.changeHoldMs;
    this.windowStart = null;
    return true;
  }
  private judge(mean: number, now: number): boolean {
    const o = this.options;
    const descent = this.descent;
    if (descent) {
      const last = this.level >= this.steps - 1;
      if (mean <= o.budgetMs) {
        this.descent = null;
        this.freezeMs = o.freezeMs;
      } else if (mean <= descent.mean * (1 - o.minGain)) {
        // Helping but not enough yet: go on from here.
        this.freezeMs = o.freezeMs;
        this.descent = last ? null : {level: this.level, mean};
        if (!last) return this.change(1, now);
      } else if (++this.over < o.overWindows) {
        // One window right after a change (reallocation, new programs) is not yet proof of no gain.
        return false;
      } else if (this.level - descent.level < o.probeDepth && !last) return this.change(1, now);
      else {
        // Pixels are not what limits this frame: back to where the descent last helped.
        this.descent = null;
        this.frozenUntil = now + this.freezeMs;
        this.freezeMs = Math.min(this.freezeMs * 2, o.maxWaitMs);
        return this.change(descent.level - this.level, now);
      }
    }
    if (this.probing) {
      this.probing = false;
      if (mean > o.budgetMs) {
        this.upAfterMs = Math.min(Math.max(this.upAfterMs * 2, o.probeRetryMs), o.maxWaitMs);
        return this.change(1, now);
      }
    }
    if (mean > o.budgetMs) {
      this.comfortSince = null;
      if (++this.over < o.overWindows || this.level >= this.steps - 1 || now < this.frozenUntil) return false;
      this.descent = {level: this.level, mean};
      return this.change(1, now);
    }
    this.over = 0;
    if (mean >= o.comfortMs || this.level === 0) {
      this.comfortSince = null;
      return false;
    }
    this.comfortSince ??= now;
    if (now - this.comfortSince < this.upAfterMs) return false;
    this.probing = true;
    return this.change(-1, now);
  }
}
