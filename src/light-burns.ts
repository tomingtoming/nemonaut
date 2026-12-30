// What the light of a drive does to all it falls on. Simple, stated rules, the same that draw it (light-beam.ts):
//  - It leaves the drive's face as wide as that and widens by a hundredth of the way: 11 m half across after a kilometre.
//  - Thrust times the speed of light is its power: 300 GW for each kN, 150 TW at 500 kN.
//  - BURNS (W/m²) is what no wall bears for long, a glow of 1,200 K. Behind 500 kN that reaches 1,260 km.
//  - Air takes a ten-thousandth of it for each kg/m² on its way and glares. Right behind the drive that burns the craft
//    itself: at full thrust over home at once at 20 km, in half a minute at 40 km, not at all from 50 km up.
//  - Where it ends on the ground a part of it comes back over the half of the sky: that burns all within five kilometres.
// In space nothing of it is seen or told; it only burns.
import * as T from 'three';
import {hasAir, type CelestialBody} from './bodies.js';
import {bodyState, referenceBody} from './celestial.js';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {recordFailure} from './failure-events.js';
import {beamPower, pushesWithLight, usesGrains} from './light-drive.js';
import {partRotation} from './part-frame.js';
import {bodyAir} from './planet.js';
import {breakParts, burnsAt} from './stage-ram.js';

/** How much the beam widens for each metre of its way. */
export const SPREAD = 0.01;
/** W/m² that nothing bears for long. */
export const BURNS = 3e5;
/** Share that air takes for each kg/m² the light goes through. */
export const AIR_TAKES = 1e-4;
/** Share of what falls on the ground that comes back up. */
export const COMES_BACK = 0.3;
/** Share of the light on a wall that goes into it. */
const INTO = 0.3;
/** Glaring air nearer than this (m) to a wall counts as so far away. */
const NEAREST = 2;

/** Half the width (m) of the beam of a drive so wide after so much way. */
export const beamRadius = (diameter: number, way: number): number => diameter / 2 + SPREAD * way;
/** How far (m) behind a thrust (N) the light burns what stands in it, in space. */
export const beamReach = (thrust: number, diameter = 2.5): number =>
  Math.max(0, (Math.sqrt(beamPower(thrust) / (Math.PI * BURNS)) - diameter / 2) / SPREAD);

