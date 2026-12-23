// The laws of the automatic ascent from a body without air (lunar-launch-pilot.ts flies them, the plan below
// flies them ahead on paper): the same functions in both, so what is announced is what is flown. Pure.
//
//  - Straight up, clear of the ground and of what stays behind.
//  - One burn, laid over early: at every moment the thrust that brings the height and the climb to those of the
//    cut-off together, in the time the horizontal speed still takes (as Apollo's ascent stage did). There is no
//    air to climb out of, so the speed is gathered low, and the cut-off leaves the craft on an orbit whose
//    highest point is the target altitude.
//  - The circle at that point.
//
// Where the burn ends (how high, how steeply) is tried out for the craft: a strong one ends it low and still
// climbing a few degrees, a weak one needs its height for the long burn.
import type {Thrust} from './lander-guidance.js';
import type {CelestialBody} from './celestial.js';
type Body = Pick<CelestialBody, 'radius' | 'mu'>;
/** Position and velocity in the plane of the orbit aimed at: from the centre, up, along it, and across it. */
export interface Climb {
  r: number;
  up: number;
  along: number;
  across: number;
}
/** The end of the burn: distance from the centre, climb rate and horizontal speed. */
export interface CutOff {
  r: number;
  up: number;
  along: number;
}
/** Metres over its stand at which the craft may lean: over its own legs, or the stage it leaves there. */
export const CLEAR_HEIGHT = 25;
/** Greatest thrust acceleration (m/s²): 4 g, as at home. */
export const LAUNCH_ACCELERATION = 4 * 9.81;
/** The share of the thrust that may go straight up, and down, while the horizontal speed is built. */
const STEEPEST = 0.985,
  DOWNWARD = 0.35;
/** Degrees a second the thrust is turned at the most. */
export const LAUNCH_TURN = 6;
/** The speed at `r`, climbing at `angle` (rad), whose highest point is `top`. */
export function speedFor(r: number, angle: number, top: number, mu: number): number {
  if (top <= r * (1 + 1e-9)) return Math.sqrt(mu / r);
  const reach = (r * Math.cos(angle)) / top;
  return Math.sqrt((2 * mu * (1 / r - 1 / top)) / (1 - reach * reach));
}
export function cutOffAt(r: number, angle: number, top: number, mu: number): CutOff {
  const v = speedFor(r, angle, top, mu);
  return {r, up: v * Math.sin(angle), along: v * Math.cos(angle)};
}
/** The highest and lowest point (from the centre) of a path; the highest is Infinity when it is open. */
export function apsides(m: Climb, mu: number): {top: number; low: number} {
  const flat = Math.hypot(m.along, m.across),
    energy = (m.up * m.up + flat * flat) / 2 - mu / m.r,
    h = m.r * flat,
    e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu))),
    p = (h * h) / mu;
  return {top: energy < 0 ? p / Math.max(1e-12, 1 - e) : Infinity, low: p / (1 + e)};
}
/** Seconds until the highest point of a closed path. */
export function timeToTop(m: Climb, mu: number): number {
  const flat = Math.hypot(m.along, m.across),
    energy = (m.up * m.up + flat * flat) / 2 - mu / m.r;
  if (!(energy < 0)) return NaN;
  const a = -mu / (2 * energy),
    h = m.r * flat,
    e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)));
  if (e < 1e-7) return 0;
  const E = Math.acos(Math.min(1, Math.max(-1, (1 - m.r / a) / e))),
    from = m.up >= 0 ? E : 2 * Math.PI - E,
    M = from - e * Math.sin(from);
  return ((3 * Math.PI - M) % (2 * Math.PI)) / Math.sqrt(mu / a ** 3);
}
/** Seconds of burn for `dv`: through the stages, no faster than the acceleration limit; past their end as long as it takes. */
function burnTime(thrust: Thrust, dv: number): number {
  const full = Math.min(LAUNCH_ACCELERATION, thrust.now()),
    later = Math.min(LAUNCH_ACCELERATION, thrust.after(dv));
  return dv / Math.max(0.01, (full + later + 4 * Math.min(LAUNCH_ACCELERATION, thrust.after(dv / 2))) / 6);
}
export interface Demand {
  /** Thrust acceleration (m/s²) up, along and across. */
  up: number;
  along: number;
  across: number;
  /** Seconds until the cut-off. */
  time: number;
  /** Speed change (m/s) left. */
  left: number;
}
/** The thrust now for the cut-off `end`; `about`: the seconds left as last worked out. */
export function climbDemand(m: Climb, end: CutOff, thrust: Thrust, mu: number, about = NaN): Demand {
  const a = Math.min(LAUNCH_ACCELERATION, thrust.now()),
    flat = Math.hypot(m.along, m.across),
    weight = mu / (m.r * m.r) - (flat * flat) / m.r,
    late = mu / (end.r * end.r) - (end.along * end.along) / end.r,
    needAlong = end.along - m.along,
    need = Math.hypot(needAlong, m.across);
  let time = Number.isFinite(about) ? about : burnTime(thrust, need),
    left = need;
  for (let i = 0; i < 5; i++) {
    // The weight fades as the speed grows: on the way there it averages nearer to its beginning.
    const lift = end.up - m.up + (weight * 0.6 + late * 0.4) * time;
    left = Math.hypot(need, lift);
    time = Math.max(0.05, 0.5 * time + 0.5 * burnTime(thrust, left));
  }
  let up = (6 * (end.r - m.r)) / (time * time) - (4 * m.up + 2 * end.up) / time + weight;
  up = Math.min(STEEPEST * a, Math.max(-DOWNWARD * a, up));
  const rest = Math.sqrt(a * a - up * up),
    share = need > 1e-6 ? rest / need : 0;
  return {up, along: needAlong * share, across: -m.across * share, time, left};
}
/** The thrust up (m/s²) that ends a fall `height` metres over the ground, with a part of it as reserve; 0 while climbing. */
export function arrest(m: Climb, height: number, mu: number): number {
  if (m.up >= 0) return 0;
  const flat = Math.hypot(m.along, m.across);
  return mu / (m.r * m.r) - (flat * flat) / m.r + (m.up * m.up) / (2 * Math.max(0.5, height * 0.7));
}
/** The nose is off the wanted direction by this much (rad): until it is there the thrust carries the craft, no more. */
export const OFF_COURSE = (12 * Math.PI) / 180;
/** The thrust (m/s², of `full`) while the nose, `pitch` over the horizon, still turns to the burn: held up, and rising. */
export const turningThrust = (full: number, weight: number, demand: number, pitch: number): number =>
  Math.min(full, Math.max(1.3 * weight, Math.min(demand, 2 * weight)) / Math.max(0.3, Math.sin(pitch)));
