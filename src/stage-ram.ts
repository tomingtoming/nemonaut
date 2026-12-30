// What happens to a stage that is let go while it still pushes, and to the craft it was let go from. Two ways it ends:
// it strikes (vessel-collision.ts finds the blow, its energy is weighed here), or it stays pressed against the stage
// above, whose engine then burns into it from a hand's breadth away. A tank with fuel in it that is torn or burnt open
// explodes, and the explosion breaks and pushes what is near. Nothing here asks whether a staging was right: in a
// good one the gap opens before the flame has done anything, and the two never meet again.
import * as T from 'three';
import {partMass, partRotation} from './aero.js';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {pushesWithLight, usesGrains} from './light-drive.js';
import {recordFailure, type FailureOrigin} from './failure-events.js';
import {engineMaxThrust, vacuumIsp} from './resources.js';

/** Slower than this (m/s) nothing breaks on a neighbour just let go. */
const GENTLE = 2;
/** Energy (J) that breaks a part, per kg of its structure: the 9 m/s at which it breaks on the ground. */
const TOUGH = 40;
/** A tank explodes from this many times the energy that tears it; under that it only spills. */
const EXPLODES = 2;
/** Least propellant (kg) that explodes. */
const LEAST_FUEL = 30;
/** Share of a rocket's jet that heats the wall it strikes, and the heat (J/m²) that burns through a tank's wall. */
const JET_HEAT = 0.025,
  BURNT = 2.5e6;
/** What a part bears pressed end on, in weights of its own structure: a thin wall whose edge nobody clamps any more, a
 * wing or a panel; a tank; a ring, a leg or a cabin. */
const THIN = 15,
  FRAGILE = 20,
  TANK = 60,
  STOUT = 200;
/** A nozzle hangs from its throat: its bell bears this share of the engine's thrust. */
const BELL = 0.3;
/** Seconds twice the load a part bears takes to crush it. */
const CRUSH = 0.4;
/** A running engine that is torn off leaves its lines open, and they burn: from this flow on (kg/s) the fire reaches the
 * tank they come from, after so many seconds. */
const FIRE_FLOW = 4,
  FIRE = 0.8;
/** How far behind the nozzle (m) a jet is followed, and by how much it widens per metre. */
const JET_REACH = 8,
  JET_SPREAD = 0.22;
/** A wall gives its heat off again in about this time (s). */
const COOLING = 3;
/** The next tank goes this long (s) after the blast that broke it. */
const FUSE = 0.07;
/** Most parts one explosion breaks on one vessel. */
const VICTIMS = 6;

/** What a part stands, against an ordinary one of its mass or against a bare tank wall. */
const strength = (p: FlightPart): number => {
  const d = spec(p);
  if (d.heatShield) return 4;
  if (d.control) return 2.5;
  return d.thrust ? 0.5 : 1;
};
const fuelIn = (v: Flight, p: FlightPart): number =>
  (spec(p).solidMotor || spec(p).fuel) && !usesGrains(p) ? (v.fuel.get(p.id) ?? 0) : 0;
/** Whether a part that is torn open goes up. */
export const explodes = (v: Flight, p: FlightPart): boolean => fuelIn(v, p) >= LEAST_FUEL;
/** How a blow of this speed and energy ends for a part: null, it holds. */
export function blowBreaks(v: Flight, p: FlightPart, speed: number, energy: number): {burst: boolean} | null {
  if (speed < GENTLE) return null;
  const limit = TOUGH * spec(p).mass * strength(p);
  return energy > limit ? {burst: energy > EXPLODES * limit && explodes(v, p)} : null;
}
/** Load (N) a part bears for good. */
function bears(p: FlightPart): number {
  const d = spec(p);
  if (d.thrust && !d.solidMotor) return BELL * engineMaxThrust(p);
  const weights =
    d.shape?.kind === 'shell'
      ? THIN
      : d.wing || d.cat === '装備'
        ? FRAGILE
        : d.control || d.landingLeg || d.wheel || d.decoupler || d.docking || d.heatShield
          ? STOUT
          : TANK;
  return Math.max(500, weights * 9.81 * d.mass);
}
/** How far each part is crushed (0 to 1), and the step that told it last. */
const crushed = new WeakMap<FlightPart, {share: number; at: number}>();
/**
 * Two vessels just let go of each other press on one another with `loads` (N by part) while an engine pushes. What
 * bears less than that gives way, the sooner the more it is over. A part that only rests on another is never asked.
 */
