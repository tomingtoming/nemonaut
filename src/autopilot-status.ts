// Who is flying: the one place the HUD, the map and the autopilot windows ask which autopilot has the
// piloted vessel, what it is doing, what comes next, and why the last one stopped. The autopilots
// register themselves here (their windows and the frame loop); this module holds no DOM and steers
// nothing. Also the door to the automatic burn for callers outside its window (the map panel).
import {formatDuration} from './orbit-plan.js';
export interface AutopilotStatus {
  id: 'ascent' | 'burn' | 'turn' | 'landing' | 'cruise' | 'docking' | 'light';
  /** As the player knows it, e.g. '自動投入'. */
  name: string;
  /** What it is doing now, e.g. '重力ターン'. */
  phase: string;
  /** What comes next and when, e.g. '円軌道化噴射まで 1分 12秒' ('' if nothing). */
  next: string;
  /** The same stop the window's button uses. */
  stop(): void;
  /** The player holds an attitude key: the autopilot yields the attitude and takes it back on release. */
  manual?: boolean;
  /** What releasing that key does, when it is more than going on (RELEASED). */
  released?: string;
  /** It cannot do what it is about to: `phase` and `next` say why and what helps. */
  warn?: boolean;
  /** Seconds until the touchdown it reckons with: better than any reckoned from the path alone. */
  touchdownIn?: number;
  /** It has a way of its own to turn a craft whose wheels have no electricity: that is no trouble. */
  steers?: boolean;
}
/** What the indicator and the windows say while the player holds an attitude key. */
export const RELEASED = '離すと自動が向きを戻して続ける（自分で飛ぶなら停止）';
/** The clock of the fixed maneuver node, for every readout that counts down to its burn. */
export interface BurnTiming {
  /** Seconds until the ignition (0 once it burns or waits only for the attitude; negative: overdue). */
  ignitionIn: number;
  /** Seconds of burn left for the remaining Δv at the planned thrust; NaN without a lit engine. */
  burnTime: number;
  /** Δv still to burn (m/s). */
  remainingDv: number;
  /** The engine is only turning the craft (an empty battery): the plan's burn is still to come. */
  turning?: boolean;
}
export interface AutopilotStop {
  /** The autopilot that stopped, as the player knows it. */
  name: string;
  /** Why, e.g. '停止ボタン', '操縦キー W', '目標軌道に到達'. */
  reason: string;
  /** When (ms, the clock of Date.now). */
  at: number;
  /** It ended by reaching its goal, not by being stopped. */
  done: boolean;
  /** Engages it again from the present state; returns '' or why it could not. Absent when it has none. */
  resume?: () => string;
  /** Whether engaging it again still makes sense: its vessel is flown and its plan is there. */
  resumable?: () => boolean;
  /** The words of that button, when it does something else than going on. */
  resumeLabel?: string;
}
/** The burn an ascent is about to make, or is making, at its apoapsis: for the same rows as a fixed node's. */
export interface AscentBurn {
  /** Δv left (m/s), and seconds of burn for it; NaN while unknown. */
  remainingDv: number;
  burnTime: number;
  /** The most Δv this burn has asked for: the full length of the bar. */
  totalDv: number;
  /** Seconds until the ignition, 0 while it burns; NaN before the coast. */
  ignitionIn: number;
  /** Where it will push; null before the coast. */
  direction: import('three').Vector3 | null;
}
type Source = () => AutopilotStatus | null;
const sources: Source[] = [];
let stopped: AutopilotStop | null = null,
  timing: () => BurnTiming | null = () => null,
  execution: {start(all?: boolean): string; stop(reason?: string): void} | null = null;
