// A craft taken apart at one of its joints and put together again. A design is a tree that hangs from the part that was
// placed first; which side of a joint that part is on does not matter to somebody who wants the upper or the lower half
// out of the way. So the tree can be hung from another part, a half is taken off either way, and it knows where it came
// from. Pure; workshop-apart.ts does it in the hall.
import * as T from 'three';
import type {PartBranch} from './assembly-branch.js';
import {nodeAvailable, nodePose, occupiedNodes} from './attachment-nodes.js';
import {nodes, spec} from './catalog.js';
import {descendants, type FlightPart} from './core.js';
import {jointOnParent, type StackJoint} from './insert-between.js';
import {isStackEnd} from './node-pick.js';
import {closedEnd} from './shape-fit.js';
import {normalizeSymmetry, symmetryTargets, transformSymmetryFrames} from './symmetry.js';
import type {SymmetrySet} from './symmetry-number.js';

/** Where a piece laid aside came from: which of its ends stood on which end of the craft. */
export interface Home {
  own: string;
  ownNode: number;
  on: string;
  onNode: number;
  /** The end it hung on, in the hall: its place and the way it looks. */
  at: number[];
  way: number[];
  /** On a skin, where there are no ends (nodes -1): its place on the part it stood on, a matrix. */
  place?: number[];
  /** The two were ports, coupled. */
  docked?: boolean;
  /** The part the whole craft hung from, and the order of its parts. */
  root: string;
  order: string[];
  /** The symmetric sets that were parted by it: every member as it stood, with its mark. */
  sets?: Member[];
}
/** A part of a symmetric set, where it stood. */
type Member = Pick<FlightPart, 'id' | 'p' | 'r'> & {group: string; frame?: number[]};
export interface AsidePiece extends PartBranch {
  home?: Home;
  /** It stands for a whole symmetric set: its number, the others as they stood, and the parts these stood on. */
  set?: SymmetrySet;
  others?: {parts: FlightPart[]; on: Pick<FlightPart, 'id' | 'p' | 'r'>[]};
}
/** The joint at which a neighbour of a part stands, end to end, seen from the part. */
interface Neighbour {
  id: string;
  /** The end of the part itself and that of the neighbour. */
  node: number;
  other: number;
  joint: StackJoint;
}
export function stackNeighbours(parts: readonly FlightPart[], id: string): Neighbour[] {
  return parts.flatMap((p): Neighbour[] => {
    if (p.id !== id && p.parent !== id) return [];
    const joint = jointOnParent(parts, p);
    if (!joint) return [];
    return joint.child === id
      ? [{id: joint.parent, node: joint.childNode, other: joint.parentNode, joint}]
      : [{id: joint.child, node: joint.parentNode, other: joint.childNode, joint}];
  });
}
/** The parts on the way from a part to the one its craft hangs from, itself first. */
function wayToRoot(parts: readonly FlightPart[], id: string): FlightPart[] {
  const byId = new Map(parts.map(p => [p.id, p])),
    way: FlightPart[] = [];
  for (let p = byId.get(id); p && way.length <= parts.length; p = p.parent ? byId.get(p.parent) : undefined)
    way.push(p);
  return way;
}
export const rootOf = (parts: readonly FlightPart[], id: string): string =>
  wayToRoot(parts, id).at(-1)?.id ?? id;
/**
 * The same craft hung from another part; the parts stay where they are. Null where a part on the way stands on a skin:
 * the hull does not hang from its fin.
 */
export function hungFrom(parts: readonly FlightPart[], id: string): FlightPart[] | null {
  const way = wayToRoot(parts, id),
    turned = new Map<string, Pick<FlightPart, 'parent' | 'attachment'>>();
  if (!way.length) return null;
  turned.set(id, {parent: null, attachment: {mode: 'free'}});
  for (const [i, parent] of way.slice(1).entries()) {
    const child = way[i],
      joint = jointOnParent(parts, child);
    if (!joint) return null;
    turned.set(parent.id, {
      parent: child.id,
      attachment: {mode: 'node', parentNode: joint.childNode, ownNode: joint.parentNode}
    });
  }
  return parts.map(p => {
    const now = turned.get(p.id);
    return now && way.length > 1 ? {...p, ...now} : p;
  });
}
/** Which way an end of a part looks in the hall: up or ahead (1), down or back (-1), or to a side (0). */
export function endWay(p: FlightPart, node: number): {to: 1 | -1 | 0; upright: boolean} {
  const {normal} = nodePose(p, node),
    upright = Math.abs(normal.y) >= Math.abs(normal.z),
    along = upright ? normal.y : normal.z;
  return {to: Math.abs(along) > 0.7 ? (along > 0 ? 1 : -1) : 0, upright};
}
/** What comes off a craft "from here on": the parts, and the joint that opens. */
export interface Half {
  ids: Set<string>;
  joint: StackJoint;
  /** Up and down, or (a craft that lies) ahead and back. */
  upright: boolean;
}
/**
 * The half of a craft from a part on, to its upper (1) or its lower (-1) end, the part included. A ring that parts two
 * stages goes with the lower one either way, as it does in flight. Null where nothing is left on the other side.
 */
