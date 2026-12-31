// A ship that parts at its winch ring: the crew half goes out on cables, turns half round, so that its floor looks
// outward, and the whole is spun up, for weight on board. The ring has jets and propellant of its own.
//
// It is ONE rigid craft whose shape changes. The parts of the crew half are set where the cables have let them go, step by
// step; the middle of the mass stays on its path, and the turn goes on with the momentum it had. True to physics are the
// middle, the momentum, the turn rate, the pull on the cables, the weight and the propellant. NOT modelled, so that nobody
// takes the picture for it:
//  - the cables are always tight: no slack, no stretch;
//  - the halves do not swing against each other, on the cables or about them;
//  - the half that turns round gives the other no push, and what turns it is not asked;
//  - it turns about the hinge's line (the ring's X), whatever stands out to its sides: it does not wobble or tumble;
//  - the ring's two pairs of jets push evenly against each other, so that nothing of it goes into the path.
// While it turns the craft is steered by the ring alone: SAS, wheels and RCS do nothing.
//
// The state is kept beside the craft and saved with it (flight-save.ts), its parts there as they stand closed: a game that
// does not know rings finds a whole craft. No DOM.
import * as T from 'three';
import {angularMomentum, angularVelocity} from './angular-momentum.js';
import {partMass, partRotation} from './aero.js';
import {holdAttitude} from './attitude-hold.js';
import {MOON} from './bodies.js';
import {spec, type Winch} from './catalog.js';
import {bodyOrbitState, referenceBody, bodyAltitude} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight, FlightPart} from './core.js';
import {recordFailure} from './failure-events.js';
import {canControl} from './fleet.js';
import {HINGE, inTheWay} from './winch-ring.js';

const G = 9.81;
/** Metres the cables run a second, and how fast they do for the last two; radians a second of the half turn. */
const RUN = 1,
  GENTLY = 0.25,
  TURN = (6 * Math.PI) / 180;
/** Metres paid out before it may begin to swing at the least, and the room left round it. */
const FREE = 4,
  ROOM = 1;
/** Slower than this (rad/s) a craft may part. */
const STILL = 0.02;
/** Weights (g) that are offered: that of Monaka, half and all of home's. Under LEAST it is not worth the way. */
export const WEIGHTS: readonly number[] = [MOON.mu / MOON.radius ** 2 / G, 0.5, 1];
const LEAST = 0.1;
/** Share of the ring's propellant that may be spoken for, there and back. */
const SPARE = 0.95;
/** Share of the breaking load the cables are asked to bear. */
const STRAIN = 0.8;
/** The push of the wind (Pa) that tears a parted craft. */
const WIND = 5;

/** 'out': on its way out or there; 'in': on its way back. */
export type TetherAim = 'out' | 'in';
export type TetherPhase = 'pay' | 'spin' | 'steady' | 'slow' | 'reel';
export interface Tether {
  readonly ring: string;
  aim: TetherAim;
  phase: TetherPhase;
  /** Nothing moves until it is told to go on; the turn it has goes on. */
  halted: boolean;
  /** Metres of cable out, and how far (rad) the crew half has turned round. */
  paid: number;
  turn: number;
  /** The weight (g) asked for. */
  weight: number;
  /** rad/s, about `axis` in the craft's own frame; 0: it does not turn, and the SAS has it. */
  rate: number;
  readonly axis: T.Vector3;
  /** What the ring has done with its propellant: it ran dry before the turn was what it should be. */
  dry: boolean;
  /** The poses of the crew half's parts in the closed craft; `kept`: the paint had a place of its own already. */
  readonly home: ReadonlyMap<string, Home>;
  /** What was set last, to tell when the parts have to be set anew; how many parts the craft had then. */
  set: {paid: number; turn: number; parts: number};
}
interface Home {
  p: T.Vector3Tuple;
  r: T.Vector3Tuple;
  kept: boolean;
}
const tethers = new WeakMap<Flight, Tether>();
export const tetherOf = (f: Flight): Readonly<Tether> | null => tethers.get(f) ?? null;
/** How finely (m) the shape is set while the cables run: finer than the eye at 1×, coarser under fast time. */
let grain = 0.25;
export const setTetherGrain = (metres: number): void => {
  grain = Math.max(0.02, metres);
};
const winchOf = (p: FlightPart): Winch | undefined => spec(p).winch;
export const ringOf = (f: Pick<Flight, 'parts'>): FlightPart | null =>
  f.parts.find(p => winchOf(p) !== undefined) ?? null;