/** An autopilot's own account of itself: null while it is not flying. Asked in the order registered. */
export function registerAutopilot(source: Source): void {
  sources.push(source);
}
let trouble: () => {phase: string; next: string} | null = () => null;
/** What keeps any autopilot from turning the craft (autopilot-power.ts), told in the place of its phase. */
export function registerAutopilotTrouble(source: typeof trouble): void {
  trouble = source;
}
/** The automatic burn has the vessel, or the weak burn that points it along the plan. */
export function burnFlying(): boolean {
  const id = autopilotStatus()?.id;
  return id === 'burn' || id === 'turn';
}
/** The autopilot flying the piloted vessel now, or null. */
export function autopilotStatus(): AutopilotStatus | null {
  for (const source of sources) {
    const status = source();
    if (!status) continue;
    const why = status.manual || status.steers ? null : trouble();
    return why ? {...status, ...why, warn: true} : status;
  }
  return null;
}
/** An autopilot took the vessel, or the flight ended: the last stop is no longer news. */
export function noteAutopilotStart(): void {
  stopped = null;
}
/** An autopilot gave the vessel back, and why. */
export function noteAutopilotStop(
  name: string,
  reason: string,
  {
    done = false,
    resume,
    resumable = () => true,
    resumeLabel,
    at = Date.now()
  }: Partial<Pick<AutopilotStop, 'done' | 'resume' | 'resumable' | 'resumeLabel' | 'at'>> = {}
): void {
  stopped = {name, reason, at, done, ...(resume ? {resume, resumable, resumeLabel} : {})};
}
/** Why the last autopilot stopped (shown until the next start), or ''. */
export function lastAutopilotStop(): string {
  return stopped?.reason ?? '';
}
/** The last stop with the autopilot's name and its time, or null. */
export function lastStoppedAutopilot(): AutopilotStop | null {
  return stopped;
}
/** The start button of the automatic burn, for its window and the map's panel alike. */
export interface BurnStartLabel {
  label: string;
  /** What starting now means when it is not the plain case; '' otherwise. */
  note: string;
}
/**
 * `untouched`: nothing of the plan is burnt yet. A plan past its ignition burns as soon as the attitude is
 * set, late by the time that has passed.
 */
export function burnStartLabel(untouched: boolean, clock: BurnTiming | null = burnTiming()): BurnStartLabel {
  if (!untouched) return {label: '残りを噴射', note: '残りのΔvを、向きがそろい次第いま噴射します'};
  if (!clock || clock.ignitionIn >= 0) return {label: '実行開始', note: ''};
  const late = formatDuration(-clock.ignitionIn);
  return {
    label: '今すぐ噴射（' + late + ' 遅れ）',
    note: '予定より ' + late + ' 遅れて、向きがそろい次第いま噴射します'
  };
}
export function registerBurnTiming(source: () => BurnTiming | null): void {
  timing = source;
}
/** The fixed node's countdown, burn time and remaining Δv; null without an unfinished node. */
export function burnTiming(): BurnTiming | null {
  return timing();
}
let ascending: () => AscentBurn | null = () => null;
export function registerAscentBurn(source: () => AscentBurn | null): void {
  ascending = source;
}
/** The circularisation of the flying automatic ascent; null without one. */
export function ascentBurn(): AscentBurn | null {
  return ascending();
}
export function registerBurnExecution(door: {
  start(all?: boolean): string;
  stop(reason?: string): void;
}): void {
  execution = door;
}
/** The weak burn that points a craft without electricity along its plan, offered to a player who flies the burn by hand. */
export interface TurnOffer {
  /** What it does and costs: '弱い噴射（1%・約5 m/s）でマニューバの向きへ回せます'. */
  text: string;
  /** Why it would be too early or too late now; '' when it may start. */
  wait: string;
  /** The ignition is far enough away to warp to it first. */
  early: boolean;
  /** Nothing else turns the craft: the wheels have no electricity at all. */
  only: boolean;
}
let offering: {offer(): TurnOffer | null; start(): string} = {offer: () => null, start: () => ''};
export function registerThrustTurn(door: typeof offering): void {
  offering = door;
}
/** That offer; null while the wheels manage, no lit engine steers, there is no plan, or an autopilot flies. */
export const turnOffer = (): TurnOffer | null => offering.offer();
/** Starts it. Returns '' when it started, else why it did not. */
export const startThrustTurn = (): string => offering.start();
/**
 * Starts the automatic burn of the fixed node; `all`: it goes on with the plans after it. Returns '' when it
 * started, else why it did not.
 */
export function startBurnExecution(all = false): string {
  return execution ? execution.start(all) : '自動噴射を利用できません';
}
/** Stops the automatic burn (as its window's 停止 does, or for `reason`); nothing when it is not running. */
export function stopBurnExecution(reason?: string): void {
  execution?.stop(reason);
}
