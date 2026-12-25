// A parachute as one sees it: over its craft while it carries, and once the craft is down the cloth that loses its air,
// sinks to one side in some three seconds and stays there with slack lines, on the ground or on the water.
//  - It falls the way the craft leans, or where it stands upright a way of its own that is the same after every loading.
//  - It lies clear of the craft: the lines run down its side and over the ground, and the hem begins beyond them.
//  - The cloth is the open canopy's own mesh, moved vertex by vertex here while it falls, and then left alone; on the
//    water it goes on moving with the swell and darkens as it soaks. No program is made for it.
//  - A craft found lying (loaded, switched to), time that runs fast and an eye far away see only the end.
//  - It begins at the first touch, when the lines go slack, and does not come up again unless the craft climbs away. The
//    physics keeps a chute's drag until the craft is at rest (recovery.ts), and then lets it go in one step.
import * as T from 'three';
import {boxCenter} from './aero.js';
import {spec} from './catalog.js';
import {bodyState, bodyUp, referenceBody} from './celestial.js';
import type {Flight, FlightPart} from './core.js';
import {partRotation} from './part-frame.js';
import type {ParachuteState} from './recovery.js';
import {fixedToInertial, inertialToFixed, overWater, surfaceRelativeVelocity} from './surface-frame.js';
import {groundHeight, groundUnder} from './terrain.js';

/** Seconds from the canopy that stands to the cloth that lies, and until it is soaked. */
const FALLS = 3.2,
  SOAKS = 14;
/** From farther off than this (m) the fall is not shown. */
const FAR = 700;
/** Sliding faster than this (m/s) a craft still pulls its canopy along: a drag chute on a runway. */
const PULLS = 12;
/** Metres over the place of its first touch at which a craft has climbed away with its canopy still open. */
const AWAY = 8;
/** Seconds in which the canopy loses the speed it came down with. */
const BRAKES = 0.35;
/** The open canopy's model (assets-source/generate_parachute.py): its radius, the height of its hem over the pack, its rise. */
const RADIUS = 7,
  HEM = 9,
  RISE = 3,
  GORES = 24;
/** Metres of the cloth from hem to apex and to either side of the middle as it lies crumpled. */
const LONG = 7.4,
  WIDE = 4.7;
/** Points along a line. */
const KNOTS = 16;

const smooth = T.MathUtils.smoothstep,
  mix = T.MathUtils.lerp;
/** A number of its own for an id, 0..1. */
function ownNumber(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}
export interface Lie {
  /** Where the lines reach the ground beside the craft and where the hem begins (m from the pack). */
  rest: number;
  reach: number;
  /** Height of the pack (m) and of the cloth's lowest layer over the ground. */
  pack: number;
  lift: number;
  /** Changes the folds. */
  seed: number;
  /** How high it stays rumpled: less on the water. */
  full: number;
}
/**
 * Where a point of the cloth lies in the end: x away from the craft, y up, z aside. `along`: 0 at the hem, 1 at the apex;
 * `round`: the angle about the canopy's axis from the way it fell. The far half came down first and lies below.
 */
export function lyingAt(
  along: number,
  round: number,
  {reach, lift, seed, full}: Lie
): [number, number, number] {
  const girth = Math.sin((1 - along) * (Math.PI / 2)),
    aside = (2 / Math.PI) * Math.asin(Math.max(-1, Math.min(1, Math.sin(round)))),
    above = Math.cos(round) < 0,
    edge = 1 - aside * aside,
    s = seed * 6.283,
    // The two layers have slipped over each other, and neither lies straight.
    slip = above ? 1.7 : 0,
    x =
      reach +
      LONG * along * (1 - 0.13 * edge0(aside) * along) +
      0.45 * Math.sin(3.1 * aside + s + slip) * (1 - 0.6 * along) +
      0.3 * Math.sin(6.3 * aside - 3.7 * along + 2 * s + slip) +
      0.12 * Math.sin(GORES * round),
    z =
      WIDE * girth ** 0.45 * aside * (1 + 0.14 * Math.sin(4.2 * along + s + slip)) +
      0.6 * Math.sin(2.6 * along + s) +
      0.28 * Math.sin(5.9 * along + 4.1 * aside + slip - s),
    // Gores fold up between their seams, wrinkles run across them, and air is caught under the middle.
    fold = Math.abs(Math.sin((GORES / 2) * round + 1.3 * Math.sin(5 * along + s))),
    wrinkle = 0.5 + 0.5 * Math.sin(17 * along + 5 * Math.sin(3 * aside + s)),
    lump = 0.5 + 0.5 * Math.sin(4.1 * along + 3.3 * aside + 3 * s);
  return [
    x,
    lift +
      (above
        ? 0.045 + full * edge * (0.08 + 0.2 * fold + 0.1 * wrinkle + 0.3 * lump * lump * girth)
        : 0.03 * fold * edge),
    z
  ];
}
/** The corners of the hem draw back a little toward the apex. */
const edge0 = (aside: number): number => aside * aside;

