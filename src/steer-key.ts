// Which attitude key turns the nose toward a wanted direction right now. The keys turn the craft about its
// own axes, so the answer depends on how it is rolled: "east" is D off the launch pad, and another once it rolled.
// The axes are those the physics steps with (flight-input.ts attitudeCommands, core.ts). Pure.
import * as T from 'three';
import {instrumentForward} from './command-frame.js';
import {bodyUp, type OrbitState} from './celestial.js';
import {burnStages, stagedBurnTime, type BurnStage} from './burn-estimate.js';
import {apsisPlan} from './orbit-plan.js';
import {usesTankPropellant} from './resources.js';
import {leanUp} from './flight-lean.js';
import {separationDue} from './stage-fuel.js';
import {pitchKeys, yawKeys} from './flight-keyboard.js';
import {climbAim, type ClimbState} from './climb-coach.js';
import {compassFrame, compassHeading} from './navigation.js';
export interface SteeredCraft {
  q: T.Quaternion;
  instrumentRotation: T.Quaternion;
  rocketAxes: boolean;
}
export type SteerKey = (typeof pitchKeys)[number] | (typeof yawKeys)[number];
/** The key named last stays the advice while it still does at least half of what the best one would. */
const KEEP = 0.5;
/**
 * The key among W/S and A/D that moves the nose most directly toward `wanted`; null when it is there.
 * `named`: the key the pilot has been told last. Between two keys that serve alike it stays.
 */
export function steerKey(f: SteeredCraft, wanted: T.Vector3, named: SteerKey | null = null): SteerKey | null {
  const rotation = f.q.clone().multiply(f.instrumentRotation),
    nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    // Straight behind, every way round is as good: any side of the nose will do.
    way = wanted.clone().addScaledVector(nose, -wanted.dot(nose));
  if (nose.angleTo(wanted) < 0.01) return null;
  const moved = (axis: T.Vector3) => axis.applyQuaternion(rotation).cross(nose).dot(way),
    pitch = moved(new T.Vector3(1, 0, 0)),
    // What A does (flight-keyboard.ts yawCommand): the nose to the left, on every craft.
    yaw = moved(f.rocketAxes ? new T.Vector3(0, 0, -1) : new T.Vector3(0, 1, 0));
  const does: Readonly<Record<SteerKey, number>> = {KeyW: pitch, KeyS: -pitch, KeyA: yaw, KeyD: -yaw};
  if (named && does[named] >= KEEP * Math.max(Math.abs(pitch), Math.abs(yaw))) return named;
  return Math.abs(pitch) >= Math.abs(yaw) ? pitchKeys[pitch >= 0 ? 0 : 1] : yawKeys[yaw >= 0 ? 0 : 1];
}
/** Which key leans the nose of an upright craft toward `east`, by its roll alone: a nose that strays a little does not change it. */
function firstKey(f: SteeredCraft, up: T.Vector3, east: T.Vector3, named: SteerKey | null): SteerKey | null {
  const nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    upright = new T.Quaternion().setFromUnitVectors(nose, up).multiply(f.q);
  return steerKey({...pick(f), q: upright}, up.clone().add(east).normalize(), named);
}
const pick = ({instrumentRotation, rocketAxes}: SteeredCraft) => ({instrumentRotation, rocketAxes});
/** The key as the prompt names it; on touch the way the stick goes. */
export function steerKeyName(key: SteerKey, touch: boolean): string {
  return touch ? '姿勢 ' + {KeyW: '↑', KeyS: '↓', KeyA: '←', KeyD: '→'}[key] : key.slice(3);
}
/** What the hints told the pilot of one craft to press, for as long as it serves. */
export interface NamedKeys {
  lean: SteerKey | null;
  node: SteerKey | null;
}
export interface ClimbSteering {
  heading?: number | null;
  leanKey?: string;
  headingKey?: string;
}
/** The heading of the nose, and the keys that bring it to where the climb wants it now (climb-coach.ts). */
export function climbSteering(
  f: SteeredCraft & {pos: T.Vector3; universalTime: number},
  climb: ClimbState,
  touch: boolean,
  named: NamedKeys = {lean: null, node: null}
): ClimbSteering {
  const frame = compassFrame(f.pos, f.universalTime);
  if (!f.rocketAxes || !frame) return {};
  const aim = climbAim(climb),
    up = bodyUp(f.pos, f.universalTime),
    course = T.MathUtils.degToRad(aim.course),
    along = frame.north
      .clone()
      .multiplyScalar(Math.cos(course))
      .addScaledVector(frame.east, Math.sin(course)),
    nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    lean = (degrees: number) =>
      up
        .clone()
        .multiplyScalar(Math.cos(T.MathUtils.degToRad(degrees)))
        .addScaledVector(along, Math.sin(T.MathUtils.degToRad(degrees))),
    name = (key: SteerKey | null) => (key ? steerKeyName(key, touch) : ''),
    tilt = T.MathUtils.radToDeg(nose.angleTo(up)),
    // Before the turn starts the key is the one it will start with.
    leaning =
      aim.phase === 'up' && tilt < 10 && climb.reachesOrbit !== false
        ? firstKey(f, up, along, named.lean)
        : steerKey(f, lean(aim.tilt), named.lean);
  named.lean = leaning;
  return {
    heading: compassHeading(nose, f.pos, f.universalTime),
    leanKey: name(leaning),
    headingKey: name(steerKey(f, lean(tilt)))
  };
}
/**
 * The key that lays a shot over farther (`more`), or brings it back: in the plane it leans in, from the straight up its lean is
 * counted from. Far off the ground's own up is another, and would name the key for the other way.
 */
