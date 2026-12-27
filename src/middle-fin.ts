// A single tail fin belongs on the middle of the back, upright: where that is on a lying body, and the fin set there with
// its rudder. Pure: the skin is asked by a ray on the model that is handed in.
import * as T from 'three';
import {spec, type Part} from './catalog.js';
import {partPointToVessel, partRotation} from './part-frame.js';
import {skinPose} from './smart-snap.js';
import type {Shaped} from './shape.js';
import {definitionMount, type PlacementPose} from './surface-mount.js';

/** A tail fin: a wing with a rudder in it. */
export const isRudderFin = ({shape}: Shaped): boolean =>
  shape?.kind === 'wing' && shape.cuts.some(c => c.role === 'rudder');
/** The skin on the middle line of a lying body, on its back or (`below`) its belly; null: there is none at that place. */
export function middleOf(
  root: T.Object3D,
  x: number,
  z: number,
  below = false
): {point: T.Vector3; normal: T.Vector3} | null {
  const way = new T.Vector3(0, below ? 1 : -1, 0),
    // (A hair beside the seam that runs along the middle of most models.)
    met = new T.Raycaster(new T.Vector3(x + 1e-4, below ? -1e3 : 1e3, z), way)
      .intersectObject(root, true)
      .find(h => h.face && h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(way) < 0),
    local = met?.normal ?? met?.face?.normal;
  if (!met || !local) return null;
  const normal = local.clone().transformDirection(met.object.matrixWorld).setX(0).normalize();
  return {point: met.point.setX(x), normal};
}
/** Whether a part lies along the hall, so that it has a back. */
export const lies = (p: Part): boolean =>
  !spec(p).wing && Math.abs(new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)).z) > 0.8;
/** Nearer to the middle (m) and to upright (sine) than this it stands there. */
const THERE = 0.004;
/** The pose in the middle for a single fin that stands beside it or leans; null: it is right, or is no such fin. */
export function uprightInMiddle(
  fin: Part,
  parent: Part | undefined,
  root: T.Object3D | undefined
): PlacementPose | null {
  if (!isRudderFin(fin) || fin.symmetryGroup || !parent || !root || !lies(parent)) return null;
  const foot = partPointToVessel(fin, definitionMount(spec(fin)).point.toArray()),
    out = definitionMount(spec(fin)).normal.applyQuaternion(partRotation(fin)).negate();
  // (One laid flat on the back is meant to stand there too; one out at the side is not.)
  const high = foot.y - parent.p[1];
  if (Math.abs(out.y) < 0.35 && Math.abs(high) < 0.3 * spec(parent).size[2]) return null;
  if (Math.abs(foot.x - parent.p[0]) < THERE && Math.abs(out.x) < THERE) return null;
  const at = middleOf(root, parent.p[0], foot.z, high < 0);
  return (
    at &&
    skinPose(fin, {part: parent, position: new T.Vector3(...parent.p), rotation: partRotation(parent)}, at)
  );
}
