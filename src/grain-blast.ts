// Glowing grains that are burnt go off, all at once: hit by a beam of light, or in a tank that fails of heat. (Knocked or
// torn open it only scatters them.) What was left in the tank turns to light, E = m c²: 9.0e18 J for 100 kg. The rules:
//  - In space there is only the flash: E / (4 pi r²). The wall that faces it has to take up INTO of that, by its mass for
//    each m², the heat it holds and the way to the temperature at which the game lets it fail (thermal.ts). A craft is
//    lost when walls worth a third of its structure go, or all that steers it; short of that it is scorched and whole.
//  - Of a craft that is lost, a part that takes BOILS for each kg of it, all it holds counted as metal, is gone: vapour, no
//    piece of it is left. What takes less comes off and flies on as a piece. Parts keep no light off each other.
//  - A world in between keeps all of it off. Air on the way takes its share as it does of a beam (light-burns.ts).
//  - In air up to half of it goes into the blast instead; that breaks what stands in air within BREAKS of pressure, by the
//    two terms of a strong and a weak shock. It is counted at once: nobody waits minutes for the end.
//  - Tanks of grains that the flash burns open go off with it.
// Every craft of the world counts, flown, near, or only kept on its orbit, and every piece that already flies. Where nothing
// is left of the one that is flown the flight goes on without it (gone.ts). What breaks far from it, where nobody sees the
// pieces, stays one wreck. What it does to the ground and the buildings of home is a picture only: scorch.ts. What is sent out: `blastsOf`, for the picture, the sound and the words.
import * as T from 'three';
import {hasAir, circlingBodies, SUN, type CelestialBody} from './bodies.js';
import {bodyState, referenceBody} from './celestial.js';
import {partMass} from './aero.js';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {hasBurntGrains, takeBurntGrains} from './failure-events.js';
import {canControl, fleet} from './fleet.js';
import {vanish} from './gone.js';
import {grainsOf} from './grain-power.js';
import {AIR_TAKES} from './light-burns.js';
import {LIGHT, usesGrains} from './light-drive.js';
import {bodyAir} from './planet.js';
import {breakParts} from './stage-ram.js';
import {THERMAL} from './thermal.js';

/** Share of the light on a wall that goes into it: as for a beam. */
const INTO = 0.3;
/** Most of the energy that the air turns into a blast, and the density (kg/m³) at which it turns half as much. */
export const BLAST_SHARE = 0.5;
const THIN = 0.02;
/** Pressure (Pa) over that of the air that breaks a craft. */
export const BREAKS = 35000;
/** Air thinner than this (Pa) carries no blast. */
const BARE = 500;
/** Share of a craft's structure that may not burn without the loss of it. */
const LOST = 1 / 3;
/**
 * J/kg: aluminium warmed to its melting point (0.6 MJ), molten (0.4), warmed on to 2,743 K (2.1) and boiled away (10.9). Steel
 * takes half as much, propellant a tenth or less.
 */
export const BOILS = 14e6;

/** Further off than this (m) a piece of a craft is not to be seen; what breaks there stays one wreck. */
const SEEN = 2000;
/** Pieces that a craft comes apart into at most, its seats and its heaviest parts first: each is flown on, and takes its time. */
const PIECES = 16;

export interface LostCraft {
  vesselId: string;
  vesselName: string;
  /** Somebody could steer it: a craft or a station, not a dropped stage. */
  craft: boolean;
  /** Nothing is left of it; else it is a wreck. */
  gone: boolean;
  time: number;
  parts: FlightPart[];
}
export interface GrainBlast {
  /** Universal time. */
  time: number;
  /** World. */
  at: T.Vector3;
  /** Grains (kg) in all, and what they came to (J). */
  grains: number;
  energy: number;
  /** The body near which it was, how high over its ground (m), and the density of the air there (kg/m³; 0 in space). */
  body: CelestialBody;
  altitude: number;
  density: number;
  /** The craft that was flown is among what broke. */
  flown: boolean;
  /** That one, where nothing is left of it. */
  gone: LostCraft | null;
  lost: LostCraft[];
  /** Ids of the parts that are vapour. */
  vapour: ReadonlySet<string>;
}
const told = new WeakMap<Flight, GrainBlast[]>();
/** All that has gone off in this flight, oldest first. */
export const blastsOf = (f: Flight): readonly GrainBlast[] => told.get(f) ?? [];
/** Energy (J) of so many kg of grains. */
export const grainEnergy = (grains: number): number => grains * LIGHT * LIGHT;

