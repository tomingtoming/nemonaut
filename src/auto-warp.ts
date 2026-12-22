// Automatic time warp while an autopilot is only waiting (MechJeb's "Auto-warp"): which warp the game
// selects for the player, and when it leaves the selection alone. Pure: the frame loop gathers what the
// autopilots are doing and what warp is allowed at this moment, and applies the answer in one place.
//
// The rules:
//  - Only a waiting phase of an autopilot is warped (a coast to a burn, a descent to the ground). In every
//    other phase the selection is not raised, and a warp this module raised is returned to 1×.
//  - It only ever selects what the player could select by hand at that moment: 2×/4× when physical warp
//    is not stopped, 10× and 50× when fast time is not refused, 1000× and 10000× when the fleet can coast.
//  - A level is used while the wait left is at least LEVEL_SECONDS of real time at that level, so the warp
//    steps down as the event approaches and one frame can never run past it.
//  - A change of the warp by hand during a waiting phase holds for the rest of that phase.
import {formatDuration} from './orbit-plan.js';
/** The entries of the warp list (#warp). */
export const WARP_LEVELS: readonly number[] = [1, 2, 4, 10, 50, 1000, 10000];
/** A level is selected while the wait left lasts at least this long (real seconds) at that level. */
export const LEVEL_SECONDS = 0.5;
/** With the burn attitude held, physical warp (2×/4×) runs until this long before the burn starts (s). */
export const PHYSICAL_LEAD = 15;
/** What an autopilot is waiting for. */
export interface AutoWarpPhase {
  /** Names the waiting phase: a change of the warp by hand holds until this changes. */
  key: string;
  /** What the wait ends with, as the status line names it ("噴射まで", followed by the time left). */
  event: string;
  /** Seconds until that event (Infinity when it has no known time). */
  eventIn: number;
  /** Seconds that may pass at 10× and more, where the vessel is not steered (on rails above 50×). */
  coast: number;
  /** Seconds that may pass at 2×/4×, where the autopilot keeps flying every step. */
  physical: number;
  /** Why nothing may pass yet (the attitude is still being set), '' otherwise. */
  hold: string;
}
/** The automatic burn as this module reads it (ManeuverSession satisfies it). */
export interface AutoWarpBurn {
  owner?: {universalTime: number} | null;
  state?: string;
  lit?: boolean;
  plan?: {onAlignment?: boolean; startTime?: number} | null;
}
/**
 * The wait of an automatic burn before its start: fast time until `lead` seconds before the start (the
 * alignment lead that also limits the player, maneuver-warp.ts), then physical warp while the attitude is
 * held. Nothing passes before the burn attitude is reached: the vessel then coasts already pointed.
 */
