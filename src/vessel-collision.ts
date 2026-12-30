import * as T from 'three';
import RAPIER, {sharedPhysics, type Collider} from './physics.js';
import {spec} from './catalog.js';
import {partMass, partRotation} from './aero.js';
import {inertiaAbout} from './vessel-inertia.js';
import {DOCK_LIMITS} from './docking-limits.js';
import {centerOfMass} from './center-of-mass.js';
import {contactShapes, type ContactArgs} from './contact-shapes.js';
import {blowBreaks, breakParts, explodes, pressParts, stepRams} from './stage-ram.js';
import {stepBeams} from './light-burns.js';
import {petalShroud} from './shroud-petals.js';
import type {Flight, FlightPart} from './core.js';

/** One resolved vessel-vessel contact pass (VESSEL_COLLISION.onContact receives it). */
export interface VesselContactEvent {
  a: string;
  b: string;
  contacts: number;
  speed: number;
}
/** A collider of a vessel in the pair query: its owning part and the engine's shape arguments. */
interface ContactShape {
  part: FlightPart | undefined;
  args: ContactArgs;
  /** The part and the number of the shape in it: the same from one step to the next. */
  key: string;
}
/** A contact point between two vessels (world position, normal from a to b, signed gap). */
interface VesselContact {
  point: T.Vector3;
  normal: T.Vector3;
  distance: number;
  parts: [FlightPart | undefined, FlightPart | undefined];
}
/** A vessel as a rigid body for impulse resolution. */
interface CollisionBody {
  v: Flight;
  mass: number;
  center: T.Vector3;
  inverseInertia: T.Matrix3;
}

// Vessel-vessel collision after every vessel has stepped in its own world. Rust (parry) finds
// the contacts; this pass applies equal and opposite impulses to the game state, which is
// what the next step imports. Momentum is conserved; restitution is 0 like the colliders.
// onContact(event) observes resolved vessel contacts (tests, diagnostics); null by default.
/** Tunables of the vessel-vessel pass; tests swap onContact and enabled. */
export interface VesselCollisionSettings {
  enabled: boolean;
  onContact: ((event: VesselContactEvent) => void) | null;
  prediction: number;
  slop: number;
  correction: number;
  friction: number;
  iterations: number;
  impactSpeed: number;
}
export const VESSEL_COLLISION: VesselCollisionSettings = {
  enabled: true,
  onContact: null,
  prediction: 0.05,
  slop: 0.005,
  correction: 0.8,
  friction: 0.5,
  iterations: 4,
  impactSpeed: 9
};
// Vessels that overlap when they are first seen together (fresh stages, fragments, restored saves) may keep that
// overlap, pair of shapes by pair of shapes: it is what stood inside the other as they were joined. It can only
// shrink. Pressed deeper than that, or once clear, the two are as solid to each other as any.
interface Pair {
  allowed: Map<string, number>;
  /** Fittings that stood in the other vessel's skin (a strut, a clamp): they slide out of it, and are solid once clear. */
  stuck: Set<string>;
  /** They were joined a moment ago, or are pieces of one: a stage and what it was let go from. */
  kin: boolean;
  /** Pieces of one crash that are not clear of each other yet. */
  adrift: boolean;
}
const pairs = new Map<string, Pair>();
const clear = (): Pair => ({allowed: new Map(), stuck: new Set(), kin: false, adrift: false});
/** A piece of a craft that broke on the ground, in the air or on another one; not of one its own stage has rammed. */
const isWreckage = (v: Flight): boolean => {
  const last = v.failureEvents.at(-1);
  return !!last && !last.origin;
};
/** A small part that carries, holds and pushes nothing. */
const isFitting = (p: FlightPart): boolean => {
  const d = spec(p);
  return d.mass < 100 && !d.fuel && !d.thrust && !d.control;
};
/** Below this depth (m) two shapes touch, they do not stand in each other. */
const TOUCH = 0.02;
const key = (a: Flight, b: Flight) =>
  a.vesselId < b.vesselId ? a.vesselId + '|' + b.vesselId : b.vesselId + '|' + a.vesselId;