const at = (p: FlightPart): T.Vector3 => new T.Vector3(...p.p);
/** The crew half: all that hangs on the ring's upper face, by their ids; null where there is nothing on one side. */
export function crewHalf(parts: readonly FlightPart[], ring: FlightPart): Set<string> | null {
  const beside = new Map<string, string[]>(),
    link = (a: string, b: string) => beside.set(a, [...(beside.get(a) ?? []), b]);
  for (const p of parts)
    if (p.parent && p.id !== ring.id && p.parent !== ring.id) {
      link(p.id, p.parent);
      link(p.parent, p.id);
    }
  const up = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(ring)),
    high = (p: FlightPart) => at(p).sub(at(ring)).dot(up),
    byId = new Map(parts.map(p => [p.id, p])),
    seen = new Set([ring.id]),
    crew = new Set<string>();
  let rest = 0;
  for (const p of parts) {
    if (seen.has(p.id)) continue;
    const group = [p.id];
    seen.add(p.id);
    for (const id of group)
      for (const next of beside.get(id) ?? [])
        if (!seen.has(next)) {
          seen.add(next);
          group.push(next);
        }
    // By the part that sits on the ring.
    const root =
      group.map(id => byId.get(id)).find(q => q && (q.parent === ring.id || ring.parent === q.id)) ?? p;
    if (high(root) > 0.1) for (const id of group) crew.add(id);
    else rest += group.length;
  }
  return crew.size && rest ? crew : null;
}
/** What lies between the closed craft and the one that has paid out so much and turned so far, in the craft's frame. */
function moved(ring: FlightPart, paid: number, turn: number): T.Matrix4 {
  const place = new T.Matrix4().compose(at(ring), partRotation(ring), new T.Vector3(1, 1, 1)),
    swing = new T.Matrix4()
      .makeTranslation(0, HINGE + paid, 0)
      .multiply(new T.Matrix4().makeRotationX(turn))
      .multiply(new T.Matrix4().makeTranslation(0, -HINGE, 0));
  return place.clone().multiply(swing).multiply(place.invert());
}
/** Pose of a part of the crew half now, for the picture: as finely as the cables run. */
export function crewPose(f: Flight): {matrix: T.Matrix4; home: ReadonlyMap<string, Readonly<Home>>} | null {
  const t = tethers.get(f),
    ring = t && f.parts.find(p => p.id === t.ring);
  return t && ring ? {matrix: moved(ring, t.paid, t.turn), home: t.home} : null;
}
const turnOf = (r: T.Vector3Tuple): T.Quaternion => new T.Quaternion().setFromEuler(new T.Euler(...r));
/** Puts the parts where cables and hinge have them. */
function pose(f: Flight, t: Tether): void {
  const ring = f.parts.find(p => p.id === t.ring);
  if (!ring) return;
  const m = moved(ring, t.paid, t.turn),
    spun = new T.Quaternion().setFromRotationMatrix(m),
    closed = t.paid === 0 && t.turn === 0;
  for (const p of f.parts) {
    const home = t.home.get(p.id);
    if (!home) continue;
    if (closed) {
      [p.p, p.r] = [[...home.p], [...home.r]];
      if (!home.kept) delete p.paintPose;
      continue;
    }
    // (Its paint stays where it was painted: dress.ts.)
    if (!home.kept) p.paintPose = [...home.p, ...home.r];
    p.p = new T.Vector3(...home.p).applyMatrix4(m).toArray();
    const e = new T.Euler().setFromQuaternion(spun.clone().multiply(turnOf(home.r)));
    p.r = [e.x, e.y, e.z];
  }
  // (A new list: what is reckoned from the parts is kept by it.)
  f.parts = [...f.parts];
  t.set = {paid: t.paid, turn: t.turn, parts: f.parts.length};
}
/** The new shape, with the middle of the mass on its path and the momentum it had. */
function reshape(f: Flight, t: Tether): void {
  const middle = centerOfMass(f),
    momentum = angularMomentum(f.body, f.q, f.omega);
  pose(f, t);
  f.stats = f.vesselStats();
  f.buildColliders();
  f.pos.add(middle.sub(centerOfMass(f)));
  f.omega.copy(angularVelocity(f.body, f.q, momentum));
  if (t.rate) t.rate = Math.max(0, f.omega.dot(t.axis.clone().applyQuaternion(f.q)));
}
/** Moment of inertia (kg m²) about a direction in the craft's own frame. */
const inertia = (f: Flight, axis: T.Vector3): number =>
  angularMomentum(f.body, new T.Quaternion(), axis).dot(axis);
