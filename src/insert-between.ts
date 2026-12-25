// A part put between two that are joined end to end: the joint opens, the part goes in, and what hung there moves on by its
// length. On a stack that has counterparts (a pair of boosters) each gets one. Pure.
import * as T from 'three';
import {nodeConnection, nodePose} from './attachment-nodes.js';
import {nodes, withShape, type PartType} from './catalog.js';
import {descendants, validateCraft, type FlightPart} from './core.js';
import {isStackEnd, stackHold} from './node-pick.js';
import {randomId} from './random-id.js';
import {closedEnd, fitBody, fitShell, sectionAt, withEnd} from './shape-fit.js';
import {sameSection} from './shape-neighbours.js';
import {mirrorShape, type PartShape, type Section, type Shaped} from './shape.js';
import {normalizeSymmetry, transformSymmetryFrames} from './symmetry.js';
import {framePose, symmetryCounterparts} from './symmetry-placement.js';

export interface StackJoint {
  parent: string;
  parentNode: number;
  child: string;
  childNode: number;
}
/** The joint of a part with its parent, where both meet end to end. */
export function jointOnParent(parts: readonly FlightPart[], child: FlightPart): StackJoint | null {
  const c = nodeConnection(parts, child),
    parent = c && parts.find(p => p.id === c.parent);
  return c && parent && isStackEnd(parent, c.parentNode) && isStackEnd(child, c.ownNode)
    ? {parent: c.parent, parentNode: c.parentNode, child: child.id, childNode: c.ownNode}
    : null;
}
/** The joint at an end (0 front, 1 rear) of a part, whichever of the two hangs on the other. */
export function jointAt(parts: readonly FlightPart[], id: string, node: number): StackJoint | null {
  for (const p of parts) {
    if (p.id !== id && p.parent !== id) continue;
    const j = jointOnParent(parts, p);
    if (j && ((j.child === id && j.childNode === node) || (j.parent === id && j.parentNode === node)))
      return j;
  }
  return null;
}
/** Whether a part has two open ends, so that it can stand between two others. */
export const goesBetween = (held: Shaped, parent: FlightPart, node: number): boolean =>
  [0, 1].every(i => isStackEnd(held, i) && !closedEnd(held, i)) && stackHold(held, parent, node) === 'stack';
/**
 * The shape of a shaped part that goes between two ends: it takes the section it stands on by its node `own`; one that
 * leads from a size to another (an adapter, an interstage) takes that of the other side too.
 */
export function shapeBetween(
  shape: PartShape | undefined,
  own: number,
  on: Section | null,
  to: Section | null
): PartShape | undefined {
  if (shape?.kind !== 'body' && shape?.kind !== 'shell') return shape;
  const end = own === 0 ? 'front' : 'rear',
    other = own === 0 ? 'rear' : 'front',
    straight = sameSection(shape.front, shape.rear);
  if (shape.kind === 'shell') {
    const worn = on ? fitShell(shape, end, on) : shape;
    return to && shape.form === 'interstage' ? withEnd(worn, other, to) : worn;
  }
  const worn = on ? fitBody(shape, end, on) : shape;
  return to && !straight ? withEnd(worn, other, to) : worn;
}
/** Hangs `child` with all that is on it on the end `node` of `inserted`, wherever that is. */
function hangOn(
  parts: FlightPart[],
  inserted: FlightPart,
  node: number,
  child: FlightPart,
  childNode: number
) {
  const to = nodePose(inserted, node),
    from = nodePose(child, childNode);
  if (to.normal.dot(from.normal) > -0.9999) throw Error('まっすぐでない部品は、あいだに入れられません');
  const motion = new T.Matrix4().makeTranslation(to.position.sub(from.position)),
    ids = descendants(parts, child.id);
  for (const q of parts) {
    if (!ids.has(q.id)) continue;
    q.p = new T.Vector3(...q.p).applyMatrix4(motion).toArray();
    transformSymmetryFrames([q], motion);
  }
  child.parent = inserted.id;
  child.attachment = {mode: 'node', parentNode: node, ownNode: childNode};
}
export interface Inserted {
  type: PartType;
  shape?: PartShape;
  /** Its pose on the parent, and the node of its own that stands there. */
  pos: T.Vector3;
  q: T.Quaternion;
  own: number;
}
/** The craft with a new part in a joint, and the ids of the new parts: one for each counterpart of that stack. */
export function insertBetween(
  parts: readonly FlightPart[],
  joint: StackJoint,
  {type, shape, pos, q, own}: Inserted,
  {linked = true, makeId = () => randomId()}: {linked?: boolean; makeId?: () => string} = {}
): {parts: FlightPart[]; ids: string[]} {
  const all = validateCraft({version: 1, parts: [...parts]}),
    held: Shaped = {type, shape},
    places = (
      linked ? symmetryCounterparts(all, joint.parent) : [{id: joint.parent, mapping: new T.Matrix4()}]
    )
      .map(m => ({
        ...m,
        child: all.find(p => {
          const j = p.parent === m.id ? jointOnParent(all, p) : null;
          return !!j && j.parentNode === joint.parentNode && j.childNode === joint.childNode;
        })
      }))
      .filter(m => m.child);
  if (!places.length) throw Error('つなぎ目が見つかりません');
  if (all.length + places.length > 400) throw Error('部品上限は400です');
  const group = makeId(),
    made = places.map(({id, mapping, child}): {part: FlightPart; child: FlightPart | undefined} => {
      const pose = framePose(mapping, {pos, q}, held),
        e = new T.Euler().setFromQuaternion(pose.q);
      return {
        child,
        part: withShape({
          id: makeId(),
          type,
          p: pose.pos.toArray(),
          r: [e.x, e.y, e.z],
          parent: id,
          stage: child?.stage ?? 0,
          attachment: {mode: 'node', parentNode: joint.parentNode, ownNode: own},
          shape: shape && mapping.determinant() < 0 ? mirrorShape(shape) : shape,
          ...(places.length > 1 && {symmetryGroup: group, symmetryFrame: mapping.toArray()})
        })
      };
    });
  const next = [...all, ...made.map(m => m.part)];
  for (const {part, child} of made) if (child) hangOn(next, part, 1 - own, child, joint.childNode);
  normalizeSymmetry(next);
  return {parts: validateCraft({version: 1, parts: next}), ids: made.map(m => m.part.id)};
}
/** The craft with a joint opened: the child stands on its own until closeJoint(). */
export const openJoint = (parts: readonly FlightPart[], {child}: StackJoint): FlightPart[] =>
  parts.map(p => (p.id === child ? {...p, parent: null, attachment: {mode: 'free'}} : p));
