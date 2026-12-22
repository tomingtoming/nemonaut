// What the player's input does to an autopilot that flies the vessel, one rule for all of them (MechJeb's):
// attitude keys fly the vessel while they are held and the autopilot goes on when they are released;
// the throttle, staging and SAS controls take the vessel back for good, and the stop says which it was.
// Everything else (RCS, brake, trim, parachutes, camera, map, time warp) leaves the autopilot alone. An
// autopilot that cannot be overridden (docking, take-off, landing) stops on an attitude key as well.
import {
  pitchKeys,
  yawKeys,
  rollKeys,
  sasKey,
  stageKey,
  throttleDown,
  throttleKeys,
  throttleUp
} from './flight-keyboard.js';
const attitude: readonly string[] = [...pitchKeys, ...yawKeys, ...rollKeys],
  throttle: readonly string[] = [...throttleKeys, ...throttleUp.codes, ...throttleDown.codes];
export const isAttitudeKey = (code: string): boolean => attitude.includes(code);
/** An attitude key is held: the core steers by it, and the autopilots yield the attitude. */
export const attitudeHeld = (keys: ReadonlySet<string>): boolean => attitude.some(code => keys.has(code));
const keyName = (code: string): string => code.replace(/^Key/, '').replace(/^Shift.*/, 'Shift');
/** Why this key ends the autopilot, '' when it does not. `overridable`: an attitude key only overrides. */
export function takeoverKey(
  e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  overridable = true
): string {
  if (e.ctrlKey || e.metaKey || e.altKey) return '';
  const what = throttle.includes(e.code)
    ? 'スロットル操作'
    : e.code === stageKey
      ? 'ステージ操作'
      : e.code === sasKey
        ? 'SAS操作'
        : !overridable && isAttitudeKey(e.code)
          ? '操縦キー'
          : '';
  return what && what + ' ' + keyName(e.code);
}
const CONTROLS: readonly (readonly [selector: string, reason: string])[] = [
  ['#throttle,#mapCutoff,#transferIgnite,#transferFine,#transferCutoff', 'スロットル操作'],
  ['#stage', 'ステージ操作'],
  ['#sas,#sasDirections,#sasMode,#alignManeuver', 'SAS操作'],
  ['#autoLaunch,#autoReturn', '別の自動操縦を開始']
];
/** Why a click or edit of this control ends the autopilot, '' when it does not. */
export function takeoverControl(target: {closest?(selectors: string): unknown}): string {
  return CONTROLS.find(([selector]) => target.closest?.(selector))?.[1] ?? '';
}