// A rebuilt part gets a new Collider. Pose and mass of the vessel can change independently.
const shapeArgs = new WeakMap<Collider, ContactShape['args']>();
function contactArgs(c: Collider): ContactShape['args'] {
  const cached = shapeArgs.get(c);
  if (cached) return cached;
  const p = c.translationWrtParent(),
    q = c.rotationWrtParent(),
    kind = c.shapeType(),
    ball = kind === RAPIER.ShapeType.Ball;
  if (!ball && kind !== RAPIER.ShapeType.Cuboid)
    throw Error('Rust物理: unsupported collider for vessel contact');
  const h = ball ? {x: c.radius(), y: 0, z: 0} : c.halfExtents();
  const args: ContactShape['args'] = [ball ? 1 : 0, h.x, h.y, h.z, p.x, p.y, p.z, q.x, q.y, q.z, q.w];
  shapeArgs.set(c, args);
  return args;
}
// buildColliders replaces the collider group map whenever the collider set changes, so the map identifies
// the set; the part list is checked too because the shapes name its part objects.
const vesselShapes = new WeakMap<
  Flight['colliderGroups'],
  {parts: Flight['parts']; shapes: ContactShape[]}
>();
function shapes(v: Flight): ContactShape[] {
  const cached = vesselShapes.get(v.colliderGroups);
  if (cached && cached.parts === v.parts) return cached.shapes;
  const owner = new Map<number, string>();
  for (const [id, group] of v.colliderGroups) for (const {collider} of group) owner.set(collider.handle, id);
  const parts = new Map<string, FlightPart>();
  for (const p of v.parts) if (!parts.has(p.id)) parts.set(p.id, p);
  const out: ContactShape[] = [],
    count = new Map<string, number>(),
    add = (part: FlightPart | undefined, args: ContactShape['args']) => {
      const id = part?.id ?? '',
        n = count.get(id) ?? 0;
      count.set(id, n + 1);
      out.push({part, args, key: id + '.' + n});
    },
    walled = new Set<string>();
  for (const p of v.parts) {
    const walls = petalShroud(v.parts, p) ? [] : contactShapes(p);
    if (!walls) continue;
    walled.add(p.id);
    for (const args of walls) add(p, args);
  }
  for (let i = 0; i < v.body.numColliders(); i++) {
    const c = v.body.collider(i),
      id = owner.get(c.handle);
    if (id !== undefined && walled.has(id)) continue;
    add(id === undefined ? undefined : parts.get(id), contactArgs(c));
  }
  vesselShapes.set(v.colliderGroups, {parts: v.parts, shapes: out});
  return out;
}
const centresA: number[] = [],
  spot = new T.Vector3();
