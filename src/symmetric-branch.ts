// Several parts moved or copied at once with their symmetry: a sub-assembly put down as a set around the
// craft (four boosters from one), and a part of a set taken to another place, its counterparts following it.
// Pure; workshop-place.ts shows and commits both.
import * as T from 'three';
import {bindMatchingNode, assertNodeAttachments} from './attachment-nodes.js';
import {
  moveBranch,
  placeBranch,
  type BranchPose,
  type BranchResult,
  type PartBranch
} from './assembly-branch.js';
import {mirrorShape, sameShape} from './shape.js';
import {descendants, validateCraft, type FlightPart} from './core.js';
import {randomId} from './random-id.js';
import {editSymmetryPose} from './symmetry-geometry.js';
import {
  framePose,
  symmetryCopies,
  symmetryCounterparts,
  type PlacementSource,
  type SymmetryAxisMode
} from './symmetry-placement.js';

/** A place where a copy lands on another one, or on the part itself (m). */
const SAME_SPOT = 1e-3;
const eulerOf = (q: T.Quaternion): [number, number, number] => {
  const e = new T.Euler().setFromQuaternion(q);
  return [e.x, e.y, e.z];
};
/** A child joined to one parent by whatever nodes meet there; standing on it when none do. */
function joined(parent: FlightPart | undefined, child: FlightPart): FlightPart {
  if (parent && child.attachment?.mode === 'node')
    try {
      return bindMatchingNode([parent], child);
    } catch {
      return {...child, attachment: {mode: 'surface'}};
    }
  return child;
}
/** Every copy of one symmetric placement of a sub-assembly, unattached to the craft but for its parent ids. */
export function symmetricBranchParts(
  parts: readonly FlightPart[],
  branch: PartBranch,
  source: PlacementSource,
  mode: string,
  bay: string,
  axis: SymmetryAxisMode = 'vessel',
  makeId: () => string = () => randomId()
): {rootId: string; parts: FlightPart[]}[] {
  const root = branch.parts.find(p => p.id === branch.rootId);
  if (!root) throw Error('部品のまとまりが不正です');
  const copies = symmetryCopies(parts, source, mode, bay, root, axis),
    first = placeBranch([], branch, {position: source.pos.toArray(), rotation: eulerOf(source.q)}, makeId),
    // One symmetry group per part that has none of its own inside the sub-assembly.
    groups = new Map(copies.length > 1 ? first.parts.map(p => [p.id, makeId()]) : []);
  return copies.map((copy, i) => {
    const ids = new Map(first.parts.map(p => [p.id, i ? makeId() : p.id])),
      own = new Map<string, string>(),
      frame = new T.Matrix4().fromArray(copy.frame),
      reflects = frame.determinant() < 0,
      placed = first.parts.map(p => {
        const {pos, q} = framePose(
            frame,
            {pos: new T.Vector3(...p.p), q: new T.Quaternion().setFromEuler(new T.Euler(...p.r))},
            p
          ),
          next: FlightPart = {
            ...structuredClone(p),
            id: ids.get(p.id) ?? p.id,
            p: pos.toArray(),
            r: eulerOf(q),
            parent: p.parent === null ? copy.parent : (ids.get(p.parent) ?? null)
          };
        if (reflects && p.shape) next.shape = mirrorShape(p.shape);
        if (p.dockPartner) next.dockPartner = ids.get(p.dockPartner);
        if (p.symmetryGroup && p.symmetryFrame) {
          const group = own.get(p.symmetryGroup) ?? makeId();
          own.set(p.symmetryGroup, group);
          next.symmetryGroup = group;
          next.symmetryFrame = frame.clone().multiply(new T.Matrix4().fromArray(p.symmetryFrame)).toArray();
        } else if (!p.symmetryGroup && copies.length > 1) {
          next.symmetryGroup = groups.get(p.id);
          next.symmetryFrame = [...copy.frame];
        }
        return next;
      }),
      rootId = ids.get(first.rootId) ?? first.rootId;
    return {
      rootId,
      parts: reflects
        ? placed.map(p =>
            p.id === rootId
              ? p
              : joined(
                  placed.find(q => q.id === p.parent),
                  p
                )
          )
        : placed
    };
  });
}
/** The craft with a sub-assembly put down as the symmetric set of `mode`. Throws without placing anything. */
export function placeSymmetricBranch(
  parts: FlightPart[],
  branch: PartBranch,
  source: PlacementSource,
  mode: string,
  bay: string,
  axis: SymmetryAxisMode = 'vessel',
  makeId: () => string = () => randomId()
): BranchResult {
  const copies = symmetricBranchParts(parts, branch, source, mode, bay, axis, makeId),
    count = copies.reduce((n, c) => n + c.parts.length, 0);
  if (parts.length + count > 400) throw Error('部品上限は400です。全体を配置できません');
  const created = copies.flatMap(({rootId, parts: copy}, i) =>
    copy.map(p => {
      if (p.id !== rootId) return p;
      const set = {...p, attachment: structuredClone(source.attachment)};
      return i
        ? joined(
            parts.find(q => q.id === p.parent),
            set
          )
        : set;
    })
  );
  assertNodeAttachments(
    [...parts, ...created],
    copies.map(c => c.rootId)
  );
  return {
    parts: validateCraft({version: 1, parts: [...parts, ...created]}),
    rootId: copies[0].rootId,
    count
  };
}
/** The part that stands to `parent` as a counterpart does to the part it mirrors: itself on the axis. */
function mappedParent(
  parts: readonly FlightPart[],
  parent: FlightPart,
  mapping: T.Matrix4,
  moving: ReadonlySet<string>
): FlightPart | null {
  const at = new T.Vector3(...parent.p).applyMatrix4(mapping),
    shape = parent.shape && mapping.determinant() < 0 ? mirrorShape(parent.shape) : parent.shape;
  if (at.distanceTo(new T.Vector3(...parent.p)) < SAME_SPOT) return parent;
  return (
    parts.find(
      p =>
        p.type === parent.type &&
        sameShape(p.shape, shape) &&
        !moving.has(p.id) &&
        at.distanceTo(new T.Vector3(...p.p)) < SAME_SPOT
    ) ?? null
  );
}
/** The parts of a part's own branch and, when linked, of its counterparts' branches. */
export function linkedBranch(
  parts: readonly FlightPart[],
  id: string,
  linked: boolean
): {members: {id: string; mapping: T.Matrix4}[]; ids: Set<string>} {
  const all = linked ? symmetryCounterparts(parts, id) : [{id, mapping: new T.Matrix4()}],
    ids = new Set<string>();
  for (const {id} of all) for (const part of descendants(parts, id)) ids.add(part);
  return {members: all, ids};
}
/**
 * Moves a part with its children to a new place, and its counterparts to the places that mirror it. Where
 * the set cannot follow (a counterpart finds no parent there, or two would land on one spot) the one part
 * is moved alone and leaves the set.
 */
