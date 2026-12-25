// The hull a wing's root stands on, in the wing's own axes: one body or a chain of bodies as one surface, with the
// blister of a belly fairing (or a wing box over a high wing) laid over it. Pure geometry for skin-wing.ts.
import * as T from 'three';
import type {BodyShape} from './shape.js';
import {bodySkin, type BodySkin} from './shape-skin.js';

/** A body near the root: its shape, and the matrix from the wing's axes to its own. */
export interface HullBody {
  shape: BodyShape;
  toBody: T.Matrix4;
}
/**
 * 0 at `a`, 1 and level at `b`: it leaves the hull at an angle, with a clean edge. (Where it left level, the facets
 * of the two skins would cross one another all along the edge.)
 */
const arch = (a: number, b: number, v: number): number => {
  const t = 1 - Math.min(1, Math.max(0, (v - a) / (b - a)));
  return 1 - t * t;
};
/** How square the outline of a blister is at its corners: 2 an ellipse. */
const CORNER = 4.5;
/** How far out (1: on its edge) a place on the hull lies in a blister's outline, which is rounded all round. */
const outward = (b: Blister, along: number, angle: number): number => {
  const low = b.rear - b.fadeRear,
    high = b.front + b.fadeFront;
  return (
    (Math.abs((2 * along - low - high) / (high - low)) ** CORNER + (angle / b.edge) ** CORNER) ** (1 / CORNER)
  );
};
/** The angle from its pole to a blister's edge at a place along the hull. */
export const edgeOf = (b: Blister, along: number): number => {
  const low = b.rear - b.fadeRear,
    high = b.front + b.fadeFront;
  return (
    b.edge * Math.max(0, 1 - Math.abs((2 * along - low - high) / (high - low)) ** CORNER) ** (1 / CORNER)
  );
};
interface Placed {
  skin: BodySkin;
  toBody: T.Matrix4;
  toWing: T.Matrix4;
}
/**
 * A belly fairing (or the wing box over a high wing): a hull with flatter sides and a flat bottom laid round the
 * hull's own from one wing's root to the other's, running out ahead of the roots and behind them.
 */