interface Body {
  mass: number;
  middle: T.Vector3;
}
const bodyOf = (f: Flight, parts: readonly FlightPart[]): Body => {
  let mass = 0;
  const middle = new T.Vector3();
  for (const p of parts) {
    const m = partMass(p, f.fuel, f.ballast, f.thermal);
    mass += m;
    middle.addScaledVector(at(p), m);
  }
  return {mass, middle: middle.divideScalar(mass || 1)};
};
/** The cabins of the crew half, or whatever steers there. */
export const cabins = (f: Pick<Flight, 'parts'>, home: {has(id: string): boolean}): FlightPart[] => {
  const steers = f.parts.filter(p => home.has(p.id) && spec(p).control),
    manned = steers.filter(p => p.type !== 'probe' && !spec(p).vault);
  return manned.length ? manned : steers;
};
/** The middle of a cabin's floor and the way its floor looks, in the craft's own frame. */
export function floorOf(p: FlightPart): {place: T.Vector3; down: T.Vector3} {
  const down = new T.Vector3(0, -1, 0).applyQuaternion(partRotation(p));
  return {place: at(p).addScaledVector(down, spec(p).size[1] / 2), down};
}
const across = (v: T.Vector3, axis: T.Vector3): T.Vector3 => v.clone().addScaledVector(axis, -v.dot(axis));

