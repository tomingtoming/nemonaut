// Fast time while a drive that pushes with light burns. A passage between two planets is hours under thrust; the flight's
// own steps (1/120 s) carry at most some thirty of its seconds in one of ours. On rails the thrust is laid on in halves
// before and after each stretch of coasting (coast-flight.ts), along a nose that is held still among the stars: the same
// push, the same pull of the same bodies, the same mass burnt, only added up in longer steps. A step is a small part of the
// time in which the pull changes, so that it is as good as the short ones (tests/light-cruise.test.mjs says how good).
import * as T from 'three';
import {bodyOrbitState, bodyState, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {
  advanceCoastFleet,
  coastAnchor,
  coastBlocker,
  type CoastBlocker,
  type CoastOptions,
  type CoastResult
} from './coast-flight.js';
import {partRotation} from './part-frame.js';
import {spec} from './catalog.js';
import {fleet} from './fleet.js';
import {lightMeets} from './light-burns.js';
import {LIGHT_WASTE, pushesWithLight, usesGrains} from './light-drive.js';
import {engineBurn} from './resources.js';
import {vesselHeatCapacity} from './vessel-heat.js';
import type {Flight} from './core.js';

/** The nose has to stand as still as this (rad/s): on rails nobody steers. */
const STILL = 0.002;
/** Share of the time in which a body's pull turns about that one step may last. */
const SHARE = 0.03;
/** The flight's own steps spent on crossing an edge before the rails are given up there. */
const CROSSING = 240;
/** The longest step (s). */
const LONGEST = 300;

/** Whether all that pushes this craft now is light. */
export const lightBurns = (f: Flight): boolean => {
  if (!f.started || !(f.throttle > 0) || f.crashed) return false;
  const lit = f.parts.filter(p => f.active.has(p.id) && spec(p).thrust);
  return (
    lit.length > 0 &&
    lit.every(
      p => pushesWithLight(p) || !f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) ?? 0) > 0)
    ) &&
    lit.some(
      p => pushesWithLight(p) && f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) ?? 0) > 0)
    )
  );
};
/** The thrust (N, world), the mass burnt a second (kg/s) and how long the grains last (s) with the drives as they stand. */
export function lightPush(f: Flight): {force: T.Vector3; flow: number; lasts: number} {
  const fuel = new Map(f.fuel),
    before = [...fuel.values()].reduce((a, b) => a + b, 0),
    span = 1,
    thrust = engineBurn(f.networks, fuel, f.active, f.throttle, 0, span),
    force = new T.Vector3();
  for (const p of f.parts) {
    const own = thrust.get(p.id) ?? 0;
    if (own > 0) force.addScaledVector(new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p)), own);
  }
  const flow = (before - [...fuel.values()].reduce((a, b) => a + b, 0)) / span,
    left = f.parts.reduce((sum, p) => sum + (usesGrains(p) && spec(p).fuel ? (f.fuel.get(p.id) ?? 0) : 0), 0);
  return {force: force.applyQuaternion(f.q), flow, lasts: flow > 0 ? Math.max(1e-3, left / flow) : Infinity};
}
/** The longest step (s) that is still true to the pull here and to what is near on the way. */
export function lightStep(f: Flight): number {
  const at = centerOfMass(f),
    body = referenceBody(at, f.universalTime),
    r = at.distanceTo(bodyState(body, f.universalTime).position);
  return Math.min(LONGEST, SHARE * Math.sqrt(r ** 3 / body.mu));
}
/** Runs `ask` with the drive as if it were shut: the rails take no thrust, it is laid on beside them. */
function asShut<R>(f: Flight, ask: () => R): R {
  const {throttle} = f;
  f.throttle = 0;
  try {
    return ask();
  } finally {
    f.throttle = throttle;
  }
}
const blocked = (reason: string, code: string, other: Flight | null = null): CoastBlocker => ({
  ...{reason, code, vesselId: null, vesselName: '', overdue: false, scheduledTime: null},
  ...{otherVesselId: other && coastAnchor(other), otherVesselName: other?.vesselName ?? null}
});
/** What keeps a burning craft off the rails; null when nothing does. */
export function lightBlocker(f: Flight, options: CoastOptions = {}): CoastBlocker | null {
  if (f.omega.length() > STILL) return blocked('向きが落ち着くまで', 'attitude');
  // Their steps have to be the flight's own: what stands in the light burns in them.
  const near = lightMeets(f, fleet(f), lightStep(f));
  if (near) return blocked('光の先にほかの機体', 'light', near);
  return asShut(f, () => coastBlocker(f, options));
}
/** Carries the fleet on by up to `requested` seconds with the flown craft's drive burning. */
export function advanceLight(
  f: Flight,
  requested: number,
  options: CoastOptions = {},
  /** Carries the fleet on without thrust; the game's world keeps its own clock. */
  coast: (seconds: number, options: CoastOptions) => CoastResult = (s, o) => advanceCoastFleet(f, s, o),
  /** One of the flight's own steps, by which the edges of the spheres of influence are crossed. */
  step: (dt: number) => void = dt => f.step(dt, {})
): CoastResult {
  const maxSteps = options.maxSteps ?? 64;
  let advanced = 0,
    steps = 0,
    last: CoastResult | null = null;
  while (advanced < requested && steps < maxSteps) {
    const {force, flow, lasts} = lightPush(f),
      dt = Math.min(requested - advanced, lightStep(f), lasts),
      mass = f.stats.mass,
      /** Δv of `seconds` of thrust from `after` seconds on (m/s), the mass going down. */
      kick = (after: number, seconds: number) =>
        flow > 0
          ? force
              .clone()
              .multiplyScalar(Math.log((mass - flow * after) / (mass - flow * (after + seconds))) / flow)
          : new T.Vector3();
    f.vel.add(kick(0, dt / 2));
    last = asShut(f, () => coast(dt, {...options, maxSteps: 64, stride: Math.max(options.stride ?? 5, dt)}));
    const done = last.advanced;
    if (done < dt) f.vel.sub(kick(0, dt / 2)).add(kick(0, done / 2));
    f.vel.add(kick(done / 2, done / 2));
    if (done > 0) {
      // The tanks as the flight's own steps drain them.
      const thrust = engineBurn(f.networks, f.fuel, f.active, f.throttle, 0, done);
      f.engineThrust = thrust;
      f.lastThrust = force.length();
      f.telemetry.engineForce = force.clone();
      // The tanks empty, and the middle of the mass moves in the craft, not among the stars.
      const at = centerOfMass(f);
      f.stats = f.vesselStats();
      f.pos.add(at.sub(centerOfMass(f)));
      f.orbit = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
      f.loopTemperature += (LIGHT_WASTE * force.length() * done) / vesselHeatCapacity(f.parts);
    }
    advanced += done;
    steps++;
    if (last.blocker?.code === 'soi' && last.blocker.vesselId === coastAnchor(f)) {
      // The rails end a kilometre before an edge; at the speed of a passage that is a step or two.
      let crossed = 0;
      while (crossed < CROSSING && advanced < requested) {
        step(1 / 120);
        advanced += 1 / 120;
        crossed++;
        if (asShut(f, () => coastBlocker(f, options))?.code !== 'soi') break;
      }
      if (crossed < CROSSING) {
        last = {...last, reason: null, blocker: null};
        continue;
      }
    }
    if (last.reason || done < dt) break;
  }
  return {
    ...(last ?? {universalTime: f.universalTime, blocker: null}),
    ...{advanced, steps, reason: last?.reason ?? null, blocker: last?.blocker ?? null},
    remaining: Math.max(0, requested - advanced)
  };
}
