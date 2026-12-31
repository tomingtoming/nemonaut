// The ring that parts a ship in two and holds the halves on three cables while they turn round each other (catalog.ts
// winchRing): where its cables, its yoke and its hinge are, and what of a craft would be in their way. All in the ring's own
// frame, +Y towards the crew part, the halves parting at y = 0. The model has the same places (generate_hero_hull.py). Pure.
import * as T from 'three';
import {spec, type Part, type PartVector} from './catalog.js';
import {partRotation} from './part-frame.js';
import type {Shaped} from './shape.js';

/** Height of the trunnions, on which the crew part turns in the yoke about X. */
export const HINGE = 0.25;
/** How far from the axis the cables run, and at which angles from X towards Z. The yoke is open towards +Z. */
export const CABLE_RADIUS = 2.25;
export const CABLE_ANGLES: readonly number[] = [24, 156, 270].map(a => (a * Math.PI) / 180);
/** Where the cables leave the winches' eyes, and where they hold the yoke while the ring is closed. */
export const EYE = 0,
  SOCKET = 0.04;
const on = (angle: number, y: number): PartVector => [
  CABLE_RADIUS * Math.cos(angle),
  y,
  CABLE_RADIUS * Math.sin(angle)
];
export const WINCHES: readonly PartVector[] = CABLE_ANGLES.map(a => on(a, EYE));
export const isWinchRing = (p: Shaped): boolean => !!spec(p).winch;

type Placed = Pick<Part, 'id' | 'type' | 'shape' | 'p' | 'r' | 'parent' | 'attachment'>;
/** The parts on the crew's side of a ring: what hangs on it by its upper face, or what it hangs on by that face. */
export function crewSide<P extends Placed>(parts: readonly P[], ring: P): P[] {
  const under = (id: string): Set<string> => {
      const ids = new Set([id]);
      for (let grown = true; grown;) {
        grown = false;
        for (const p of parts)
          if (p.parent && ids.has(p.parent) && !ids.has(p.id)) {
            ids.add(p.id);
            grown = true;
          }
      }
      return ids;
    },
    own = under(ring.id);
  if (ring.parent && ring.attachment?.ownNode !== 1) return parts.filter(p => !own.has(p.id));
  const upper = parts.filter(p => p.parent === ring.id && p.attachment?.parentNode === 0),
    ids = new Set(upper.flatMap(p => [...under(p.id)]));
  return parts.filter(p => ids.has(p.id));
}
/** Room (m) a cable or the yoke wants round its middle line. */
const ROOM = 0.06;
/** Whether a point of the part's own frame lies in it, wings open: round parts as they are, others as their box. */
function holds(p: Placed, at: T.Vector3): boolean {
  const {size, stackDiameters, surfaceRound} = spec(p),
    y = at.y / (size[1] / 2 + ROOM);
  if (Math.abs(y) > 1) return false;
  if (p.shape?.kind === 'body') {
    const {front, rear} = p.shape,
      k = (y + 1) / 2;
    return (
      Math.hypot(
        at.x / ((rear.w + (front.w - rear.w) * k) / 2 + ROOM),
        at.z / ((rear.h + (front.h - rear.h) * k) / 2 + ROOM)
      ) < 1
    );
  }
  const x = size[0] / 2 + ROOM,
    z = size[2] / 2 + ROOM;
  return stackDiameters || surfaceRound
    ? Math.hypot(at.x / x, at.z / z) < 1
    : Math.abs(at.x) < x && Math.abs(at.z) < z;
}
/**
 * The parts that would meet a cable or the yoke: of the crew part while it turns half round and at rest, and of the other
 * half where it stands in a cable's way. Empty when the ship can part.
 */
export function inTheWay(parts: readonly Placed[], ring: Placed): string[] {
  const length = spec(ring).winch?.cable ?? 0;
  const crew = new Set(crewSide(parts, ring).map(p => p.id)),
    own = partRotation(ring).invert(),
    found = new Set<string>(),
    others = parts
      .filter(p => p.id !== ring.id)
      .map(p => {
        const at = new T.Vector3(...p.p).sub(new T.Vector3(...ring.p)).applyQuaternion(own),
          reach = Math.hypot(...spec(p).size) / 2;
        return {p, at, reach, back: partRotation(p).invert().multiply(partRotation(ring))};
      }),
    point = new T.Vector3(),
    X = new T.Vector3(1, 0, 0);
  const test = (list: typeof others, x: number, y: number, z: number, turn: number): void => {
    // As the crew part sees it when it has turned so far about its hinge.
    point.set(x, y - HINGE, z).applyAxisAngle(X, -turn);
    point.y += HINGE;
    for (const {p, at, reach, back} of list) {
      if (found.has(p.id) || at.distanceToSquared(point) > (reach + ROOM) ** 2) continue;
      if (holds(p, point.clone().sub(at).applyQuaternion(back))) found.add(p.id);
    }
  };
  const inside = others.filter(o => crew.has(o.p.id)),
    outside = others.filter(o => !crew.has(o.p.id)),
    long = Math.max(0, ...inside.map(o => o.at.length() + o.reach));
  for (let degrees = 0; degrees <= 180; degrees += 4) {
    const turn = (degrees * Math.PI) / 180;
    for (const [x, , z] of WINCHES)
      for (let down = 0.1; down < long; down += 0.1) test(inside, x, HINGE - down, z, turn);
    // The yoke, from one tip round the back to the other.
    for (let a = CABLE_ANGLES[1]; a <= CABLE_ANGLES[0] + 2 * Math.PI + 1e-9; a += Math.PI / 45)
      test(inside, CABLE_RADIUS * Math.cos(a), HINGE, CABLE_RADIUS * Math.sin(a), turn);
  }
  for (const [x, , z] of WINCHES) for (let up = 0.1; up < length; up += 0.1) test(outside, x, up, z, 0);
  return [...found];
}
