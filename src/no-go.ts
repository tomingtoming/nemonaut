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
  const more = tail ? '早く上げたいなら、水平尾翼を大きく' : '早く上げたいなら、うしろに水平尾翼を';
  if (off === 'none')
    return scrapes
      ? {
          id: 'scrapes',
          text: '尾が地面につかえて、機首が上がりません',
          help: '上げたいなら、主脚を長くするか、うしろへ'
        }
      : {id: 'nolift', text: '機首を持ち上げる力より、機首の重さが勝っています', help: more};
  if (off.limit === 'nose')
    return speed < off.speed || speed > off.speed + 15
      ? {
          id: 'late',
          text: '機首が上がるのは、約 ' + Math.round(off.speed) + ' m/s からです',
          help: more
        }
      : null;
  return speed < off.speed
    ? {
        id: 'slow',
        text: '浮くのは、約 ' + Math.round(off.speed) + ' m/s からです',
        help: '早く浮かせたいなら、主翼を大きく'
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
  if (!i.driven) return {id: '', text: '車輪の駆動が切れています', help: '走らせるなら、「機器」で入れる'};
  if (!i.power) return {id: '', text: '電気が残っていません', help: '走らせるなら、電池か太陽電池を足す'};
  return i.touching < i.wheels
    ? {id: 'wheels', text: '地面に届いていない車輪があります', help: '走らせるなら、車輪の高さをそろえる'}
    : {
        id: '',
        text: '重さに負けているか、何かにつかえています',
        help: '走らせるなら、車輪を足すか、軽くする'
      };
}
