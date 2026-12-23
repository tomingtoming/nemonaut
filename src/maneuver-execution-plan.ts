import {transferThrottle} from './rendezvous-burn.js';
import {terminalBurnThrottle} from './maneuver-thrust-profile.js';
import type {ManeuverNodeRecord} from './maneuver-node.js';
/** The node fields that fix a burn's start and power; a full ManeuverNodeRecord satisfies it. */
export type ManeuverPlanNode = Pick<
  ManeuverNodeRecord,
  | 'universalTime'
  | 'complete'
  | 'capture'
  | 'returnPlan'
  | 'departure'
  | 'rendezvous'
  | 'plannedThrottle'
  | 'onAlignment'
>;
export interface ManeuverSettings {
  throttle?: number;
  timing?: string;
  /**
   * What a start that is already past does: 'refuse' (the default) throws; 'now' burns as soon as the
   * attitude settles, as for a node fixed for "now" (the automatic burn does this for an overdue or
   * partly burnt node, as MechJeb's "Execute next node" does). `fullDuration` is that of the Δv left,
   * so a burn stopped half way is overdue by itself.
   */
  overdue?: 'refuse' | 'now';
  /** A stage that runs dry is dropped and the next one lit where that is safe (safe-staging.ts). */
  autostage?: boolean;
}
export interface ManeuverExecutionPlan {
  startTime: number;
  duration: number;
  throttle: number;
  timing: string;
  onAlignment?: boolean;
  /** The start had passed when the plan was made: it burns late. */
  late?: boolean;
  /** Of a late plan: its missed start was centred on the node's time. */
  centered?: boolean;
}
// A node fixed for "now" (onAlignment) starts as soon as the attitude settles; its startTime is
// only the alignment deadline, ALIGNMENT_WINDOW seconds ahead.
export const ALIGNMENT_WINDOW = 120;
// Ordinary nodes name an impulse epoch. Finite-return and lunar nodes already
// name a burn start; never apply the half-duration correction to those twice.
export function maneuverExecutionPlan(
  node: ManeuverPlanNode | null | undefined,
  now: number,
  fullDuration: number,
  {throttle, timing = 'center', overdue = 'refuse'}: ManeuverSettings = {}
): ManeuverExecutionPlan {
  if (!node || node.complete) throw Error('マップでマニューバを作成してください');
  if (
    !Number.isFinite(now) ||
    !Number.isFinite(node.universalTime) ||
    !Number.isFinite(fullDuration) ||
    fullDuration <= 0
  )
    throw Error('噴射時刻または所要時間が不正です');
  const fixed = !!(
    node.capture ||
    node.returnPlan ||
    node.departure ||
    node.rendezvous ||
    node.plannedThrottle !== undefined
  );
  const planned = node.rendezvous ? (node.rendezvous.burnThrottle ?? 1) : (node.plannedThrottle ?? 1),
    power = throttle ?? (fixed ? planned : 0.1);
  if (!Number.isFinite(power) || power <= 0 || power > 1 || !['start', 'center'].includes(timing))
    throw Error('噴射設定が不正です');
  if (fixed && power !== planned) throw Error('固定済みの指定推力を変更できません');
  const duration = fullDuration / power;
  if (node.onAlignment)
    return {
      startTime: Math.max(node.universalTime, now) + ALIGNMENT_WINDOW,
      duration,
      throttle: power,
      timing: 'start',
      onAlignment: true
    };
  const startTime = node.universalTime - (!fixed && timing === 'center' ? duration / 2 : 0);
  if (duration > 1200) throw Error('20分を超える噴射は未対応です');
  if (overdue === 'now' && startTime <= now)
    return {
      startTime: now + ALIGNMENT_WINDOW,
      duration,
      throttle: power,
      timing: 'start',
      onAlignment: true,
      late: true,
      ...(!fixed && timing === 'center' ? {centered: true} : {})
    };
  if (startTime <= now) throw Error('噴射開始が過去になります。マニューバを先へ移してください');
  return {startTime, duration, throttle: power, timing: fixed ? 'start' : timing};
}

// Lunar return/departure predictions include this terminal throttle sequence.
// Capture and explicit finite-return nodes use their constant planned power.
export function maneuverExecutionThrottle(
  node: Pick<ManeuverNodeRecord, 'rendezvous' | 'returnPlan' | 'departure'>,
  plan: Pick<ManeuverExecutionPlan, 'throttle'>,
  remaining: number
): number {
  return node.rendezvous
    ? (node.rendezvous.burnThrottle ?? transferThrottle(remaining))
    : node.returnPlan || node.departure
      ? terminalBurnThrottle(remaining)
      : plan.throttle;
}
