// The air in a cargo bay. Cargo still attached has the bay's walls and the fuselage before it between itself
// and the wind (engine/src/body_drag.rs follows the wind to every face). Let go, or driven in, it is a craft
// of its own that knows nothing of those walls; this says how much of it stands in the hold of another craft
// and what air it feels there: air that moves and turns with the carrier. As it leaves through the doors the
// share of it outside takes the wind.
//
// - The hold is the bay's own round contour from end to end (cargo-geometry.ts; the box cargo-access.ts
//   reads, less the corners outside the hull), whether the doors are open or closed: cargo-access.ts and
//   the wind on attached cargo take it to the mouth of the open doors too.
// - As for attached cargo, an end is closed by whatever part of the carrier stands before it. Through an
//   end that is open to the oncoming wind the wind along the bay blows in.
// - The dynamic pressure on a part follows its share outside the hold.
//
// Forces of the air alone: water, ground, heating and the opening of parachutes are as they were. The carrier
// is left as it is as well. No DOM.
import * as T from 'three';
import {PARTS, type Part} from './catalog.js';
import {hasCargoBay} from './cargo-geometry.js';
import {bodyDragBoxes, type BodyDragBox, type BodyDragPart} from './body-drag.js';
import {containingCargoBay} from './cargo-access.js';
import {centerOfMass} from './center-of-mass.js';
import {partRotation} from './part-frame.js';
import {atmosphere} from './planet.js';
import {bodyAltitude, referenceBody} from './celestial.js';
import {surfaceAngularVelocity, surfaceRelativeVelocity} from './surface-frame.js';
import type {Flight} from './core.js';

