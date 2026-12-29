// Automatic time warp while an autopilot is only waiting (MechJeb's "Auto-warp"): which warp the game
// selects for the player, and when it leaves the selection alone. Pure: the frame loop gathers what the
// autopilots are doing and what warp is allowed at this moment, and applies the answer in one place.
//
// The rules:
//  - Only a waiting phase of an autopilot is warped (a coast to a burn, a descent to the ground). In every
//    other phase the selection is not raised, and a warp this module raised is returned to 1×.
//  - It only ever selects what the player could select by hand at that moment: 2×/4× when physical warp
//    is not stopped, 10× and 50× when fast time is not refused, 100× and more when the fleet can coast.
//  - Up to 50× every physics step is flown with the autopilot in it, so the attitude may still be settling;
//    on rails (100× and more) the attitude is frozen and its rotation goes on afterwards, so a vessel
//    still swinging about the burn direction waits for that until its rotation has died down.
//  - A level is used while the wait left is at least LEVEL_SECONDS of real time at that level, so the warp
//    steps down as the event approaches and one frame can never run past it.
//  - A change of the warp by hand during a waiting phase holds for the rest of that phase.
import {formatDuration} from './orbit-plan.js';
import {storageKey} from './app-id.js';
import {turnLead} from './thrust-turn.js';
/** Where the player's setting is stored ('1' on, '0' off). */
export const AUTO_WARP_KEY = storageKey('auto-warp');
/** The entries of the warp list (#warp). */
export const WARP_LEVELS: readonly number[] = [1, 2, 4, 10, 50, 100, 1000, 10000, 100000, 1000000];
/** A level is selected while the wait left lasts at least this long (real seconds) at that level. */
export const LEVEL_SECONDS = 0.5;
/** The same for 100,000x and more: a way to the moons is still seen going by, the months between planets are not. */
const FAR_SECONDS = 3;
/** With the burn attitude held, physical warp (2×/4×) runs until this long before the burn starts (s). */
export const PHYSICAL_LEAD = 10;
/**
 * At rest and pointed: slower than this (rad/s) and nearer than this (rad) to the burn direction. On rails
 * the rotation left over is kept and goes on afterwards; a vessel still swinging would leave the burn
 * direction again at every return from rails.
 */
export const SETTLED_RATE = 0.002,
  SETTLED_ANGLE = (0.5 * Math.PI) / 180;
/** The automatic burn waits pointed at its direction and has been steady for half a second: what its ignition asks for. */
export const burnReady = (session: Pick<AutoWarpBurn, 'state'> & {stable?: number}): boolean =>
  session.state === 'waiting' && (session.stable ?? 0) >= 0.5;