export interface TetherReading {
  ring: string;
  aim: TetherAim;
  phase: TetherPhase;
  halted: boolean;
  dry: boolean;
  /** Metres of cable out; how far the crew half has turned round (0 to pi); both ends of its way are locked. */
  paid: number;
  turn: number;
  locked: boolean;
  /** rad/s. */
  rate: number;
  /** N on each cable and on all, and what all bear. */
  tension: number;
  pull: number;
  bears: number;
  /** Weight (g) at the crew's floor; `upright`: they stand on the floor, not on the ceiling. */
  weight: number;
  upright: boolean;
  /** kg left in the ring. */
  propellant: number;
  /** What its jets do (-1 to 1): positive makes it turn faster about the ring's +X. */
  jets: number;
}
/** What the picture, the sound and the words need of it; null while the craft is closed. */
export function tetherReading(f: Flight): TetherReading | null {
  const t = tethers.get(f),
    ring = t && f.parts.find(p => p.id === t.ring),
    winch = ring && winchOf(ring);
  if (!t || !ring || !winch) return null;
  const pull = pullOf(f, t),
    axis = t.axis,
    floors = cabins(f, t.home).map(p => {
      const {place, down} = floorOf(p),
        out = across(place.sub(f.stats.com), axis);
      return {weight: (t.rate ** 2 * out.length()) / G, upright: out.dot(down) >= 0};
    }),
    heavy = floors.reduce((a, b) => (b.weight > a.weight ? b : a), {weight: 0, upright: true});
  return {
    ...{ring: t.ring, aim: t.aim, phase: t.phase, halted: t.halted, dry: t.dry, paid: t.paid, turn: t.turn},
    ...{rate: t.rate, tension: pull / winch.cables, pull, bears: winch.breaks, ...heavy},
    locked: t.turn === 0 || t.turn === Math.PI,
    propellant: f.fuel.get(t.ring) ?? 0,
    jets: t.halted || !(t.phase === 'spin' || t.phase === 'slow') ? 0 : t.phase === 'spin' ? 1 : -1
  };
}
/** N on all cables together: what keeps the crew half on its circle. */
function pullOf(f: Flight, t: Tether): number {
  if (!t.rate) return 0;
  const crew = bodyOf(
    f,
    f.parts.filter(p => t.home.has(p.id))
  );
  return crew.mass * t.rate ** 2 * across(crew.middle.sub(f.stats.com), t.axis).length();
}
/** Metres the cables have to be out before the crew half can swing: past its whole length, and what stands on the other. */
function roomFor(parts: readonly FlightPart[], ring: FlightPart, crew: {has(id: string): boolean}): number {
  const back = new T.Matrix4().compose(at(ring), partRotation(ring), new T.Vector3(1, 1, 1)).invert(),
    corner = new T.Vector3();
  let reach = 0,
    top = 0;
  for (const p of parts) {
    const [w, h, d] = spec(p).size,
      turn = partRotation(p);
    for (let i = 0; i < 8; i++) {
      corner
        .set(i & 1 ? w / 2 : -w / 2, i & 2 ? h / 2 : -h / 2, i & 4 ? d / 2 : -d / 2)
        .applyQuaternion(turn)
        .add(at(p))
        .applyMatrix4(back);
      if (crew.has(p.id)) reach = Math.max(reach, Math.hypot(corner.y - HINGE, corner.z));
      else if (p.id !== ring.id) top = Math.max(top, corner.y);
    }
  }
  return Math.max(FREE, reach + top - HINGE + ROOM);
}
/** Whether anything but the ring moves this craft: '' or what to do first. */
function busy(f: Flight): string {
  if (!canControl(f) || f.crashed) return '操縦できません。操縦席か探査コアと、電力をたしかめてください';
  if (f.landed || f.telemetry.groundContact) return '宇宙へ上がってから使ってください';
  const body = referenceBody(f.pos, f.universalTime);
  if (
    bodyAltitude(f.pos, f.universalTime, body) < body.atmosphereTop ||
    (f.orbit?.periapsis ?? 0) < body.atmosphereTop
  )
    return body.atmosphereTop > 0
      ? '空気に近すぎます。近点を ' + body.atmosphereTop / 1000 + ' km より上げてから'
      : '先に、地面に当たらない軌道へ上がってください';
  if (f.throttle > 0 || f.lastThrust > 0) return 'エンジンを止めてから（Xキー、または推力を0に）';
  if (f.omega.length() > STILL) return 'SAS で機体の回転を止めてから';
  return '';
}
/** What would meet a cable or the yoke, once for the parts as they stand. */
function caught(parts: readonly FlightPart[], ring: FlightPart): string[] {
  const known = catches.get(parts) ?? inTheWay(parts, ring);
  catches.set(parts, known);
  return known;
}
const catches = new WeakMap<readonly FlightPart[], string[]>();
export interface TetherPlan {
  /** Why it cannot be done; '' where it can. */
  refusal: string;
  weight: number;
  /** Propellant (kg) to spin up, and that is kept to stop again; what the ring has. */
  up: number;
  back: number;
  has: number;
  /** Seconds until the weight is there, rad/s then, and the pull (N) on all cables. */
  takes: number;
  rate: number;
  pull: number;
}
/** What so much weight (g) would take, reckoned from the craft as it stands; nothing of it is touched. */
export function tetherPlan(f: Flight, weight: number): TetherPlan {
  const none = (refusal: string): TetherPlan => ({
      ...{refusal, weight, up: 0, back: 0, has: 0, takes: 0, rate: 0, pull: 0}
    }),
    ring = ringOf(f),
    winch = ring && winchOf(ring);
  if (!ring || !winch) return none('ウインチリングがありません');
  if (tethers.has(f)) return none('もう分かれています');
  const crew = crewHalf(f.parts, ring);
  if (!crew) return none('リングの両側に部品をつけてください');
  if (!cabins(f, crew).length) return none('リングの上の面の側に、人の乗る部品をつけてください');
  const why = busy(f);
  if (why) return none(why);
  // (Halves that were joined at ports part as well, but not where a pair of ports goes past the ring.)
  if (f.parts.some(p => p.dockPartner && crew.has(p.id) !== crew.has(p.dockPartner)))
    return none('リングをまたいでドッキングしています。はなしてから');
  if (caught(f.parts, ring).length)
    return none('ケーブルに当たる部品があります。組立棟で位置をずらすか、小さくしてください');
  if (roomFor(f.parts, ring, crew) > winch.cable)
    return none('リングの上の側が長すぎて回れません。組立棟で短くしてください');
  // The parts where they will be, as points with the size of their boxes.
  const m = moved(ring, winch.cable, Math.PI),
    placed = f.parts.map(p => ({
      p,
      mass: partMass(p, f.fuel, f.ballast, f.thermal),
      place: crew.has(p.id) ? at(p).applyMatrix4(m) : at(p)
    })),
    mass = placed.reduce((sum, q) => sum + q.mass, 0),
    middle = placed
      .reduce((sum, q) => sum.addScaledVector(q.place, q.mass), new T.Vector3())
      .divideScalar(mass),
    along = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(ring)),
    away = (v: T.Vector3) => Math.abs(v.clone().sub(middle).dot(along)),
    turned = placed.reduce(
      (sum, {p, mass: own, place}) =>
        sum +
        own *
          (place.distanceToSquared(middle) + (spec(p).size[1] ** 2 + (spec(p).size[0] / 2) ** 2 * 3) / 12),
      0
    ),
    floor = Math.max(
      ...cabins(f, crew).map(p => {
        const {place} = floorOf(p);
        return away(place.applyMatrix4(m));
      })
    ),
    rate = Math.sqrt((weight * G) / floor),
    has = f.fuel.get(ring.id) ?? 0,
    // Two pairs of jets, one at each end of the cables.
    up = (2 * turned * rate) / winch.cable / (winch.isp * G),
    ours = placed.filter(q => crew.has(q.p.id)),
    crewMass = ours.reduce((sum, q) => sum + q.mass, 0),
    crewMiddle = ours
      .reduce((sum, q) => sum.addScaledVector(q.place, q.mass), new T.Vector3())
      .divideScalar(crewMass),
    pull = crewMass * rate ** 2 * away(crewMiddle);
  return {
    ...{weight, up, back: up, has, rate, pull},
    takes: winch.cable / RUN + (turned * rate) / (2 * winch.thrust * winch.cable),
    refusal:
      weight < LEAST
        ? '軽すぎて、分かれる意味がありません'
        : 2 * up > SPARE * has
          ? 'リングの推進剤が足りません（回して止めるのに 約 ' +
            Math.ceil(2 * up) +
            ' kg、残り ' +
            Math.floor(has) +
            ' kg）。燃料移送でリングに足してください'
          : pull > STRAIN * winch.breaks
            ? '綱が切れます。もっと軽い重さで'
            : ''
  };
}
/** The plan for 1 g, or for as much as the propellant and the cables of this craft allow; refused where that is hardly any. */
export function heaviestPlan(f: Flight): TetherPlan {
  const full = tetherPlan(f, 1),
    ring = ringOf(f),
    winch = ring && winchOf(ring);
  if (!full.refusal || !full.up || !winch) return full;
  // Propellant goes with the turn, the pull with its square.
  const weight =
    0.999 *
    Math.min(1, ((SPARE * full.has) / (2 * full.up)) ** 2, (STRAIN * winch.breaks) / Math.max(full.pull, 1));
  return weight < LEAST ? full : tetherPlan(f, weight);
}
/** Parts the craft; throws why it does not. */
export function part(f: Flight, weight: number): void {
  const {refusal} = tetherPlan(f, weight),
    ring = ringOf(f),
    crew = ring && crewHalf(f.parts, ring);
  if (refusal || !ring || !crew) throw Error(refusal);
  tethers.set(f, {
    ...{
      ring: ring.id,
      aim: 'out',
      phase: 'pay',
      halted: false,
      paid: 0,
      turn: 0,
      weight,
      rate: 0,
      dry: false
    },
    axis: new T.Vector3(1, 0, 0),
    home: homesOf(f.parts, crew),
    set: {paid: 0, turn: 0, parts: f.parts.length}
  });
  f.rcsEnabled = false;
  if (!f.sas) holdAttitude(f);
}
const homesOf = (parts: readonly FlightPart[], crew: ReadonlySet<string>): Map<string, Home> =>
  new Map(
    parts
      .filter(p => crew.has(p.id))
      .map(p => [p.id, {p: [...p.p], r: [...p.r], kept: p.paintPose !== undefined}] as const)
  );