export function pressParts(
  vessels: readonly Flight[],
  pair: readonly [Flight, Flight],
  loads: ReadonlyMap<FlightPart, number>,
  dt: number
): void {
  // No more than the engines give can press; without one the two only lie against each other.
  const push = pair[0].lastThrust + pair[1].lastThrust;
  if (!(push > 0)) return;
  for (const v of pair) {
    if (v.failureDynamics) continue;
    for (const p of [...v.parts]) {
      const load = loads.get(p);
      if (load === undefined) continue;
      const before = crushed.get(p),
        rest = before && v.universalTime - before.at < 0.5 ? before.share : 0,
        over = Math.min(load, push) / bears(p) - 1,
        share = Math.max(0, rest + (Math.min(4, over) * dt) / CRUSH);
      crushed.set(p, {share, at: v.universalTime});
      if (share < 1) continue;
      crushed.delete(p);
      breakParts(vessels, v, [{part: p, burst: explodes(v, p)}], {by: 'stage'});
      return;
    }
  }
}
/** How far a part is crushed now, 0 to 1; for tests. */
export const crushedShare = (p: FlightPart): number => crushed.get(p)?.share ?? 0;
interface Fuse {
  vessel: Flight;
  part: string;
  at: number;
  origin: FailureOrigin;
}
let fuses: Fuse[] = [];
/** Breaks parts of a vessel at once; a tank that bursts sets off what is near. */
export function breakParts(
  vessels: readonly Flight[],
  v: Flight,
  broken: readonly {
    part: FlightPart;
    burst: boolean;
    /** Its propellant runs out without a fire; else as it bursts. */
    spilt?: boolean;
    speed?: number;
    position?: T.Vector3;
  }[],
  origin?: FailureOrigin
): void {
  // (One blow may have taken a part away that the next would break.)
  broken = broken.filter(({part}) => v.parts.some(p => p.id === part.id));
  if (v.failureDynamics || !broken.length) return;
  const blasts: {at: T.Vector3; fuel: number}[] = [];
  for (const {part, burst, spilt = !burst, speed, position} of broken) {
    const at = position ?? centreOf(v, part),
      fuel = fuelIn(v, part);
    recordFailure(
      v,
      part,
      (origin?.by === 'plume' || origin?.by === 'light') && !origin.blast ? 'thermal' : 'impact',
      {
        speed: speed ?? 0,
        position: at,
        spilt,
        origin
      }
    );
    if (burst) blasts.push({at: centreOf(v, part), fuel});
  }
  if (origin)
    for (const {part} of broken) {
      const thrust = spec(part).thrustMedium === 'independent' ? (v.engineThrust.get(part.id) ?? 0) : 0,
        flow = thrust > 0 && !spec(part).solidMotor ? thrust / (vacuumIsp(part) * 9.81) : 0;
      if (!(flow >= FIRE_FLOW)) continue;
      const from = centreOf(v, part),
        feeding = new Set(v.networks.network.get(part.id)?.tanks.map(t => t.id)),
        [tank] = v.parts
          .filter(p => feeding.has(p.id) && explodes(v, p))
          .map(p => ({id: p.id, d: away(v, p, from)}))
          .sort((a, b) => a.d - b.d);
      if (tank)
        fuses.push({vessel: v, part: tank.id, at: v.universalTime + FIRE, origin: {...origin, blast: true}});
    }
  v.crashed = true;
  // Nobody shuts the engines of what is left whole: a stage that has lost its nose pushes on.
  const {throttle} = v,
    known = new Set(v.detached);
  v.fractureParts(broken.map(b => b.part.id));
  for (const piece of [v, ...v.detached.filter(d => !known.has(d))])
    if (!piece.failureDynamics) piece.throttle = throttle;
  const pieces = [...vessels, ...v.detached.filter(d => !vessels.includes(d))];
  // (Two craft that crash into each other break as they always did.)
  if (origin) for (const b of blasts) blast(pieces, b.at, b.fuel, {...origin, blast: true});
}
const centreOf = (v: Flight, p: FlightPart): T.Vector3 =>
  new T.Vector3(...p.p).applyQuaternion(v.q).add(v.pos);
