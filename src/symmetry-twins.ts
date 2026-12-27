// A symmetric set whose members have come to differ, a wing pulled with the link off: whether they do, and making the others
// like the one that is chosen. Pure.
import * as T from 'three';
import {descendants, validateCraft, type FlightPart} from './core.js';
import {mirrorShape, sameShape} from './shape.js';
import {reshape} from './reshape.js';
import {editSymmetryPose} from './symmetry-geometry.js';
import {framePose} from './symmetry-placement.js';
import {hasSymmetryGeometry, symmetryTargets} from './symmetry.js';

const PLACE = 5e-3,
  ANGLE = 2e-3;
const turnOf = (p: FlightPart) => new T.Quaternion().setFromEuler(new T.Euler(...p.r));
/** The members of the part's set that are not as it is, seen in the mirror or round the axis: by shape or by place. */
export function unlikeTwins(parts: readonly FlightPart[], id: string): FlightPart[] {
  const part = parts.find(p => p.id === id);
  if (!part?.symmetryFrame || !hasSymmetryGeometry(parts, id)) return [];
  const inverse = new T.Matrix4().fromArray(part.symmetryFrame).invert();
  return symmetryTargets(parts, id).filter(twin => {
    if (twin.id === id || !twin.symmetryFrame) return false;
    const mapping = new T.Matrix4().fromArray(twin.symmetryFrame).multiply(inverse),
      there = framePose(mapping, {pos: new T.Vector3(...part.p), q: turnOf(part)}, part),
      shape = part.shape && mapping.determinant() < 0 ? mirrorShape(part.shape) : part.shape;
    return (
      there.pos.distanceTo(new T.Vector3(...twin.p)) > PLACE ||
      there.q.angleTo(turnOf(twin)) > ANGLE ||
      !sameShape(twin.shape, shape)
    );
  });
}
/** The craft with the others of the set made like this part: its shape and its place, what hangs on them going along. */
export function likeThis(parts: readonly FlightPart[], id: string): FlightPart[] {
  const part = parts.find(p => p.id === id);
  if (!part || !unlikeTwins(parts, id).length) throw Error('左右はもうそろっています');
  let next = part.shape ? reshape(parts, id, part.shape, {linked: true}) : [...parts];
  // Each is taken to where the mirror puts it, from wherever it stands now.
  const now = next.find(p => p.id === id);
  if (!now?.symmetryFrame) throw Error('部品が見つかりません');
  const inverse = new T.Matrix4().fromArray(now.symmetryFrame).invert();
  for (const {id: other} of unlikeTwins(next, id)) {
    const twin = next.find(p => p.id === other);
    if (!twin?.symmetryFrame || descendants(next, id).has(other)) continue;
    const {pos, q} = framePose(
        new T.Matrix4().fromArray(twin.symmetryFrame).multiply(inverse),
        {pos: new T.Vector3(...part.p), q: turnOf(part)},
        part
      ),
      e = new T.Euler().setFromQuaternion(q);
    next = editSymmetryPose(next, other, {position: pos.toArray(), rotation: [e.x, e.y, e.z]}, false);
  }
  return validateCraft({version: 1, parts: next});
}
