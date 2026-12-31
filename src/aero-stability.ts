// Does the air turn a rocket over? Its body lifts at the nose, its fins at the tail: when the pressure acts
// ahead of the centre of mass the air pushes the nose further off the flight the further it is off, and the
// gimbals, wheels and movable fins have to push back.
//
// They do that through the SAS (core.ts), which answers an error with a share of the full torque: 2 per radian,
// 9 per radian for a craft that is heavy for its actuators (sas-gain.ts). So one figure decides, `share`: the
// air's torque per radian over the SAS's. Below 1 the nose comes back, above 1 it runs away however small the
// error was, although the full torque would still beat the air at that angle. Flown with every rocket among the
// examples, with and without its fins, and with finless stacks (tests/aero-stability.test.mjs): up to 0.8 all
// of them climb and take a hard turn at 2 km; from 1.5 the turn at 2 km loses every one, by the automatic
// ascent as by hand; at 1.4 some come through, swinging by 15°.
// Pure: no DOM, steers nothing. Needs the loaded physics engine for the drag of the body.
import * as T from 'three';
import {aeroPoint, craftSurfaceForces, partCenter, partMass} from './aero.js';
import {attitudeAuthority} from './attitude-authority.js';
import {bodyDrag, createBodyAerodynamics, type BodyAerodynamics} from './body-drag.js';
import {PARTS, spec, type Part} from './catalog.js';
import {turnTilt} from './climb-coach.js';
import {instrumentRotation, usesAxialControls} from './command-frame.js';
import type {Flight, FlightPart} from './core.js';
import {stageThrustDiagnostics} from './design-diagnostics.js';
import {shroudedEngines} from './engine-shrouds.js';
import {atmosphere, bodyAir, PLANET} from './planet.js';
import {createFuel, engineIsp, engineMaxThrust, fuelNetworks, stageDrain, vacuumIsp} from './resources.js';
import {controlAcceleration, weakness} from './sas-gain.js';
/** The SAS's answer to an error, in full torques per radian: the plain command, and the one for heavy craft. */
const PLAIN = 2,
  HEAVY = 9;
/** From this share the nose runs away. */
export const UNSTABLE = 1;
/**
 * From this share in the forecast of climbStability a design is called unstable. The forecast is up to a
 * quarter above the flight's figure: 0.96 for the worst example that climbs well (Pioneer Heavy, flown 0.76)
 * and 1.31 for the mildest design that was seen to swing (Pioneer Home without fins); the limit stands between.
 */
export const DESIGN_LIMIT = 1.15;
/** Below this share a craft may be leaned; the examples stay under it all the way up. */
export const SAFE = 0.8;
/** Angle (rad) at which the air's torque per radian is taken: small, before anything stalls. */
const PROBE = (2 * Math.PI) / 180;
/** Below this dynamic pressure (Pa) the air turns nothing worth a word. */
export const THIN = 500;
const NOSE = new T.Vector3(0, 1, 0);
export interface AirState {
  com: T.Vector3;
  fuel: ReadonlyMap<string, number>;
  /** Thrust (N) by engine id now. */
  thrust: ReadonlyMap<string, number>;
  /** Share of the wheels' torque that works. */
  wheels?: number;
  speed: number;
  altitude: number;
  /** The body whose air it is; left out: home's. */
  around?: Parameters<typeof bodyAir>[0];
}
export interface AirGrip {
  /** The air's torque per radian off the flight over the SAS's; above 1 the nose runs away, below 0 the air brings it back. */
  share: number;
  /** Where the air acts, ahead of the centre of mass (m, along the nose; negative: behind it, stable). */
  ahead: number;
  /** Dynamic pressure (Pa). */
  pressure: number;
  /** The air's torque 5° off the flight, and the full torque of the controls (N·m). */
  air: number;
  helm: number;
}
/** The air's torque away from the flight and its push across the nose, with the nose off it by PROBE about x or z. */
function off(parts: readonly Part[], body: BodyAerodynamics, s: AirState, side: T.Vector3) {
  const air = bodyAir(s.around ?? PLANET, s.altitude),
    velocity = NOSE.clone()
      .multiplyScalar(Math.cos(PROBE))
      .addScaledVector(side, Math.sin(PROBE))
      .multiplyScalar(s.speed),
    flow = {velocity, density: air.density, soundSpeed: air.soundSpeed},
    hull = bodyDrag(body, new T.Quaternion(), velocity, air.density, air.soundSpeed, s.com),
    moment = hull.moment.clone(),
    force = hull.force.clone(),
    loads = craftSurfaceForces(parts, flow);
  for (const p of parts) {
    const load = loads.get(p.id);
    if (!load) continue;
    moment.add(aeroPoint(p).sub(s.com).cross(load.force));
    force.add(load.force);
  }
  const away = velocity.clone().cross(NOSE).normalize();
  // Across the nose, towards the side it stands off to: against the sideways flow.
  return {moment: moment.dot(away) / PROBE, push: -force.dot(side) / PROBE};
}
/** How the air and the controls stand against each other in this state. `body`: the hull model of these parts. */
export function airGrip(parts: readonly FlightPart[], body: BodyAerodynamics, s: AirState): AirGrip {
  const {density} = bodyAir(s.around ?? PLANET, s.altitude),
    pressure = (density * s.speed * s.speed) / 2,
    {inertia} = attitudeAuthority(parts, {fuel: new Map(s.fuel), wheels: 0}),
    alpha = controlAcceleration({
      parts,
      com: s.com,
      wheels:
        (s.wheels ?? 1) *
        parts.reduce((sum, p) => sum + (p.reactionEnabled === false ? 0 : (spec(p).reactionTorque ?? 0)), 0),
      thrusters: [],
      thrust: s.thrust,
      shrouded: shroudedEngines(parts),
      dynamicPressure: pressure,
      principal: inertia,
      frame: new T.Quaternion()
    });
  let worst: AirGrip | null = null;
  // Leaning along x turns the craft about z, and the other way round.
  for (const [side, axis] of [
    [new T.Vector3(0, 0, 1), 'x'],
    [new T.Vector3(1, 0, 0), 'z']
  ] as const) {
    const {moment, push} = off(parts, body, s, side),
      weak = weakness(alpha[axis], false),
      helm = alpha[axis] * inertia[axis],
      share = moment / Math.max(1, (PLAIN + (HEAVY - PLAIN) * weak) * helm);
    if (!worst || share > worst.share)
      worst = {
        share,
        ahead: push > 0 ? moment / push : 0,
        pressure,
        air: (moment * 5 * Math.PI) / 180,
        helm
      };
  }
  if (!worst) throw Error('姿勢の軸がありません');
  return worst;
}
type ClimbMoment = AirGrip & {altitude: number; speed: number; stage: number};
export interface ClimbStability {
  /** The worst moment of the climb. */
  worst: ClimbMoment;
  /** Height (m, in the craft's frame) at which the air acts on the whole craft at that point of its first stage. */
  center: number;
  /** Speed (m/s) and height (m) at which the share first passes UNSTABLE; null when it never does. */
  loses: {speed: number; altitude: number} | null;
  /** Height (m) from which it stays under SAFE for good: from there the craft may be leaned. 0 when it always may. */
  leanFrom: number;
}
const STEP = 0.5,
  /** The dense air ends about here (m), and the turn programme with it. */
  TOP = 35000,
  LONGEST = 400;
