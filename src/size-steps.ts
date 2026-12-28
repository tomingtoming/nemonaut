// How a size answers to the hand: a pull catches at what it was and at twice that, and says how many times as large it has
// become; a slider goes finely near where it was taken and faster farther off; the keys go by single steps. Pure.

/** The sizes, as shares of the one it had, that a pull is drawn to. */
const CATCHES = [1, 2] as const;
/** A pulled size, drawn to a catch that lies within `reach` of it (in the size's own unit). */
export function caughtSize(value: number, was: number, reach: number): number {
  const near = CATCHES.map(k => k * was)
    .filter(v => Math.abs(v - value) < reach)
    .sort((a, b) => Math.abs(a - value) - Math.abs(b - value))[0];
  return near ?? value;
}
/** 「 ×1.25」, 「 もとの大きさ」: what stands beside a size that is being pulled. */
export function timesWords(value: number, was: number): string {
  if (!(was > 0)) return '';
  return Math.abs(value - was) < 1e-6 ? ' もとの大きさ' : ' ×' + (value / was).toFixed(2);
}
/** Of the way of the hand along a slider (shares of its length) what the slider goes, from where it was taken. */
export function slideBy(by: number, fine: boolean): number {
  const far = Math.abs(by);
  return by * (fine ? 0.08 : Math.min(1, 0.12 + 3.6 * far * far));
}
/** The value after a key: arrows one step, with Shift or the page keys ten; null: not one of these keys. */
export function keyStep(code: string, shift: boolean, value: number, step: number): number | null {
  const sign = /^(ArrowRight|ArrowUp|PageUp)$/.test(code)
    ? 1
    : /^(ArrowLeft|ArrowDown|PageDown)$/.test(code)
      ? -1
      : 0;
  if (!sign) return null;
  const to = value + sign * step * (shift || code.startsWith('Page') ? 10 : 1);
  return Math.round(to / step) * step;
}
