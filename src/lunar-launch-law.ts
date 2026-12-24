// The laws of the automatic ascent from a body away from home (lunar-launch-pilot.ts flies them, the plan below
// flies them ahead on paper): the same functions in both, so what is announced is what is flown. Pure.
//
//  - Straight up, clear of the ground and of what stays behind.
//  - One burn, laid over early: at every moment the thrust that brings the height and the climb to those of the
//    cut-off together, in the time the horizontal speed still takes (as Apollo's ascent stage did). Without
//    air to climb out of the speed is gathered low, and the cut-off leaves the craft on an orbit whose
//    highest point is the target altitude.
//  - Through thin air that burn is a gravity turn instead: the nose leans by the height, early and then less and
//    less, so that the speed comes above the air. How soon it lies level is tried out with the drag in the plan.
//  - The circle at that point.
//
// Where the burn ends (how high, how steeply) is tried out for the craft: a strong one ends it low and still
// climbing a few degrees, a weak one needs its height for the long burn.
import type {Thrust} from './lander-guidance.js';
import type {CelestialBody} from './celestial.js';
import {bodyAir} from './planet.js';
type Body = Pick<CelestialBody, 'radius' | 'mu'> & Partial<Pick<CelestialBody, 'atmosphereTop' | 'air'>>;
/** What the air does to a climbing craft: its drag area over its mass (m²/kg), and how fast the air goes its way (m/s). */
export interface ClimbAir {
  drag: number;
  spin: number;
  /** Whether the ground leaves the way free: radians along it, and the distance from the centre (m). */
  clear?: (arc: number, r: number) => boolean;
}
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
  /** The highest point of the path then, where it is another than the target: the air takes the rest off on the way. */
  aim?: number;
  /** Up through air: the nose leans by the height alone, from `from` (m) on, and lies level `height` (m) higher (turnTilt below). */
  turn?: {height: number; shape: number; from: number};
}
/** Radians from straight up at `height` metres over the stand. */
const turnTilt = ({height: level, shape, from}: NonNullable<CutOff['turn']>, height: number): number =>
  (Math.PI / 2) * Math.min(1, Math.max(0, (height - from) / level) ** shape);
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
  let pitch = end.turn ? Math.PI / 2 - turnTilt(end.turn, height) : Math.atan2(demand.up, flat);
  if (end.turn) {
    // It ends where the highest point is there, and not by the clock.
    demand.left = Math.max(10, Math.hypot(end.along - m.along, m.across, end.up - m.up));
    demand.time = Math.max(0.5, burnTime(thrust, demand.left));
  }
  if (stop > 0.6 * a) pitch = Math.max(pitch, Math.asin(Math.min(1, stop / a)));
  const rise = height <= CLEAR_HEIGHT;
  return {
    act: apsides(m, mu).top >= (end.aim ?? top) ? 'cut' : rise ? 'rise' : 'climb',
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
/** Metres over the air from which the circle may be begun. */
const CLEAR_AIR = 6000;
const STEP = 0.5,
  LONGEST = 1200;
/** The share of its speed through the air that a craft keeps over `dt` seconds; `light`: its first mass over the present one. */
function drift(m: Climb, body: Body, air: ClimbAir, light: number, dt: number): number {
  const {atmosphereTop = 0} = body,
    {density} = bodyAir({atmosphereTop, air: body.air}, m.r - body.radius),
    speed = Math.hypot(m.up, m.along - air.spin, m.across);
  return 1 - Math.min(0.5, (density * speed * air.drag * Math.max(1, light) * dt) / 2);
}
/** The path after the cut-off where it leaves the air; null when it does not. */
function coastOut(m: Climb, body: Body, air: ClimbAir | null, light: number): Climb | null {
  const edge = body.radius + (body.atmosphereTop ?? 0);
  if (!air || m.r >= edge) return m;
  let {r, up, along, across} = m;
  const dt = 1;
  for (let i = 0; i < LONGEST && r < edge; i++) {
    const kept = drift({r, up, along, across}, body, air, light, dt),
      flat = Math.hypot(along, across),
      turns = 1 - (up * dt) / r;
    up = up * kept + ((flat * flat) / r - body.mu / (r * r)) * dt;
    along = (air.spin + (along - air.spin) * kept) * turns;
    across *= kept * turns;
    r += up * dt;
    if (up <= 0) return null;
  }
  return {r, up, along, across};
}
/** Whether a path cut off here still comes out of the air, high enough for the circle at `top`. */
export function climbsOut(m: Climb, body: Body, air: ClimbAir | null, top: number): boolean {
  const out = coastOut(m, body, air, 1);
  return !!out && apsides(out, body.mu).top >= outOfAir(body, top);
}
/** The lowest highest point (from the centre) the circle at `top` may be begun from. */
const outOfAir = (body: Body, top: number): number =>
  Math.min(top, body.radius + (body.atmosphereTop ?? 0) + CLEAR_AIR) - 3000;
/** Δv (m/s) from the highest point `at.top` of a path to the circle at `top`: in one burn, or by way of an orbit up to it. */
function circleCost(at: {top: number; low: number}, top: number, mu: number): number {
  const speed = (r: number, other: number) => Math.sqrt((2 * mu * other) / (r * (r + other)));
  return speed(at.top, top) - speed(at.top, at.low) + Math.abs(speed(top, top) - speed(top, at.top));
}
/** The burn flown ahead from `from`; null when it does not get there. */
export function flyClimb(
  from: Climb,
  thrust: Thrust,
  end: CutOff,
  top: number,
  body: Body,
  ground: number,
  turn = LAUNCH_TURN,
  trace = false,
  air: ClimbAir | null = null
): LaunchForecast | null {
  const {mu, atmosphereTop = 0} = body,
    first = thrust.now(),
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
      const out = coastOut(now, body, air, a / first);
      if (!out) return null;
      const at = apsides(out, mu),
        coast = timeToTop(now, mu);
      // (What the air takes off the highest point the circle puts back, from a height that is clear of it.)
      if (at.top < (air ? outOfAir(body, top) : top - 3000)) return null;
      return {
        end,
        climb: thrust.used - before,
        circle: air
          ? circleCost(at, top, mu)
          : Math.sqrt(mu / at.top) - Math.sqrt((2 * mu * at.low) / (at.top * (at.top + at.low))),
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
    if (air) {
      // (The craft grows lighter as its thrust grows stronger.)
      const kept = drift(now, body, air, a / first, dt);
      up *= kept;
      along = air.spin + (along - air.spin) * kept;
      across *= kept;
    }
    r += ((rate + up) / 2) * dt;
    arc += (along / r) * dt;
    time += dt;
    lowest = Math.min(lowest, r - ground);
    if (air?.clear ? !air.clear(arc - (air.spin * time) / body.radius, r) : r < ground - 0.5) return null;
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
  ANGLES = [0, 1.5, 3, 5, 7.5, 10, 14, 20],
  /** Heights (m) at which a turn through air may end, and its shapes: the lower, the earlier it leans. */
  TURNS = [12000, 16000, 20000, 25000, 30000, 40000],
  SHAPES = [0.3, 0.45],
  /** Heights (m) up to which it goes straight up: out from between walls. */
  STARTS = [CLEAR_HEIGHT, 1200, 3000, 6000];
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
  turn = LAUNCH_TURN,
  air: ClimbAir | null = null
): LaunchForecast | null {
  let best: LaunchForecast | null = null;
  const here = from.r - ground,
    heights = [
      ...HEIGHTS.filter(h => h > here && ground + h < top - 500),
      ...[here + 200, here + 1000, here + 4000].filter(h => here > 300 && ground + h < top),
      top - ground
    ],
    cost = (f: LaunchForecast) => f.climb + f.circle + (f.low < SAFE_LOW ? FALLS_BACK : 0);
  const ends: CutOff[] = [];
  if (air && from.r < body.radius + (body.atmosphereTop ?? 0) / 2) {
    for (const height of TURNS)
      for (const shape of SHAPES)
        for (const over of [0, 10000])
          for (const start of air.clear ? STARTS : [CLEAR_HEIGHT])
            ends.push({
              ...cutOffAt(top, 0, top, body.mu),
              aim: top + over,
              turn: {height, shape, from: start}
            });
  } else
    for (const height of heights)
      for (const angle of ANGLES)
        if (ground + height < top - 1 || !angle)
          ends.push(cutOffAt(ground + height, (angle * Math.PI) / 180, top, body.mu));
  for (const end of ends) {
    const f = flyClimb(from, thrust(), end, top, body, ground, turn, false, air);
    if (f && f.lowest > (here < 50 ? -0.5 : Math.min(here * 0.3, 100)) && (!best || cost(f) < cost(best)))
      best = f;
  }
  return best && flyClimb(from, thrust(), best.end, top, body, ground, turn, true, air);
}
/** The least any rocket needs from the ground to a circle at `top`: two sudden pushes. */
export function idealLaunch(ground: number, top: number, mu: number): number {
  const start = Math.sqrt((2 * mu * top) / (ground * (ground + top))),
    arrive = (start * ground) / top;
  return start + Math.sqrt(mu / top) - arrive;
}