export function halfFrom(parts: readonly FlightPart[], id: string, to: 1 | -1): Half | null {
  const part = parts.find(p => p.id === id);
  if (!part) return null;
  const ring = !!spec(part).decoupler && !spec(part).thrust,
    ends = stackNeighbours(parts, id).map(n => ({...n, ...endWay(part, n.node)})),
    // It opens on the far side of the part; over a ring, right at it.
    cut = ends.find(n => n.to === (ring ? 1 : -to));
  if (!cut) return null;
  const {joint} = cut,
    far = descendants(parts, joint.child),
    keepsPart = to === 1 && ring ? cut.id : id,
    ids = far.has(keepsPart) ? far : new Set(parts.filter(p => !far.has(p.id)).map(p => p.id));
  // From a part at the side of the craft "from here up" is not half of the craft.
  if (!far.has(keepsPart)) {
    const way = wayToRoot(parts, keepsPart);
    if (way.slice(0, -1).some(p => !jointOnParent(parts, p))) return null;
  }
  return ids.size && ids.size < parts.length ? {ids, joint, upright: cut.upright} : null;
}
const placeOf = (p: Pick<FlightPart, 'p' | 'r'>): T.Matrix4 =>
  new T.Matrix4().compose(
    new T.Vector3(...p.p),
    new T.Quaternion().setFromEuler(new T.Euler(...p.r)),
    new T.Vector3(1, 1, 1)
  );