/** Whether the balls round any two of their shapes meet: told by arithmetic alone, before the engine is asked. */
function anyNear(a: Flight, sa: readonly ContactShape[], b: Flight, sb: readonly ContactShape[]): boolean {
  const reach = (s: ContactShape) => (s.args[0] ? s.args[1] : Math.hypot(s.args[1], s.args[2], s.args[3]));
  centresA.length = 0;
  for (const s of sa) {
    spot.set(s.args[4], s.args[5], s.args[6]).applyQuaternion(a.q);
    centresA.push(spot.x, spot.y, spot.z, reach(s));
  }
  for (const s of sb) {
    spot.set(s.args[4], s.args[5], s.args[6]).applyQuaternion(b.q).add(b.pos).sub(a.pos);
    const r = reach(s) + VESSEL_COLLISION.prediction;
    for (let i = 0; i < centresA.length; i += 4) {
      const x = centresA[i] - spot.x,
        y = centresA[i + 1] - spot.y,
        z = centresA[i + 2] - spot.z,
        far = centresA[i + 3] + r;
      if (x * x + y * y + z * z <= far * far) return true;
    }
  }
  return false;
}
/** The collider sets whose shapes the pair query currently holds (side 0 and 1), to resend only poses. */
let loaded: {
  pair: NonNullable<ReturnType<typeof sharedPhysics>>;
  a: Flight['colliderGroups'];
  b: Flight['colliderGroups'];
} | null = null;
// Facing docking ports belong to the docking capture, not to collision.
function dockingFaces(a: Flight, pa: FlightPart | undefined, b: Flight, pb: FlightPart | undefined): boolean {
  if (!pa || !pb || !spec(pa)?.docking || !spec(pb)?.docking) return false;
  const up = (v: Flight, p: FlightPart) =>
    new T.Vector3(0, 1, 0).applyQuaternion(v.q.clone().multiply(partRotation(p)));
  return Math.acos(T.MathUtils.clamp(-up(a, pa).dot(up(b, pb)), -1, 1)) <= 2 * DOCK_LIMITS.angle;
}
function body(v: Flight): CollisionBody {
  const mass = v.parts.reduce((s, p) => s + partMass(p, v.fuel, v.ballast, v.thermal), 0),
    center = centerOfMass(v);
  return {v, mass, center, inverseInertia: inertiaAbout(v, center).invert()};
}
const velocityAt = (b: CollisionBody, r: T.Vector3) => b.v.vel.clone().add(b.v.omega.clone().cross(r));
function applyImpulse(b: CollisionBody, r: T.Vector3, impulse: T.Vector3, sign: number): void {
  b.v.vel.addScaledVector(impulse, sign / b.mass);
  b.v.omega.add(r.clone().cross(impulse).applyMatrix3(b.inverseInertia).multiplyScalar(sign));
}
function effectiveMass(
  A: CollisionBody,
  B: CollisionBody,
  rA: T.Vector3,
  rB: T.Vector3,
  n: T.Vector3
): number {
  const term = (b: CollisionBody, r: T.Vector3) =>
    r.clone().cross(n).applyMatrix3(b.inverseInertia).cross(r).dot(n);
  return 1 / A.mass + 1 / B.mass + term(A, rA) + term(B, rB);
}
// Speculative contacts: within the prediction distance, the approach that just closes the gap
// during this step (distance/dt) is allowed, so vessels touch instead of stopping early.
export function resolveVesselCollisions(vessels: readonly Flight[], dt: number): VesselContactEvent[] {
  if (!(dt > 0)) throw Error('vessel collision needs the step dt');
  if (!VESSEL_COLLISION.enabled) return [];
  const pair = sharedPhysics();
  if (!pair) return []; // the engine failed to load (worlds then fail too)
  const events: VesselContactEvent[] = [],
    live = vessels.filter(v => v.body && v.parts.length),
    seen = new Set<string>();
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i],
        b = live[j];
      // Wreckage in the air flies through itself: nobody follows its pieces, and there can be many.
      if (a.failureDynamics && b.failureDynamics && !a.telemetry.groundContact && !b.telemetry.groundContact)
        continue;
      const k = key(a, b);
      if (
        a.pos.distanceTo(b.pos) >
        a.world.collisionRadius() + b.world.collisionRadius() + VESSEL_COLLISION.prediction
      ) {
        pairs.delete(k);
        continue;
      }
      seen.add(k);
      const sa = shapes(a),
        sb = shapes(b),
        origin = a.pos.clone(),
        offset = b.pos.clone().sub(origin);
      if (!anyNear(a, sa, b, sb)) {
        pairs.set(k, clear());
        continue;
      }
      if (loaded?.pair !== pair || loaded.a !== a.colliderGroups || loaded.b !== b.colliderGroups) {
        loaded = null;
        pair.pair_reset();
        for (const s of sa)
          if (pair.pair_shape(0, ...s.args) !== 1) throw Error('Rust物理: vessel contact shape rejected');
        for (const s of sb)
          if (pair.pair_shape(1, ...s.args) !== 1) throw Error('Rust物理: vessel contact shape rejected');
        loaded = {pair, a: a.colliderGroups, b: b.colliderGroups};
      }
      if (
        pair.pair_pose(0, 0, 0, 0, a.q.x, a.q.y, a.q.z, a.q.w) !== 1 ||
        pair.pair_pose(1, offset.x, offset.y, offset.z, b.q.x, b.q.y, b.q.z, b.q.w) !== 1
      )
        throw Error('Rust物理: vessel contact pose rejected');
      const count = pair.pair_query(VESSEL_COLLISION.prediction);
      if (!Number.isInteger(count)) throw Error('Rust物理: vessel contact query failed');
      let known = pairs.get(k);
      const fresh = !known,
        contacts: VesselContact[] = [],
        deepest = new Map<string, number>(),
        found: {key: string; contact: VesselContact}[] = [];
      if (!known) pairs.set(k, (known = clear()));
      for (let c = 0; c < count; c++) {
        const read = (f: number) => pair.pair_read(c, f),
          ca = sa[read(7)],
          cb = sb[read(8)];
        if (dockingFaces(a, ca.part, b, cb.part)) continue;
        const at = ca.key + '|' + cb.key,
          distance = read(6);
        deepest.set(at, Math.max(deepest.get(at) ?? 0, -distance));
        found.push({
          key: at,
          contact: {
            point: new T.Vector3(read(0), read(1), read(2)).add(origin),
            normal: new T.Vector3(read(3), read(4), read(5)).normalize(),
            distance,
            parts: [ca.part, cb.part]
          }
        });
      }
      const {allowed} = known;
      if (fresh) {
        // What a crash has just broken off flies through its neighbours until it is clear of them.
        const wreckage = isWreckage(a) && isWreckage(b);
        known.kin = found.length > 0 && !wreckage;
        known.adrift = found.length > 0 && wreckage;
        for (const [at, depth] of deepest) if (depth > TOUCH) allowed.set(at, depth);
        for (const {contact} of found)
          if (contact.distance < -TOUCH)
            for (const p of contact.parts) if (p && isFitting(p)) known.stuck.add(p.id);
      } else
        for (const [at, depth] of allowed) {
          const now = deepest.get(at) ?? 0;
          if (now <= TOUCH) allowed.delete(at);
          else if (now < depth) allowed.set(at, now);
        }
      if (!found.length) known.adrift = false;
      if (known.adrift) continue;
      const {stuck} = known;
      if (stuck.size)
        for (const id of stuck)
          if (!found.some(({contact: {parts}}) => parts.some(p => p?.id === id))) stuck.delete(id);
      for (const {key: at, contact} of found) {
        if (stuck.size && contact.parts.some(p => p && stuck.has(p.id))) continue;
        const inside = allowed.get(at) ?? 0;
        if (inside) {
          contact.distance += inside;
          // Still inside, and no deeper.
          if (contact.distance > -VESSEL_COLLISION.slop) continue;
        }
        contacts.push(contact);
      }
      if (!contacts.length) continue;
      const A = body(a),
        B = body(b);
      const pressed = new Map<FlightPart, number>();
      let impact: {speed: number; contact?: VesselContact} = {speed: 0};
      for (let pass = 0; pass < VESSEL_COLLISION.iterations; pass++)
        for (const c of contacts) {
          const rA = c.point.clone().sub(A.center),
            rB = c.point.clone().sub(B.center),
            n = c.normal;
          const relative = velocityAt(B, rB).sub(velocityAt(A, rA)),
            vn = relative.dot(n),
            closing = vn + Math.max(c.distance, 0) / dt;
          if (closing >= 0) continue;
          if (pass === 0 && -vn > impact.speed) impact = {speed: -vn, contact: c};
          const jn = -closing / effectiveMass(A, B, rA, rB, n),
            normalImpulse = n.clone().multiplyScalar(jn);
          for (const p of c.parts) if (p) pressed.set(p, (pressed.get(p) ?? 0) + jn / dt);
          applyImpulse(A, rA, normalImpulse, -1);
          applyImpulse(B, rB, normalImpulse, 1);
          const after = velocityAt(B, rB).sub(velocityAt(A, rA)),
            tangent = after.addScaledVector(n, -after.dot(n)),
            speed = tangent.length();
          if (speed > 1e-9) {
            const t = tangent.divideScalar(speed),
              jt = Math.min(speed / effectiveMass(A, B, rA, rB, t), VESSEL_COLLISION.friction * jn),
              frictionImpulse = t.multiplyScalar(-jt);
            applyImpulse(A, rA, frictionImpulse, -1);
            applyImpulse(B, rB, frictionImpulse, 1);
          }
        }
      const depth = Math.max(0, ...contacts.map(c => -c.distance - VESSEL_COLLISION.slop));
      if (depth > 0) {
        const n = contacts.reduce((m, c) => (c.distance < m.distance ? c : m)).normal,
          total = A.mass + B.mass,
          shift = depth * VESSEL_COLLISION.correction;
        a.pos.addScaledVector(n, (-shift * B.mass) / total);
        b.pos.addScaledVector(n, (shift * A.mass) / total);
      }
      if (!impact.contact && depth <= 0) continue; // within prediction range but not touching this step
      const event = {a: a.vesselId, b: b.vesselId, contacts: contacts.length, speed: impact.speed};
      events.push(event);
      VESSEL_COLLISION.onContact?.(event);
      const hit = impact.contact;
      if (!hit) continue;
      // The blow, weighed by its energy between vessels just let go of each other (stage-ram.ts); faster than
      // impactSpeed it breaks whatever it meets.
      const energy =
          impact.speed ** 2 /
          2 /
          effectiveMass(A, B, hit.point.clone().sub(A.center), hit.point.clone().sub(B.center), hit.normal),
        fast = impact.speed > VESSEL_COLLISION.impactSpeed;
      for (const [v, part, other] of [
        [a, hit.parts[0], b],
        [b, hit.parts[1], a]
      ] as const) {
        const broken = part
          ? fast
            ? {burst: explodes(v, part), spilt: false}
            : known.kin
              ? blowBreaks(v, part, impact.speed, energy)
              : null
          : null;
        if (part && broken)
          breakParts(
            vessels,
            v,
            [{part, ...broken, speed: impact.speed, position: hit.point.clone()}],
            // By a stage without a cabin or a probe, or by another craft.
            other.parts.some(q => spec(q).control) || isWreckage(other) ? undefined : {by: 'stage'}
          );
      }
      if (known.kin) pressParts(vessels, [a, b], pressed, dt);
    }
  for (const k of pairs.keys()) if (!seen.has(k)) pairs.delete(k);
  stepRams(live, dt, shapes);
  stepBeams(live, dt);
  return events;
}