/** Distance (m) from a point to the box of a part. */
function away(v: Flight, p: FlightPart, point: T.Vector3): number {
  const local = point
      .clone()
      .sub(v.pos)
      .applyQuaternion(v.q.clone().invert())
      .sub(new T.Vector3(...p.p))
      .applyQuaternion(partRotation(p).invert()),
    half = new T.Vector3(...spec(p).size).multiplyScalar(0.5);
  return local.distanceTo(local.clone().clamp(half.clone().negate(), half));
}
/** The explosion of `fuel` kg at a point: pushes what is near, breaks the nearest, tanks from further off than the rest. */
function blast(vessels: readonly Flight[], at: T.Vector3, fuel: number, origin: FailureOrigin): void {
  const size = Math.cbrt(fuel),
    reach = Math.min(25, size);
  for (const v of vessels) {
    if (!v.parts.length || v.pos.distanceTo(at) > reach + v.world.collisionRadius()) continue;
    const near = v.parts.map(part => ({part, d: away(v, part, at)})),
      least = Math.min(...near.map(n => n.d));
    if (least > reach) continue;
    const mass = v.parts.reduce((sum, p) => sum + partMass(p, v.fuel, v.ballast, v.thermal), 0),
      area = Math.max(
        ...v.parts.map(p => {
          const [x, y, z] = spec(p).size;
          return Math.max(x * z, 0.6 * x * y);
        })
      ),
      push = v.pos.clone().sub(at);
    if (push.lengthSq() < 1e-6) push.set(0, 1, 0).applyQuaternion(v.q);
    v.vel.addScaledVector(push.normalize(), Math.min(25, (260 * size * area) / Math.max(1, least) / mass));
    if (v.failureDynamics) continue;
    const victims = near
      .filter(
        ({part, d}) => d < (reach * (fuelIn(v, part) >= LEAST_FUEL ? 0.35 : 0.22)) / strength(part) ** 1.4
      )
      .sort((a, b) => a.d - b.d)
      .slice(0, VICTIMS);
    const now: {part: FlightPart; burst: boolean}[] = [];
    for (const {part} of victims)
      if (fuelIn(v, part) >= LEAST_FUEL)
        fuses.push({vessel: v, part: part.id, at: v.universalTime + FUSE, origin});
      else now.push({part, burst: false});
    breakParts(vessels, v, now, origin);
  }
}
/** Tanks that an explosion has torn a moment ago go up. */
function burnFuses(vessels: readonly Flight[]): void {
  if (!fuses.length) return;
  const all = fuses;
  fuses = [];
  for (const f of all) {
    // The piece that holds the tank now: the vessel may have broken meanwhile.
    const v = vessels.find(v => v.parts.some(p => p.id === f.part) && !v.failureDynamics);
    if (!v) {
      // Not in this world, or gone: a fuse of another flight does not wait for ever.
      if (vessels.includes(f.vessel) || Math.abs((vessels[0]?.universalTime ?? 0) - f.at) > 1) continue;
      fuses.push(f);
      continue;
    }
    if (v.universalTime < f.at) {
      fuses.push(f);
      continue;
    }
    const part = v.parts.find(p => p.id === f.part);
    if (part) breakParts(vessels, v, [{part, burst: fuelIn(v, part) >= LEAST_FUEL}], f.origin);
  }
}
/** Heat (J/m²) that burns a part through: a tank's or a shroud's wall is thin, all else is frames and plates. */
export const burnsAt = (p: FlightPart): number =>
  BURNT * (spec(p).fuel || spec(p).shape?.kind === 'shell' ? 1 : 5) * strength(p) ** 2;