/** Light (J/m²) that burns through the wall of a part that faces it, as warm as it is. */
export function wallBears(p: FlightPart, temperature = 288.15): number {
  const d = spec(p),
    [x, y, z] = d.size,
    limit: number =
      'maxTemperature' in d && typeof d.maxTemperature === 'number'
        ? d.maxTemperature
        : THERMAL.maxTemperature;
  return (
    ((d.mass / (2 * (x * y + y * z + z * x))) * THERMAL.heatCapacity * Math.max(0, limit - temperature)) /
    INTO
  );
}
const worlds: readonly CelestialBody[] = [
  SUN,
  ...circlingBodies(SUN).flatMap(p => [p, ...circlingBodies(p)])
];
/** Whether a world stands between the two places. */
function shadowed(from: T.Vector3, to: T.Vector3, time: number): boolean {
  const way = to.clone().sub(from),
    long = way.length();
  if (!(long > 0)) return false;
  way.divideScalar(long);
  return worlds.some(body => {
    const off = bodyState(body, time).position.sub(from),
      along = off.dot(way);
    // (Craft on the ground stand a little in it, or over it.)
    return (
      along > 0 &&
      along < long &&
      off.addScaledVector(way, -along).length() < body.radius - 30 &&
      to.distanceTo(bodyState(body, time).position) > body.radius - 1000
    );
  });
}
const airAt = (at: T.Vector3, time: number) => {
  const body = referenceBody(at, time),
    altitude = at.distanceTo(bodyState(body, time).position) - body.radius,
    air = hasAir(body) && altitude < body.atmosphereTop ? bodyAir(body, Math.max(0, altitude)) : null;
  return {body, altitude, density: air?.density ?? 0, pressure: air?.pressure ?? 0};
};
/** kg/m² of air between two places. */
function airBetween(from: T.Vector3, to: T.Vector3, time: number): number {
  let mass = 0;
  const steps = 60,
    long = from.distanceTo(to),
    // Finer towards both ends, where the air is.
    share = (i: number) => 0.5 - 0.5 * Math.cos((Math.PI * i) / steps);
  for (let i = 0; i < steps; i++) {
    const [a, b] = [share(i), share(i + 1)];
    mass += airAt(from.clone().lerp(to, (a + b) / 2), time).density * long * (b - a);
  }
  return mass;
}
/** Pressure (Pa) of a blast of `energy` (J) at a distance in air of `pressure`. */
export const blastPressure = (energy: number, distance: number, pressure: number): number =>
  (0.16 * energy) / distance ** 3 + (0.6 * Math.cbrt(energy) * Math.cbrt(pressure) ** 2) / distance;