/** Sample points along each edge of a part's box, for its share in the hold. */
const SAMPLES = 4;
/** A bay as a hold, in the axes of its craft. */
export interface Hold {
  id: string;
  center: T.Vector3;
  /** The bay's axis (its +Y). */
  axis: T.Vector3;
  radius: number;
  half: number;
  /** Shares of the +Y and the -Y end that a part of the craft stands before. */
  closed: [number, number];
}
/** Whether the ray from `start` along `direction` meets the box. */
function meets(box: BodyDragBox, start: T.Vector3, direction: T.Vector3): boolean {
  const offset = start.clone().sub(box.center);
  let near = 0,
    far = Infinity;
  for (const [i, k] of (['x', 'y', 'z'] as const).entries()) {
    const o = offset.dot(box.axes[i]),
      d = direction.dot(box.axes[i]),
      half = box.half[k];
    if (Math.abs(d) < 1e-10) {
      if (Math.abs(o) > half) return false;
      continue;
    }
    const a = (-half - o) / d,
      b = (half - o) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (far < near) return false;
  }
  return true;
}
export function cargoHolds(parts: readonly Part[]): Hold[] {
  const bays = parts.filter(p => PARTS[p.type].cargoBay);
  if (!bays.length) return [];
  // Cargo closes no end.
  const boxes = bodyDragBoxes(parts.filter(p => !containingCargoBay(parts, p)).map((p): BodyDragPart => p));
  return bays.flatMap(p => {
    const d = PARTS[p.type];
    if (!hasCargoBay(d)) return [];
    const rotation = partRotation(p),
      center = new T.Vector3(...p.p),
      axis = new T.Vector3(0, 1, 0).applyQuaternion(rotation),
      radius = d.size[0] / 2,
      half = d.size[1] / 2,
      others = boxes.filter(b => b.id !== p.id),
      closed = [1, -1].map(end => {
        const out = axis.clone().multiplyScalar(end);
        let shut = 0,
          all = 0;
        for (let i = 0; i < SAMPLES; i++)
          for (let j = 0; j < SAMPLES; j++) {
            const x = ((i + 0.5) / SAMPLES - 0.5) * 2,
              z = ((j + 0.5) / SAMPLES - 0.5) * 2;
            if (x * x + z * z > 1) continue;
            const start = new T.Vector3(x * radius, end * half, z * radius)
              .applyQuaternion(rotation)
              .add(center);
            all++;
            if (others.some(b => meets(b, start, out))) shut++;
          }
        return shut / all;
      });
    return [{id: p.id, center, axis, radius, half, closed: [closed[0], closed[1]]}];
  });
}
// buildColliders replaces the collider groups whenever the parts change.
const known = new WeakMap<Flight['colliderGroups'], Hold[]>();
function holdsOf(f: Flight): Hold[] {
  let holds = known.get(f.colliderGroups);
  if (!holds) known.set(f.colliderGroups, (holds = cargoHolds(f.parts)));
  return holds;
}
/** Sample points of a part's box, in its craft's axes: x, y, z, x, … */
export function partSamples(p: Part): Float64Array {
  const {size} = PARTS[p.type],
    rotation = partRotation(p),
    center = new T.Vector3(...p.p),
    points = new Float64Array(3 * SAMPLES ** 3),
    at = (i: number, k: number) => ((i + 0.5) / SAMPLES - 0.5) * size[k],
    v = new T.Vector3();
  let n = 0;
  for (let i = 0; i < SAMPLES; i++)
    for (let j = 0; j < SAMPLES; j++)
      for (let k = 0; k < SAMPLES; k++, n += 3)
        v.set(at(i, 0), at(j, 1), at(k, 2)).applyQuaternion(rotation).add(center).toArray(points, n);
  return points;
}
/** Share of the points (in the craft's axes, moved by `offset`) that lie in each hold; a point counts once. */
export function holdShares(points: Float64Array, holds: readonly Hold[], offset?: T.Vector3): number[] {
  const inside = holds.map(() => 0),
    ox = offset?.x ?? 0,
    oy = offset?.y ?? 0,
    oz = offset?.z ?? 0;
  for (let n = 0; n < points.length; n += 3)
    for (let i = 0; i < holds.length; i++) {
      const {center: c, axis: a, radius, half} = holds[i],
        x = points[n] + ox - c.x,
        y = points[n + 1] + oy - c.y,
        z = points[n + 2] + oz - c.z,
        along = x * a.x + y * a.y + z * a.z;
      if (Math.abs(along) > half || x * x + y * y + z * z - along * along > radius * radius) continue;
      inside[i]++;
      break;
    }
  const count = points.length / 3;
  return inside.map(n => n / count);
}
/** The body drag's share of a part: the faces of its box. Wings carry their own. */
export function facesOf(p: Part): number {
  const d = PARTS[p.type],
    [x, y, z] = d.size;
  return d.wing ? 0 : x * y + y * z + z * x;
}
/**
 * The part of the hold's air speed that the wind on something `share` inside it is reckoned with: with air at
 * rest in the hold the dynamic pressure is then the share outside of the free stream's.
 */
export const stillness = (share: number): number => 1 - Math.sqrt(1 - Math.min(1, share));
/**
 * The speed of a hold's air for a carrier moving at `motion` through the wind (any axes, `axis` in the same):
 * the carrier's own, less what blows in along the bay through an end open to the wind.
 */
