// Which speed the readout above the navball shows, KSP's rule: over the ground low down, in orbit higher up
// (navigation-frame.ts: 35 km up / 28 km down, 10 / 8 km without an atmosphere), relative to the target when
// one is set and near. A click on the readout steps through them and holds the choice; the switch beside it
// returns to the rule. An autopilot flies with a frame of its own: the readout does not follow it, so the
// number never jumps because one starts or stops.
import {bodyAltitude, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {
  automaticNavigationFrame,
  setNavigationFrame,
  type NavigationFrame,
  type NavigationFrameFlight
} from './navigation-frame.js';
export type SpeedMode = NavigationFrame | 'target';
export const SPEED_LABELS: Record<SpeedMode, string> = {
  surface: '対地速度',
  orbit: '軌道速度',
  target: '目標相対'
};
/** Target speed comes up by itself inside this distance and goes beyond the second one (m). */
export const TARGET_NEAR = 10000,
  TARGET_FAR = 12000;
export interface SpeedFrameFlight extends NavigationFrameFlight {
  navigationFrame: NavigationFrame;
}
interface Memory {
  /** The player's own choice; null: the rule. */
  chosen: SpeedMode | null;
  /** The rule's last frame while an autopilot holds the flight's own. */
  rule: NavigationFrame | null;
  near: boolean;
}
const memories = new WeakMap<object, Memory>();
function memory(f: SpeedFrameFlight): Memory {
  let m = memories.get(f);
  if (!m) memories.set(f, (m = {chosen: null, rule: null, near: false}));
  return m;
}
/** `distance` to the target in metres, null without one; `piloted`: an autopilot holds the frame. */
export function speedMode(f: SpeedFrameFlight, piloted: boolean, distance: number | null): SpeedMode {
  const m = memory(f);
  if (m.chosen === 'target' && distance === null) m.chosen = null;
  m.near = distance !== null && distance < (m.near ? TARGET_FAR : TARGET_NEAR);
  if (m.chosen) return m.chosen;
  if (!piloted && f.navigationAuto === false) return f.navigationFrame;
  if (piloted) {
    const point = centerOfMass(f),
      body = referenceBody(point, f.universalTime);
    m.rule = automaticNavigationFrame(bodyAltitude(point, f.universalTime, body), body, m.rule);
  } else m.rule = f.navigationFrame;
  return m.near && m.rule === 'orbit' ? 'target' : m.rule;
}
/** The rule chooses the readout (false: the player's click holds it). */
export function speedFrameAutomatic(f: SpeedFrameFlight, piloted: boolean): boolean {
  return !memory(f).chosen && (piloted || f.navigationAuto !== false);
}
/** The next readout: ground → orbit → target (when there is one) → ground. */
export function cycleSpeedMode(f: SpeedFrameFlight, piloted: boolean, distance: number | null): SpeedMode {
  const now = speedMode(f, piloted, distance),
    next: SpeedMode =
      now === 'surface' ? 'orbit' : now === 'orbit' && distance !== null ? 'target' : 'surface';
  chooseSpeedMode(f, piloted, next);
  return next;
}
function chooseSpeedMode(f: SpeedFrameFlight, piloted: boolean, mode: SpeedMode): void {
  memory(f).chosen = mode;
  // SAS prograde and retrograde follow the ground / orbit choice; an autopilot keeps its own frame.
  if (piloted || mode === 'target') return;
  f.navigationAuto = false;
  setNavigationFrame(f, mode);
}
/** The switch beside the readout: holds what is shown, or gives it back to the rule. */
export function toggleSpeedAutomatic(f: SpeedFrameFlight, piloted: boolean, distance: number | null): void {
  if (speedFrameAutomatic(f, piloted)) chooseSpeedMode(f, piloted, speedMode(f, piloted, distance));
  else {
    memory(f).chosen = null;
    if (!piloted) f.navigationAuto = true;
  }
}
/** The ground / orbit frame of the navball's prograde marks under this readout. */
export function ballFrame(f: SpeedFrameFlight, mode: SpeedMode): NavigationFrame {
  return mode === 'target' ? 'orbit' : mode;
}