/** What an autopilot is waiting for. */
export interface AutoWarpPhase {
  /** Names the waiting phase: a change of the warp by hand holds until this changes. */
  key: string;
  /** What the wait ends with, as the status line names it ("点火まで", followed by the time left). */
  event: string;
  /** Seconds until that event (Infinity when it has no known time). */
  eventIn: number;
  /** Seconds that may pass at 10× and more. */
  coast: number;
  /** Why the vessel may not go on rails (100× and more) yet, '' when it may. */
  rails: string;
  /** Seconds that may pass at 2×/4×, where the autopilot keeps flying every step. */
  physical: number;
  /** Why nothing may pass yet (the attitude is still being set), '' otherwise. */
  hold: string;
  /** The fastest level for this wait, where less than all is allowed. */
  most?: number;
  /** The craft is turned by a weak burn just before the event: its attitude needs no electricity meanwhile. */
  byThrust?: boolean;
}
/** The automatic burn as this module reads it (ManeuverSession satisfies it). */
export interface AutoWarpBurn {
  owner?: {universalTime: number; omega?: {length(): number}} | null;
  state?: string;
  /** Between the thrust axis and the burn direction (rad). */
  angle?: number;
  lit?: boolean;
  /** The weak burn that will turn the craft, where the wheels cannot (thrust-turn.ts), and whether it is on. */
  turn?: {seconds: number; throttle: number; deltaV: number} | null;
  steering?: boolean;
  plan?: {onAlignment?: boolean; startTime?: number} | null;
}
/**
 * The wait of an automatic burn before its start: fast time until `lead` seconds before the start (the
 * alignment lead that also limits the player, maneuver-warp.ts), then physical warp while the attitude is
 * held. While the attitude settles only stepped time passes; the vessel goes on rails at rest and pointed.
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
    settled =
      aligned && (session.owner.omega?.length() ?? 0) < SETTLED_RATE && (session.angle ?? 0) < SETTLED_ANGLE,
    left = start - f.universalTime;
  // Nothing steers until the weak burn: the wait may be skipped up to it.
  if (session.turn && !session.steering && !aligned)
    return {
      key: 'burn',
      event: '点火まで',
      eventIn: left,
      coast: Math.max(0, left - Math.max(lead, turnLead(session.turn) + 3)),
      rails: '',
      physical: Math.max(0, left - turnLead(session.turn) - 3),
      hold: '',
      byThrust: true
    };
  return {
    key: 'burn',
    event: '点火まで',
    eventIn: left,
    coast: Math.max(0, left - lead),
    rails: settled ? '' : '姿勢合わせ中',
    physical: aligned ? Math.max(0, left - PHYSICAL_LEAD) : 0,
    hold: aligned ? '' : '姿勢合わせ中'
  };
}
/** The orbital ascent as this module reads it (AscentPrototype satisfies it). */
export interface AutoWarpAscent {
  done: boolean;
  insertion: string;
  /** Seconds until the coast to the apsis ends (the turn for the burn begins), 0 outside the coast. */
  coastRemaining: number;
  /** Seconds until the circularisation ignites: the time every readout counts down to. */
  ignitionIn?: number;
}
/** The coast of the orbital ascent to the apsis where it circularises. */
export function ascentPhase(pilot: AutoWarpAscent | null | undefined): AutoWarpPhase | null {
  if (!pilot || pilot.done || pilot.insertion !== 'coast' || !(pilot.coastRemaining > 0)) return null;
  return {
    key: 'ascent-coast',
    event: '円軌道化噴射まで',
    eventIn: pilot.ignitionIn ?? pilot.coastRemaining,
    coast: pilot.coastRemaining,
    // Stepped, the ascent flies on inside the warp; on rails nobody would.
    rails: '自動投入は50倍まで',
    physical: pilot.coastRemaining,
    hold: ''
  };
}
/** The countdown to a timed launch: the craft stands on its pad, nothing steers; back at 1× for the last seconds. */
export function launchPhase(left: number): AutoWarpPhase {
  return {
    key: 'launch',
    event: '発射まで',
    eventIn: Math.max(0, left),
    coast: Math.max(0, left - 10),
    rails: '',
    physical: Math.max(0, left - 5),
    hold: ''
  };
}
/** Seconds before the ignition at which 「噴射前まで早送り」 ends. */
export const APPROACH_LEAD = 60;
/** The way to a burn the player flies by hand (KSP's "Warp to next maneuver"): nothing steers, so nothing holds it. */
export function approachPhase(ignitionIn: number): AutoWarpPhase | null {
  const left = ignitionIn - APPROACH_LEAD;
  if (!(left >= 2 * LEVEL_SECONDS)) return null;
  return {
    key: 'approach',
    event: '点火まで',
    eventIn: ignitionIn,
    coast: left,
    rails: '',
    physical: left,
    hold: ''
  };
}
/** Seconds before a point of the orbit at which 「ここまで早送り」 ends. */
export const POINT_LEAD = 30;
/** A point of the orbit the player warps to (KSP's "Warp here"). */
export interface WarpPoint {
  /** What the wait ends with, as the status line names it: '遠点 Ap まで'. */
  event: string;
  universalTime: number;
  /** Seconds before it at which the warp ends, and what is said then; POINT_LEAD by default. */
  lead?: number;
  reached?: string;
  /** The fastest level on the way to it. */
  most?: number;
  /** Called with `reached` once it is there: on a phone the line under the warp is out of sight. */
  arrived?(text: string): void;
}
/** The way to it; null once it is reached. */
export function pointPhase(point: WarpPoint, now: number): AutoWarpPhase | null {
  const left = point.universalTime - now - (point.lead ?? POINT_LEAD);
  if (!(left >= 2 * LEVEL_SECONDS)) return null;
  return {
    key: 'point',
    event: point.event,
    eventIn: point.universalTime - now,
    coast: left,
    rails: '',
    physical: left,
    hold: '',
    ...(point.most === undefined ? {} : {most: point.most})
  };
}
/** Seconds of flight for which automatic warp steps after the coast on rails was refused, and the longest. */
const RAILS_HOLD = 20,
  RAILS_HOLD_MAX = 40;