/**
 * The climb of a rocket from the pad at full throttle, flown as a point along the turn programme with the drag
 * of its hull, and how it stands against the air on the way. Null for a craft that is no rocket or does not
 * lift off. A few milliseconds, tens for fifty parts; the last answer is kept.
 */
export function climbStability(parts: readonly FlightPart[]): ClimbStability | null {
  const climb = climbing(parts);
  for (;;) {
    const step = climb.next();
    if (step.done) return step.value;
  }
}
/** The same a step at a time; whoever asks climbStability() of the same craft then has the answer at once. */
export function* climbing(parts: readonly FlightPart[]): Generator<void, ClimbStability | null> {
  const key = JSON.stringify(parts);
  if (last?.key !== key) last = {key, answer: yield* flying(parts)};
  return last.answer;
}
let last: {key: string; answer: ClimbStability | null} | null = null;
/** The climb itself, worked out anew: for trials that must not push out the answer kept (Lane D, fin-cure.ts). */
export function flyClimb(parts: readonly FlightPart[]): ClimbStability | null {
  const climb = flying(parts);
  for (;;) {
    const step = climb.next();
    if (step.done) return step.value;
  }
}
function* flying(parts: readonly FlightPart[]): Generator<void, ClimbStability | null> {
  if (!parts.length || !usesAxialControls(parts, PARTS) || !isUpright(parts)) return null;
  const {stages} = stageThrustDiagnostics(parts),
    fuel = createFuel(parts);
  let altitude = 0,
    speed = 0,
    time = 0,
    worst: ClimbMoment | null = null,
    first: {share: number; center: number} | null = null,
    loses: ClimbStability['loses'] = null,
    leanFrom = 0;
  for (const s of stages) {
    yield;
    const kept = parts.filter(p => s.partIds.includes(p.id)),
      engines = kept.filter(p => s.full.engineIds.includes(p.id)),
      tanks = fuelNetworks(kept)
        .groups.filter(g => g.engines.some(p => s.full.engineIds.includes(p.id)))
        .flatMap(g => stageDrain(g, kept, fuel, s.stage)),
      flow = engines.reduce((sum, p) => sum + engineMaxThrust(p) / (vacuumIsp(p) * 9.81), 0),
      body = createBodyAerodynamics(kept, true);
    try {
      yield;
      for (let left = sum(tanks, fuel), at = 0; left > 1 && altitude < TOP && time < LONGEST; at++) {
        const air = atmosphere(altitude),
          thrust = new Map(
            engines.map(p => [p.id, (engineMaxThrust(p) * engineIsp(p, air.pressure)) / vacuumIsp(p)])
          ),
          push = [...thrust.values()].reduce((n, t) => n + t, 0),
          mass = kept.reduce((n, p) => n + partMass(p, fuel), 0),
          lean = (turnTilt(altitude) * Math.PI) / 180,
          pressure = (air.density * speed * speed) / 2,
          drag = speed > 1 ? -body.forceArea(NOSE, speed / air.soundSpeed).force.y * pressure : 0,
          gain =
            (push - drag) / mass - 9.81 * (PLANET.radius / (PLANET.radius + altitude)) ** 2 * Math.cos(lean);
        if (time === 0 && gain <= 0) return null;
        if (pressure > 4 * THIN && at % 4 === 0) {
          const com = new T.Vector3();
          for (const p of kept) com.addScaledVector(partCenter(p), partMass(p, fuel) / mass);
          const grip = airGrip(kept, body, {com, fuel, thrust, speed, altitude});
          if (s === stages[0] && (!first || grip.share > first.share))
            first = {share: grip.share, center: com.y + grip.ahead};
          if (!worst || grip.share > worst.share) worst = {...grip, altitude, speed, stage: s.stage};
          if (!loses && grip.share > UNSTABLE) loses = {speed, altitude};
          if (grip.share > SAFE) leanFrom = altitude;
          yield;
        }
        speed = Math.max(0, speed + gain * STEP);
        altitude += speed * Math.cos(lean) * STEP;
        time += STEP;
        const burnt = Math.min(1, (flow * STEP) / left);
        for (const t of tanks) fuel.set(t.id, (fuel.get(t.id) ?? 0) * (1 - burnt));
        left *= 1 - burnt;
      }
    } finally {
      body.dispose();
    }
    for (const t of tanks) fuel.set(t.id, 0);
  }
  return worst && {worst, center: first?.center ?? 0, loses, leanFrom};
}
const sum = (tanks: readonly {id: string}[], fuel: ReadonlyMap<string, number>): number =>
  tanks.reduce((n, t) => n + (fuel.get(t.id) ?? 0), 0);
