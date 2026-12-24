// Parts that nobody can see because they stand inside something closed: the payload between two halves of a fairing,
// the engine in an interstage, the load of a hold with its doors shut. They are not drawn (detail-levels.ts); in
// everything else they are there. Pure: from the parts alone.
import * as T from 'three';
import type {CargoBox} from './cargo-geometry.js';
import {spec, type Part} from './catalog.js';
import {foldedBox, isFolded} from './solar-wings.js';
import {canStow, stowedFoot, stowPose} from './leg-stow.js';
import {shellStack} from './shell-stack.js';
import {petalShroud} from './shroud-petals.js';
import {partRotation} from './part-frame.js';
import {bodySkin, shellAxis, shellSkin, type BodySkin} from './shape-skin.js';

type Vessel = readonly (Part & {cargoOpen?: boolean})[];
const placeOf = (p: Pick<Part, 'p' | 'r'>): T.Matrix4 =>
  new T.Matrix4().compose(new T.Vector3(...p.p), partRotation(p), new T.Vector3(1, 1, 1));
/** Something closed all round: its inner room as a skin, and the matrix from the craft's axes to the skin's. */
interface Room {
  skin: Pick<BodySkin, 'locate'> & {size: readonly number[]};
  toOwn: T.Matrix4;
  /** The parts that make it. */
  walls: ReadonlySet<string>;
}
/** `open`: those that gape at an end as well. */
function rooms(parts: Vessel, open = false): Room[] {
  const found: Room[] = [];
  for (const p of parts) {
    const {shape} = p;
    if (shape?.kind === 'body' && shape.use === 'bay' && !p.cargoOpen)
      found.push({skin: bodySkin(shape), toOwn: placeOf(p).invert(), walls: new Set([p.id])});
    if (shape?.kind !== 'shell' || shape.form === 'skirt') continue;
    const toOwn = placeOf(p).invert();
    if (shape.form === 'fairing') {
      const skin = shellSkin(shape);
      // Its other half, face to face about the axis of the stack.
      toOwn.premultiply(new T.Matrix4().makeTranslation(-shellAxis(shape), 0, 0));
      const half = shape,
        other = parts.find(q => {
          if (
            q === p ||
            q.shape?.kind !== 'shell' ||
            q.shape.form !== 'fairing' ||
            q.shape.length !== half.length
          )
            return false;
          const e = toOwn.clone().multiply(placeOf(q)).elements;
          return (
            e[0] < -0.999 &&
            e[5] > 0.999 &&
            Math.abs(e[12] - half.front.w / 4 + half.front.w / 2) < 0.02 &&
            Math.abs(e[13]) < 0.02
          );
        });
      if (other) found.push({skin, toOwn, walls: new Set([p.id, other.id])});
      continue;
    }
    // Walls that stand on each other are one room: told of once, for the lowest.
    const stack = shellStack(parts, p),
      low = stack[0],
      high = stack[stack.length - 1];
    if (low.id !== p.id) continue;
    const height = stack.reduce((sum, s) => sum + s.shape.length, 0),
      middle = (height - low.shape.length) / 2,
      one = stack.map(s => ({at: s.over - middle, half: s.shape.length / 2, skin: shellSkin(s.shape)})),
      skin =
        stack.length === 1
          ? shellSkin(shape)
          : {
              size: [shape.rear.w, height, shape.rear.h],
              locate(v: T.Vector3) {
                const wall = one.find(w => v.y < w.at + w.half) ?? one[one.length - 1];
                return wall.skin.locate(v.clone().setY(v.y - wall.at));
              }
            };
    toOwn.premultiply(new T.Matrix4().makeTranslation(0, -middle, 0));
    // An interstage is closed where the stages above and below fill its two ends.
    const closed = [1, -1].every(end =>
      parts.some(q => {
        if (q === p || (q.shape?.kind !== 'body' && !spec(q).stackDiameters)) return false;
        const at = new T.Vector3(...q.p).applyMatrix4(toOwn),
          size = spec(q).size,
          wide = end > 0 ? high.shape.front.w : shape.rear.w;
        // Or a stage reaches in through the opening and fills it with its shoulder.
        const across = (end * height) / 2 - at.y;
        if (
          q.shape?.kind === 'body' &&
          Math.hypot(at.x, at.z) < 0.05 &&
          Math.abs(across) < size[1] / 2 &&
          bodySkin(q.shape).at(across).w > 0.94 * wide
        )
          return true;
        return (
          Math.hypot(at.x, at.z) < 0.05 &&
          Math.abs(end * at.y - height / 2 - size[1] / 2) < 0.05 &&
          size[0] > 0.96 * wide
        );
      })
    );
    if (closed || open) found.push({skin, toOwn, walls: new Set(stack.map(s => s.id))});
  }
  return found;
}
/** Ids of the parts of a vessel that stand wholly inside something closed. */
export function enclosedParts(parts: Vessel): Set<string> {
  const hidden = new Set<string>(),
    corner = new T.Vector3();
  for (const {skin, toOwn, walls} of rooms(parts)) {
    const half = skin.size[1] / 2 + 0.03;
    for (const p of parts) {
      if (walls.has(p.id) || hidden.has(p.id)) continue;
      // Wings and what unfolds reach beyond their boxes: only what is drawn within its box is judged by it.
      if (p.shape?.kind === 'wing' || spec(p).leg || spec(p).wheel) continue;
      const own = toOwn.clone().multiply(placeOf(p));
      let boxes: CargoBox[] = [isFolded(p) ? foldedBox(p.type) : {center: [0, 0, 0], size: spec(p).size}];
      // A lander's leg is folded in there, and fills little of the box around it.
      if (canStow(p)) {
        own.multiply(stowPose(p));
        boxes = spec(p).collisionBoxes ?? boxes;
      }
      const inside = boxes.every(
        ({center, size: [w = 0, h = 0, d = 0], rotation: [x = 0, y = 0, z = 0] = []}) => {
          const box = own
            .clone()
            .multiply(new T.Matrix4().makeTranslation(new T.Vector3().fromArray(center)));
          box.multiply(new T.Matrix4().makeRotationFromEuler(new T.Euler(x, y, z)));
          for (let i = 0; i < 8; i++) {
            corner
              .set(i & 1 ? w / 2 : -w / 2, i & 2 ? h / 2 : -h / 2, i & 4 ? d / 2 : -d / 2)
              .applyMatrix4(box);
            // A round part fills no more of its box's corners than this.
            const round = 0.75;
            if (Math.abs(corner.y) >= half) return false;
            corner.x = corner.x * round + box.elements[12] * (1 - round);
            corner.z = corner.z * round + box.elements[14] * (1 - round);
            if (skin.locate(corner).out >= 0) return false;
          }
          return true;
        }
      );
      if (inside) hidden.add(p.id);
    }
  }
  return hidden;
}
/** What a player is told whose solar wing has no room to open. */
export const SHUT_IN = '太陽翼は閉じた中にあります。フェアリングを外すか、荷室の扉を開いてください';
/** Ids of the folded solar wings that cannot open: something closed stands round them (all, or of these ids). */
export const wingsShutIn = (parts: Vessel): ReadonlySet<string> => {
  const folded = parts.filter(isFolded);
  if (!folded.length) return new Set();
  const shut = enclosedParts(parts);
  return new Set(folded.map(p => p.id).filter(id => shut.has(id)));
};
/**
 * How far (m) a part that is carried inside something closed comes through its walls; not positive when it stays inside
 * or is not carried there. `points`: its surface in its own axes, x y z after each other.
 */
