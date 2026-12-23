// Dropping cargo out of an open bay in flight. Let go, a payload is a craft of its own: still air around it
// in the bay (bay-shelter.ts), the wind as it comes out of the doors. A light one is blown aft faster than it
// falls, and meets the bay's rear wall or the fuselage behind it. Told before the release, with the speed at
// which it falls clear (ui-chrome.ts). It is reckoned from the payload's own drag, its mass, its share in the
// bay and the boxes of the craft around it, over the second or two the fall takes; the
// payload's turning in the wind is left out. Checked against flown drops in tests/cargo-drop.test.mjs. No DOM.
import * as T from 'three';
import {PARTS, type Part} from './catalog.js';
import {gearRetracted} from './landing-gear.js';
import {ShapeType, type Collider} from './physics.js';
import {bodyAltitude, bodyGravity, referenceBody} from './celestial.js';
import {partCenter, partMass} from './aero.js';
import {boxCorners, partRotation} from './part-frame.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {atmosphere} from './planet.js';
import {centerOfMass} from './center-of-mass.js';
import {createBodyAerodynamics, type BodyDragPart} from './body-drag.js';
import {descendants, statistics, type Flight} from './core.js';
import {cargoReleaseDirection, containingCargoBay} from './cargo-access.js';
import {cargoHolds, facesOf, holdAir, holdShares, partSamples, stillness} from './bay-shelter.js';
import {VESSEL_COLLISION} from './vessel-collision.js';

/** What the release leaves out, on the way to a hit: faster than this (m/s) counts as one that breaks parts. */
const BREAKS = VESSEL_COLLISION.impactSpeed * 0.9;
/** Slower than this (m/s) a touch is not worth a word. */
const TOUCH = 1;
/** The parting speed a decoupler gives (m/s, core.ts separateRoots). */
const PARTING = 0.5;
const STEP = 1 / 120,
  /** A payload still among the craft's boxes after this long (s) stays with it. */
  LONGEST = 3,
  /** Boxes closer than this (m) at the release are mounts and neighbours, not obstacles. */
  TOUCHING = 0.03,
  SLOWEST = 40,
  SPEED_STEP = 5;