/** Back into one: it stops the turn, swings back, reels in and locks. */
export function bringTogether(f: Flight): void {
  const t = tethers.get(f);
  if (!t) return;
  t.aim = 'in';
  t.halted = t.dry = false;
  t.phase = t.rate ? 'slow' : 'reel';
}
/** On, or on again, to the weight asked for. */
export function goOut(f: Flight): void {
  const t = tethers.get(f);
  if (!t) return;
  t.aim = 'out';
  t.halted = t.dry = false;
  t.phase = 'pay';
}
/** Reels in although it still turns: the shorter the cables the faster, and the harder they are pulled. */
export function reelAnyway(f: Flight): void {
  const t = tethers.get(f);
  if (!t) return;
  t.aim = 'in';
  t.halted = false;
  t.phase = 'reel';
}
/** Leaves all as it is at this moment. */
export function haltTether(f: Flight): void {
  const t = tethers.get(f);
  if (t) t.halted = true;
}
/** Cables or hinge run, or the jets burn: only stepped time brings that on. */
export const tetherMoves = (f: Flight): boolean => {
  const t = tethers.get(f);
  return !!t && !t.halted && t.phase !== 'steady';
};
/** Why nothing else may move this craft now; '' while it is whole. */
export const partedText = (f: Flight): string =>
  tethers.has(f) ? '綱で分かれています。先に「もとにもどす」で、ひとつにもどしてください' : '';

