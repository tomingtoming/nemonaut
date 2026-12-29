// The coach of a maneuver flown by hand, as the climb has one (climb-coach.ts): point along it, wait, full
// thrust, cut. The clock and the Δv are those beside the navball (node-timing.ts). Pure.
import type {GuideInput, GuidePrompt} from './flight-guide.js';
import {CUT} from './climb-coach.js';
import {formatDuration} from './orbit-plan.js';
import {handRest} from './node-timing.js';
/** The plan is coached from this many seconds before its ignition: time to turn a heavy craft. */
export const COACH_FROM = 180;
/** Degrees off the burn's direction that still count as pointing along it: before the ignition, while burning. */
const ALIGNED = 3,
  ASTRAY = 10;
/** Seconds of burn left at which the cut is announced. */
const SOON = 5;
const FINGER = 10;
/** Seconds before the ignition at which it is "now": a finger's delay, as the clock beside the navball ends. */
const NOW = 0.5;
/** How long (s) the end of the burn is said. */
const SAID_FOR = 60;
export type BurnInput = Pick<
  GuideInput,
  | 'pending'
  | 'thrusting'
  | 'engineReady'
  | 'nextStage'
  | 'ignitionIn'
  | 'nodeOff'
  | 'nodeLeft'
  | 'nodeTotal'
  | 'nodePower'
  | 'nodeDone'
  | 'nodeOver'
  | 'warping'
  | 'nodeTime'
  | 'nodeKey'
  | 'touch'
>;
const speed = (dv: number) => (dv < 10 ? dv.toFixed(1) : Math.round(dv)) + ' m/s';
/** The seconds to the ignition and to the end of the burn as the row beside the navball counts them: two clocks side by side agree. */
const clock = (seconds: number): string =>
  seconds < 60 ? Math.round(Math.max(0, seconds)) + '秒' : formatDuration(seconds);
const done = (i: BurnInput, left: number): GuidePrompt => ({
  key: i.touch ? '軌道マップ' : 'M',
  text: '噴射おわり！ 残り ' + speed(left) + ' なら上出来。軌道マップで行き先を確かめよう'
});
/** The next step of a planned burn; null without one, or while it is a long way off. */
export function burnCoach(i: BurnInput): GuidePrompt | null {
  // The plan is burnt and the engine still runs: every second more spoils it.
  if (i.nodeOver !== undefined && i.thrusting)
    return {
      key: i.touch ? '推力0' : 'X',
      text: '計画の分をこえました。推力を切る · こえた分 ' + speed(i.nodeOver),
      level: 'warn'
    };
  if (i.nodeDone && !i.thrusting && i.nodeDone.ago < SAID_FOR) return done(i, i.nodeDone.left);
  if (!i.pending) return null;
  const full = i.touch ? '全推力' : 'Z',
    cut = i.touch ? '推力0' : 'X',
    off = i.nodeOff ?? 0,
    apart = ' · ずれ ' + Math.round(off) + '°';
  if (!i.thrusting && !i.engineReady && i.nextStage.includes('engine') && (i.ignitionIn ?? 0) <= COACH_FROM)
    return {key: i.touch ? '次段' : 'Space', text: 'マニューバの前に、次の段のエンジンに点火'};
  if (i.ignitionIn === undefined) return null;
  if (i.thrusting) {
    // Long before its time this thrust is something else.
    if (i.ignitionIn > COACH_FROM) return null;
    const time = i.nodeTime ?? Infinity,
      left = i.nodeLeft === undefined ? '' : '残り ' + speed(i.nodeLeft);
    if (time <= CUT) return {key: cut, text: 'いま切る！ ' + left};
    if (off > ASTRAY && time > SOON)
      return {
        key: i.nodeKey ?? '',
        text: '噴射の向きからそれています。ナビボールの青い印へ' + apart,
        level: 'warn'
      };
    return time <= SOON
      ? {key: '', text: 'もうすぐ ' + cut + ' で切る · ' + left + ' · あと ' + clock(time)}
      : {
          key: '',
          text:
            'マニューバ噴射中。向きはこのまま · ' +
            left +
            (Number.isFinite(time) ? ' · あと ' + clock(time) : '')
        };
  }
  if (i.ignitionIn > COACH_FROM) return null;
  // Burnt but for a rest: its direction swings about as it shrinks, and nobody should chase it.
  if ((i.nodeLeft ?? Infinity) < handRest(i.nodeTotal ?? 0) && i.nodeLeft !== i.nodeTotal)
    return i.ignitionIn > -SAID_FOR ? done(i, i.nodeLeft ?? 0) : null;
  if (i.warping)
    return i.ignitionIn > NOW
      ? {key: '', text: '点火の手前まで時間を進めています · 点火まで ' + clock(i.ignitionIn)}
      : null;
  const wait = i.ignitionIn > NOW ? ' · 点火まで ' + clock(i.ignitionIn) : '';
  if (off > ALIGNED)
    return {
      key: i.nodeKey ?? '',
      text:
        (wait ? '機首をマニューバの向き（ナビボールの青い印）へ' : '点火の時刻です。先に機首を青い印へ') +
        ' · 目標 0°' +
        apart +
        wait
    };
  // A plan reckoned with a weak thrust names it: at full thrust its time would be wrong.
  const power = i.nodePower ?? 1,
    weak = power < 1 ? '推力' + Math.round(power * 100) + '%' : '';
  if (weak)
    return {
      key: wait ? '' : i.touch ? '推力' : 'Shift',
      text: wait
        ? '向きよし。' + weak + 'で噴くマニューバです。推力0%のまま待つ' + wait
        : 'マニューバ：いま' + weak + 'まで上げる。「噴射 Δv」が0になったら ' + cut + ' で止める'
    };
  if (!wait)
    return {
      key: full,
      text: 'マニューバ：いま全開。「噴射 Δv」が0になったら ' + cut + ' で止める'
    };
  return i.ignitionIn > FINGER
    ? {key: '', text: '向きよし。推力0%のまま待つ' + wait}
    : {key: '', text: '向きよし。まもなく ' + full + ' で全開' + wait};
}