interface Fallen {
  /** The point under the pack, and the way the cloth fell, fixed to the turning planet. */
  place: T.Vector3;
  way: T.Vector3;
  bodyId: string;
  water: boolean;
  since: number;
  /** How fast it came down (m/s). */
  speed: number;
  lie: Lie;
  group: T.Group;
  cloth: Cloth[];
  lines: {geometry: T.BufferGeometry; round: number[]; start: Float32Array};
  materials: T.MeshStandardMaterial[];
  dry: T.Color[];
  settled: boolean;
  /** Afloat and at rest: its meshes, and where the pack was then. */
  afloat: {meshes: Riding[]; pack: T.Vector3} | null;
}
interface Cloth {
  geometry: T.BufferGeometry;
  /** Of each vertex: where it was as the canopy still stood, and its place on the cloth. */
  start: Float32Array;
  along: Float32Array;
  round: Float32Array;
}
const known = new WeakMap<T.Object3D, {open: boolean; speed: number; fallen: Fallen | null; gone: boolean}>();
/** The canopies of a craft that are on their way down. */
const sinking = new WeakMap<Flight, Set<T.Object3D>>();
/** Whether a canopy of this craft is seen to sink just now. */
export const canopySinks = (f: Flight): boolean => (sinking.get(f)?.size ?? 0) > 0;
function note(f: Flight, canopy: T.Object3D, sinks: boolean): void {
  const all = sinking.get(f);
  if (!sinks) all?.delete(canopy);
  else if (all) all.add(canopy);
  else sinking.set(f, new Set([canopy]));
}
const at = new T.Vector3(),
  up = new T.Vector3(),
  side = new T.Vector3(),
  way = new T.Vector3(),
  corner = new T.Vector3(),
  upright = new T.Vector3(0, 1, 0),
  basis = new T.Matrix4(),
  back = new T.Quaternion();