/** Where the thrust belongs in the climb, and for how long. */
export interface ClimbGuide {
  /** 'rise': straight up, clear of the ground; 'climb': the burn; 'cut': the highest point is there, engine off. */
  act: 'rise' | 'climb' | 'cut';
  /** Radians from straight up. */
  tilt: number;
  /** The horizontal part of the thrust along and across the orbit aimed at, together 1. */
  along: number;
  across: number;
  /** The demand behind it: its thrust up, the seconds until the cut-off and the Δv left. */
  demand: Demand;
  /** Thrust up (m/s²) that a fall takes to end over the ground; 0 while climbing. */
  stop: number;
}
/**
 * The pitch programme of the way up, for this position, speed, thrust and orbit: flown by the pilot
 * (lunar-launch-pilot.ts), flown ahead on paper below, and what a hand-flown climb is coached with
 * (moon-climb-guide.ts). `height`: metres over the craft's stand; `top`: the highest point aimed at, from the centre.
 */
export function climbGuide(
  m: Climb,
  height: number,
  end: CutOff,
  top: number,
  thrust: Thrust,
  mu: number,
  about = NaN
): ClimbGuide {
  const a = Math.min(LAUNCH_ACCELERATION, thrust.now()),
    demand = climbDemand(m, end, thrust, mu, about),
    flat = Math.hypot(demand.along, demand.across) || 1,
    stop = arrest(m, height, mu);
  let pitch = Math.atan2(demand.up, flat);
  if (stop > 0.6 * a) pitch = Math.max(pitch, Math.asin(Math.min(1, stop / a)));
  const rise = height <= CLEAR_HEIGHT;
  return {
    act: apsides(m, mu).top >= top ? 'cut' : rise ? 'rise' : 'climb',
    tilt: rise ? 0 : Math.PI / 2 - pitch,
    along: demand.along / flat,
    across: demand.across / flat,
    demand,
    stop
  };
}
export interface LaunchForecast {
  end: CutOff;
  /** Δv (m/s) of the burn up and of the circle at its top. */
  climb: number;
  circle: number;
  /** Seconds from the start to the cut-off, and from there to the top. */
  burn: number;
  coast: number;
  /** The lowest point (m over the ground) of the path after the cut-off. */
  low: number;
  /** The lowest the craft gets (m over its stand) before the cut-off. */
  lowest: number;
  /** The burn flown: seconds, metres up and metres along the ground. */
  path: {time: number; height: number; downrange: number}[];
}
const STEP = 0.5,
  LONGEST = 1200;