/** Where a part hangs, for what is taken off with it; null for the part the whole craft hangs from. */
export function homeOf(parts: readonly FlightPart[], id: string): Home | null {
  const p = parts.find(q => q.id === id),
    parent = parts.find(q => q.id === p?.parent);
  if (!p || !parent) return null;
  const joint = jointOnParent(parts, p),
    rest = {own: id, on: parent.id, root: rootOf(parts, id), order: parts.map(q => q.id)};
  if (joint) {
    const {position, normal} = nodePose(parent, joint.parentNode);
    return {
      ...rest,
      ownNode: joint.childNode,
      onNode: joint.parentNode,
      at: position.toArray(),
      way: normal.toArray()
    };
  }
  return {
    ...rest,
    ownNode: -1,
    onNode: -1,
    at: [...p.p],
    way: [0, 0, 0],
    place: placeOf(parent).invert().multiply(placeOf(p)).toArray()
  };
}
/** The same home for parts that have got new names. */
export function homeNamed(home: Home, names: ReadonlyMap<string, string>): Home {
  const now = (id: string) => names.get(id) ?? id;
  return {
    ...home,
    own: now(home.own),
    root: now(home.root),
    order: home.order.map(now),
    ...(home.sets && {sets: home.sets.map(m => ({...m, id: now(m.id)}))})
  };
}
/** The members of every symmetric set that has some parts among `ids` and some not. */
function parted(parts: readonly FlightPart[], ids: ReadonlySet<string>): Member[] {
  const inside = (p: FlightPart) => ids.has(p.id),
    both = new Set(
      parts
        .filter(inside)
        .flatMap(({symmetryGroup: g}) =>
          g && parts.some(p => p.symmetryGroup === g && !inside(p)) ? [g] : []
        )
    );
  return parts.flatMap(({id, p, r, symmetryGroup: group, symmetryFrame: frame}) =>
    group && both.has(group) ? [{id, p: [...p], r: [...r], group, ...(frame && {frame: [...frame]})}] : []
  );
}
const SAME = 1e-6;
/** Sets that were parted are sets again, where every member is there and stands as it stood. */
function rejoined(parts: FlightPart[], sets: readonly Member[]): FlightPart[] {
  const byId = new Map(parts.map(p => [p.id, p])),
    turn = (r: readonly number[]) => new T.Quaternion().setFromEuler(new T.Euler(r[0], r[1], r[2])),
    still = ({id, p, r}: Member) => {
      const now = byId.get(id);
      return !!now && now.p.every((v, i) => Math.abs(v - p[i]) < SAME) && turn(now.r).angleTo(turn(r)) < 1e-4;
    };
  for (const group of new Set(sets.map(m => m.group))) {
    const members = sets.filter(m => m.group === group);
    if (!members.every(still)) continue;
    for (const {id, frame, p: at, r} of members) {
      const p = byId.get(id);
      if (!p) continue;
      // (To the last digit.)
      Object.assign(p, {p: [...at], r: [...r]});
      p.symmetryGroup = group;
      if (frame) p.symmetryFrame = [...frame];
    }
  }
  return parts;
}
/** Takes parts off that hold together by one joint: what stays, and the piece, hung from its part at the joint. */
export function takeOff(
  parts: readonly FlightPart[],
  ids: ReadonlySet<string>,
  joint: StackJoint | null,
  id: string
): {stays: FlightPart[]; piece: AsidePiece} {
  const all = structuredClone([...parts]),
    root = rootOf(parts, id),
    child = joint?.child ?? id,
    lower = !!joint && !ids.has(joint.child),
    own = joint && lower ? joint.parent : child,
    under = joint && lower ? all.find(p => p.id === joint.child) : undefined,
    end = joint && under && nodePose(under, joint.childNode),
    home: Home | null =
      joint && end
        ? {
            own,
            ownNode: joint.parentNode,
            on: joint.child,
            onNode: joint.childNode,
            at: end.position.toArray(),
            way: end.normal.toArray(),
            root,
            order: parts.map(p => p.id)
          }
        : homeOf(parts, child),
    port = all.find(p => p.id === home?.own);
  if (home && port?.dockPartner === home.on) home.docked = true;
  const sets = parted(parts, ids);
  if (home && sets.length) home.sets = sets;
  for (const p of all) {
    if (p.dockPartner && ids.has(p.id) !== ids.has(p.dockPartner)) delete p.dockPartner;
    if (p.id === child) Object.assign(p, {parent: null, attachment: {mode: 'free'}});
  }
  const taken = all.filter(p => ids.has(p.id)),
    piece = hungFrom(taken, own) ?? taken;
  return {
    stays: normalizeSymmetry(all.filter(p => !ids.has(p.id))),
    piece: {
      rootId: piece.find(p => !p.parent)?.id ?? own,
      parts: normalizeSymmetry(structuredClone(piece)),
      ...(home && {home})
    }
  };
}
/** Takes a part off with all that is on it, and its counterparts with it; they come back together. */
export function takeOffSet(
  parts: readonly FlightPart[],
  id: string,
  joint: StackJoint | null,
  set: SymmetrySet | null
): {stays: FlightPart[]; piece: AsidePiece} {
  const {stays, piece} = takeOff(parts, descendants(parts, id), joint, id),
    twins = symmetryTargets(parts, id).filter(p => p.id !== id),
    gone = new Set(twins.flatMap(p => [...descendants(parts, p.id)])),
    on = new Set(twins.map(p => p.parent));
  if (!set || !twins.length) return {stays, piece};
  return {
    stays: normalizeSymmetry(stays.filter(p => !gone.has(p.id))),
    piece: {
      ...piece,
      set,
      others: structuredClone({
        parts: parts.filter(p => gone.has(p.id)),
        on: parts.flatMap(p => (on.has(p.id) ? [{id: p.id, p: p.p, r: p.r}] : []))
      })
    }
  };
}
/** The craft with the others of a set back where they stood; null where what they stood on has gone or moved. */
function withOthers(parts: readonly FlightPart[], others: AsidePiece['others']): FlightPart[] | null {
  if (!others) return null;
  const still = others.on.every(o =>
    parts.some(
      p => p.id === o.id && [...p.p, ...p.r].every((v, i) => Math.abs(v - [...o.p, ...o.r][i]) < SAME)
    )
  );
  return still && !others.parts.some(o => parts.some(p => p.id === o.id))
    ? [...parts, ...structuredClone(others.parts)]
    : null;
}
export interface EndAt {
  id: string;
  node: number;
}
/**
 * The end a piece goes back on: where it stood; if something has been put there meanwhile, the end of that; if the part it
 * stood on is gone, the outermost free end that looks the same way.
 */