/** The cloth of a part of the canopy's mesh, without the straight lines that hang from it. */
function clothOf(mesh: T.Mesh<T.BufferGeometry>, toFrame: T.Matrix4, middle: T.Vector3): Cloth {
  const from = mesh.geometry.getAttribute('position'),
    index = mesh.geometry.getIndex(),
    kept: number[] = [],
    count = index ? index.count : from.count,
    corner_ = (i: number) => (index ? index.getX(i) : i);
  for (let i = 0; i < count; i += 3) {
    const [a, b, c] = [corner_(i), corner_(i + 1), corner_(i + 2)];
    if (from.getY(a) > HEM - 1 && from.getY(b) > HEM - 1 && from.getY(c) > HEM - 1) kept.push(a, b, c);
  }
  const geometry = new T.BufferGeometry(),
    start = new Float32Array(from.count * 3),
    along = new Float32Array(from.count),
    round = new Float32Array(from.count);
  for (let i = 0; i < from.count; i++) {
    at.fromBufferAttribute(from, i);
    const polar = Math.atan2(Math.hypot(at.x, at.z) / RADIUS, Math.max(0, at.y - HEM) / RISE);
    along[i] = Math.max(0, 1 - polar / (Math.PI / 2));
    at.applyMatrix4(toFrame).toArray(start, 3 * i);
    round[i] = Math.atan2(at.z - middle.z, at.x - middle.x);
  }
  // (What the material's program reads besides, as the model has it.)
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes))
    geometry.setAttribute(name, attribute);
  geometry.setAttribute('position', new T.BufferAttribute(start.slice(), 3));
  geometry.setAttribute('normal', new T.BufferAttribute(new Float32Array(from.count * 3), 3));
  geometry.setIndex(kept);
  return {geometry, start, along, round};
}
/** Lines as thin three-sided tubes, KNOTS points each. */
function linesGeometry(): T.BufferGeometry {
  const geometry = new T.BufferGeometry(),
    index: number[] = [];
  for (let line = 0; line < GORES; line++)
    for (let k = 0; k + 1 < KNOTS; k++)
      for (let c = 0; c < 3; c++) {
        const a = (line * KNOTS + k) * 3 + c,
          b = (line * KNOTS + k) * 3 + ((c + 1) % 3);
        index.push(a, a + 3, b, b, a + 3, b + 3);
      }
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(GORES * KNOTS * 9), 3));
  geometry.setAttribute('normal', new T.BufferAttribute(new Float32Array(GORES * KNOTS * 9), 3));
  geometry.setIndex(index);
  return geometry;
}
/** How far the craft reaches from under its pack the way the cloth falls (m), over the width the lines take. */
function hullReach(f: Flight, pack: T.Vector3): number {
  let far = 0.6;
  for (const p of f.parts) {
    const {size} = spec(p),
      turn = partRotation(p),
      middle = boxCenter(p);
    for (let k = 0; k < 8; k++) {
      corner
        .set(((k & 1) - 0.5) * size[0], (((k >> 1) & 1) - 0.5) * size[1], ((k >> 2) - 0.5) * size[2])
        .applyQuaternion(turn)
        .add(middle)
        .applyQuaternion(f.q)
        .add(f.pos)
        .sub(pack);
      if (Math.abs(corner.dot(side)) < 3) far = Math.max(far, corner.dot(way));
    }
  }
  return far;
}
/** Sets `up`, `way` and `side` and the frame of the place: on the ground under the pack, or on the water. */
function placeFrame(group: T.Object3D, place: T.Vector3): void {
  side.crossVectors(way, up).normalize();
  way.crossVectors(up, side).normalize();
  group.position.copy(place);
  group.quaternion.setFromRotationMatrix(basis.makeBasis(way, up, side));
}
/** Which way the hatch of a capsule looks (its own axes; assets-source/generate_hero_command.py). */
const HATCH: Record<string, readonly [number, number, number]> = {
  capsule: [0, 0, -1],
  capsuleWide: [0, 0, -1],
  capsuleEarly: [-1, 0, 0]
};
/** Turns `way` aside where it would lay the lines over the hatch: a crew wants to get out. */
function clearOfHatch(f: Flight): void {
  for (const p of f.parts) {
    const looks = HATCH[p.type];
    if (!looks) continue;
    const hatch = new T.Vector3(...looks).applyQuaternion(partRotation(p)).applyQuaternion(f.q);
    hatch.addScaledVector(up, -hatch.dot(up));
    if (hatch.length() < 0.3) continue;
    hatch.normalize();
    way.normalize();
    const toward = way.dot(hatch);
    if (toward < 0.3) continue;
    way.addScaledVector(hatch, -toward);
    if (way.length() < 0.05) way.crossVectors(up, hatch);
    way.normalize().multiplyScalar(0.95).addScaledVector(hatch, 0.25).normalize();
  }
}
function letFall(canopy: T.Object3D, f: Flight, p: FlightPart, open: boolean, speed: number): Fallen {
  const time = f.universalTime,
    pack = new T.Vector3(...p.p).applyQuaternion(f.q).add(f.pos),
    body = referenceBody(pack, time),
    water = overWater(pack, time, body),
    ground = water ? null : groundUnder(pack, time, body),
    middle = bodyState(body, time).position,
    axis = upright.clone().applyQuaternion(partRotation(p)).applyQuaternion(f.q),
    own = ownNumber(p.id + p.type);
  up.copy(pack).sub(middle).normalize();
  const height = pack.distanceTo(middle) - body.radius - (water ? 0 : groundHeight(pack, time, body)),
    place = pack.clone().addScaledVector(up, -height);
  if (ground) up.copy(ground.normal);
  // The way it leans; upright: a way of its own, counted from north.
  way.copy(axis).addScaledVector(up, -axis.dot(up));
  if (way.length() < 0.15) {
    way.copy(fixedToInertial(at.set(1, 0, 0), time, body)).sub(fixedToInertial(at.set(0, 0, 0), time, body));
    way.addScaledVector(up, -way.dot(up));
    if (way.lengthSq() < 1e-6) way.set(0.3, 0.2, 0.9).cross(up);
    way.normalize().applyAxisAngle(up, own * 2 * Math.PI);
  }
  clearOfHatch(f);
  const group = new T.Group();
  placeFrame(group, place);
  group.updateMatrix();
  // Where the open canopy stands now, in that frame. (Not where it was drawn last: a planet goes on by 150 m a picture.)
  canopy.position.copy(pack);
  canopy.quaternion.setFromUnitVectors(upright, bodyUp(pack, time));
  if (!open) canopy.scale.setScalar(1);
  canopy.updateMatrix();
  const toFrame = group.matrix.clone().invert().multiply(canopy.matrix),
    centre = new T.Vector3(0, HEM, 0).applyMatrix4(toFrame),
    rest = Math.min(12, hullReach(f, pack) + 0.3),
    // (Over the grass of home it lies on the blades.)
    lie: Lie = {
      rest,
      reach: Math.max(3, rest + 1.3),
      pack: height,
      lift: water ? 0.07 : body.id === 'planet' ? 0.2 : 0.03,
      seed: own,
      full: water ? 0.6 : 1
    },
    cloth: Cloth[] = [],
    materials: T.MeshStandardMaterial[] = [];
  let last: T.Material | null = null;
  canopy.traverse(o => {
    if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial)) return;
    const material = o.material.clone();
    material.onBeforeCompile = o.material.onBeforeCompile;
    material.customProgramCacheKey = o.material.customProgramCacheKey;
    o.updateMatrix();
    const part = clothOf(o, toFrame, centre),
      mesh = new T.Mesh(part.geometry, material);
    cloth.push(part);
    materials.push(material);
    // (The lines are of the paler cloth's thread.)
    if (!last || material.color.b > 0.3) last = material;
    group.add(mesh);
  });
  const lines = linesGeometry(),
    round = Array.from({length: GORES}, (_, k) => {
      at.set(Math.cos((2 * Math.PI * k) / GORES), 0, Math.sin((2 * Math.PI * k) / GORES)).transformDirection(
        toFrame
      );
      return Math.atan2(at.z, at.x);
    }),
    start = new Float32Array(GORES * 3);
  for (let k = 0; k < GORES; k++)
    at.set(RADIUS * Math.cos((2 * Math.PI * k) / GORES), HEM, RADIUS * Math.sin((2 * Math.PI * k) / GORES))
      .applyMatrix4(toFrame)
      .toArray(start, 3 * k);
  if (last) group.add(new T.Mesh(lines, last));
  for (const mesh of group.children) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
  }
  return {
    place: inertialToFixed(place, time, body),
    way: inertialToFixed(place.clone().add(way), time, body).sub(inertialToFixed(place, time, body)),
    bodyId: body.id,
    water,
    since: open ? time : time - SOAKS - FALLS,
    speed,
    lie,
    group,
    cloth,
    lines: {geometry: lines, round, start},
    materials,
    dry: materials.map(m => m.color.clone()),
    settled: false,
    afloat: null
  };
}
/** The way down of a point, 0 to 1: the far side of the hem first, the apex last, everything at rest at the end. */
const downAt = (u: number, along: number, round: number): number => {
  const late = 0.26 * along + 0.1 * (1 - Math.cos(round)) * 0.5;
  return smooth(u, late, 0.66 + late);
};
/** Where a point of the cloth is `u` of the way down. */
function sink(
  u: number,
  start: Float32Array,
  i: number,
  along: number,
  round: number,
  lie: Lie,
  dropped: number,
  out: T.Vector3
): void {
  const k = downAt(u, along, round),
    [x, y, z] = lyingAt(along, round, lie),
    sx = start[3 * i],
    sy = start[3 * i + 1] - dropped,
    sz = start[3 * i + 2],
    // It flutters while the air goes out of it.
    loose = Math.sin(Math.PI * Math.min(1, u * 1.1)) * (1 - k),
    flap = loose * 0.5 * Math.sin(9 * u + 4 * round + 5 * along + lie.seed * 6);
  out.set(
    mix(sx, x, k ** 0.8) + 0.5 * flap,
    Math.max(y, mix(sy, y, k ** 1.25) + flap),
    // The skirt draws together before it lands.
    mix(sz, z, k ** 0.7) * (1 - 0.18 * loose)
  );
}
/** Two waves: heights (m), the angle of a place on them, radians a second. */
const WAVES = [
  {high: 0.05, place: (x: number, z: number) => 0.9 * x + 0.4 * z, speed: -1.4},
  {high: 0.035, place: (x: number, z: number) => 1.7 * z - 0.6 * x, speed: 2.1}
] as const;
/** A mesh at rest on the water: where it lies on a flat sea, and what each vertex has of the waves and of the pack's way. */
interface Riding {
  geometry: T.BufferGeometry;
  flat: Float32Array;
  /** Per vertex: sine and cosine of its place on each wave, times the height. */
  wave: Float32Array;
  /** Per vertex: how much of the pack's movement it makes; null for the cloth, which makes none. */
  tied: Float32Array | null;
}
function riding(geometry: T.BufferGeometry, tied: Float32Array | null): Riding {
  const from = geometry.getAttribute('position'),
    wave = new Float32Array(from.count * 4);
  for (let i = 0; i < from.count; i++)
    for (const [k, {high, place}] of WAVES.entries()) {
      // (Beside the craft the lines hang in the air.)
      const share = high * (tied ? 1 - Math.min(1, 1.6 * tied[i]) : 1),
        angle = place(from.getX(i), from.getZ(i));
      wave[4 * i + 2 * k] = share * Math.sin(angle);
      wave[4 * i + 2 * k + 1] = share * Math.cos(angle);
    }
  return {geometry, flat: new Float32Array(from.array), wave, tied};
}
/** The swell under what lies: heights alone change, and the ends of the lines go with the pack. `eased`: 0 to 1. */
function ride({geometry, flat, wave, tied}: Riding, time: number, moved: T.Vector3, eased: number): void {
  const to = geometry.getAttribute('position'),
    out = to.array,
    [c1, s1, c2, s2] = WAVES.flatMap(({speed}) => [
      eased * Math.cos(speed * time),
      eased * Math.sin(speed * time)
    ]);
  for (let i = 0; i < to.count; i++) {
    const w = 4 * i,
      y = flat[3 * i + 1] + wave[w] * c1 + wave[w + 1] * s1 + wave[w + 2] * c2 + wave[w + 3] * s2,
      share = tied ? tied[i] : 0;
    out[3 * i + 1] = y + share * moved.y;
    if (share) {
      out[3 * i] = flat[3 * i] + share * moved.x;
      out[3 * i + 2] = flat[3 * i + 2] + share * moved.z;
    }
  }
  to.needsUpdate = true;
}
function drape(d: Fallen, u: number, dropped: number, pack: T.Vector3): void {
  for (const {geometry, start, along, round} of d.cloth) {
    const to = geometry.getAttribute('position');
    for (let i = 0; i < along.length; i++) {
      sink(u, start, i, along[i], round[i], d.lie, dropped, at);
      to.setXYZ(i, at.x, at.y, at.z);
    }
    to.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  const {geometry, round, start} = d.lines,
    to = geometry.getAttribute('position'),
    slack = Math.max(smooth(u, 0, 0.6), Math.min(0.5, dropped / 4)),
    laid = smooth(u, 0.5, 0.9),
    floor = d.lie.lift * 0.6 + 0.02;
  for (let j = 0; j < round.length; j++) {
    sink(u, start, j, 0, round[j], d.lie, dropped, at);
    const {x: hx, y: hy, z: hz} = at,
      px = pack.x + 0.2 * Math.cos(round[j]),
      pz = pack.z + 0.2 * Math.sin(round[j]);
    for (let k = 0; k < KNOTS; k++) {
      const s = k / (KNOTS - 1),
        bow = slack * 4 * s * (1 - s),
        x = mix(px, hx, s) + 0.18 * bow * Math.sin(4 * s + 2.4 * j),
        // Close together beside the craft, apart at the hem; no two alike.
        z = mix(pz, hz, mix(s, s * s, slack)) + 0.26 * bow * Math.sin(5.5 * s + 1.7 * j),
        away = Math.hypot(x - pack.x, z - pack.z),
        hang = Math.max(floor, pack.y * (1 - away / Math.max(0.5, d.lie.rest))),
        // First they only sag, then they come to lie over the craft's side and on the ground.
        sag = Math.max(floor, mix(pack.y, hy, s) - 1.6 * bow),
        y = mix(sag, s === 1 ? hy : hang, laid),
        at3 = (j * KNOTS + k) * 3;
      to.setXYZ(at3, x, y + 0.012, z);
      to.setXYZ(at3 + 1, x + 0.008, y, z + 0.011);
      to.setXYZ(at3 + 2, x - 0.008, y, z - 0.011);
    }
  }
  to.needsUpdate = true;
  geometry.computeVertexNormals();
}
/** Lets go of what was made for a canopy that lies. */
function takeUp(d: Fallen): void {
  d.group.removeFromParent();
  for (const {geometry} of d.cloth) geometry.dispose();
  d.lines.geometry.dispose();
  for (const m of d.materials) m.dispose();
}
/** The craft's velocity against the ground, and `up` there. */
function drift(f: Flight, place: T.Vector3): T.Vector3 {
  up.copy(bodyUp(place, f.universalTime));
  return surfaceRelativeVelocity(place, f.vel, f.universalTime);
}
/** Whether a canopy sinks or lies: from the first touch on, though the physics counts it as open for a while. */
function comesDown(
  f: Flight,
  p: FlightPart,
  chute: ParachuteState,
  {fallen}: {fallen: Fallen | null}
): boolean {
  if (chute.status === 'landed') return true;
  if (!(chute.fraction > 0)) return false;
  const touches = f.afloat || !!f.telemetry.groundContact,
    // (A wreck's flight has stopped, and so has the state of its chutes.)
    wrecked = f.crashed && (f.telemetry.surfaceSpeed ?? 9) < 1;
  if (!fallen && !touches && !wrecked) return false;
  const place = corner
    .set(...p.p)
    .applyQuaternion(f.q)
    .add(f.pos);
  if (!fallen) {
    const along = drift(f, place);
    return along.addScaledVector(up, -along.dot(up)).length() < PULLS;
  }
  if (touches || f.crashed) return true;
  // A skip or a wave lifts it a little: that brings no canopy up again.
  const body = referenceBody(place, f.universalTime),
    height =
      place.distanceTo(bodyState(body, f.universalTime).position) -
      body.radius -
      (fallen.water ? 0 : groundHeight(place, f.universalTime, body));
  return height < fallen.lie.pack + AWAY;
}
/**
 * One canopy in this frame: `canopy` is the open model, a child of the world; the cloth that lies is put beside it.
 * `eye`: where it is seen from.
 */
export function showCanopy(
  canopy: T.Object3D,
  f: Flight,
  p: FlightPart | undefined,
  chute: ParachuteState | undefined,
  eye: T.Vector3
): void {
  let mine = known.get(canopy);
  if (!mine) known.set(canopy, (mine = {open: false, speed: 0, fallen: null, gone: false}));
  if (!p || !chute || !comesDown(f, p, chute, mine)) {
    if (mine.fallen) takeUp(mine.fallen);
    note(f, canopy, false);
    mine.fallen = null;
    mine.gone = false;
    mine.open = canopy.visible = !!p && !!chute && chute.fraction > 0;
    if (!p || !chute || !canopy.visible) return;
    canopy.position.fromArray(p.p).applyQuaternion(f.q).add(f.pos);
    canopy.quaternion.setFromUnitVectors(upright, bodyUp(canopy.position, f.universalTime));
    const scale = Math.sqrt(chute.fraction);
    canopy.scale.set(scale, 0.45 + 0.55 * scale, scale);
    mine.speed = Math.max(0, -drift(f, canopy.position).dot(up));
    return;
  }
  canopy.visible = false;
  if (mine.gone) return;
  const time = f.universalTime,
    fresh = !mine.fallen,
    d = (mine.fallen ??= letFall(canopy, f, p, mine.open, Math.min(15, mine.speed)));
  if (fresh) canopy.parent?.add(d.group);
  const pack = new T.Vector3(...p.p).applyQuaternion(f.q).add(f.pos),
    body = referenceBody(pack, time);
  if (body.id !== d.bodyId) {
    takeUp(d);
    note(f, canopy, false);
    mine.fallen = null;
    mine.gone = true;
    return;
  }
  const middle = bodyState(body, time).position;
  way.copy(fixedToInertial(at.copy(d.place).add(d.way), time, body));
  way.sub(fixedToInertial(d.place, time, body));
  if (d.water || !d.settled) {
    // It is tied to what floats there, and on the ground as well until it lies: the craft may still slide.
    up.copy(pack).sub(middle);
    const height = up.length() - body.radius - (d.water ? 0 : groundHeight(pack, time, body));
    up.normalize();
    if (d.water && height > 14) {
      takeUp(d);
      note(f, canopy, false);
      mine.fallen = null;
      mine.gone = true;
      return;
    }
    corner.copy(pack).addScaledVector(up, -height);
    const ground = d.water ? null : groundUnder(corner, time, body);
    if (ground) up.copy(ground.normal);
    way.addScaledVector(up, -way.dot(up)).normalize();
    placeFrame(d.group, corner);
    if (!d.water) d.place = inertialToFixed(corner, time, body);
  } else {
    const place = fixedToInertial(d.place, time, body),
      ground = groundUnder(place, time, body);
    up.copy(ground ? ground.normal : place.clone().sub(middle).normalize());
    placeFrame(d.group, place);
  }
  const u = d.group.position.distanceTo(eye) > FAR ? 1 : Math.min(1, (time - d.since) / FALLS);
  if (u >= 1 && d.since > time - FALLS) d.since = time - FALLS;
  if (d.water) {
    const wet = smooth(time - d.since, 1, SOAKS);
    d.materials.forEach((m, i) => {
      m.color.copy(d.dry[i]).multiplyScalar(1 - 0.62 * wet);
      m.roughness = mix(0.4, 0.22, wet);
    });
  }
  if (d.settled && !d.water) return;
  // The pack in the cloth's frame: the lines start there.
  pack.sub(d.group.position).applyQuaternion(back.copy(d.group.quaternion).invert());
  if (!d.settled) drape(d, u, d.speed * BRAKES * (1 - Math.exp((d.since - time) / BRAKES)), pack);
  d.settled = u >= 1 && (d.water || (f.telemetry.surfaceSpeed ?? 0) < 0.3);
  note(f, canopy, !d.settled);
  if (!d.water || !d.settled) return;
  if (!d.afloat) {
    const tied = new Float32Array(GORES * KNOTS * 3);
    for (let i = 0; i < tied.length; i++) tied[i] = (1 - (Math.floor(i / 3) % KNOTS) / (KNOTS - 1)) ** 2;
    d.afloat = {
      meshes: [...d.cloth.map(c => riding(c.geometry, null)), riding(d.lines.geometry, tied)],
      pack: pack.clone()
    };
  }
  // (It takes the swell up gently. The light on it stays as it is: the waves are too low to change it.)
  const eased = smooth(time - d.since, FALLS, FALLS + 2);
  pack.sub(d.afloat.pack);
  for (const mesh of d.afloat.meshes) ride(mesh, time, pack, eased);
}
