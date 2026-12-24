// The way up from the Moon for somebody who flies it by hand: where to point, when to cut the engine and when to
// circularise. The pitch programme is climbGuide() of lunar-launch-law.ts and the last burn nextBurn() of
// lunar-launch-pilot.ts, the very ones 自動投入 flies. The counterpart at home is turnTilt() (flight-guide.ts),
// which needs the altitude only. Pure: reads the craft, steers nothing.
import * as T from 'three';
import {burnStages, guidedBurn} from './burn-estimate.js';
import {MOON, type Satellite} from './bodies.js';
import type {Flight} from './core.js';
import {Thrust} from './lander-guidance.js';
import {LAUNCH_ACCELERATION, apsides, climbGuide, planClimb, type CutOff} from './lunar-launch-law.js';
import {
  CIRCLE_LAW,
  LAUNCH_TOLERANCE,
  climbAir,
  launchMotion,
  launchTurn,
  nextBurn
} from './lunar-launch-pilot.js';
import type {MeantOrbit} from './lunar-launch.js';
import {standHeight} from './rocket-landing.js';
import {groundHeight} from './terrain.js';
const DEG = 180 / Math.PI;
export interface MoonClimbGuide {
  /**
   * 'rise': straight up at full thrust; 'climb': full thrust, leaning as told; 'coast': engine off, waiting for the
   * apoapsis, the nose already where the last burn wants it; 'circularise': that burn, now; 'done': the orbit is there.
   */
  act: 'rise' | 'climb' | 'coast' | 'circularise' | 'done';
  /** Degrees from straight up, and degrees clockwise from north (NaN while the nose points straight up). */
  tilt: number;
  heading: number;
  /** The same as a direction in space, for a mark on the navball. */
  direction: T.Vector3;
  /** Seconds until this ends: until the cut-off, the ignition of the last burn, or its end; NaN when unknown. */
  endsIn: number;
  /** Δv (m/s) left in this burn, or of the one that is waited for. */
  deltaV: number;
  /** The cut-off this was worked out for: hand it back the next time, it stays right for the whole climb. */
  end: CutOff | null;
}
/**
 * The guide for the craft as it is, on its way to `orbit` (meantOrbit of lunar-launch.ts). `end`: from the last
 * answer; without it the best cut-off is looked for again (some 10 to 60 ms). Null when this craft does not get
 * there from here.
 */
export function moonClimbGuide(
  f: Flight,
  orbit: Pick<MeantOrbit, 'altitude' | 'inclination' | 'normal'>,
  end: CutOff | null = null,
  moon: Satellite = MOON
): MoonClimbGuide | null {
  const {mu, radius} = moon,
    m = launchMotion(f, moon, orbit.normal, orbit.inclination),
    stages = burnStages(f),
    target = radius + orbit.altitude,
    stand = standHeight(f) + groundHeight(f.pos, f.universalTime, moon),
    {top, low} = apsides(m, mu),
    point = (direction: T.Vector3, up: T.Vector3) => {
      const unit = direction.clone().normalize(),
        tilt = unit.angleTo(up) * DEG,
        north = new T.Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize(),
        east = north.clone().cross(up);
      return {
        direction: unit,
        tilt,
        heading: tilt < 1 ? NaN : (Math.atan2(unit.dot(east), unit.dot(north)) * DEG + 360) % 360
      };
    };
  if ([top, low].every(r => Math.abs(r - target) <= LAUNCH_TOLERANCE))
    return {act: 'done', ...point(m.velocity, m.vertical), endsIn: 0, deltaV: 0, end};
  if (top >= target - LAUNCH_TOLERANCE && (m.up > 0 || top - m.r < 2 * LAUNCH_TOLERANCE)) {
    const next = nextBurn(m, moon, target, orbit.normal, orbit.inclination),
      burn = guidedBurn(stages, next.dv, CIRCLE_LAW),
      left = next.wait - (burn?.centre ?? 0),
      now = left <= 0 || f.throttle > 0;
    return {
      act: now && top - m.r < 3 * LAUNCH_TOLERANCE ? 'circularise' : 'coast',
      ...point(next.direction, next.up),
      endsIn: left > 0 ? left : (burn?.duration ?? NaN),
      deltaV: next.dv,
      end
    };
  }
  const thrust = () => new Thrust(stages, 1, true);
  if (!(Math.min(LAUNCH_ACCELERATION, thrust().now()) > 0)) return null;
  const air = climbAir(f, moon, orbit.normal, orbit.inclination),
    found = end ?? planClimb(m, thrust, target, moon, radius + stand, launchTurn(f, moon), air)?.end ?? null;
  if (!found) return null;
  const g = climbGuide(m, m.r - radius - stand, found, target, thrust(), mu),
    lean = Math.sin(g.tilt);
  // The last metres a second: along the flight until the apoapsis is there, as the autopilot keeps its nose then.
  if (g.act !== 'rise' && (g.demand.time < 1.5 || m.along > found.along - 5))
    return {
      act: 'climb',
      ...point(m.velocity, m.vertical),
      endsIn: g.demand.time,
      deltaV: Math.max(3, g.demand.left),
      end: found
    };
  return {
    act: g.act === 'rise' ? 'rise' : 'climb',
    ...point(
      m.vertical
        .clone()
        .multiplyScalar(Math.cos(g.tilt))
        .addScaledVector(m.tangent, lean * g.along)
        .addScaledVector(m.normal, lean * g.across),
      m.vertical
    ),
    endsIn: g.demand.time,
    deltaV: g.demand.left,
    end: found
  };
}