export function shotKey(
  f: SteeredCraft & Parameters<typeof leanUp>[0],
  more: boolean,
  touch: boolean,
  named: NamedKeys = {lean: null, node: null}
): string {
  const up = leanUp(f),
    nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q),
    out = nose.clone().addScaledVector(up, -nose.dot(up));
  if (out.length() < Math.sin(T.MathUtils.degToRad(15))) return '';
  // (A right angle on in that plane: over the horizon too it is the same way.)
  const on = nose
    .clone()
    .cross(up)
    .cross(nose)
    .normalize()
    .multiplyScalar(more ? -1 : 1);
  named.lean = steerKey(f, nose.clone().addScaledVector(on, 0.3).normalize(), named.lean);
  return named.lean ? steerKeyName(named.lean, touch) : '';
}
/** The key toward a planned burn. */
export function nodeKey(
  f: SteeredCraft,
  direction: T.Vector3,
  touch: boolean,
  named: NamedKeys = {lean: null, node: null}
): string {
  named.node = steerKey(f, direction, named.node);
  return named.node ? steerKeyName(named.node, touch) : '';
}
/** The Δv left aboard and the time a burn of it takes, worked out again when a second has passed. */
const stores = new WeakMap<
  object,
  {at: number; stage: number; stages: BurnStage[]; dropDue: boolean; stageAbove: boolean}
>();
type ClimbingCraft = Parameters<typeof burnStages>[0] & {
  pos: T.Vector3;
  time: number;
  stage: number;
  universalTime: number;
  orbit?: OrbitState | null;
};
/** What the next stages hold: tanks or motors that are spent and only weigh, and an engine still to be lit. */
const stagesAhead = (f: ClimbingCraft) => ({
  dropDue: separationDue(f.parts, f.fuel, f.stage),
  stageAbove: f.parts.some(p => p.stage > f.stage && usesTankPropellant(p))
});
/** The figures of the burn at the top of a climb. */
export function climbFigures(f: ClimbingCraft): {
  topIn?: number;
  insertion?: number;
  insertionDv?: number;
  dvLeft?: number;
  course?: number | null;
  dropDue?: boolean;
  stageAbove?: boolean;
} {
  const o = f.orbit;
  if (!o || o.energy >= 0) return {};
  let store = stores.get(f);
  if (!store || store.stage !== f.stage || Math.abs(f.time - store.at) >= 1)
    stores.set(f, (store = {at: f.time, stage: f.stage, stages: burnStages(f), ...stagesAhead(f)}));
  const top = apsisPlan(o).apoapsis,
    need = Math.max(0, top?.deltaV ?? 0),
    left = store.stages.reduce((sum, s) => sum + s.dv, 0);
  return {
    topIn: top?.time ?? undefined,
    insertionDv: need,
    insertion: stagedBurnTime(store.stages, Math.min(need, left)) ?? undefined,
    dvLeft: left,
    dropDue: store.dropDue,
    stageAbove: store.stageAbove,
    course: compassHeading(o.relativeVelocity, f.pos, f.universalTime)
  };
}