/** One step of a craft: the cables run, the jets push, the turn is kept. */
function advance(f: Flight, t: Tether, dt: number, flown: boolean): void {
  const ring = f.parts.find(p => p.id === t.ring),
    winch = ring && winchOf(ring);
  if (!ring || !winch) return;
  f.throttle = 0;
  f.rcsEnabled = false;
  if (t.rate) {
    f.sas = false;
    const axis = t.axis.clone().applyQuaternion(f.q),
      now = f.omega.dot(axis);
    // The turn is kept here: a free one does not stay what it is in the solver, and no wheel is meant to change it. (A
    // blow from outside does.)
    if (Math.abs(now - t.rate) > 1e-3 * t.rate + 1e-4) t.rate = Math.max(0, now);
    f.omega.copy(axis.multiplyScalar(t.rate));
  }
  if (flown && !t.halted) {
    if (t.phase === 'pay') payOut(f, t, ring, winch, dt);
    else if (t.phase === 'spin' || t.phase === 'slow') push(f, t, winch, dt);
    else if (t.phase === 'reel') reelIn(f, t, ring, dt);
  }
  if (!tethers.has(f)) return;
  if (Math.abs(t.paid - t.set.paid) >= grain || Math.abs(t.turn - t.set.turn) >= grain * 0.1) reshape(f, t);
  const {density = 0} = f.telemetry.atmosphere ?? {},
    wind = f.telemetry.surfaceSpeed ?? 0;
  if (pullOf(f, t) > winch.breaks || (density * wind * wind) / 2 > WIND) tear(f, t);
}
function payOut(f: Flight, t: Tether, ring: FlightPart, winch: Winch, dt: number): void {
  const left = winch.cable - t.paid;
  t.paid = Math.min(winch.cable, t.paid + (left < 2 || t.paid < 1 ? GENTLY : RUN) * dt);
  if (t.paid >= roomOf(f, t, ring)) t.turn = Math.min(Math.PI, t.turn + TURN * dt);
  if (t.paid < winch.cable || t.turn < Math.PI) return;
  reshape(f, t);
  if (!t.rate) t.axis.set(1, 0, 0).applyQuaternion(partRotation(ring));
  t.phase = 'spin';
}
/** The same as measured on the closed craft, once for its parts. */
function roomOf(f: Flight, t: Tether, ring: FlightPart): number {
  const known = rooms.get(t);
  if (known?.parts === f.parts.length) return known.room;
  const room = roomFor(homeParts(f), ring, t.home);
  rooms.set(t, {parts: f.parts.length, room});
  return room;
}
const rooms = new WeakMap<Tether, {parts: number; room: number}>();
/** The jets of the ring, up to the turn asked for or down to none. */
function push(f: Flight, t: Tether, winch: Winch, dt: number): void {
  const up = t.phase === 'spin';
  let goal = 0;
  if (up) {
    const floor = Math.max(
      ...cabins(f, t.home).map(p => across(floorOf(p).place.sub(f.stats.com), t.axis).length())
    );
    goal = Math.sqrt((t.weight * G) / floor);
  }
  const i = inertia(f, t.axis),
    has = f.fuel.get(t.ring) ?? 0,
    force = 2 * winch.thrust,
    flow = (2 * force) / (winch.isp * G),
    arm = Math.max(1, t.paid),
    most = (force * arm * dt) / i,
    rest = goal - t.rate,
    share = Math.min(1, Math.abs(rest) / most, has / (flow * dt));
  t.rate = Math.max(0, t.rate + Math.sign(rest) * most * share);
  f.fuel.set(t.ring, Math.max(0, has - flow * dt * share));
  f.omega.copy(t.axis.clone().applyQuaternion(f.q).multiplyScalar(t.rate));
  if (Math.abs(goal - t.rate) < 1e-6) {
    if (up) t.phase = 'steady';
    else {
      t.rate = 0;
      f.omega.set(0, 0, 0);
      holdAttitude(f);
      t.phase = 'reel';
    }
  } else if (has <= 0) {
    t.dry = true;
    // (What cannot be stopped is not reeled in unasked: the shorter the cables, the faster it turns.)
    if (up) t.phase = 'steady';
    else t.halted = true;
  }
}
function reelIn(f: Flight, t: Tether, ring: FlightPart, dt: number): void {
  if (t.turn > 0) {
    // Stopped on the way out it may hang where it cannot swing.
    const room = roomOf(f, t, ring);
    if (t.paid < room) t.paid = Math.min(room, t.paid + RUN * dt);
    else t.turn = Math.max(0, t.turn - TURN * dt);
    return;
  }
  t.paid = Math.max(0, t.paid - (t.paid < 2 ? GENTLY : RUN) * dt);
  if (t.paid > 0) return;
  reshape(f, t);
  tethers.delete(f);
}
const tuple = ([x, y, z]: T.Vector3Tuple): T.Vector3Tuple => [x, y, z];
/** The craft's parts as they stand closed (copies); its own where it is closed. */
export function homeParts(f: Flight): FlightPart[] {
  const t = tethers.get(f);
  if (!t) return f.parts;
  return f.parts.map(p => {
    const home = t.home.get(p.id);
    if (!home) return p;
    const {paintPose, ...own} = p;
    return {
      ...own,
      ...(home.kept && paintPose ? {paintPose} : {}),
      p: tuple(home.p),
      r: tuple(home.r)
    };
  });
}
/** The cables tear the ring out, and the halves go their ways with the speed each had. */
function tear(f: Flight, t: Tether): void {
  const ring = f.parts.find(p => p.id === t.ring);
  if (!ring) return;
  if (Math.abs(t.paid - t.set.paid) > 1e-9 || t.turn !== t.set.turn) reshape(f, t);
  recordFailure(f, ring, 'structural', {
    position: at(ring).applyQuaternion(f.q).add(f.pos),
    speed: t.rate * Math.max(1, t.paid)
  });
  f.fractureParts([ring.id]);
  sort(f, t);
}
/**
 * The craft is not what it was: a piece that belongs to the crew half gets a frame of its own, in which its parts stand as
 * they were built. Without the ring, or without one of the halves, nothing is tied any more.
 */