/** What the flash and the blast of `energy` at `from` are at another place: J/m², and Pa. */
export function reaches(
  from: T.Vector3,
  to: T.Vector3,
  energy: number,
  time: number
): {light: number; pressure: number} {
  const here = airAt(from, time),
    there = airAt(to, time),
    far = Math.max(1, from.distanceTo(to)),
    blast = (BLAST_SHARE * here.density) / (here.density + THIN),
    air = Math.sqrt(here.pressure * there.pressure);
  return {
    light: shadowed(from, to, time)
      ? 0
      : ((1 - blast) * energy * Math.exp(-AIR_TAKES * airBetween(from, to, time))) /
        (4 * Math.PI * far * far),
    // (Over the ground it runs round the world as well; the straight way is near enough.)
    pressure:
      blast > 0 && here.body.id === there.body.id && there.pressure > BARE
        ? blastPressure(blast * energy, far, air)
        : 0
  };
}
/** What has come to a part from all that went off: J/m², and the greatest pressure (Pa). */
interface Took {
  light: number;
  pressure: number;
}
/** Light (J/m²) that leaves nothing of a part of so much mass (kg), all told: the side it shows is a quarter of its skin. */
export function vapourAt(p: FlightPart, mass: number): number {
  const [x, y, z] = spec(p).size;
  return (BOILS * mass) / ((INTO * (x * y + y * z + z * x)) / 2);
}
const middle = (v: Flight, p: FlightPart): T.Vector3 => new T.Vector3(...p.p).applyQuaternion(v.q).add(v.pos);
/** Adds what comes from one charge to what the parts of a craft have taken. */
function take(v: Flight, from: T.Vector3, energy: number, time: number, took: Map<string, Took>): void {
  // Far off it is the same for the whole craft.
  const far = from.distanceTo(v.pos) >= 20 * v.world.collisionRadius(),
    whole = far ? reaches(from, v.pos, energy, time) : null;
  for (const p of v.parts) {
    const {light, pressure} = whole ?? reaches(from, middle(v, p), energy, time),
      before = took.get(p.id);
    took.set(p.id, {
      light: light + (before?.light ?? 0),
      pressure: Math.max(pressure, before?.pressure ?? 0)
    });
  }
}
const isHit = (v: Flight, p: FlightPart, {light, pressure}: Took): boolean =>
  pressure > BREAKS || light > wallBears(p, v.thermal.get(p.id)?.temperature);
