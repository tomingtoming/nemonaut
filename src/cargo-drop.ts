// Dropping cargo out of an open bay in flight. Let go, a payload is a craft of its own in the wind: a light
// one is blown aft faster than it falls, and meets the bay's rear wall or the fuselage behind it. Told before
// the release, with the speed at which it falls clear (ui-chrome.ts). It is reckoned from the
// payload's own drag, its mass and the boxes of the craft around it, over the second or two the fall takes; the
// payload's turning in the wind is left out. Checked against flown drops in tests/cargo-drop.test.mjs. No DOM.
import * as T from 'three';
import {PARTS} from './catalog.js';
import {ShapeType, type Collider} from './physics.js';
import {bodyAltitude, bodyGravity, referenceBody} from './celestial.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {atmosphere} from './planet.js';
import {centerOfMass} from './center-of-mass.js';
import {createBodyAerodynamics, type BodyDragPart} from './body-drag.js';
import {descendants, statistics, type Flight} from './core.js';
import {cargoReleaseDirection, containingCargoBay} from './cargo-access.js';
import {VESSEL_COLLISION} from './vessel-collision.js';

/** What the release leaves out, on the way to a hit: faster than this (m/s) counts as one that breaks parts. */
const BREAKS = VESSEL_COLLISION.impactSpeed * 0.9;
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
    mass = statistics(branch, f.fuel, f.ballast, f.thermal, f.gearDeployed).mass,
    model = createBodyAerodynamics(
      branch.map((p): BodyDragPart => p),
      f.gearDeployed
    ),
    area = model.dragArea(wind, speed / air.soundSpeed);
  model.dispose();
  // The craft holds its path: seen from it, the payload falls with the weight the craft's wings carry.
  const fall = bodyGravity(center, f.universalTime).applyQuaternion(toCraft),
    boxes = (own: boolean) =>
      f.parts
        .filter(p => ids.has(p.id) === own)
        .flatMap(p => (f.colliderGroups.get(p.id) ?? []).map(c => ({part: p, box: box(c.collider)}))),
    payload = boxes(true),
    craft = boxes(false),
    // How far the payload may move along each axis before the two boxes overlap there, and until they part.
    pairs = payload.flatMap(a =>
      craft
        .filter(b => !b.box.clone().expandByScalar(TOUCHING).intersectsBox(a.box))
        .map(b => ({
          part: b.part,
          low: b.box.min.clone().sub(a.box.max),
          high: b.box.max.clone().sub(a.box.min)
        }))
    ),
    hull = craft.reduce((sum, b) => sum.union(b.box), new T.Box3()),
    load = payload.reduce((sum, b) => sum.union(b.box), new T.Box3()),
    axes = ['x', 'y', 'z'] as const;
  const meets = (initial: number): string | null => {
    const offset = new T.Vector3(),
      velocity = release.clone().multiplyScalar(PARTING),
      through = new T.Vector3();
    for (let t = 0; t < LONGEST; t += STEP) {
      // The wind the payload feels is the craft's, less what it has already been blown back.
      through.copy(wind).multiplyScalar(initial).add(velocity);
      const pressure = 0.5 * air.density * through.length() * area;
      velocity.addScaledVector(fall, STEP).addScaledVector(through, (-pressure / mass) * STEP);
      const before = offset.clone();
      offset.addScaledVector(velocity, STEP);
      if (!load.clone().translate(offset).intersectsBox(hull)) return null;
      for (const p of pairs) {
        if (axes.some(k => offset[k] <= p.low[k] || offset[k] >= p.high[k])) continue;
        // It came in along the axis on which the boxes were still apart.
        const axis = axes.find(k => before[k] <= p.low[k] || before[k] >= p.high[k]);
        if (axis && Math.abs(velocity[axis]) > BREAKS) return PARTS[p.part.type].name;
      }
    }
    return null;
  };
  const hits = meets(speed);
  if (!hits) return {hits, clearUpTo: speed};
  for (let v = Math.floor((speed - 1) / SPEED_STEP) * SPEED_STEP; v >= SLOWEST; v -= SPEED_STEP)
    if (!meets(v)) return {hits, clearUpTo: v};
  return {hits, clearUpTo: null};
}
/** In words, before the release. */
export function cargoDropText(d: CargoDrop): string {
  return !d.hits
    ? 'いま切り離せば、積荷は機体に当たらずに落ちます'
    : d.clearUpTo
      ? 'いま切り離すと積荷が' + d.hits + 'に当たります · ' + d.clearUpTo + ' m/s以下なら当たりません'
      : 'いま切り離すと積荷が' + d.hits + 'に当たります · 積荷を前寄り・扉の近くへ';
}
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