export function payloadThroughShell(parts: Vessel, p: Part, points: ArrayLike<number>): number {
  let most = -Infinity;
  const at = new T.Vector3();
  for (const {skin, toOwn, walls} of rooms(parts, true)) {
    if (walls.has(p.id)) continue;
    const half = skin.size[1] / 2,
      own = toOwn.clone().multiply(placeOf(p));
    // What stands on the shell is not carried in it, and landing gear draws up beside a hold.
    if (spec(p).leg || spec(p).wheel) continue;
    if (p.parent && walls.has(p.parent) && p.attachment?.mode === 'surface') continue;
    let out = -Infinity,
      inside = false;
    for (let i = 0; i < points.length; i += 3) {
      at.set(points[i], points[i + 1], points[i + 2]).applyMatrix4(own);
      // What closes the room at its ends stands in the opening, not in the room.
      if (Math.abs(at.y) > half - 0.05) continue;
      const beyond = skin.locate(at).out;
      inside ||= beyond < -0.1;
      out = Math.max(out, beyond);
    }
    if (inside) most = Math.max(most, out);
  }
  return most;
}
/** Whether lander legs are folded now: those that stand inside something closed. */
export const stowedLeg = (parts: Vessel, p: Part): boolean => canStow(p) && hiddenIn(parts).has(p.id);
interface Placed {
  parts: Vessel;
  pos: T.Vector3;
  q: T.Quaternion;
}
/** Height (m) over its foot at which the petals of an opened shroud are clear of legs that swing out. */
const CLEAR = 1.2;
/** Whether a shell that has been let go is still about the foot of a craft's folded leg: it would swing through it. */
export function shellAbout(f: Placed & {detached: readonly Placed[]}, p: Part): boolean {
  const foot = stowedFoot(p).applyMatrix4(placeOf(p)).applyQuaternion(f.q).add(f.pos);
  return f.detached.some(v => {
    if (v.pos.distanceToSquared(f.pos) > 900) return false;
    const at = foot.clone().sub(v.pos).applyQuaternion(v.q.clone().invert());
    return rooms(v.parts, true).some(({skin, toOwn, walls}) => {
      const own = at.clone().applyMatrix4(toOwn);
      // One that opens in petals is out of the way but for its foot.
      if (own.y > CLEAR - skin.size[1] / 2 && v.parts.some(q => walls.has(q.id) && petalShroud(v.parts, q)))
        return false;
      if (Math.abs(own.y) > skin.size[1] / 2 + 0.3) return false;
      own.y = T.MathUtils.clamp(own.y, -skin.size[1] / 2, skin.size[1] / 2);
      return skin.locate(own).out < 0.3;
    });
  });
}
const known = new WeakMap<Vessel, {state: number; hidden: ReadonlySet<string>}>();
/** A number that changes when a part comes, goes, moves or is reshaped, or a hold is opened. */
function stateOf(parts: Vessel): number {
  let sum = parts.length;
  const add = (v: number) => (sum = (sum * 31 + v) % 1e9);
  for (const {p, r, shape, cargoOpen, solarOpen} of parts) {
    for (const v of p) add(v);
    for (const v of r) add(v);
    add((cargoOpen ? 1 : 0) + (solarOpen === false ? 2 : 0));
    if (shape?.kind === 'body' || shape?.kind === 'shell')
      add(shape.length + 7 * shape.front.w + 11 * shape.rear.w);
  }
  return sum;
}
/** The same, reckoned anew when the vessel has changed. */
export function hiddenIn(parts: Vessel): ReadonlySet<string> {
  const state = stateOf(parts);
  let entry = known.get(parts);
  if (entry?.state !== state) known.set(parts, (entry = {state, hidden: enclosedParts(parts)}));
  return entry.hidden;
}