/** What is lost of a craft is lost of it whole when that much goes. */
export function isLost(v: Pick<Flight, 'parts'>, hit: readonly FlightPart[]): boolean {
  const gone = new Set(hit.map(p => p.id)),
    mass = (parts: readonly FlightPart[]) => parts.reduce((sum, p) => sum + spec(p).mass, 0);
  return (
    hit.length > 0 &&
    (mass(hit) > LOST * mass(v.parts) ||
      (v.parts.some(p => spec(p).control) && v.parts.every(p => !spec(p).control || gone.has(p.id))))
  );
}
/** What was let go from it stays with the craft it hung on. */
function remove(vessels: readonly Flight[], gone: Flight): void {
  for (const v of vessels) {
    if (v.navigationTarget === gone) [v.navigationTarget, v.dockingPorts] = [null, null];
    if (v.detached.includes(gone)) v.detached = v.detached.flatMap(x => (x === gone ? gone.detached : [x]));
  }
  gone.detached = [];
  gone.dispose();
}
/** Takes out of `v` what is vapour; whether something is left. The flown craft stays, without parts, where nothing is. */
function boilAway(
  all: () => readonly Flight[],
  v: Flight,
  vapour: ReadonlySet<string>,
  flown: Flight
): boolean {
  const left = v.parts.filter(p => !vapour.has(p.id));
  if (!left.length) {
    if (v === flown) vanish(v);
    else remove(all(), v);
    return false;
  }
  if (left.length === v.parts.length || v.failureDynamics) return true;
  const known = new Set(v.detached);
  v.fractureParts(v.parts.filter(p => vapour.has(p.id)).map(p => p.id));
  for (const piece of [v, ...v.detached.filter(d => !known.has(d))])
    if (piece.parts.every(p => vapour.has(p.id))) boilAway(all, piece, vapour, flown);
  return v.parts.length > 0;
}
/** One that nobody can steer any more tumbles on as a wreck. */
function wreck(v: Flight): void {
  if (v.crashed && v.failureDynamics) return;
  v.crashed = v.failureDynamics = true;
  v.throttle = v.lastThrust = 0;
  v.sas = v.rcsEnabled = false;
  v.active = new Set();
}
/** After every step of the world: what has been burnt open in it goes off. */
export function stepGrainBlasts(vessels: readonly Flight[], flownId: string): void {
  const flown = vessels.find(v => v.vesselId === flownId);
  if (!flown || !vessels.some(hasBurntGrains)) return;
  // (With what broke off in this very step, which the list of the step does not have.)
  const listed = new Set(vessels),
    all = () => [...new Set([...vessels.flatMap(v => fleet(v)), ...fleet(flown)])],
    there = all(),
    // (Told where it was when the step began; at the speed of an orbit that is many metres behind the craft.)
    due = there
      .flatMap(v => takeBurntGrains(v))
      .map(charge => {
        for (const v of there)
          for (const p of v.parts) if (p.id === charge.partId) return {...charge, at: middle(v, p)};
        return charge;
      }),
    time = flown.universalTime,
    [{at}] = due,
    {body, altitude, density} = airAt(at, time),
    grainsIn = (v: Flight, p: FlightPart) => grainsOf(p, v.fuel.get(p.id)),
    seen = new Set(due.map(d => d.partId)),
    took = new Map<string, Took>();
  let grains = 0;
  // One after the other: each may reach further tanks. (All that goes off together counts as one, where the first was.)
  for (let i = 0; i < due.length; i++) {
    const charge = due[i];
    grains += charge.grains;
    for (const v of there) {
      take(v, charge.at, grainEnergy(charge.grains), time, took);
      for (const p of v.parts) {
        const more = grainsIn(v, p),
          light = took.get(p.id);
        if (!(more > 0) || seen.has(p.id) || !light || !isHit(v, p, light)) continue;
        seen.add(p.id);
        due.push({partId: p.id, grains: more, at: middle(v, p)});
      }
    }
  }
  const vapour = new Set<string>(),
    blast: GrainBlast = {
      ...{time, at: at.clone(), grains, energy: grainEnergy(grains), body, altitude, density},
      ...{flown: false, gone: null, lost: [], vapour}
    };
  for (const v of there) {
    const hit = v.parts.filter(p => isHit(v, p, took.get(p.id) ?? {light: 0, pressure: 0}));
    if (!isLost(v, hit)) continue;
    const boiled = new Set(
        hit
          .filter(p => (took.get(p.id)?.light ?? 0) > vapourAt(p, partMass(p, v.fuel, v.ballast, v.thermal)))
          .map(p => p.id)
      ),
      was: LostCraft = {
        ...{vesselId: v.vesselId, vesselName: v.vesselName ?? '', craft: canControl(v), time: v.time},
        ...{gone: false, parts: v.parts}
      },
      broken = v.failureDynamics,
      known = new Set(v.detached);
    // (Far away, where nobody sees them, it does not come apart into pieces.)
    if (boiled.size < v.parts.length && v !== flown && v.pos.distanceTo(flown.pos) > SEEN) {
      if (!broken) wreck(v);
    } else {
      // First what is gone, so that the view stays with somebody's seat if one is left; then what comes off the rest.
      if (boiled.size === v.parts.length || !broken) for (const id of boiled) vapour.add(id);
      was.gone = !boilAway(all, v, boiled, flown);
      const pieces = [...(was.gone ? [] : [v]), ...v.detached.filter(d => !known.has(d))],
        rank = (p: FlightPart) => (spec(p).control ? 1e9 : 0) + spec(p).mass,
        off = new Set(
          hit
            .filter(p => !boiled.has(p.id))
            .sort((a, b) => rank(b) - rank(a))
            .slice(0, PIECES)
            .map(p => p.id)
        );
      for (const x of pieces) {
        const parts = x.parts.filter(p => off.has(p.id));
        if (parts.length && !x.failureDynamics)
          breakParts(
            all(),
            x,
            parts.map(part => ({part, burst: false})),
            {by: 'light', blast: true}
          );
      }
    }
    // (Its own grains are gone with it, and not once more.)
    for (const x of [v, ...v.detached.filter(d => !known.has(d)).flatMap(d => fleet(d))]) {
      takeBurntGrains(x);
      for (const p of x.parts) if (grainsIn(x, p) > 0) x.fuel.set(p.id, 0);
    }
    if (!was.gone && !canControl(v)) wreck(v);
    if (v === flown) {
      blast.flown = true;
      if (was.gone) blast.gone = was;
    }
    // (What broke off a moment ago belongs to the craft it was of, and a piece that is still there is no loss.)
    else if (listed.has(v) && (was.gone || !broken)) blast.lost.push(was);
  }
  told.set(flown, [...blastsOf(flown), blast]);
}