/** Heat a wall has taken from a jet (J/m²), and when it was last told. */
const heated = new WeakMap<FlightPart, {heat: number; at: number}>();
/** How burnt a part is by a neighbour's jet, 0 to 1; for tests and the design. */
export const burntShare = (p: FlightPart): number => (heated.get(p)?.heat ?? 0) / burnsAt(p);
type Box = readonly number[];
/** Where (m) a ray first enters a box (contact-shapes.ts), its start outside or inside; null when it misses. */
function enters(box: Box, from: T.Vector3, along: T.Vector3): number | null {
  const turn = new T.Quaternion(box[7], box[8], box[9], box[10]).invert(),
    a = from
      .clone()
      .sub(new T.Vector3(box[4], box[5], box[6]))
      .applyQuaternion(turn),
    n = along.clone().applyQuaternion(turn),
    half = box[0] ? [box[1], box[1], box[1]] : [box[1], box[2], box[3]];
  let near = 0,
    far = JET_REACH;
  for (let i = 0; i < 3; i++) {
    const s = a.getComponent(i),
      d = n.getComponent(i);
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(s) > half[i]) return null;
      continue;
    }
    const t1 = (-half[i] - s) / d,
      t2 = (half[i] - s) / d;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
  }
  return near <= far ? near : null;
}
/**
 * The jets of burning rocket engines on the vessels behind them, and the tanks an explosion has reached.
 * `shapes`: what stands of a vessel, in its own frame.
 */
export function stepRams(
  vessels: readonly Flight[],
  dt: number,
  shapes: (v: Flight) => readonly {part: FlightPart | undefined; args: Box}[]
): void {
  burnFuses(vessels);
  for (const v of vessels) {
    if (!v.parts.length || v.failureDynamics || !v.lastThrust) continue;
    const others = vessels.filter(
      o =>
        o !== v &&
        o.parts.length > 0 &&
        o.pos.distanceTo(v.pos) < v.world.collisionRadius() + o.world.collisionRadius() + JET_REACH
    );
    if (!others.length) continue;
    for (const p of [...v.parts]) {
      const d = spec(p),
        thrust = v.engineThrust.get(p.id) ?? 0;
      // (What pushes with light burns further and otherwise: light-burns.ts.)
      if (!(thrust > 0) || d.thrustMedium !== 'independent' || pushesWithLight(p)) continue;
      const turn = v.q.clone().multiply(partRotation(p)),
        along = new T.Vector3(0, -1, 0).applyQuaternion(turn),
        from = centreOf(v, p).addScaledVector(along, d.size[1] / 2);
      let hit: {part: FlightPart; vessel: Flight; far: number} | null = null;
      for (const o of others) {
        const back = o.q.clone().invert(),
          start = from.clone().sub(o.pos).applyQuaternion(back),
          way = along.clone().applyQuaternion(back);
        for (const {part, args} of shapes(o)) {
          if (!part) continue;
          const far = enters(args, start, way);
          if (far !== null && (!hit || far < hit.far)) hit = {part, vessel: o, far};
        }
      }
      if (!hit || hit.vessel.failureDynamics) continue;
      const radius = 0.4 * d.size[0] + JET_SPREAD * hit.far,
        flux = (JET_HEAT * thrust * vacuumIsp(p) * 9.81) / 2 / (Math.PI * radius * radius),
        now = v.universalTime,
        before = heated.get(hit.part),
        heat = (before ? before.heat * Math.exp(-Math.max(0, now - before.at) / COOLING) : 0) + flux * dt;
      heated.set(hit.part, {heat, at: now});
      if (heat < burnsAt(hit.part)) continue;
      heated.delete(hit.part);
      breakParts(vessels, hit.vessel, [{part: hit.part, burst: fuelIn(hit.vessel, hit.part) >= LEAST_FUEL}], {
        by: 'plume'
      });
    }
  }
}