export function homeEnd(parts: readonly FlightPart[], {on, onNode, at, way, place}: Home): EndAt | null {
  if (place) return parts.some(p => p.id === on) ? {id: on, node: -1} : null;
  const used = occupiedNodes(parts),
    free = (p: FlightPart, node: number) =>
      isStackEnd(p, node) && !closedEnd(p, node) && nodeAvailable(used, p.id, node),
    looks = new T.Vector3(...way);
  let end: EndAt | null = {id: on, node: onNode};
  for (let i = 0; end && i <= parts.length; i++) {
    const {id, node}: EndAt = end,
      p = parts.find(q => q.id === id);
    if (!p || !nodes(p)[node]) break;
    if (free(p, node)) return end;
    const next: Neighbour | undefined = stackNeighbours(parts, id).find(n => n.node === node),
      then: FlightPart | undefined = next && parts.find(q => q.id === next.id);
    end = next && then && isStackEnd(then, 1 - next.other) ? {id: next.id, node: 1 - next.other} : null;
  }
  const from = new T.Vector3(...at),
    ends = parts.flatMap(p =>
      nodes(p).flatMap((_, node) => {
        if (!free(p, node)) return [];
        const {position, normal} = nodePose(p, node),
          off = position.clone().sub(from),
          far = off.dot(looks);
        // (On the same line through the craft.)
        return normal.dot(looks) > 0.99 && off.addScaledVector(looks, -far).length() < 0.05
          ? [{id: p.id, node, far}]
          : [];
      })
    );
  return ends.sort((a, b) => b.far - a.far)[0] ?? null;
}
/** Hangs the craft from the part it hung from before, or from one that steers it, and puts its parts in the old order. */
export function asBefore(parts: FlightPart[], root: string, order: readonly string[] = []): FlightPart[] {
  const now = parts.find(p => !p.parent),
    wanted = [root, ...parts.filter(p => spec(p).control).map(p => p.id)].filter(id =>
      parts.some(p => p.id === id)
    );
  let next = parts;
  if (now && now.id !== root)
    for (const id of wanted) {
      if (id === now.id) break;
      const turned = hungFrom(parts, id);
      if (!turned) continue;
      next = turned;
      break;
    }
  const at = new Map(order.map((id, i) => [id, i]));
  return next
    .map((p, i) => ({p, i: at.get(p.id) ?? order.length + i}))
    .sort((a, b) => a.i - b.i)
    .map(({p}) => p);
}
function move(parts: FlightPart[], motion: T.Matrix4) {
  const turn = new T.Quaternion().setFromRotationMatrix(motion),
    turns = Math.abs(turn.w) < 1 - 1e-12;
  for (const p of parts) {
    p.p = new T.Vector3(...p.p).applyMatrix4(motion).toArray();
    if (turns) {
      const e = new T.Euler().setFromQuaternion(
        turn.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(...p.r)))
      );
      p.r = [e.x, e.y, e.z];
    }
  }
  transformSymmetryFrames(parts, motion);
}
/** Puts a piece back on the end it came from; the parts keep their names. Null where there is no such end any more. */
export function putBack(
  parts: readonly FlightPart[],
  {others, ...piece}: AsidePiece
): {parts: FlightPart[]; end: EndAt} | null {
  const all = withOthers(parts, others),
    back = all && putBack(all, piece);
  // (The others belong where they stood only if this one is back there too.)
  if (back && back.end.id === piece.home?.on && back.end.node === piece.home.onNode) return back;
  const {home} = piece,
    end = home && homeEnd(parts, home),
    on = end && parts.find(p => p.id === end.id),
    taken = structuredClone(piece.parts),
    own = taken.find(p => p.id === home?.own);
  if (
    !home ||
    !end ||
    !on ||
    !own ||
    own.id !== piece.rootId ||
    parts.some(p => taken.some(q => q.id === p.id))
  )
    return null;
  const joined = (): {parts: FlightPart[]; end: EndAt} => ({
    parts: asBefore(
      rejoined([...structuredClone([...parts]), ...taken], home.sets ?? []),
      home.root,
      home.order
    ),
    end
  });
  own.parent = on.id;
  if (home.place) {
    // On the skin where it stood, wherever its part is now.
    const goal = placeOf(on).multiply(new T.Matrix4().fromArray(home.place)),
      motion = goal.multiply(placeOf(own).invert());
    move(taken, motion);
    own.attachment = {mode: 'surface'};
    return joined();
  }
  const to = nodePose(on, end.node),
    from = nodePose(own, home.ownNode),
    turn = new T.Matrix4().makeRotationFromQuaternion(
      new T.Quaternion().setFromUnitVectors(from.normal, to.normal.clone().negate())
    ),
    straight = from.normal.dot(to.normal) < -1 + 1e-9,
    motion = new T.Matrix4()
      .makeTranslation(to.position)
      .multiply(straight ? new T.Matrix4() : turn)
      .multiply(new T.Matrix4().makeTranslation(from.position.clone().negate()));
  // (Where nothing has moved, not even by the last digit.)
  if (!straight || to.position.distanceTo(from.position) > 1e-9) move(taken, motion);
  own.attachment = {mode: 'node', parentNode: end.node, ownNode: home.ownNode};
  const made = joined(),
    [a, b] = [own.id, on.id].map(id => made.parts.find(p => p.id === id));
  if (home.docked && a && b && on.id === home.on) [a.dockPartner, b.dockPartner] = [b.id, a.id];
  return made;
}