/** The figures here are for a nose along +Y: a cockpit mounted across the stack has another one. */
const isUpright = (parts: readonly FlightPart[]): boolean =>
  NOSE.clone().applyQuaternion(instrumentRotation([...parts], true, PARTS)).y > 0.99;
/** Hull models by part list: staging and fracture replace the list, and a dropped model frees itself. */
const hulls = new WeakMap<object, BodyAerodynamics>();
function hullOf(parts: FlightPart[]): BodyAerodynamics {
  let hull = hulls.get(parts);
  if (!hull) hulls.set(parts, (hull = createBodyAerodynamics(parts, true)));
  return hull;
}
/** How a rocket in flight stands against the air now; null out of the air, on the ground and for other craft. */
export function flightGrip(f: Flight): AirGrip | null {
  const altitude = f.orbit?.altitude ?? 0,
    speed = f.telemetry.surfaceSpeed ?? 0;
  if (!f.rocketAxes || !f.orbit || f.landed || f.telemetry.groundContact) return null;
  const around = f.orbit.body;
  if ((bodyAir(around, altitude).density * speed * speed) / 2 < THIN || !isUpright(f.parts)) return null;
  return airGrip(f.parts, hullOf(f.parts), {
    com: f.stats.com,
    fuel: f.fuel,
    thrust: f.engineThrust,
    wheels: f.reactionEnabled ? (f.telemetry.power?.ratio ?? 1) : 0,
    speed,
    altitude,
    around
  });
}
interface Climb {
  forecast: ClimbStability | null;
  at: number;
}
const climbs = new WeakMap<object, Climb>();
/**
 * The forecast of an unstable design while it had better climb straight up: until the worst is behind it and
 * the controls hold it well. Null when it may lean, and for every stable craft. For the coach of a climb by
 * hand: straight up at full thrust each of the seven finless designs flown came through the dense air, swinging
 * but righted by the SAS; leaned at 2 km the long ones turn over. Less thrust does not help, because the
 * gimbal weakens with it.
 */
export function straightUp(f: Flight): ClimbStability | null {
  // Before its first step a craft does not know where it is.
  if (!f.orbit) return null;
  const {altitude} = f.orbit;
  let c = climbs.get(f);
  if (!c) {
    const known =
      f.rocketAxes && f.orbit.bodyId === 'planet' && altitude < TOP ? climbStability(f.parts) : null;
    climbs.set(f, (c = {forecast: known && known.worst.share > DESIGN_LIMIT ? known : null, at: -Infinity}));
  }
  const {forecast} = c;
  if (!forecast || f.time - c.at < 0.25) return forecast;
  c.at = f.time;
  if (
    altitude > forecast.leanFrom ||
    (altitude > forecast.worst.altitude && (flightGrip(f)?.share ?? 0) < SAFE)
  )
    c.forecast = null;
  return c.forecast;
}