export function moveLinkedBranch(
  parts: FlightPart[],
  id: string,
  pose: BranchPose,
  linked: boolean
): BranchResult & {alone: boolean} {
  const {members, ids} = linkedBranch(parts, id, linked),
    parent = parts.find(p => p.id === pose.parent);
  if (members.length > 1 && parent && !ids.has(parent.id)) {
    const targets = members.map(m => mappedParent(parts, parent, m.mapping, ids)),
      spots = members.map(m => new T.Vector3(...pose.position).applyMatrix4(m.mapping));
    if (
      targets.every(t => t !== null) &&
      spots.every((s, i) => spots.slice(0, i).every(other => other.distanceTo(s) >= SAME_SPOT))
    ) {
      const next = editSymmetryPose(parts, id, {position: pose.position, rotation: pose.rotation}, true);
      for (const [i, member] of members.entries()) {
        const at = next.findIndex(p => p.id === member.id),
          target = targets[i];
        if (at < 0 || !target) throw Error('部品が見つかりません');
        next[at] = joined(target, {
          ...next[at],
          parent: target.id,
          attachment: structuredClone(pose.attachment ?? {mode: 'free'})
        });
      }
      assertNodeAttachments(
        next,
        members.map(m => m.id)
      );
      return {parts: validateCraft({version: 1, parts: next}), rootId: id, count: ids.size, alone: false};
    }
  }
  return {...moveBranch(parts, id, pose), alone: members.length > 1};
}