/**
 * The coast on rails was stopped (another craft within some hundred metres): for a while automatic warp steps
 * instead of asking for the rails again in every frame, which stood time still. The wait belongs to the
 * vessel and the stretch of time it was made in: a flight loaded or started afterwards has an earlier clock
 * and owes nothing to it.
 */
export class RailsRetry {
  private hold = RAILS_HOLD;
  private from = Infinity;
  private until = -Infinity;
  private vessel: string | null = null;
  /** The rails refused `vessel` at universal time `now`, after `advanced` seconds: each refusal at once doubles the wait. */
  refused(vessel: string, now: number, advanced: number): void {
    const again =
      advanced <= 0 && vessel === this.vessel && now >= this.from && now <= this.until + this.hold;
    this.hold = again ? Math.min(RAILS_HOLD_MAX, this.hold * 2) : RAILS_HOLD;
    this.vessel = vessel;
    this.from = now;
    this.until = now + this.hold;
  }
  waits(vessel: string, now: number): boolean {
    return vessel === this.vessel && now >= this.from && now < this.until;
  }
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
  /** What an engaged autopilot does instead of waiting, as the status line names it; '' when none flies. */
  busy?: string;
  /** The warp selected now. */
  selected: number;
  /** The player changed the warp by hand since the last frame. */
  manual: boolean;
  /** Why physical warp (2×/4×) stops now, '' when it may run (physicalWarpStop). */
  physicalStop: string;
  /** Why 10× and more is refused now, '' when allowed (warpRefusal). */
  refusal: string;
  /** Why the fleet cannot coast on rails (100× and more) now, '' when it can (coastEligibility). */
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
    if (level === 1 || level > (phase.most ?? Infinity)) continue;
    const physical = level <= 4;
    if (
      physical
        ? allowed.physicalStop
        : allowed.refusal || (level > 50 && (phase.rails || allowed.railsBlocker))
    )
      continue;
    if ((physical ? phase.physical : phase.coast) >= level * (level > 10000 ? FAR_SECONDS : LEVEL_SECONDS))
      best = level;
  }
  return best;
}
/** The event and the time left, as the status line says it. */
export const untilEvent = (phase: AutoWarpPhase): string =>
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
      // Switched on but with nothing to do: why the warp stays where it is.
      status:
        input.enabled && input.busy && (back || input.selected === 1)
          ? '自動加速は待機中 · ' + input.busy + 'は1倍'
          : back
            ? '通常速度へ：自動加速の待機が終わりました'
            : null
    };
  }
  if (suspended)
    return {
      memory: {key, suspended, raised: false},
      warp: null,
      status: input.selected === 1 ? '自動加速は休止中 · 「自動」で再開' : null
    };
  const level = autoWarpLevel(phase, input);
  const why = input.physicalStop || input.refusal;
  let status: string;
  // On the way to a point or to a burn flown by hand no autopilot flies: the button the player pressed is named.
  const own =
    phase.key === 'approach' ? '噴射前まで早送り中 · ' : phase.key === 'point' ? 'ここまで早送り中 · ' : '';
  if (level > 1) {
    status = (own || '自動運転が加速中 · ') + untilEvent(phase);
    // Why it is not faster although the wait is long enough for the rails.
    const cap = phase.rails || input.railsBlocker;
    if (level === 50 && cap && phase.coast >= 100 * LEVEL_SECONDS)
      status += ' · ' + (cap.includes('50倍まで') ? '' : '50倍まで：') + cap;
  } else if (phase.hold) status = '自動加速は待機中 · ' + phase.hold;
  else if (Math.max(phase.coast, phase.physical) >= 2 * LEVEL_SECONDS)
    // Time is left, but no faster level is allowed at this moment.
    status =
      '自動加速は待機中 · ' +
      why +
      (Number.isFinite(phase.eventIn) && !why.includes(untilEvent(phase)) ? ' · ' + untilEvent(phase) : '');
  else status = (own ? '加速を終了 · ' : '自動加速を終了 · ') + untilEvent(phase);
  return {
    memory: {key, suspended, raised: level > 1},
    warp: level === input.selected ? null : level,
    status
  };
}
