// A craft that does not do what the pilot asks of it, though he asks it long enough: why, and what would help. The nose that
// does not come up with the stick held back, the car that stands with the key to drive held down. Pure; flight-flow-ui.ts
// asks, and the hint over the console says it (flight-guide.ts).
import type {LiftOff} from './craft-figures.js';

/** How long (s) the key is held before anything is said: the nose of a heavy craft takes its time. */
export const HELD_FOR = 3;
/** Slower than this (m/s) no wing carries: there the key is only held too early. */
const TOO_SLOW = 45;
export interface NoGo {
  /** What it is about, as the hall names it (foresight.ts); '' where the hall can do nothing for it. */
  id: '' | 'late' | 'slow' | 'nolift' | 'scrapes' | 'wheels';
  /** Why. */
  text: string;
  /** What would help. */
  help: string;
}
export interface Pull {
  /** Seconds the stick has been held back on the wheels, with a nose that stayed down. */
  held: number;
  /** Speed over the ground (m/s). */
  speed: number;
  /** The hall's reckoning of the take-off, at the weight of now. */
  off: LiftOff | 'none' | null;
  /** The tail meets the ground before the nose is high enough. */
  scrapes: boolean;
  /** A surface behind that lifts the nose. */
  tail: boolean;
}
export function whyNoseDown({held, speed, off, scrapes, tail}: Pull): NoGo | null {
  if (held < HELD_FOR || speed < TOO_SLOW || off === null) return null;
  const more = tail ? '水平尾翼を大きくすると、軽く上がります' : 'うしろに水平尾翼を付けると、上がります';
  if (off === 'none')
    return scrapes
      ? {
          id: 'scrapes',
          text: '機首が上がりません：尾が地面につかえます',
          help: '主脚を長くするか、うしろへ動かします'
        }
      : {id: 'nolift', text: '機首が上がりません：持ち上げる力が足りません', help: more};
  if (off.limit === 'nose')
    return speed < off.speed || speed > off.speed + 15
      ? {
          id: 'late',
          text:
            '機首が上がりません：持ち上げる力が足りず、約 ' + Math.round(off.speed) + ' m/s まで上がりません',
          help: more
        }
      : null;
  return speed < off.speed
    ? {
        id: 'slow',
        text: 'まだ浮きません：約 ' + Math.round(off.speed) + ' m/s 必要です',
        help: '主翼を大きくすると、早く浮きます'
      }
    : null;
}
export interface Drive {
  /** Seconds the key to drive has been held on a craft that stood. */
  held: number;
  brake: boolean;
  /** Wheels that drive and are switched on. */
  driven: number;
  /** Wheels on the ground, of all it has. */
  touching: number;
  wheels: number;
  /** There is electricity. */
  power: boolean;
}
export function whyStanding(i: Drive): NoGo | null {
  if (i.held < HELD_FOR || i.brake) return null;
  if (!i.driven) return {id: '', text: '走りません：車輪の駆動が切れています', help: '「機器」で入れます'};
  if (!i.power) return {id: '', text: '走りません：電気が残っていません', help: '電池か太陽電池を足します'};
  return i.touching < i.wheels
    ? {id: 'wheels', text: '走りません：地面に届いていない車輪があります', help: '車輪の高さをそろえます'}
    : {id: '', text: '走りません：重すぎるか、何かにつかえています', help: '車輪を足すか、軽くします'};
}