export function holdAir(motion: T.Vector3, axis: T.Vector3, closed: readonly [number, number]): T.Vector3 {
  const along = motion.dot(axis);
  return motion.clone().addScaledVector(axis, -along * (1 - closed[along > 0 ? 0 : 1]));
}
/** What a vessel standing in another's bay needs to know about the air (core.ts stepBody). */
export interface BayShelter {
  /** Velocity (m/s, over the ground) of the air around a part at `point`; zero out in the wind. */
  part(id: string, point: T.Vector3): T.Vector3;
  /** The same for the whole body, at its centre of mass. */
  body(point: T.Vector3): T.Vector3;
  /** Shares in the hold (0 to 1), by part. */
  shares: ReadonlyMap<string, number>;
}
/** The shelter `carrier` gives `v` as both stand now; null when no part of `v` is in one of its bays. */
export function bayShelter(v: Flight, carrier: Flight): BayShelter | null {
  const holds = holdsOf(carrier);
  if (!holds.length || v === carrier) return null;
  const reach = v.world.collisionRadius(),
    toCarrier = carrier.q.clone().invert(),
    offset = v.pos.clone().sub(carrier.pos).applyQuaternion(toCarrier);
  if (!holds.some(h => h.center.distanceTo(offset) < reach + Math.hypot(h.radius, h.half))) return null;
  const turn = toCarrier.multiply(v.q),
    pose = new T.Matrix4().compose(offset, turn, new T.Vector3(1, 1, 1)),
    point = new T.Vector3(),
    byPart = new Map<string, number[]>(),
    shares = new Map<string, number>(),
    whole = holds.map(() => 0);
  let faces = 0;
  for (const p of v.parts) {
    const face = facesOf(p);
    faces += face;
    // Parts out of reach of every hold need no samples.
    point.set(...p.p).applyMatrix4(pose);
    const size = Math.hypot(...PARTS[p.type].size) / 2;
    if (!holds.some(h => h.center.distanceTo(point) < size + Math.hypot(h.radius, h.half))) continue;
    const points = partSamples(p);
    for (let n = 0; n < points.length; n += 3)
      point.fromArray(points, n).applyMatrix4(pose).toArray(points, n);
    const inside = holdShares(points, holds),
      sum = inside.reduce((a, b) => a + b, 0);
    if (!sum) continue;
    byPart.set(p.id, inside);
    shares.set(p.id, sum);
    inside.forEach((s, i) => (whole[i] += s * face));
  }
  if (!shares.size) return null;
  const time = carrier.universalTime,
    // The mass centre of now, not of the last step: a restored flight finds the same.
    center = centerOfMass({stats: carrier.vesselStats(), q: carrier.q, pos: carrier.pos}),
    reference = referenceBody(center, time),
    velocity = surfaceRelativeVelocity(center, carrier.vel, time, reference),
    omega = carrier.omega.clone().sub(surfaceAngularVelocity(reference)),
    axes = holds.map(h => h.axis.clone().applyQuaternion(carrier.q)),
    air = (inside: readonly number[] | undefined, at: T.Vector3): T.Vector3 => {
      const sum = inside?.reduce((a, b) => a + b, 0) ?? 0,
        out = new T.Vector3();
      if (!inside || !sum) return out;
      const motion = omega.clone().cross(at.clone().sub(center)).add(velocity);
      inside.forEach((s, i) => {
        if (s) out.addScaledVector(holdAir(motion, axes[i], holds[i].closed), (s / sum) * stillness(sum));
      });
      return out;
    },
    body = faces > 0 ? whole.map(s => s / faces) : undefined;
  return {
    part: (id, at) => air(byPart.get(id), at),
    body: at => air(body, at),
    shares
  };
}
/** Whether there is wind to be sheltered from where a craft is: none in space, none under water. */
function windy(f: Flight): boolean {
  const at = centerOfMass(f);
  if (referenceBody(at, f.universalTime).id !== 'planet') return false;
  const altitude = bodyAltitude(at, f.universalTime);
  return altitude > 0 && atmosphere(altitude).density > 0;
}
/** The shelters of a world's vessels at one instant, before any of them steps. Most worlds have none. */
export function bayShelters(vessels: readonly Flight[]): Map<Flight, BayShelter> | null {
  if (vessels.length < 2) return null;
  let out: Map<Flight, BayShelter> | null = null;
  for (const carrier of vessels) {
    if (!holdsOf(carrier).length) continue;
    for (const v of vessels) {
      if (v === carrier || !v.parts.length) continue;
      const shelter = bayShelter(v, carrier);
      if (!shelter || !windy(v)) continue;
      // Between two bays the one that holds more of the craft.
      const other = out?.get(v),
        held = (s: BayShelter) => [...s.shares.values()].reduce((a, b) => a + b, 0);
      if (!other || held(shelter) > held(other)) (out ??= new Map<Flight, BayShelter>()).set(v, shelter);
    }
  }
  return out;
}
