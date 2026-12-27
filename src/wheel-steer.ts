// Which wheels turn with A/D, and which way, and that every driven wheel rolls the way the pilot looks. Wheels at the front
// and at the back that turn the same way move a car sideways without turning it. Pure.
import {Euler, Quaternion, Vector3} from 'three';
import {PARTS, spec, type Part} from './catalog.js';
import {instrumentForward, instrumentRotation, usesAxialControls} from './command-frame.js';

export type SteerPart = Part & {id: string; steeringEnabled?: boolean; steeringReverse?: boolean};
/** The angle (rad) at which a wheel stands with A held; to the left positive, 0 for one that does not steer. */
export const steerAngle = (p: SteerPart): number => {
  const steer = spec(p).wheel && p.steeringEnabled !== false ? (spec(p).steer ?? 0) : 0;
  return p.steeringReverse ? -steer : steer;
};
/** The way ahead of the pilot along the floor: of the part that commands. Of a craft that stands on its tail, the door. */
export function wayAhead(parts: readonly Part[]): Vector3 {
  const list = [...parts],
    axial = usesAxialControls(list, PARTS),
    ahead = instrumentForward(axial, instrumentRotation(list, axial, PARTS)).setY(0);
  return ahead.length() < 0.5 ? new Vector3(0, 0, 1) : ahead.normalize();
}
/**
 * The craft with its driven wheels turned so that W drives it where the pilot looks and D steers it to his right. A wheel
 * looks the same from both sides, so one that a mount has put on half turned round (every pair clicked on from the left
 * side was) drove backwards unseen. The very same list when all are right.
 */
export function wheelsAhead<P extends SteerPart>(parts: readonly P[]): readonly P[] {
  if (!parts.some(p => spec(p).poweredWheel)) return parts;
  const ahead = wayAhead(parts),
    up = new Vector3(0, 1, 0);
  let turned = false;
  const next = parts.map(p => {
    if (!spec(p).poweredWheel) return p;
    const q = new Quaternion().setFromEuler(new Euler(...p.r)),
      own = (x: number, y: number, z: number) => new Vector3(x, y, z).applyQuaternion(q),
      rolls = own(1, 0, 0).cross(up),
      about = (axis: Vector3) => q.multiply(new Quaternion().setFromAxisAngle(axis, Math.PI)),
      upsideDown = own(0, 1, 0).y < -0.5,
      backwards = rolls.dot(ahead) < -0.5;
    if (!upsideDown && !backwards) return p;
    if (upsideDown) about(new Vector3(1, 0, 0));
    if (backwards) about(new Vector3(0, 1, 0));
    const {x, y, z} = new Euler().setFromQuaternion(q);
    turned = true;
    return {...p, r: [x, y, z] satisfies Part['r']};
  });
  return turned ? next : parts;
}
/** Nearer than this (m) to the middle of all wheels one is neither in front nor behind. */
const MIDDLE = 0.15;
/** The wheels that steer, or could: in front of the middle of all wheels as the pilot looks, and behind it. */
function ends<P extends SteerPart>(parts: readonly P[], ahead = wayAhead(parts)) {
  const wheels = parts.filter(p => spec(p).wheel),
    along = (p: SteerPart) => p.p[0] * ahead.x + p.p[2] * ahead.z,
    all = wheels.map(along),
    middle = (Math.min(...all) + Math.max(...all)) / 2,
    able = wheels.filter(p => spec(p).steer);
  return {
    front: able.filter(p => along(p) > middle + MIDDLE),
    rear: able.filter(p => along(p) < middle - MIDDLE)
  };
}
/** The wheels behind that turn the same way as those in front; none: it goes round its bends. */
export function crabWheels(parts: readonly SteerPart[]): string[] {
  const {front, rear} = ends(parts);
  return rear
    .filter(
      p =>
        steerAngle(p) !== 0 &&
        front.some(f => steerAngle(f) !== 0 && Math.sign(steerAngle(f)) === Math.sign(steerAngle(p)))
    )
    .map(p => p.id);
}
/**
 * The craft as it goes to the road. Where only wheels behind steer they turn the other way, unless the player has set that
 * himself: else D would take the nose to the left.
 */
export function readyToDrive<P extends SteerPart>(parts: readonly P[]): readonly P[] {
  const right = wheelsAhead(parts),
    {front, rear} = ends(right);
  if (front.some(p => steerAngle(p) !== 0)) return right;
  const turn = new Set(rear.filter(p => steerAngle(p) !== 0 && p.steeringReverse === undefined));
  return turn.size ? right.map(p => (turn.has(p) ? {...p, steeringReverse: true} : p)) : right;
}
/** The craft with those wheels held straight. */
export const heldStraight = <P extends SteerPart>(parts: readonly P[], ids: readonly string[]): P[] =>
  parts.map(p => (ids.includes(p.id) ? {...p, steeringEnabled: false} : p));
/**
 * After a cabin came to the craft that looks the other way than what was there: the wheels that were set to roll straight
 * because they were behind (steerByFront) are in front now, and change with the others. Null when nothing changes.
 */
export function steerTurned<P extends SteerPart>(
  parts: readonly P[],
  before: readonly SteerPart[]
): P[] | null {
  if (!before.length || wayAhead(before).dot(wayAhead(parts)) > -0.5) return null;
  const {front, rear} = ends(parts);
  if (
    !front.length ||
    !front.every(p => p.steeringEnabled === false) ||
    !rear.length ||
    !rear.every(p => p.steeringEnabled === undefined)
  )
    return null;
  return parts.map(p => {
    if (rear.includes(p)) return {...p, steeringEnabled: false};
    if (!front.includes(p)) return p;
    const free = {...p};
    delete free.steeringEnabled;
    return free;
  });
}
/**
 * After `placed` has come to the craft: with wheels in front that steer, those behind roll straight, unless the player has
 * set their steering himself. Null when there is nothing to change.
 */
export function steerByFront<P extends SteerPart>(
  parts: readonly P[],
  placed: readonly string[]
): P[] | null {
  if (!parts.some(p => placed.includes(p.id) && spec(p).wheel && spec(p).steer)) return null;
  const crab = crabWheels(parts).filter(id => parts.find(p => p.id === id)?.steeringEnabled === undefined);
  return crab.length ? heldStraight(parts, crab) : null;
}