/** …and closed again round what has been put on the parent meanwhile. */
export function closeJoint(parts: readonly FlightPart[], joint: StackJoint, inserted: string): FlightPart[] {
  const next = parts.map(p => ({...p})),
    part = next.find(p => p.id === inserted),
    child = next.find(p => p.id === joint.child),
    own = part?.attachment?.ownNode;
  if (!part || !child || own === undefined || own > 1 || !nodes(part)[1 - own])
    throw Error('この部品は、あいだに入れられません');
  hangOn(next, part, 1 - own, child, joint.childNode);
  return validateCraft({version: 1, parts: next});
}
/** The pose of a part that stands on a joint's parent by its node `own`, straight on. */
export function poseOnJoint(
  parts: readonly FlightPart[],
  joint: StackJoint,
  held: Shaped,
  own: number,
  q: T.Quaternion
): T.Vector3 {
  const parent = parts.find(p => p.id === joint.parent);
  if (!parent) throw Error('つなぎ目が見つかりません');
  const [x, y, z] = nodes(held)[own];
  return nodePose(parent, joint.parentNode).position.sub(new T.Vector3(x, y, z).applyQuaternion(q));
}
/** The sections on both sides of a joint. */
export function sidesOf(parts: readonly FlightPart[], joint: StackJoint): [Section | null, Section | null] {
  const at = (id: string, node: number) => {
    const p = parts.find(q => q.id === id);
    return p ? sectionAt(p, node) : null;
  };
  return [at(joint.parent, joint.parentNode), at(joint.child, joint.childNode)];
}
/** An adapter for the step in a joint: as long as it needs to look right, in the way of the stack. */
export function adapterFor(
  parts: readonly FlightPart[],
  joint: StackJoint,
  shape: PartShape,
  type: PartType
): Inserted | null {
  const parent = parts.find(p => p.id === joint.parent),
    [on, to] = sidesOf(parts, joint);
  if (!parent || !on || !to || shape.kind !== 'body') return null;
  // The end of its own that faces the parent is the one opposite to the parent's: the stack goes on the same way up.
  const own = joint.parentNode === 0 ? 1 : 0,
    fitted = shapeBetween(shape, own, on, to),
    length = Math.max(0.3, Math.round(Math.abs(on.w - to.w) * 1.4 * 20) / 20, 0.35 * Math.max(on.w, to.w)),
    worn = fitted?.kind === 'body' ? {...fitted, length} : fitted,
    q = new T.Quaternion().setFromEuler(new T.Euler(...parent.r)),
    held = {type, shape: worn};
  return {...held, q, own, pos: poseOnJoint(parts, joint, held, own, q)};
}
