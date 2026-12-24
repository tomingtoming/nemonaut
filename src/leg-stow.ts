// Lander legs under a shell: while a leg stands inside something closed (enclosed.ts) it is folded against the hull, and
// when the shell has drawn off it swings out about its head. Looks only: the physics has the leg down all the time.
import * as T from 'three';
import {spec} from './catalog.js';
import type {Shaped} from './shape.js';

/** Seconds a leg takes to swing out. */
const SWING = 1.6;
/** Radians by which a folded leg's strut hangs past upright: its foot is under the hull. */
const UNDER = 0.1;
/** The bolt at the head of a leg that splays (landerLeg, landerLegSmall), from its boxes; null for other parts. */
function head(p: Shaped): readonly number[] | null {
  const d = spec(p),
    boxes = d.collisionBoxes;
  return d.landingLeg && boxes?.[1]?.rotation ? (boxes.at(-1)?.center ?? null) : null;
}
/** Radians a leg swings between the two: the slant of its strut, and a little more. */
const foldOf = (p: Shaped): number => Math.abs(spec(p).collisionBoxes?.[1]?.rotation?.[0] ?? 0) + UNDER;
/** Where a leg folded by `share` (0 down, 1 folded) stands, in the part's own axes; no move for any other part. */
export function stowPose(p: Shaped, share = 1): T.Matrix4 {
  const at = head(p);
  if (!at || !share) return new T.Matrix4();
  const [x, y, z] = at;
  return new T.Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new T.Matrix4().makeRotationX(share * foldOf(p)))
    .multiply(new T.Matrix4().makeTranslation(-x, -y, -z));
}
/** The middle of the foot of a folded leg, in the part's own axes. */
export function stowedFoot(p: Shaped): T.Vector3 {
  const [x = 0, y = 0, z = 0] = spec(p).collisionBoxes?.[0]?.center ?? [];
  return new T.Vector3(x, y, z).applyMatrix4(stowPose(p));
}
export const canStow = (p: Shaped): boolean => head(p) !== null;
/**
 * Folds or swings out a leg's visual toward its state; `time` is the flight's own clock. Seen for the first time a leg
 * takes its state at once. `held`: whether the shell that has let go is still about it; asked only until it swings.
 */
export function updateStowedLeg(
  o: T.Object3D | undefined,
  p: Shaped,
  stowed: boolean,
  time: number,
  held: () => boolean = () => false
) {
  if (!o || !canStow(p)) return;
  const last: unknown = o.userData.stowTime,
    at: unknown = o.userData.stowShare,
    known = typeof last === 'number' && typeof at === 'number',
    share =
      stowed || (at === 1 && held())
        ? 1
        : known
          ? Math.max(0, at - Math.min(0.1, Math.max(0, time - last)) / SWING)
          : 0;
  o.userData.stowTime = time;
  o.userData.stowShare = share;
  if (known && share === at) return;
  let rig: unknown = o.userData.stowRig;
  if (!(rig instanceof T.Group)) {
    if (!share) return;
    const made = new T.Group();
    made.name = 'leg-stow';
    made.add(...o.children);
    o.add(made);
    o.userData.stowRig = rig = made;
  }
  if (!(rig instanceof T.Group)) return;
  // It leaves the hull quickly and comes to rest gently.
  stowPose(p, share * share * (3 - 2 * share)).decompose(rig.position, rig.quaternion, rig.scale);
}
