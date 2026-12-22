// How fast time really passes under time warp: a device that cannot step the physics fast enough falls
// behind the selected level. Measured over a second or two of the wall clock, for the line under the warp.
// Pure: no DOM.
/** Wall-clock milliseconds one measurement takes. */
const SPAN = 1500;
/** Below this share of the selected level it is said, above the second no longer. */
const SLOW = 0.7,
  ENOUGH = 0.85;
export class RealWarp {
  private craft: object | null = null;
  private level = 1;
  private from = 0;
  private start = 0;
  private rate: number | null = null;
  private asked = 0;
  private slow = false;
  /** The flight paused: measured anew afterwards. */
  reset(): void {
    this.craft = null;
    this.slow = false;
  }
  /** The words for the line, '' while the level is reached, at 1x and until it is measured. `now`: wall clock (ms). */
  note(now: number, craft: {universalTime: number}, level: number): string {
    const time = craft.universalTime,
      // A scene that loaded is not a slow device.
      gap = now - this.asked > 5000;
    this.asked = now;
    if (gap || craft !== this.craft || level !== this.level || time < this.start) {
      Object.assign(this, {craft, level, from: now, start: time, rate: null, slow: false});
      return '';
    }
    if (level <= 1) return '';
    if (now - this.from >= SPAN) {
      this.rate = (time - this.start) / ((now - this.from) / 1000);
      this.from = now;
      this.start = time;
      this.slow = this.rate < level * (this.slow ? ENOUGH : SLOW);
    }
    if (!this.slow || this.rate === null) return '';
    const rate = Math.max(1, this.rate);
    return (
      ' · 実際は約' +
      (rate < 10 ? rate.toFixed(0) : String(Math.round(rate / 5) * 5)) +
      '倍（端末の処理待ち）'
    );
  }
}
