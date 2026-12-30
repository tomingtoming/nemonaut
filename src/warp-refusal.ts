// Why time acceleration of 10× and more (coasting on rails) is refused right now: the one reason that
// applies, most decisive first, instead of a list of everything that might be wrong. Pure.
import {WARP_LEAD} from './maneuver-warp.js';
import {formatDuration} from './orbit-plan.js';
/** Seconds before the ignition from which the automatic burn wants 1×: with the attitude still being set, and with the craft pointed and steady. */
export const BURN_STILL = 60,
  BURN_READY = 10;
/** What an engaged automatic burn is about: the seconds to its ignition, or what it does instead of counting. */
export type BurnWait = number | 'aligning' | 'burning';
/**
 * Why the automatic burn refuses `level` now: 4× from WARP_LEAD seconds before the ignition, 1× from
 * BURN_STILL (`ready`, pointed and steady: from BURN_READY) and while it burns. '' when it does not refuse;
 * null: no automatic burn. Up to 4× every physics step is flown with the burn's own steering in it, so a
 * steady craft loses nothing by it.
 */
export function burnWarpRefusal(wait: BurnWait | null, level: number, ready = false): string {
  if (wait === null || level <= 1) return '';
  if (wait === 'burning') return '自動噴射の噴射中は1倍だけ';
  if (wait === 'aligning') return '噴射の向きへ回頭中は1倍だけ';
  const still = wait <= (ready ? BURN_READY : BURN_STILL);
  if (!still && (level <= 4 || wait > WARP_LEAD)) return '';
  return (
    (still ? (ready ? '点火の直前です' : '向きが定まるまで1倍だけ') : '4倍まで') +
    ' · 点火まで ' +
    formatDuration(Math.max(0, wait))
  );
}
/** The automatic ascent: 'powered' while it burns or steers for a burn, 'coast' on its way to the apoapsis. */
export type AscentWait = 'powered' | 'coast';
/**
 * Why the automatic ascent refuses `level`. In its coast above the air it may be stepped at up to 50× (it
 * flies every step and leaves the coast by itself); on rails it could not steer. Below the air the altitude
 * is the reason (warpRefusal).
 */
export function ascentWarpRefusal(wait: AscentWait | null, level: number): string {
  if (wait === null || level <= 4) return '';
  if (wait === 'powered') return '自動投入の噴射中は4倍まで';
  return level > 50 ? '自動投入中は50倍まで' : '';
}
/**
 * The fastest warp under an open parachute. Every step is the same 1/120 s as at 1×, so the descent is the same
 * to the last digit; what sets the limit is only how many steps a frame has time for.
 */
export const CHUTE_WARP = 10;
const KEYS = '操縦キーを押しています';
export interface WarpInput {
  docking: boolean;
  /** Why the automatic burn refuses fast time (burnWarpRefusal), '' when it does not. */
  burn: string;
  /** Why the automatic ascent does (ascentWarpRefusal). */
  ascent: string;
  autopilot: boolean;
  altitude: number;
  /** The lowest altitude at which coasting is allowed here (the top of the atmosphere, at least 1 km). */
  floor: number;
  /** Hanging under an open parachute, where stepping faster is as good as stepping slowly: the level asked for. */
  chute?: number | null;
  /** On a pass through thin air that is flown by itself: every step is flown, however many there are in a picture. */
  thin?: boolean;
  /** On the ground: what the craft has to do there first (standingRefusal), named instead of its altitude. */
  ground?: string;
  throttle: number;
  keys: boolean;
  crashed: boolean;
  touch: boolean;
}
/** The reason, or '' when fast time is allowed. */
export function warpRefusal(i: WarpInput): string {
  if (i.crashed) return '機体がこわれています';
  if (i.docking) return '自動ドッキング中です';
  if (i.ascent) return i.ascent;
  if (i.autopilot) return '自動操縦中です';
  if (i.burn) return i.burn;
  // Before the throttle: a capsule without an engine left does not mind where it stands.
  if (i.chute != null)
    return i.keys ? KEYS : i.chute > CHUTE_WARP ? 'パラシュートで降下中は ' + CHUTE_WARP + '× までです' : '';
  if (i.throttle !== 0)
    return (
      'スロットルが ' +
      Math.round(i.throttle * 100) +
      '% です（' +
      (i.touch ? '「推力0」' : 'X') +
      ' で 0% に。燃料が空でも同じです）'
    );
  if (i.keys) return KEYS;
  if (!i.thin && !(i.altitude > i.floor))
    return (
      i.ground ||
      '高度 ' +
        Math.round(i.floor / 1000) +
        ' km より下では 4× までです（いま ' +
        (i.altitude / 1000).toFixed(1) +
        ' km）'
    );
  return '';
}
/**
 * Whether the craft stands on the ground and time may be sped up there, as in KSP. A touchdown under time warp
 * ends the warp once, like every arrival; from 1× a craft at rest may be warped again.
 */
export class StandingWarp {
  private craft: object | null = null;
  private stands = false;
  /** Once a frame, before the warp is judged: the level selected now, and the craft as it is. */
  update(craft: object, level: number, landed: boolean, parked: boolean): boolean {
    // A craft first seen at rest (switched to, loaded) has not just touched down.
    if (craft !== this.craft || (level <= 1 && parked)) this.stands = parked;
    else if (!landed && !parked) this.stands = false;
    this.craft = craft;
    return this.stands;
  }
}
/** What a craft on the ground has to do before time may be sped up; '' off the ground. */
export function standingRefusal(
  grounded: boolean,
  speed: number,
  wheels: boolean,
  touch: boolean,
  /** It has hit, as it was shot to. */
  hit = false
): string {
  if (!grounded) return '';
  return speed < 0.05
    ? hit
      ? '当たりました'
      : '地面で止まりました。早送りは、ここからまた使えます'
    : '地上では止まってから上げられます（いま ' +
        speed.toFixed(1) +
        ' m/s' +
        (wheels ? ' · ' + (touch ? '「BRAKE」' : 'B') + 'でブレーキ' : '') +
        '）';
}