function sort(f: Flight, t: Tether): void {
  const [ring] = [f.parts.find(p => p.id === t.ring)],
    m = moved(ring ?? ringAt(t), t.set.paid, t.set.turn);
  for (const v of [f, ...f.detached])
    if (v.parts.length && v.parts.every(p => t.home.has(p.id)) && v.parts.some(p => away(p, t)))
      reframe(v, t, m);
  const tied =
    ring && f.parts.some(p => t.home.has(p.id)) && f.parts.some(p => p !== ring && !t.home.has(p.id));
  if (tied) t.set.parts = f.parts.length;
  else tethers.delete(f);
}
const away = (p: FlightPart, t: Tether): boolean => {
  const home = t.home.get(p.id);
  return !!home && [...p.p, ...p.r].some((v, i) => Math.abs(v - [...home.p, ...home.r][i]) > 1e-9);
};
const rings = new WeakMap<Tether, FlightPart>();
const ringAt = (t: Tether): FlightPart => {
  const ring = rings.get(t);
  if (!ring) throw Error('No ring');
  return ring;
};
function reframe(v: Flight, t: Tether, m: T.Matrix4): void {
  v.pos.add(new T.Vector3().setFromMatrixPosition(m).applyQuaternion(v.q));
  v.q.multiply(new T.Quaternion().setFromRotationMatrix(m)).normalize();
  for (const p of v.parts) {
    const home = t.home.get(p.id);
    if (!home) continue;
    [p.p, p.r] = [[...home.p], [...home.r]];
    if (!home.kept) delete p.paintPose;
  }
  v.parts = [...v.parts];
  v.stats = v.vesselStats();
  v.buildColliders();
  v.holdQ = v.q.clone();
  v.orbit = bodyOrbitState(centerOfMass(v), v.vel, v.universalTime);
}
/** After every step of the world. Only the craft that is flown runs its cables; every other keeps its turn. */
export function stepTethers(vessels: readonly Flight[], flownId: string, dt: number): void {
  for (const f of vessels) {
    const t = tethers.get(f);
    if (!t) continue;
    if (f.parts.length !== t.set.parts) sort(f, t);
    if (!tethers.has(f)) continue;
    const ring = f.parts.find(p => p.id === t.ring);
    if (ring) rings.set(t, ring);
    advance(f, t, dt, f.vesselId === flownId);
  }
}