export interface CargoDrop {
  /** The part of the craft the payload would break on; null when it falls clear. */
  hits: string | null;
  /** The part it knocks against on the way out, too slowly to break anything; null when it touches none. */
  touches: string | null;
  /** What it hits or touches is landing gear folded into the way out. */
  foldedGear: boolean;
  /** The payload has wings: their lift may carry it back into the craft, which is not reckoned here. */
  winged: boolean;
  /** The speed (m/s) up to which it falls clear; null when no flying speed is slow enough. */
  clearUpTo: number | null;
}
/** The decouplers that would let cargo go out of an open bay now. */
export function releasableCargo(f: Pick<Flight, 'parts' | 'canDecouplePart'>): string[] {
  return f.parts
    .filter(p => PARTS[p.type].decoupler && !!containingCargoBay(f.parts, p) && f.canDecouplePart(p.id))
    .map(p => p.id);
}
function box(c: Collider): T.Box3 {
  const h = c.shapeType() === ShapeType.Ball ? null : c.halfExtents(),
    center = new T.Vector3().copy(c.translationWrtParent()),
    m = new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion().copy(c.rotationWrtParent())).elements,
    half = h
      ? new T.Vector3(
          Math.abs(m[0]) * h.x + Math.abs(m[4]) * h.y + Math.abs(m[8]) * h.z,
          Math.abs(m[1]) * h.x + Math.abs(m[5]) * h.y + Math.abs(m[9]) * h.z,
          Math.abs(m[2]) * h.x + Math.abs(m[6]) * h.y + Math.abs(m[10]) * h.z
        )
      : new T.Vector3().setScalar(c.radius());
  return new T.Box3(center.clone().sub(half), center.add(half));
}
/** What letting go of `ringId` does now; null where no wind blows (space, the ground) or nothing hangs there. */
export function cargoDrop(f: Flight, ringId: string): CargoDrop | null {
  const ring = f.parts.find(p => p.id === ringId),
    release = ring && cargoReleaseDirection(f.parts, ring);
  if (!ring || !release || f.landed || f.telemetry.groundContact) return null;
  const center = centerOfMass(f),
    body = referenceBody(center, f.universalTime);
  if (body.id !== 'planet') return null;
  const air = atmosphere(bodyAltitude(center, f.universalTime)),
    toCraft = f.q.clone().invert(),
    wind = surfaceRelativeVelocity(center, f.vel, f.universalTime).applyQuaternion(toCraft),
    speed = wind.length();
  if (air.density <= 0 || speed < 1) return null;
  wind.divideScalar(speed);
  const ids = descendants(f.parts, ringId),
    branch = f.parts.filter(p => ids.has(p.id)),
    {mass, com: heart} = statistics(branch, f.fuel, f.ballast, f.thermal, f.gearDeployed),
    model = createBodyAerodynamics(
      branch.map((p): BodyDragPart => p),
      f.gearDeployed
    ),
    area = model.dragArea(wind, speed / air.soundSpeed);
  model.dispose();
  // Seen from the craft, the payload falls against the forces that hold the craft up, whichever way they pull:
  // in a banked turn towards the craft's own belly, not the ground.
  const carried = f.telemetry.force?.clone().divideScalar(-f.stats.mass),
    fall = (carried ?? bodyGravity(center, f.universalTime)).applyQuaternion(toCraft),
    boxes = (own: boolean) =>
      f.parts
        .filter(p => ids.has(p.id) === own)
        .flatMap(p =>
          (f.colliderGroups.get(p.id) ?? []).map(({collider: c}) => ({
            part: p,
            box: box(c),
            ball: c.shapeType() === ShapeType.Ball ? c.radius() : 0
          }))
        ),
    payload = boxes(true),
    craft = boxes(false),
    // How far the payload may move along each axis before the two boxes overlap there, and until they part.
    // Folded wheels are balls, and stand in the mouth of the sample transport's bay.
    pairs = payload.flatMap(a =>
      craft
        .filter(b => !b.box.clone().expandByScalar(TOUCHING).intersectsBox(a.box))
        .map(b => ({
          part: b.part,
          own: a.box,
          other: b.box,
          ball: b.ball,
          low: b.box.min.clone().sub(a.box.max),
          high: b.box.max.clone().sub(a.box.min)
        }))
    ),
    hull = craft.reduce((sum, b) => sum.union(b.box), new T.Box3()),
    load = payload.reduce((sum, b) => sum.union(b.box), new T.Box3()),
    axes = ['x', 'y', 'z'] as const,
    holds = cargoHolds(f.parts.filter(p => !ids.has(p.id))),
    // The hold's air for a wind of 1 m/s: what the payload does not feel in there.
    still = holds.map(h => holdAir(wind, h.axis, h.closed)),
    samples = branch.flatMap(p => (facesOf(p) ? [{points: partSamples(p), faces: facesOf(p)}] : [])),
    faces = samples.reduce((sum, s) => sum + s.faces, 0),
    // How much of the hold's air is around the payload `offset` from where it hangs.
    calm = (offset: T.Vector3, out: T.Vector3): T.Vector3 => {
      const inside = holds.map(() => 0);
      for (const s of samples)
        holdShares(s.points, holds, offset).forEach((share, i) => (inside[i] += (share * s.faces) / faces));
      const sum = inside.reduce((a, b) => a + b, 0);
      out.set(0, 0, 0);
      if (sum) inside.forEach((s, i) => out.addScaledVector(still[i], (s / sum) * stillness(sum)));
      return out;
    };
  // The payload as a body, for the blow it takes: a flat one that lands on two parts at once is thrown by the
  // first onto the second, faster than it fell, and vessel-collision.ts takes the contacts in turn like that.
  const inertia = new T.Vector3();
  for (const p of branch) {
    const m = partMass(p, f.fuel, f.ballast, f.thermal),
      at = partCenter(p).sub(heart),
      size = new T.Box3()
        .setFromPoints(boxCorners(PARTS[p.type].size).map(c => c.applyQuaternion(partRotation(p))))
        .getSize(new T.Vector3());
    inertia.x += m * ((size.y ** 2 + size.z ** 2) / 12 + at.y ** 2 + at.z ** 2);
    inertia.y += m * ((size.z ** 2 + size.x ** 2) / 12 + at.z ** 2 + at.x ** 2);
    inertia.z += m * ((size.x ** 2 + size.y ** 2) / 12 + at.x ** 2 + at.y ** 2);
  }
  let touched: Part | null = null,
    exposed = false;
  const winged = branch.some(p => PARTS[p.type].wing);
  /** The part the payload breaks on at this speed; what it only knocks against first is left in `touched`. */
  const meets = (initial: number): Part | null => {
    touched = null;
    exposed = !holds.length;
    const offset = new T.Vector3(),
      velocity = release.clone().multiplyScalar(PARTING),
      through = new T.Vector3(),
      sheltered = new T.Vector3();
    const met = new Set<object>();
    let outside = false;
    for (let t = 0; t < LONGEST; t += STEP) {
      // The wind the payload feels is the craft's, less the bay's shelter and what it has been blown back.
      if (!outside) outside = calm(offset, sheltered).lengthSq() === 0;
      exposed ||= sheltered.distanceToSquared(wind) > 0.01;
      through.copy(wind).sub(sheltered).multiplyScalar(initial).add(velocity);
      const pressure = 0.5 * air.density * through.length() * area;
      velocity.addScaledVector(fall, STEP).addScaledVector(through, (-pressure / mass) * STEP);
      const before = offset.clone();
      offset.addScaledVector(velocity, STEP);
      if (!load.clone().translate(offset).intersectsBox(hull)) return null;
      const spin = new T.Vector3();
      for (const p of pairs) {
        if (met.has(p) || axes.some(k => offset[k] <= p.low[k] || offset[k] >= p.high[k])) continue;
        const own = p.own.clone().translate(offset),
          normal = new T.Vector3(),
          point = new T.Vector3();
        if (p.ball) {
          const middle = p.other.getCenter(new T.Vector3());
          own.clampPoint(middle, point);
          normal.copy(point).sub(middle);
          if (normal.length() > p.ball) continue;
          normal.normalize();
        } else {
          // It came in along the axis on which the boxes were still apart.
          const axis = axes.find(k => before[k] <= p.low[k] || before[k] >= p.high[k]);
          if (axis) normal[axis] = -Math.sign(velocity[axis]);
          own.intersect(p.other).getCenter(point);
        }
        met.add(p);
        const arm = point.sub(heart).sub(offset),
          closing = -velocity.clone().add(spin.clone().cross(arm)).dot(normal);
        if (closing <= 0) continue;
        if (closing > BREAKS) return p.part;
        if (closing > TOUCH) touched ??= p.part;
        const turn = arm.clone().cross(normal).divide(inertia),
          impulse = closing / (1 / mass + turn.clone().cross(arm).dot(normal));
        velocity.addScaledVector(normal, impulse / mass);
        spin.addScaledVector(turn, impulse);
      }
    }
    return null;
  };
  const hit = meets(speed),
    met = hit ?? touched,
    name = (p: Part | null) => p && PARTS[p.type].name,
    answer = (clearUpTo: number | null): CargoDrop => ({
      hits: name(hit),
      touches: hit ? null : name(met),
      foldedGear: !!met && gearRetracted(met, f.gearDeployed),
      winged,
      clearUpTo
    });
  if (!hit) return answer(speed);
  // In still air all the way to the hit: no speed changes it.
  if (exposed)
    for (let v = Math.floor((speed - 1) / SPEED_STEP) * SPEED_STEP; v >= SLOWEST; v -= SPEED_STEP)
      if (!meets(v)) return answer(v);
  return answer(null);
}
/** In words, before the release; and whether it is a warning. */
export function cargoDropText(d: CargoDrop): string {
  if (d.hits)
    return (
      'いま切り離すと積荷が' +
      d.hits +
      (d.clearUpTo
        ? 'に当たります · ' + d.clearUpTo + ' m/s以下なら当たりません'
        : d.foldedGear
          ? 'に当たります · 脚を下ろすと道が空きます'
          : 'に当たります · 積荷を前寄り・扉の近くへ')
    );
  if (d.winged) return '翼のある積荷は、切り離すと風で持ち上がって機体に当たることがあります';
  if (d.touches)
    return (
      'いま切り離すと積荷が' +
      d.touches +
      'に軽く当たります · 壊れない速さです' +
      (d.foldedGear ? ' · 脚を下ろすと道が空きます' : '')
    );
  return 'いま切り離せば、積荷は機体に当たらずに落ちます';
}
export const cargoDropWarns = (d: CargoDrop): boolean => !!d.hits || d.winged;
const answers = new WeakMap<Flight, {at: number; ring: string; drop: CargoDrop | null}>();
/** cargoDrop of the first payload an open bay would let go, worked out again twice a second. */
export function readyDrop(f: Flight): CargoDrop | null {
  const [ring] = f.started && !f.crashed ? releasableCargo(f) : [];
  if (!ring) return null;
  const known = answers.get(f);
  if (known?.ring === ring && Math.abs(f.time - known.at) < 0.5) return known.drop;
  const drop = cargoDrop(f, ring);
  answers.set(f, {at: f.time, ring, drop});
  return drop;
}