export interface LightBeam {
  part: FlightPart;
  /** W. */
  power: number;
  diameter: number;
  /** World. */
  from: T.Vector3;
  along: T.Vector3;
}
const middle = (v: Flight, p: FlightPart): T.Vector3 => new T.Vector3(...p.p).applyQuaternion(v.q).add(v.pos);
const girth = (p: FlightPart): number => Math.hypot(...spec(p).size) / 2;
/** The beams of a vessel as its drives burn now. */
export function beamsOf(v: Flight): LightBeam[] {
  return v.parts.flatMap(part => {
    const thrust = v.engineThrust.get(part.id) ?? 0;
    if (!(thrust > 0) || !pushesWithLight(part)) return [];
    const {size} = spec(part),
      along = new T.Vector3(0, -1, 0).applyQuaternion(v.q.clone().multiply(partRotation(part)));
    return [
      {
        ...{part, power: beamPower(thrust), diameter: size[0], along},
        from: middle(v, part).addScaledVector(along, size[1] / 2)
      }
    ];
  });
}
/** Where (m) the light meets the ground of a body; null when it goes past it. */
export function meetsGround(
  beam: Pick<LightBeam, 'from' | 'along'>,
  body: CelestialBody,
  time: number
): number | null {
  const r = beam.from.clone().sub(bodyState(body, time).position),
    b = r.dot(beam.along),
    c = r.lengthSq() - body.radius ** 2,
    d = b * b - c;
  return d < 0 || b > 0 ? null : Math.max(0, -b - Math.sqrt(d));
}
/** kg/m² of air on the first `way` metres of the light. */
function airOn(beam: LightBeam, body: CelestialBody, time: number, way: number): number {
  if (!hasAir(body)) return 0;
  const r = beam.from.clone().sub(bodyState(body, time).position),
    // Only as far as the air reaches.
    out = Math.min(way, 2 * (body.radius + body.atmosphereTop)),
    steps = 40;
  let mass = 0;
  for (let i = 0; i < steps; i++) {
    const at = r.clone().addScaledVector(beam.along, ((i + 0.5) / steps) * out),
      height = at.length() - body.radius;
    if (height < body.atmosphereTop) mass += (bodyAir(body, Math.max(0, height)).density * out) / steps;
  }
  return mass;
}
/** Heat (J/m²) a wall has taken from light, and when it was last told. */
const lit = new WeakMap<FlightPart, {heat: number; at: number}>();
/** Seconds in which a wall gives its heat off again once the light has left it; in the light BURNS is what it gives off. */
const COOLING = 30;
/** Light of `flux` W/m² on a part for `dt` seconds; whether it burns through. */
function burnsThrough(p: FlightPart, flux: number, now: number, dt: number): boolean {
  if (!(flux > BURNS)) return false;
  const before = lit.get(p),
    heat =
      (before ? before.heat * Math.exp(-Math.max(0, now - before.at - dt) / COOLING) : 0) +
      INTO * (flux - BURNS) * dt;
  lit.set(p, {heat, at: now});
  return heat >= burnsAt(p);
}
/** The light of all burning drives on the crafts, their own and others, for one step. */
export function stepBeams(vessels: readonly Flight[], dt: number): void {
  for (const v of vessels) {
    if (!v.parts.length || v.failureDynamics || !(v.lastThrust > 0)) continue;
    for (const beam of beamsOf(v)) {
      const now = v.universalTime,
        body = referenceBody(beam.from, now),
        height = beam.from.distanceTo(bodyState(body, now).position) - body.radius,
        inAir = hasAir(body) && height < body.atmosphereTop,
        ground = meetsGround(beam, body, now),
        spot = ground === null ? null : beam.from.clone().addScaledVector(beam.along, ground),
        up = spot?.clone().sub(bodyState(body, now).position).normalize(),
        lands = ground === null ? 0 : beam.power * Math.exp(-AIR_TAKES * airOn(beam, body, now, ground)),
        /** Glaring air right behind the drive, for each metre of its way (W/m). */
        glare = inAir ? AIR_TAKES * bodyAir(body, Math.max(0, height)).density * beam.power : 0;
      for (const o of vessels) {
        // (Of a wreck only the grains in it matter still: they go off, grain-blast.ts.)
        const parts = o.failureDynamics
          ? o.parts.filter(p => usesGrains(p) && spec(p).fuel && (o.fuel.get(p.id) ?? 0) > 0)
          : o.parts;
        if (!parts.length) continue;
        const broken: FlightPart[] = [];
        let first: {part: FlightPart; way: number; flux: number} | null = null;
        for (const p of parts) {
          const at = middle(o, p),
            off = at.clone().sub(beam.from),
            way = off.dot(beam.along),
            aside = off.addScaledVector(beam.along, -way).length();
          let flux = 0;
          if (glare > 0)
            flux += glare / (4 * Math.PI * Math.max(NEAREST, at.distanceTo(beam.from) - girth(p)));
          if (spot && up && at.clone().sub(spot).dot(up) > -girth(p))
            flux +=
              (COMES_BACK * lands) / (2 * Math.PI * Math.max(NEAREST, at.distanceTo(spot) - girth(p)) ** 2);
          if (burnsThrough(p, flux, now, dt)) broken.push(p);
          // Itself in the light: what stands nearest takes it all, and the next one after it.
          if (p === beam.part || way < 0.05 || (ground !== null && way > ground + girth(p))) continue;
          const radius = beamRadius(beam.diameter, way);
          if (aside > radius + 0.7 * girth(p) || (first && way > first.way)) continue;
          first = {
            ...{part: p, way},
            flux:
              (beam.power * Math.exp(-AIR_TAKES * (inAir ? airOn(beam, body, now, way) : 0))) /
              (Math.PI * radius * radius)
          };
        }
        if (first && !broken.includes(first.part) && burnsThrough(first.part, first.flux, now, dt))
          broken.push(first.part);
        if (o.failureDynamics)
          for (const p of broken)
            recordFailure(o, p, 'thermal', {position: middle(o, p), origin: {by: 'light'}});
        else if (broken.length)
          breakParts(
            vessels,
            o,
            broken.map(part => ({part, burst: false})),
            {by: 'light'}
          );
        if (v.failureDynamics) break;
      }
      if (v.failureDynamics) break;
    }
  }
}
/** The light there would be if `thrust` (N) pushed a craft at `from` along `way`. */
export const beamAlong = (
  from: T.Vector3,
  way: T.Vector3,
  thrust: number
): Pick<LightBeam, 'power' | 'diameter' | 'from' | 'along'> => ({
  ...{from, along: way.clone().negate(), power: beamPower(thrust), diameter: 2.5}
});
/** The world whose air or ground such light falls on while it still burns; null when it goes past all. */
export function lightFalls(
  beam: Pick<LightBeam, 'power' | 'diameter' | 'from' | 'along'>,
  time: number
): CelestialBody | null {
  const body = referenceBody(beam.from, time);
  if (body.id === 'sun') return null;
  const r = beam.from.clone().sub(bodyState(body, time).position),
    edge = body.radius + body.atmosphereTop,
    b = r.dot(beam.along),
    d = b * b - r.lengthSq() + edge * edge;
  if (r.length() < edge) return body;
  return b < 0 && d > 0 && -b - Math.sqrt(d) < beamReach(beam.power / beamPower(1), beam.diameter)
    ? body
    : null;
}
/**
 * Another craft that the light of `v` may burn within the next `seconds`, by where both are and go; null when none is
 * near it. `beams`: the light as it would be, before it is lit.
 */
export function lightMeets(
  v: Flight,
  others: readonly Flight[],
  seconds: number,
  beams: readonly Pick<LightBeam, 'power' | 'diameter' | 'from' | 'along'>[] = beamsOf(v)
): Flight | null {
  for (const beam of beams) {
    const reach = beamReach(beam.power / beamPower(1), beam.diameter);
    for (const o of others) {
      if (o === v || !o.parts.length || o.crashed) continue;
      const off = o.pos.clone().sub(beam.from),
        way = off.dot(beam.along),
        moves = o.vel.distanceTo(v.vel) * seconds;
      if (way < -moves - 100 || way - moves > reach) continue;
      if (
        off.addScaledVector(beam.along, -way).length() <
        beamRadius(beam.diameter, Math.max(0, way)) + moves + 100
      )
        return o;
    }
  }
  return null;
}
