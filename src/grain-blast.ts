// Glowing grains that are burnt go off, all at once: hit by a beam of light, or in a tank that fails of heat. (Knocked or
// torn open it only scatters them.) What was left in the tank turns to light, E = m c²: 9.0e18 J for 100 kg. The rules:
//  - In space there is only the flash: E / (4 pi r²). The wall that faces it has to take up INTO of that, by its mass for
//    each m², the heat it holds and the way to the temperature at which the game lets it fail (thermal.ts). A craft is
//    lost when walls worth a third of its structure go, or all that steers it.
//  - A world in between keeps all of it off. Air on the way takes its share as it does of a beam (light-burns.ts).
//  - In air up to half of it goes into the blast instead; that breaks what stands in air within BREAKS of pressure, by the
//    two terms of a strong and a weak shock. It is counted at once: nobody waits minutes for the end.
//  - Tanks of grains that the flash burns open go off with it.
// Every craft of the world counts, flown, near, or only kept on its orbit. The one that is flown breaks where it is; the
// others are gone. Buildings stay. What is sent out: `blastsOf`, for the picture, the sound and the words.
import * as T from 'three';
import {hasAir, circlingBodies, SUN, type CelestialBody} from './bodies.js';
import {bodyState, referenceBody} from './celestial.js';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {takeBurntGrains} from './failure-events.js';
import {canControl} from './fleet.js';
import {AIR_TAKES} from './light-burns.js';
import {LIGHT, usesGrains} from './light-drive.js';
import {bodyAir} from './planet.js';
import {breakParts} from './stage-ram.js';
import {THERMAL} from './thermal.js';

/** Share of the light on a wall that goes into it: as for a beam. */
const INTO = 0.3;
/** Most of the energy that the air turns into a blast, and the density (kg/m³) at which it turns half as much. */
const BLAST = 0.5,
  THIN = 0.02;
/** Pressure (Pa) over that of the air that breaks a craft. */
export const BREAKS = 35000;
/** Air thinner than this (Pa) carries no blast. */
const BARE = 500;
/** Share of a craft's structure that may not burn without the loss of it. */
const LOST = 1 / 3;
/** Parts of the flown craft that are broken one by one; the pieces are only looked at. */
const PIECES = 12;

export interface LostCraft {
  vesselId: string;
  vesselName: string;
  /** Somebody could steer it: a craft or a station, not a dropped stage. */
  craft: boolean;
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
  lost: LostCraft[];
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
    blast = (BLAST * here.density) / (here.density + THIN),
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
/** The parts of a craft that a flash burns or a blast breaks, nearest first. */
function hitParts(v: Flight, from: T.Vector3, energy: number, time: number): FlightPart[] {
  const mid = v.pos.clone(),
    span = v.world.collisionRadius(),
    near = from.distanceTo(mid) < 20 * span,
    /** Far off it is the same for the whole craft. */
    whole = near ? null : reaches(from, mid, energy, time),
    at = (p: FlightPart) => new T.Vector3(...p.p).applyQuaternion(v.q).add(v.pos);
  return v.parts
    .map(p => ({p, far: from.distanceTo(at(p)), ...(whole ?? reaches(from, at(p), energy, time))}))
    .filter(
      ({p, light, pressure}) => pressure > BREAKS || light > wallBears(p, v.thermal.get(p.id)?.temperature)
    )
    .sort((a, b) => a.far - b.far)
    .map(({p}) => p);
}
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
/** After every step of the world: what has been burnt open in it goes off. */
export function stepGrainBlasts(vessels: readonly Flight[], flownId: string): void {
  const due = vessels.flatMap(v => takeBurntGrains(v));
  if (!due.length) return;
  const flown = vessels.find(v => v.vesselId === flownId);
  if (!flown) return;
  const time = flown.universalTime,
    [{at}] = due,
    {body, altitude, density} = airAt(at, time),
    grainsIn = (v: Flight, p: FlightPart) => (usesGrains(p) && spec(p).fuel ? (v.fuel.get(p.id) ?? 0) : 0),
    seen = new Set(due.map(d => d.partId)),
    hits = new Map<Flight, Map<string, FlightPart>>();
  let grains = 0;
  // One after the other: each may reach further tanks. (All that goes off together counts as one, where the first was.)
  for (let i = 0; i < due.length; i++) {
    const charge = due[i];
    grains += charge.grains;
    for (const v of vessels) {
      if (!v.parts.length) continue;
      const known = hits.get(v) ?? new Map<string, FlightPart>();
      hits.set(v, known);
      for (const p of hitParts(v, charge.at, grainEnergy(charge.grains), time)) {
        known.set(p.id, p);
        const more = grainsIn(v, p);
        if (!(more > 0) || seen.has(p.id)) continue;
        seen.add(p.id);
        due.push({
          partId: p.id,
          grains: more,
          at: new T.Vector3(...p.p).applyQuaternion(v.q).add(v.pos)
        });
      }
    }
  }
  const blast: GrainBlast = {
    ...{time, at: at.clone(), grains, energy: grainEnergy(grains), body, altitude, density},
    ...{flown: false, lost: []}
  };
  for (const [v, parts] of hits) {
    const hit = [...parts.values()];
    if (!isLost(v, hit)) continue;
    if (v === flown) {
      blast.flown = true;
      if (!v.failureDynamics)
        breakParts(
          vessels,
          v,
          hit.slice(0, PIECES).map(part => ({part, burst: false})),
          {by: 'light', blast: true}
        );
      v.crashed = true;
      // (Its own grains are gone with it, and not once more.)
      for (const x of [v, ...v.detached]) {
        takeBurntGrains(x);
        for (const p of x.parts) if (usesGrains(p) && spec(p).fuel) x.fuel.set(p.id, 0);
      }
      continue;
    }
    blast.lost.push({
      ...{vesselId: v.vesselId, vesselName: v.vesselName ?? '', craft: canControl(v), time: v.time},
      parts: v.parts
    });
    remove(vessels, v);
  }
  told.set(flown, [...blastsOf(flown), blast]);
}