export interface Blister {
  /** How far (m) it stands off the hull all along its edge: more than the facets of the two skins differ. */
  lip: number;
  /** Half its width and its depth (m) from the hull's middle, at its fullest. */
  wide: number;
  deep: number;
  /** Stretch along the hull's axis (as Hull.along) that is full, and the length it runs out over at each end. */
  rear: number;
  front: number;
  fadeRear: number;
  fadeFront: number;
  /** Unit direction (wing axes) from the hull's middle to the side it covers, and the angle from there to its edge where it is widest. */
  pole: T.Vector3;
  edge: number;
}
export class Hull {
  private readonly bodies: Placed[];
  /** The hull's axis, nose-ward, in the wing's axes. */
  readonly axis: T.Vector3;
  blister: Blister | null = null;
  constructor(bodies: readonly HullBody[]) {
    this.bodies = bodies.map(b => ({
      skin: bodySkin(b.shape),
      toBody: b.toBody,
      toWing: b.toBody.clone().invert()
    }));
    this.axis = new T.Vector3(0, 1, 0).transformDirection(this.bodies[0].toWing);
  }
  /** How far (m) an edge laid on the hull must stand off to clear its facets, which grow with the hull. */
  lip(lod: 0 | 1 | 2): number {
    const [w, , h] = this.bodies[0].skin.size;
    return [0.005, 0.01, 0.018][lod] * Math.min(3, Math.max(0.5, Math.max(w, h) / 2));
  }
  /** The hull's own up or down (or side), whichever lies nearest to the wing's thickness, toward `out`. */
  upright(out: T.Vector3): T.Vector3 {
    const z = new T.Vector3(0, 0, 1).transformDirection(this.bodies[0].toWing),
      x = new T.Vector3(1, 0, 0).transformDirection(this.bodies[0].toWing),
      best = Math.abs(z.z) >= Math.abs(x.z) ? z : x;
    return best.dot(out) < 0 ? best.negate() : best;
  }
  /** Place along the hull's axis (m), from the origin of the wing's axes. */
  along(p: T.Vector3): number {
    return p.dot(this.axis);
  }
  /** The body beside a point, and the point in that body's axes, held within its length. */
  private beside(p: T.Vector3): {body: Placed; q: T.Vector3} {
    let best = this.bodies[0],
      least = Infinity;
    for (const body of this.bodies) {
      const {elements: e} = body.toBody,
        // (Its height alone tells how far it is from a body: an affine matrix.)
        y = e[1] * p.x + e[5] * p.y + e[9] * p.z + e[13],
        beyond = Math.max(0, Math.abs(y) - body.skin.size[1] / 2);
      if (beyond < least - 1e-9) {
        least = beyond;
        best = body;
      }
    }
    const half = best.skin.size[1] / 2,
      at = p.clone().applyMatrix4(best.toBody);
    at.y = Math.min(half, Math.max(-half, at.y));
    return {body: best, q: at};
  }
  /** How far (m) the blister lies outside the hull's skin, itself `radius` from the middle in that direction. */
  private rise(direction: T.Vector3, along: number, radius: number): number {
    const b = this.blister;
    if (!b) return 0;
    const cos = Math.min(1, Math.max(-1, direction.dot(b.pole))),
      share = arch(1, 0.66, outward(b, along, Math.acos(cos)));
    if (share <= 0) return 0;
    // Straight sides, a flat bottom, a round corner between them.
    const sin = Math.sqrt(1 - cos * cos),
      p = 5,
      full = ((sin / b.wide) ** p + (Math.max(0, cos) / b.deep) ** p) ** (-1 / p);
    return b.lip + Math.max(0, full - radius) * share;
  }
  /** Direction (wing axes) from the middle of the hull's section to a point beside it. */
  direction(p: T.Vector3): T.Vector3 {
    const {body, q} = this.beside(p),
      s = body.skin.at(q.y);
    return new T.Vector3(q.x - s.x, 0, q.z - s.z).normalize().transformDirection(body.toWing);
  }
  /** Distance (m) of a point outside the hull, measured across its axis; negative inside. */
  outside(p: T.Vector3): number {
    const {body, q} = this.beside(p);
    if (!this.blister) return body.skin.locate(q).out;
    const {radius, rise} = this.skinToward(p, body, q);
    if (!rise) return body.skin.locate(q).out;
    const s = body.skin.at(q.y);
    return Math.hypot(q.x - s.x, q.z - s.z) - radius - rise;
  }
  private skinToward(p: T.Vector3, body: Placed, q: T.Vector3) {
    const theta = body.skin.theta(q),
      s = body.skin.at(q.y),
      at = body.skin.point(q.y, theta),
      radius = Math.hypot(at.x - s.x, at.z - s.z);
    return {at, s, radius, rise: this.blister ? this.rise(this.direction(p), this.along(p), radius) : 0};
  }
  /** The point of the hull straight out from its middle through `p`. */
  project(p: T.Vector3): T.Vector3 {
    const {body, q} = this.beside(p),
      {at, s, radius, rise} = this.skinToward(p, body, q),
      k = rise / Math.max(1e-6, radius);
    at.x += (at.x - s.x) * k;
    at.z += (at.z - s.z) * k;
    return at.applyMatrix4(body.toWing);
  }
  /** A point of the hull, kept on the blister with a hand's breadth to its edge, where there is one. */
  held(p: T.Vector3): T.Vector3 {
    const b = this.blister;
    if (!b) return p;
    const out = this.direction(p),
      cos = Math.min(1, Math.max(-1, out.dot(b.pole))),
      most = Math.max(0, edgeOf(b, this.along(p)) - 0.1 / b.wide);
    if (Math.acos(cos) <= most) return p;
    return this.around(this.along(p), most, b.pole, out.addScaledVector(b.pole, -cos).normalize());
  }
  /** Distance (m) of the hull's own skin from the middle of its section, toward a point. */
  radius(p: T.Vector3): number {
    const {body, q} = this.beside(p);
    return this.skinToward(p, body, q).radius;
  }
  /** Unit normal of the hull at the point project(p) gives. */
  normal(p: T.Vector3): T.Vector3 {
    const {body, q} = this.beside(p);
    if (!this.blister) return body.skin.normal(q.y, body.skin.theta(q)).transformDirection(body.toWing);
    const out = this.direction(p),
      side = this.axis.clone().cross(out).normalize(),
      e = 0.004,
      ahead = this.project(p.clone().addScaledVector(this.axis, e)).sub(
        this.project(p.clone().addScaledVector(this.axis, -e))
      ),
      round = this.project(p.clone().addScaledVector(side, e)).sub(
        this.project(p.clone().addScaledVector(side, -e))
      ),
      n = ahead.cross(round);
    return n.dot(out) < 0 ? n.negate().normalize() : n.normalize();
  }
  /** The point of the hull at a place along the axis, turned `angle` from `pole` toward `toward`. */
  around(along: number, angle: number, pole: T.Vector3, toward: T.Vector3): T.Vector3 {
    const at = this.axis.clone().multiplyScalar(along),
      // The middle of the section there.
      {body, q} = this.beside(at.clone().add(this.offAxis())),
      s = body.skin.at(q.y),
      middle = new T.Vector3(s.x, q.y, s.z).applyMatrix4(body.toWing);
    return this.project(
      middle.addScaledVector(pole, Math.cos(angle)).addScaledVector(toward, Math.sin(angle))
    );
  }
  /** Points all over the blister, no farther apart than `step`; `out`: toward the wing. */
  covered(out: T.Vector3, step: number): T.Vector3[] {
    const b = this.blister,
      points: T.Vector3[] = [];
    if (!b) return points;
    const low = b.rear - b.fadeRear,
      high = b.front + b.fadeFront,
      side = out
        .clone()
        .addScaledVector(b.pole, -out.dot(b.pole))
        .addScaledVector(this.axis, -out.dot(this.axis))
        .normalize(),
      along = Math.ceil((high - low) / step),
      round = Math.ceil((b.edge * Math.max(b.wide, b.deep)) / step);
    for (let i = 0; i <= along; i++)
      for (let j = 0; j <= round; j++) {
        const at = low + ((high - low) * i) / along;
        points.push(this.around(at, (edgeOf(b, at) * j) / round, b.pole, side));
      }
    return points;
  }
  /** From the axis through the wing's origin to the first body's own. */
  private offAxis(): T.Vector3 {
    const {skin, toWing} = this.bodies[0],
      s = skin.at(0),
      middle = new T.Vector3(s.x, 0, s.z).applyMatrix4(toWing);
    return middle.addScaledVector(this.axis, -this.along(middle));
  }
}