/** The burn flown ahead from `from`; null when it does not get there. */
export function flyClimb(
  from: Climb,
  thrust: Thrust,
  end: CutOff,
  top: number,
  body: Body,
  ground: number,
  turn = LAUNCH_TURN,
  trace = false
): LaunchForecast | null {
  const {mu} = body,
    // What was burnt on it before is not this climb's.
    before = thrust.used;
  let {r, up, along, across} = from,
    time = 0,
    about = NaN,
    lowest = r - ground,
    arc = 0,
    pitch = Math.PI / 2,
    free = r - ground > CLEAR_HEIGHT;
  const path: LaunchForecast['path'] = [];
  for (let last = -Infinity; time < LONGEST;) {
    const a = Math.min(LAUNCH_ACCELERATION, thrust.now()),
      now = {r, up, along, across};
    if (!a) return null;
    if (trace && time - last >= 2) {
      last = time;
      path.push({time, height: r - ground, downrange: arc * body.radius});
    }
    free ||= r - ground > CLEAR_HEIGHT;
    const guide = climbGuide(now, r - ground, end, top, thrust, mu, about),
      d = guide.demand,
      dt = Math.min(STEP, Math.max(0.02, d.time));
    about = Math.max(0.05, d.time - dt);
    const wanted = Math.PI / 2 - guide.tilt,
      step = ((turn * Math.PI) / 180) * dt;
    // A craft that is joined in flight is taken to point the right way already.
    pitch = time === 0 && free ? wanted : Math.min(pitch + step, Math.max(pitch - step, wanted));
    if (d.time < 0.3 || guide.act === 'cut') {
      const at = apsides(now, mu),
        coast = timeToTop(now, mu);
      if (at.top < top - 3000) return null;
      return {
        end,
        climb: thrust.used - before,
        circle: Math.sqrt(mu / at.top) - Math.sqrt((2 * mu * at.low) / (at.top * (at.top + at.low))),
        burn: time,
        coast: Number.isFinite(coast) ? coast : 0,
        low: at.low - ground,
        lowest,
        path
      };
    }
    const weight = mu / (r * r) - (along * along + across * across) / r,
      steady = free && Math.abs(wanted - pitch) < OFF_COURSE,
      push = (steady ? a : turningThrust(a, free ? weight : 2 * weight, d.up, pitch)) * dt,
      h = Math.cos(pitch) * push;
    thrust.burn(push);
    const total = Math.hypot(along, across),
      rate = up;
    up += Math.sin(pitch) * push + ((total * total) / r - mu / (r * r)) * dt;
    // Going up the horizontal speed falls: the angular momentum stays.
    const keeps = 1 - (rate * dt) / r;
    along = along * keeps + h * guide.along;
    across = across * keeps + h * guide.across;
    r += ((rate + up) / 2) * dt;
    arc += (along / r) * dt;
    time += dt;
    lowest = Math.min(lowest, r - ground);
    if (r < ground - 0.5) return null;
  }
  return null;
}
/**
 * The burn ends no lower than this over the ground (m): above the tallest hill the Moon is drawn with (1.64 km,
 * surface-shaders.ts). Level there, the craft is in an orbit that clears them all, should it be stopped then; it
 * costs 5 to 13 m/s more than an end just over the ground (worked out for thrusts of 1.05 to 25 times the weight).
 */
export const LEAST_CUT_OFF = 2000;
/** The lowest point (m) that counts as in orbit about the Moon, and what a cut-off without it is charged (m/s). */
export const SAFE_LOW = 1700;
const FALLS_BACK = 6;
/** Heights (m) and climb angles (degrees) of the cut-off that are tried. */
const HEIGHTS = [LEAST_CUT_OFF, 3000, 5000, 8000, 12000, 18000, 27000, 40000, 60000],
  ANGLES = [0, 1.5, 3, 5, 7.5, 10, 14, 20];
/**
 * The cheapest way from `from` to a circle at `top` (from the centre): its cut-off, its Δv and its times. Null
 * when no burn of this craft gets there. `ground`: where the centre of mass stands on the ground.
 */
export function planClimb(
  from: Climb,
  thrust: () => Thrust,
  top: number,
  body: Body,
  ground: number,
  turn = LAUNCH_TURN
): LaunchForecast | null {
  let best: LaunchForecast | null = null;
  const here = from.r - ground,
    heights = [
      ...HEIGHTS.filter(h => h > here && ground + h < top - 500),
      ...[here + 200, here + 1000, here + 4000].filter(h => here > 300 && ground + h < top),
      top - ground
    ],
    cost = (f: LaunchForecast) => f.climb + f.circle + (f.low < SAFE_LOW ? FALLS_BACK : 0);
  for (const height of heights)
    for (const angle of ANGLES) {
      if (ground + height >= top - 1 && angle) continue;
      const f = flyClimb(
        from,
        thrust(),
        cutOffAt(ground + height, (angle * Math.PI) / 180, top, body.mu),
        top,
        body,
        ground,
        turn
      );
      if (f && f.lowest > (here < 50 ? -0.5 : Math.min(here * 0.3, 100)) && (!best || cost(f) < cost(best)))
        best = f;
    }
  return best && flyClimb(from, thrust(), best.end, top, body, ground, turn, true);
}
/** The least any rocket needs from the ground to a circle at `top`: two sudden pushes. */
export function idealLaunch(ground: number, top: number, mu: number): number {
  const start = Math.sqrt((2 * mu * top) / (ground * (ground + top))),
    arrive = (start * ground) / top;
  return start + Math.sqrt(mu / top) - arrive;
}
