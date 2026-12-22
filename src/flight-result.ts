// How a flight ended, in plain words, for the result card (flight-flow-ui.ts): what broke and why, or
// that the craft is down safe, with the height and time of the flight. Pure: no DOM, no state.
import {PARTS, type PartType} from './catalog.js';
import type {FailureCause} from './failure-events.js';
import {SPACE_ALTITUDE} from './flight-guide.js';
export interface OutcomeInput {
  crashed: boolean;
  /** The failure that began the break-up, if one was recorded. */
  failure: {type: PartType; cause: FailureCause; speed: number} | null;
  /** At rest and intact on land or on water; null while moving. */
  settled: 'land' | 'water' | null;
  /** The craft left the ground in this flight. */
  flew: boolean;
  /** Highest point (m above sea level) and flight time (s). */
  maxAltitude: number;
  time: number;
  /** A parachute is aboard / was armed or open at some point. */
  chute: boolean;
  chuteUsed: boolean;
}
export interface Outcome {
  kind: 'crashed' | 'landed' | 'splashed';
  title: string;
  lines: string[];
}
function height(m: number): string {
  return m >= 10000 ? Math.round(m / 1000) + ' km' : Math.round(m) + ' m';
}
function duration(s: number): string {
  const minutes = Math.floor(s / 60);
  return minutes ? minutes + '分' + Math.round(s - minutes * 60) + '秒' : Math.round(s) + '秒';
}
/** The result of the flight; null while it is still going (or never left the ground and nothing broke). */
export function flightOutcome(i: OutcomeInput): Outcome | null {
  const record = '最高高度 ' + height(i.maxAltitude) + ' · 飛行時間 ' + duration(i.time);
  // Down and at rest, but after losing parts to a failure: that is a break-up, not a landing.
  if (i.crashed || (i.settled && i.failure)) {
    const name = i.failure ? PARTS[i.failure.type].name : '機体',
      speed = i.failure ? Math.round(i.failure.speed) : 0;
    const what =
      i.failure?.cause === 'thermal'
        ? name + ' が熱にたえられず、こわれました。'
        : i.failure?.cause === 'structural'
          ? name + ' に力がかかりすぎて、折れました。'
          : i.failure?.cause === 'scrape'
            ? name + ' が地面とこすれて、こわれました。'
            : i.failure
              ? name + ' が 秒速 ' + speed + ' m でぶつかって、こわれました。'
              : '機体がこわれて、操縦できなくなりました。';
    const advice =
      i.failure?.cause === 'thermal'
        ? '空気に速くつっこむと熱くなります。熱シールドを下に向けてもどりましょう。'
        : !i.flew
          ? '発射台でこわれたときは、段（点火と切り離しの順番）を組立棟で見直しましょう。'
          : i.maxAltitude < 500
            ? '打ち上げてすぐは、まっすぐ上へ。かたむけるのは高く上がってからにしましょう。'
            : !i.chute
              ? 'パラシュートを付けると、ゆっくり降りられます。'
              : !i.chuteUsed
                ? '降りるときは、落ちはじめたらパラシュートを用意しましょう。'
                : '組立棟で設計を見直して、もう一度ためしましょう。';
    return {
      kind: 'crashed',
      title: 'こわれてしまいました',
      lines: [what, ...(i.flew ? [record] : []), advice]
    };
  }
  if (!i.settled || !i.flew) return null;
  return {
    kind: i.settled === 'water' ? 'splashed' : 'landed',
    title: i.settled === 'water' ? '着水成功！' : '着陸成功！',
    lines: [
      ...(i.maxAltitude >= SPACE_ALTITUDE
        ? ['宇宙（高度70 kmより上）まで行って、ぶじに帰ってきました！']
        : []),
      record
    ]
  };
}