/** For the flight record. */
export interface SavedTether {
  ring: string;
  aim: TetherAim;
  phase: TetherPhase;
  halted: boolean;
  paid: number;
  turn: number;
  weight: number;
  rate: number;
  axis: T.Vector3Tuple;
}
export function savedTether(f: Flight): SavedTether | undefined {
  const t = tethers.get(f);
  // (As the parts are set: the record's place and turn belong to that.)
  return (
    t && {
      ...{ring: t.ring, aim: t.aim, phase: t.phase, halted: t.halted, weight: t.weight, rate: t.rate},
      ...{paid: t.set.paid, turn: t.set.turn, axis: t.axis.toArray()}
    }
  );
}
/** Onto a craft that was loaded closed, with the place and the turn of the parted one; throws on what no game wrote. */
export function restoreTether(f: Flight, value: SavedTether | undefined): void {
  if (value === undefined) return;
  const ring = f.parts.find(p => p.id === value?.ring),
    winch = ring && winchOf(ring),
    crew = winch && crewHalf(f.parts, ring),
    within = (v: unknown, most: number) => typeof v === 'number' && v >= 0 && v <= most;
  if (
    !ring ||
    !winch ||
    !crew ||
    !['out', 'in'].includes(value.aim) ||
    !['pay', 'spin', 'steady', 'slow', 'reel'].includes(value.phase) ||
    typeof value.halted !== 'boolean' ||
    !within(value.paid, winch.cable) ||
    !within(value.turn, Math.PI) ||
    !within(value.weight, 10) ||
    !within(value.rate, 100) ||
    !Array.isArray(value.axis) ||
    value.axis.length !== 3 ||
    !value.axis.every(Number.isFinite) ||
    Math.abs(Math.hypot(...value.axis) - 1) > 1e-6
  )
    throw Error('綱の保存値が不正です');
  const t: Tether = {
    ...{ring: ring.id, aim: value.aim, phase: value.phase, halted: value.halted, dry: false},
    ...{paid: value.paid, turn: value.turn, weight: value.weight, rate: value.rate},
    axis: new T.Vector3(...value.axis),
    home: homesOf(f.parts, crew),
    set: {paid: 0, turn: 0, parts: f.parts.length}
  };
  tethers.set(f, t);
  rings.set(t, ring);
  pose(f, t);
}
