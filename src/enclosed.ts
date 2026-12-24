// Parts that nobody can see because they stand inside something closed: the payload between two halves of a fairing,
// the engine in an interstage, the load of a hold with its doors shut. They are not drawn (detail-levels.ts); in
// everything else they are there. Pure: from the parts alone.
import * as T from 'three';
import {spec, type Part} from './catalog.js';
import {foldedBox, isFolded} from './solar-wings.js';
import {partRotation} from './part-frame.js';
import {bodySkin, shellAxis, shellSkin, type BodySkin} from './shape-skin.js';

type Vessel = readonly (Part & {cargoOpen?: boolean})[];
const placeOf = (p: Pick<Part, 'p' | 'r'>): T.Matrix4 =>
  new T.Matrix4().compose(new T.Vector3(...p.p), partRotation(p), new T.Vector3(1, 1, 1));
/** Something closed all round: its inner room as a skin, and the matrix from the craft's axes to the skin's. */
interface Room {
  skin: BodySkin;
  toOwn: T.Matrix4;
  /** The parts that make it. */
  walls: ReadonlySet<string>;
}
function rooms(parts: Vessel): Room[] {
  const found: Room[] = [];
  for (const p of parts) {
    const {shape} = p;
    if (shape?.kind === 'body' && shape.use === 'bay' && !p.cargoOpen)
      found.push({skin: bodySkin(shape), toOwn: placeOf(p).invert(), walls: new Set([p.id])});
    if (shape?.kind !== 'shell' || shape.form === 'skirt') continue;
    const toOwn = placeOf(p).invert(),
      skin = shellSkin(shape);
    if (shape.form === 'fairing') {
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
    // An interstage is closed where the stages above and below fill its two ends.
    const closed = [1, -1].every(end =>
      parts.some(q => {
        if (q === p || (q.shape?.kind !== 'body' && !spec(q).stackDiameters)) return false;
        const at = new T.Vector3(...q.p).applyMatrix4(toOwn),
          size = spec(q).size,
          wide = end > 0 ? shape.front.w : shape.rear.w;
        return (
          Math.hypot(at.x, at.z) < 0.05 &&
          Math.abs(end * at.y - shape.length / 2 - size[1] / 2) < 0.05 &&
          size[0] > 0.96 * wide
        );
      })
    );
    if (closed) found.push({skin, toOwn, walls: new Set([p.id])});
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
      const own = toOwn.clone().multiply(placeOf(p)),
        [w, h, d] = isFolded(p) ? foldedBox(p.type).size : spec(p).size;
      if (isFolded(p)) own.multiply(new T.Matrix4().makeTranslation(...foldedBox(p.type).center));
      let inside = true;
      for (let i = 0; i < 8 && inside; i++) {
        corner.set(i & 1 ? w / 2 : -w / 2, i & 2 ? h / 2 : -h / 2, i & 4 ? d / 2 : -d / 2).applyMatrix4(own);
        // A round part fills no more of its box's corners than this.
        const round = 0.75;
        inside =
          Math.abs(corner.y) < half &&
          skin.locate(
            corner.set(
              corner.x * round + own.elements[12] * (1 - round),
              corner.y,
              corner.z * round + own.elements[14] * (1 - round)
            )
          ).out < 0;
      }
      if (inside) hidden.add(p.id);
    }
  }
  return hidden;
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