export function burnPhase(
  session: AutoWarpBurn | null | undefined,
  f: {universalTime: number},
  lead: number
): AutoWarpPhase | null {
  const start = session?.plan?.startTime;
  if (
    !session?.owner ||
    session.owner !== f ||
    session.lit ||
    session.state === 'burning' ||
    session.plan?.onAlignment ||
    typeof start !== 'number' ||
    !Number.isFinite(start) ||
    start <= f.universalTime
  )
    return null;
  const aligned = session.state === 'waiting',
    left = start - f.universalTime;
  return {
    key: 'burn',
    event: '噴射まで',
    eventIn: left,
    coast: aligned ? Math.max(0, left - lead) : 0,
    physical: aligned ? Math.max(0, left - PHYSICAL_LEAD) : 0,
    hold: aligned ? '' : '姿勢合わせ中'
  };
}
/** The orbital ascent as this module reads it (AscentPrototype satisfies it). */
export interface AutoWarpAscent {
  done: boolean;
  insertion: string;
  /** Seconds until the coast to the apsis ends, 0 outside the coast. */
  coastRemaining: number;
}
/** The coast of the orbital ascent to the apsis where it circularises. */
export function ascentPhase(pilot: AutoWarpAscent | null | undefined): AutoWarpPhase | null {
  if (!pilot || pilot.done || pilot.insertion !== 'coast' || !(pilot.coastRemaining > 0)) return null;
  return {
    key: 'ascent-coast',
    event: '円軌道化まで',
    eventIn: pilot.coastRemaining,
    coast: pilot.coastRemaining,
    physical: pilot.coastRemaining,
    hold: ''
  };
}
/** The return demonstration once its capsule is released: nothing left to do but fall and land. */
export function descentPhase(
  pilot: {done: boolean; released?: boolean} | null | undefined,
  returning: boolean
): AutoWarpPhase | null {
  if (!pilot || !returning || pilot.done || !pilot.released) return null;
  return {
    key: 'descent',
    event: '着地まで',
    eventIn: Infinity,
    coast: Infinity,
    physical: Infinity,
    hold: ''
  };
}
/** What the controller remembers from frame to frame. */
export interface AutoWarpMemory {
  /** The waiting phase of the last frame, null outside one. */
  key: string | null;
  /** The player changed the warp by hand in this phase: it is left alone until the phase ends. */
  suspended: boolean;
  /** The selected warp was raised by this module (and is its to take back). */
  raised: boolean;
}
export const autoWarpIdle = (): AutoWarpMemory => ({key: null, suspended: false, raised: false});
export interface AutoWarpInput {
  /** The player's setting (the checkbox). */
  enabled: boolean;
  /** The waiting phase of the autopilot that owns the flight, null when none is waiting. */
  phase: AutoWarpPhase | null;
  /** The warp selected now. */
  selected: number;
  /** The player changed the warp by hand since the last frame. */
  manual: boolean;
  /** Why physical warp (2×/4×) stops now, '' when it may run (physicalWarpStop). */
  physicalStop: string;
  /** Why 10× and more is refused now, '' when allowed (warpRefusal). */
  refusal: string;
  /** Why the fleet cannot coast on rails (1000× and more) now, '' when it can (coastEligibility). */
  railsBlocker: string;
}
export interface AutoWarpDecision {
  memory: AutoWarpMemory;
  /** The warp to select, null to leave the selection as it is. */
  warp: number | null;
  /** The text for the warp status line, null to leave it as it is. */
  status: string | null;
}
/** The fastest level allowed now that the wait left can still take. */
export function autoWarpLevel(
  phase: AutoWarpPhase,
  allowed: Pick<AutoWarpInput, 'physicalStop' | 'refusal' | 'railsBlocker'>
): number {
  let best = 1;
  for (const level of WARP_LEVELS) {
    if (level === 1) continue;
    const physical = level <= 4;
    if (physical ? allowed.physicalStop : allowed.refusal || (level > 50 && allowed.railsBlocker)) continue;
    if ((physical ? phase.physical : phase.coast) >= level * LEVEL_SECONDS) best = level;
  }
  return best;
}
const until = (phase: AutoWarpPhase): string =>
  phase.event + (Number.isFinite(phase.eventIn) ? ' ' + formatDuration(phase.eventIn) : '');
export function decideAutoWarp(memory: AutoWarpMemory, input: AutoWarpInput): AutoWarpDecision {
  const key = input.enabled ? (input.phase?.key ?? null) : null;
  let {suspended, raised} = memory;
  if (key !== memory.key) suspended = false;
  // A warp chosen by hand is the player's, in a waiting phase and outside one.
  if (input.manual) {
    raised = false;
    if (key !== null) suspended = true;
  }
  const phase = input.enabled ? input.phase : null;
  if (!phase) {
    // The wait is over (or the setting was switched off): the warp this module selected goes back.
    const back = raised && input.selected > 1;
    return {
      memory: {key, suspended: false, raised: false},
      warp: back ? 1 : null,
      status: back
        ? '通常速度へ：自動加速の待機が終わりました'
        : memory.key !== null && input.selected === 1
          ? '通常速度 · 1倍'
          : null
    };
  }
  if (suspended)
    return {
      memory: {key, suspended, raised: false},
      warp: null,
      status: input.selected === 1 ? '自動加速は休止中 · 手動で倍率を変更（次の待機から再開）' : null
    };
  const level = autoWarpLevel(phase, input);
  let status: string;
  if (level > 1) status = '自動運転が加速中 · ' + until(phase);
  else if (phase.hold) status = '自動加速は待機中 · ' + phase.hold;
  else if (Math.max(phase.coast, phase.physical) >= 2 * LEVEL_SECONDS)
    // Time is left, but no faster level is allowed at this moment.
    status =
      '自動加速は待機中 · ' +
      (input.physicalStop || input.refusal) +
      (Number.isFinite(phase.eventIn) ? ' · ' + until(phase) : '');
  else status = '自動加速を終了 · ' + until(phase);
  return {
    memory: {key, suspended, raised: level > 1},
    warp: level === input.selected ? null : level,
    status
  };
}
