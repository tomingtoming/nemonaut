// The point of a craft that the view follows: the middle of what is left of it, not its centre of mass. The two lie metres
// apart on a tall stack, and a view that was aimed at the one and moved with the other went on beside a craft that had
// dropped a stage or turned. No import-time side effects.
import * as T from 'three';
import {spec, type Part} from './catalog.js';
import {partRotation} from './aero.js';

interface Craft {
  readonly parts: readonly Part[];
  readonly pos: T.Vector3;
  readonly q: T.Quaternion;
}
const middles = new WeakMap<readonly Part[], T.Vector3>();
/** The middle of the box about all parts, in the craft's own axes. */
export function middleOf(parts: readonly Part[]): T.Vector3 {
  const known = middles.get(parts);
  if (known) return known;
  const box = new T.Box3(),
    corner = new T.Vector3();
  for (const p of parts) {
    const [w, h, d] = spec(p).size,
      turn = partRotation(p);
    for (let i = 0; i < 8; i++)
      box.expandByPoint(
        corner
          .set(i & 1 ? w / 2 : -w / 2, i & 2 ? h / 2 : -h / 2, i & 4 ? d / 2 : -d / 2)
          .applyQuaternion(turn)
          .add(new T.Vector3(...p.p))
      );
  }
  const middle = box.isEmpty() ? new T.Vector3() : box.getCenter(new T.Vector3());
  middles.set(parts, middle);
  return middle;
}
const inWorld = (f: Craft, local: T.Vector3): T.Vector3 => local.clone().applyQuaternion(f.q).add(f.pos);
/** Where that middle is in the world. */
export const viewPoint = (f: Craft): T.Vector3 => inWorld(f, middleOf(f.parts));
/** Time (s) in which the view has gone two thirds of the way to the new middle. */
const GLIDE = 0.35;
/** The point as time goes on: when parts leave or join, it glides from the old middle to the new one. */
export class FollowedPoint {
  private craft: Craft | null = null;
  private parts: readonly Part[] = [];
  /** What is left of the way, in the craft's axes. */
  private readonly rest = new T.Vector3();
  /** `seconds`: of the player's clock since the last picture. */
  step(f: Craft, seconds: number): T.Vector3 {
    if (f !== this.craft) this.rest.set(0, 0, 0);
    else if (f.parts !== this.parts) {
      // (Measured from a part that stays: a craft may get a new origin with its new parts.)
      const now = new Map(f.parts.map(p => [p.id, p])),
        stays = this.parts.find(p => now.has(p.id)),
        same = stays && now.get(stays.id);
      if (stays && same)
        this.rest
          .add(middleOf(this.parts))
          .sub(new T.Vector3(...stays.p))
          .sub(middleOf(f.parts))
          .add(new T.Vector3(...same.p));
      else this.rest.set(0, 0, 0);
    }
    this.craft = f;
    this.parts = f.parts;
    this.rest.multiplyScalar(Math.exp(-Math.max(0, seconds) / GLIDE));
    if (this.rest.lengthSq() < 1e-6) this.rest.set(0, 0, 0);
    return inWorld(f, middleOf(f.parts).clone().add(this.rest));
  }
  /** The view has been aimed anew: nothing to glide. */
  settle(): void {
    this.craft = null;
  }
}
export const followed = new FollowedPoint();
