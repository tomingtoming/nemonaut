// The keys that push the craft with the RCS, as in KSP: H ahead, N back, J left, L right, K up, I down. H and N have
// another duty in the air, the parachutes and the spoilers, and keep it there: they push only while the RCS is on and
// the craft is outside the air. What names a key asks here which one works now. No DOM.
import {hasAir} from './bodies.js';
import {bodyAltitude, referenceBody} from './celestial.js';
import {spec} from './catalog.js';
import type {Shaped} from './shape.js';
import {
  armChutes,
  axisLabel,
  forwardKeys,
  leftKeys,
  spoilerControl,
  toggleRcs,
  translationKeyLabel,
  upKeys
} from './flight-keyboard.js';

export interface RcsState {
  /** The craft has thrusters and they are switched on. */
  on: boolean;
  /** Outside the air of the body it is at, or at one without air. */
  clear: boolean;
}
type RcsVessel = {
  rcsEnabled: boolean;
  parts: readonly Shaped[];
  pos: import('three').Vector3;
  universalTime: number;
};
export function rcsState(f: RcsVessel): RcsState {
  const body = referenceBody(f.pos, f.universalTime);
  return {
    on: f.rcsEnabled && f.parts.some(p => spec(p)[toggleRcs.capability]),
    clear: !hasAir(body) || bodyAltitude(f.pos, f.universalTime, body) > body.atmosphereTop
  };
}
/** Whether H and N push the craft now, in place of the parachutes and the spoilers. */
export const pushesAhead = ({on, clear}: RcsState): boolean => on && clear;
/** H or N. */
export const isForwardKey = (code: string): boolean => forwardKeys.some(key => key === code);
/** The key of the parachutes or the spoilers does its own work now. */
export const keyFree = (code: string, s: RcsState): boolean => !pushesAhead(s) || !isForwardKey(code);
/** What pushes the craft now: "H/N · J/L · K/I", without H/N in the air, behind R while the RCS is off. */
export function pushKeys({on, clear}: RcsState): string {
  const keys = clear ? translationKeyLabel : [leftKeys, upKeys].map(pair => axisLabel(pair, '/')).join(' · ');
  return on ? keys : toggleRcs.code.slice(3) + ' → ' + keys;
}
/** The line under the target: which key pushes which way now. `port`: along the axes of the chosen port. */
export function pushHelp({on, clear}: RcsState, port: boolean): string {
  const sides = 'J/L 左右 · K/I 上下';
  return (
    (on ? 'RCS並進: ' : 'RCS並進（RでRCSを入れてから）: ') +
    (!clear
      ? sides + '。前後の H/N は大気の外で'
      : port
        ? 'H/N 接近・離脱 · ' + sides + '（目標ポート基準）'
        : 'H/N 前後 · ' + sides + '（機体軸）')
  );
}
/** The letter to show at the parachutes' button and the spoilers', '' while it pushes the craft. */
export const chuteLetter = (s: RcsState): string =>
  keyFree(armChutes.code, s) ? armChutes.code.slice(3) : '';
export const spoilerLetter = (s: RcsState): string =>
  keyFree(spoilerControl.code, s) ? spoilerControl.code.slice(3) : '';
