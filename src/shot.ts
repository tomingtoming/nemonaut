// How far a craft goes that is shot and not flown: straight up for a moment, then with its nose held at one lean until it is
// burnt out, and down where it falls. And from where a craft is now, where it comes down if nobody does anything more.
// Reckoned with a point that has the craft's thrust, weight and the drag of its body nose first, in air that turns with the
// ground. An estimate, a few milliseconds each. Pure: needs the loaded physics engine for the drag of the body.
import * as T from 'three';
import {atmosphere, PLANET} from './planet.js';
import {PRIMARY_ROTATION_RATE} from './surface-frame.js';
import {createBodyAerodynamics} from './body-drag.js';
import {createFuel, stagePerformance} from './resources.js';
import {spec} from './catalog.js';
import {aeroPoint, craftSurfaceForces, partCenter, partMass} from './aero.js';
import {airGrip} from './aero-stability.js';
import {attitudeAuthority} from './attitude-authority.js';
import {stageThrustDiagnostics} from './design-diagnostics.js';
import type {FlightPart} from './core.js';

/** Mach numbers at which the drag of the craft is asked for, and angles (degrees) between its nose and its way. */
const PROBES = [0.3, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.5, 2, 3.5, 6.5],
  ANGLES = [0, 3, 6, 9, 12, 15, 18, 25, 40, 60, 90],
  /** What the angle does is asked for at these. */
  MACHS = [0.6, 1.2, 2.5, 5];
const between = (xs: readonly number[], ys: readonly number[], x: number): number => {
  const i = xs.findIndex(v => v >= x);
  if (i < 0) return ys[ys.length - 1];
  return i ? ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]) : ys[0];
};
/** What the air does to a craft, per unit of its push (m²). */
export interface AirAreas {
  /** Nose first, by the Mach number, against its way: with its engines out, and lit. */
  ahead: readonly number[];
  lit: readonly number[];
  /** Lit, by the angle between nose and way, at each of the four Mach numbers. */
  turned: readonly Turned[];
}
interface Turned {
  /** Along the craft, toward its tail, and across it, to the side the nose points to. */
  along: readonly number[];
  across: readonly number[];
  /** About the origin of the craft, away from its way (m³). */
  moment: readonly number[];
  /** The share of what breaks it that the hardest pressed fin bears (per Pa). */
  load: readonly number[];
}
/** One of them at a Mach number and an angle. */
function turnedAt(air: AirAreas, what: keyof Turned, mach: number, degrees: number): number {
  let i = MACHS.findIndex(m => m >= mach);
  if (i <= 0) i = i < 0 ? MACHS.length - 1 : 0;
  const high = between(ANGLES, air.turned[i][what], degrees);
  if (!i || mach >= MACHS[i]) return high;
  const share = (mach - MACHS[i - 1]) / (MACHS[i] - MACHS[i - 1]),
    low = between(ANGLES, air.turned[i - 1][what], degrees);
  return low + (high - low) * share;
}
/** `engines`: those that burn first. */
export function airAreas(parts: readonly FlightPart[], engines: ReadonlyMap<string, number>): AirAreas {
  const body = createBodyAerodynamics([...parts], true),
    // (As with one pascal of push, whatever the speed.)
    sound = 340,
    way = (degrees: number, side: 'x' | 'z') => {
      const a = (degrees * Math.PI) / 180;
      return new T.Vector3(side === 'x' ? -Math.sin(a) : 0, Math.cos(a), side === 'z' ? -Math.sin(a) : 0);
    },
    ahead = () => PROBES.map(mach => -body.forceArea(way(0, 'x'), mach).force.y),
    byId = new Map(parts.map(p => [p.id, p])),
    turned = (side: 'x' | 'z', mach: number) =>
      ANGLES.map(degrees => {
        const flow = way(degrees, side),
          hull = body.forceArea(flow, mach),
          speed = mach * sound,
          force = hull.force.clone(),
          moment = hull.moment.clone();
        let load = 0;
        for (const [id, f] of craftSurfaceForces(parts, {
          velocity: flow.clone().multiplyScalar(speed),
          density: 2 / speed ** 2,
          soundSpeed: sound
        })) {
          const p = byId.get(id),
            d = p && spec(p);
          if (!p || !d?.wing) continue;
          force.add(f.force);
          moment.add(aeroPoint(p).cross(f.force));
          if (p.parent) load = Math.max(load, f.force.length() / (d.wing * (d.breakPressure ?? 60000)));
        }
        // Away from the way it flies: the nose turned on, further to the side it is on.
        return {
          along: -force.y,
          across: side === 'x' ? force.x : force.z,
          moment: side === 'x' ? -moment.z : moment.x,
          load
        };
      });
  try {
    const out = ahead();
    body.burning(engines);
    const lit = ahead(),
      sides = MACHS.map(mach => {
        const x = turned('x', mach),
          z = turned('z', mach);
        return {
          along: x.map(f => f.along),
          across: x.map(f => f.across),
          moment: x.map(f => f.moment),
          load: x.map((f, i) => Math.max(f.load, z[i].load))
        };
      }),
      // (The fins' own drag belongs to every speed.)
      fins = sides[0].along[0] - lit[PROBES.indexOf(MACHS[0])];
    return {ahead: out.map(a => a + fins), lit: lit.map(a => a + fins), turned: sides};
  } finally {
    body.dispose();
  }
}
interface Stage {
  /** Vacuum and sea-level thrust (N), what it burns (kg/s), and how much of that there is (kg). */
  vacuum: number;
  sea: number;
  flow: number;
  fuel: number;
  /** Mass of the whole craft as it lights (kg). */
  mass: number;
  air: AirAreas;
  /** Its centre of mass (m along the craft) and the torque of its controls (N·m), full and burnt out. */
  com: readonly [number, number];
  helm: readonly [number, number];
  /** What the SAS answers an error of one radian with (N·m), up to that. */
  stiff: readonly [number, number];
  /** Against turning its nose (kg·m²). */
  inertia: readonly [number, number];
}
export interface Shot {
  stages: readonly Stage[];
  /** Burnt out (kg), and the air on what is left then. */
  empty: number;
  air: AirAreas;
}
/** What of a design a shot is reckoned with; null for one that does not lift off. */
export function shotOf(parts: readonly FlightPart[]): Shot | null {
  const plan = stagePerformance(parts, undefined, null, {rocketOnly: true}).filter(
      s => s.fuel > 0 && s.dv > 0
    ),
    last = plan.at(-1);
  if (!last || plan[0].seaTwr <= 1) return null;
  const kept = new Map(stageThrustDiagnostics(parts).stages.map(s => [s.stage, new Set(s.partIds)])),
    stages = plan.map((s): Stage => {
      const ids = kept.get(s.stage),
        own = ids ? parts.filter(p => ids.has(p.id)) : [...parts],
        engines = own.filter(p => spec(p).thrust && p.stage === s.stage),
        thrust = new Map(engines.map(p => [p.id, spec(p).thrust ?? 0])),
        body = createBodyAerodynamics(own, true),
        stand = (share: number) => {
          // (All that burns is its fuel, whichever tank it stands in.)
          const fuel = new Map([...createFuel(own)].map(([id, kg]) => [id, kg * share])),
            com = new T.Vector3();
          let mass = 0;
          for (const p of own) {
            const m = partMass(p, fuel);
            mass += m;
            com.addScaledVector(partCenter(p), m);
          }
          com.divideScalar(mass);
          const grip = airGrip(own, body, {com, fuel, thrust, speed: 200, altitude: 3000});
          return {
            com: com.y,
            helm: grip.helm,
            stiff: Math.abs(grip.air / grip.share / ((5 * Math.PI) / 180)),
            inertia: attitudeAuthority(own, {fuel, wheels: 0}).inertia.x
          };
        };
      try {
        const [full, bare] = [stand(1), stand(Math.max(0, 1 - s.fuel / Math.max(1, fuelOf(own))))];
        return {
          vacuum: s.thrust,
          sea: s.seaTwr * s.mass * 9.81,
          flow: s.thrust / (s.dv / Math.log(s.mass / Math.max(1, s.mass - s.fuel))),
          fuel: s.fuel,
          mass: s.mass,
          air: airAreas(own, thrust),
          com: [full.com, bare.com],
          helm: [full.helm, bare.helm],
          stiff: [full.stiff, bare.stiff],
          inertia: [full.inertia, bare.inertia]
        };
      } finally {
        body.dispose();
      }
    });
  return {stages, empty: last.mass - last.fuel, air: stages[stages.length - 1].air};
}
const fuelOf = (parts: readonly FlightPart[]): number =>
  [...createFuel(parts).values()].reduce((sum, kg) => sum + kg, 0);
/** A path whose lowest point is under this (m) ends in the air (shot-trial.ts, fall-ahead.ts). */
export const CAUGHT = 34000;
/** The same for certain nowhere above this (m). */
export const CAUGHT_AT_LAST = 50000;
/**
 * Whether a path can be told to come down, and where. One that is still low in the air itself loses its height there before it
 * is out: its lowest point is no word on it yet.
 */
export const comesDown = (energy: number, periapsis: number, height: number): boolean =>
  energy < 0 && periapsis <= (height < CAUGHT_AT_LAST ? CAUGHT_AT_LAST : CAUGHT);
/** How it is flown. */
export interface Hold {
  /** Degrees from straight up at which the nose is held. */
  lean: number;
  /** Share of the full thrust; 1 when left out. */
  throttle?: number;
  /** It goes straight up through the thick air, and is leant above it (shot-steer.ts LATE). */
  late?: boolean;
  /** It goes straight up to this height (m) before it is leant; left out: as soon as it can be. */
  from?: number;
}
export interface Hit {
  /** Over the ground from the start (m), the way it flew: more than half round the planet too. Infinity: it does not come down. */
  range: number;
  /** Highest point (m), speed through the air at the ground (m/s), seconds of flight. */
  top: number;
  speed: number;
  time: number;
  /** The most a fin had to bear on the way up, as a share of what breaks it; and whether the air turned it over. */
  load: number;
  tumbled: boolean;
}
const SEA = atmosphere(0),
  /** So far off its way (degrees), in air that pushes so hard (Pa), it has turned over. */
  LOOSE = 60,
  THIN = 1500,
  /** It goes straight up until it is so fast (m/s): leant before, a heavy craft would only fall over. */
  LEAN_FROM = 60,
  /** No flight is followed for longer (s). */
  LONGEST = 40000,
  R = PLANET.radius;
/** The nose on its way up: where it points (rad from straight up at the start), how fast it turns, and where it is wanted. */
interface Nose {
  at: number;
  rate: number;
  want: number;
}
/** How fast (rad/s) a hand lays it over, and the steps (s) in which it is followed. */
const LAID = 0.35,
  TICK = 0.05,
  /** So much harder than reckoned the air may turn it over: swings grow where the reckoning is only just even. */
  ROUGH = 1.25;
/** The nose for one step, between the air and the SAS, which answers only as much as it is off (sas-gain.ts). */
function swing(
  nose: Nose,
  s: Stage,
  left: number,
  way: number,
  pressure: number,
  mach: number,
  aim: number,
  step: number
): void {
  const now = ([full, bare]: readonly [number, number]) => full + (bare - full) * left,
    com = now(s.com),
    helm = now(s.helm),
    inertia = now(s.inertia),
    answer = now(s.stiff) / helm,
    damp = Math.max(1.5, 1.4 * Math.sqrt((answer * inertia) / helm));
  for (let t = 0; t < step - 1e-9; t += TICK) {
    nose.want += Math.max(-LAID * TICK, Math.min(LAID * TICK, aim - nose.want));
    const off = Math.atan2(Math.sin(nose.at - way), Math.cos(nose.at - way)),
      degrees = (Math.abs(off) * 180) / Math.PI,
      turns = turnedAt(s.air, 'moment', mach, degrees) - com * turnedAt(s.air, 'across', mach, degrees),
      air = pressure * turns * (turns > 0 ? ROUGH : 1) * Math.sign(off),
      hold = Math.max(-1, Math.min(1, answer * (nose.want - nose.at) - damp * nose.rate)) * helm;
    nose.rate += ((air + hold) / inertia) * TICK;
    nose.at += nose.rate * TICK;
  }
}
/** In the plane of the shot, to the east: x along the ground at the start, y up, from the planet's middle. */
export function shoot({stages, empty, air: bare}: Shot, {lean, throttle = 1, from = 0}: Hold): Hit {
  const spin = PRIMARY_ROTATION_RATE,
    aim = (lean * Math.PI) / 180;
  let x = 0,
    y = R,
    vx = spin * R,
    vy = 0,
    index = 0,
    burnt = 0,
    angle = 0,
    top = 0,
    leant = false,
    speed = 0,
    load = 0,
    tumbled = false;
  const nose: Nose = {at: 0, rate: 0, want: 0};
  const end = (range: number, highest: number, time: number): Hit => ({
    range,
    top: highest,
    speed: range < Infinity ? speed : 0,
    time,
    load,
    tumbled
  });
  for (let time = 0; time < LONGEST;) {
    const s = stages[index],
      r = Math.hypot(x, y),
      height = r - R,
      step = s ? 0.25 : height < PLANET.atmosphereTop ? 0.5 : 2;
    let ax = (-PLANET.mu * x) / r ** 3,
      ay = (-PLANET.mu * y) / r ** 3;
    const wx = vx - spin * y,
      wy = vy + spin * x;
    speed = Math.hypot(wx, wy);
    const mass = s ? s.mass - burnt : empty,
      air = atmosphere(height),
      pressure = height < PLANET.atmosphereTop ? (air.density * speed * speed) / 2 : 0;
    leant ||= speed > LEAN_FROM && height > from;
    if (s) {
      const mach = speed / air.soundSpeed,
        way = speed > 1 ? Math.atan2(wx, wy) : 0;
      swing(nose, s, burnt / s.fuel, way, speed > 1 ? pressure : 0, mach, leant ? aim : 0, step);
      if (pressure > 0 && speed > 1) {
        const off = Math.atan2(Math.sin(nose.at - way), Math.cos(nose.at - way)),
          degrees = (Math.abs(off) * 180) / Math.PI;
        if (degrees > LOOSE && pressure > THIN) tumbled = true;
        load = Math.max(load, pressure * turnedAt(s.air, 'load', mach, degrees));
        const back =
            (pressure / mass) *
            turnedAt(s.air, 'along', mach, degrees) *
            (between(PROBES, s.air.lit, mach) / turnedAt(s.air, 'along', mach, 0)),
          up = (pressure / mass) * turnedAt(s.air, 'across', mach, degrees) * Math.sign(off);
        ax += -back * Math.sin(nose.at) + up * Math.cos(nose.at);
        ay += -back * Math.cos(nose.at) - up * Math.sin(nose.at);
      }
      const push =
        (throttle * (s.vacuum - (s.vacuum - s.sea) * Math.min(1, air.pressure / SEA.pressure))) / mass;
      ax += push * Math.sin(nose.at);
      ay += push * Math.cos(nose.at);
      burnt += throttle * s.flow * step;
      if (burnt >= s.fuel) {
        index++;
        burnt = 0;
      }
    } else if (pressure > 0 && speed > 0) {
      // (No more than stops it within the step.)
      const drag = Math.min(
        ((pressure / mass) * between(PROBES, bare.ahead, speed / air.soundSpeed)) / speed,
        1 / step
      );
      ax -= drag * wx;
      ay -= drag * wy;
    }
    vx += ax * step;
    vy += ay * step;
    const nx = x + vx * step,
      ny = y + vy * step;
    angle += Math.atan2(nx * y - ny * x, ny * y + nx * x);
    x = nx;
    y = ny;
    time += step;
    const h = Math.hypot(x, y) - R;
    top = Math.max(top, h);
    if (h <= 0 && (time > 5 || index > 0)) return end(Math.abs(angle - spin * time) * R, top, time);
    if (!stages[index] && h > PLANET.atmosphereTop) {
      const e = (vx * vx + vy * vy) / 2 - PLANET.mu / (R + h),
        turn = x * vy - y * vx,
        shape = Math.sqrt(Math.max(0, 1 + (2 * e * turn * turn) / PLANET.mu ** 2));
      if (e >= 0 || (turn * turn) / PLANET.mu / (1 + shape) > R + 30000)
        return end(Infinity, e >= 0 ? Infinity : top, time);
    }
  }
  return end(Infinity, top, LONGEST);
}
export interface Best extends Hit, Hold {}
/** So much of what breaks a fin may be borne on the way: the reckoning knows it no better, and nobody holds a nose quite still. */
export const BEARS = 0.6;
export const survives = (h: Hit): boolean => !h.tumbled && h.load < BEARS;
/** The lean that carries it farthest, to five degrees, of those it comes through; null: of none. */
export function bestShot(shot: Shot, how: Omit<Hold, 'lean'> = {}, bears = survives): Best | null {
  let best: Best | null = null;
  for (let lean = 10; lean <= 70; lean += 5) {
    const hit = shoot(shot, {...how, lean});
    if (bears(hit) && hit.range > (best?.range ?? 0)) best = {...hit, ...how, lean};
  }
  return best;
}
/**
 * How high (m) the design goes straight up from the pad with all it has, each stage burnt after the other at full thrust.
 * Infinity: it does not come back.
 */
export function heightStraightUp(parts: readonly FlightPart[]): number {
  const shot = shotOf(parts);
  return shot ? shoot(shot, {lean: 0}).top : 0;
}
/**
 * What the air takes to turn the nose out of the hold of the SAS (Pa), and the share of the drag of a craft that lies square to
 * its way which one has that turns over and over: fitted to fourteen shots flown to the ground.
 */
export const LET_GO = 4000;
const SIDE_ON = 0.6;
/** Where a craft comes down that nobody flies any more: the ground below it on the way there, and at the end. */
export interface Fall {
  /** Points of the way in the inertial frame about the planet's middle, with the seconds from now; the last is the hit. */
  way: {at: T.Vector3; time: number}[];
  speed: number;
}
export function fallFrom(
  at: T.Vector3,
  velocity: T.Vector3,
  mass: number,
  areas: AirAreas,
  spin: T.Vector3,
  /** Where its nose is held (the SAS does): it lies in the air by that, and glides on it. Null: nose first. */
  nose: T.Vector3 | null = null,
  /** Air that pushes harder than this (Pa) takes the nose out of that hold: it goes on, turning over, side on for the most part. */
  letGo = Infinity
): Fall | null {
  const p = at.clone(),
    v = velocity.clone(),
    way: Fall['way'] = [{at: p.clone(), time: 0}],
    wind = new T.Vector3(),
    ahead = new T.Vector3(),
    side = new T.Vector3();
  let time = 0,
    loose = false,
    kept = p.clone();
  while (time < LONGEST) {
    const r = p.length(),
      height = r - R,
      step = height < 3000 ? 0.25 : height < PLANET.atmosphereTop ? 0.5 : 2;
    wind.copy(v).sub(new T.Vector3().crossVectors(spin, p));
    const speed = wind.length();
    v.addScaledVector(p, (-PLANET.mu / r ** 3) * step);
    if (height < PLANET.atmosphereTop && speed > 0) {
      const air = atmosphere(height),
        mach = speed / air.soundSpeed,
        push = (((air.density * speed * speed) / 2 / mass) * step) / speed;
      ahead.copy(wind).divideScalar(speed);
      if (nose && ((air.density * speed * speed) / 2 > letGo || loose)) {
        loose = true;
        v.addScaledVector(wind, -Math.min(push * SIDE_ON * turnedAt(areas, 'across', mach, 90), 1));
      } else {
        // Nose and tail are alike to the air here: which of them is ahead changes little.
        const along = nose ? nose.dot(ahead) : 1,
          off = Math.acos(Math.min(1, Math.abs(along)));
        side
          .copy(nose ?? ahead)
          .multiplyScalar(Math.sign(along) || 1)
          .addScaledVector(ahead, -Math.abs(along));
        if (off > 0.02 && side.lengthSq() > 1e-9) {
          side.normalize();
          const degrees = (off * 180) / Math.PI,
            back = turnedAt(areas, 'along', mach, degrees),
            lift = turnedAt(areas, 'across', mach, degrees),
            drag = back * Math.cos(off) + lift * Math.sin(off),
            up = lift * Math.cos(off) - back * Math.sin(off);
          v.addScaledVector(wind, -Math.min(push * drag, 1));
          v.addScaledVector(side, Math.max(-speed, Math.min(speed, push * up * speed)));
        } else v.addScaledVector(wind, -Math.min(push * between(PROBES, areas.ahead, mach), 1));
      }
    }
    p.addScaledVector(v, step);
    time += step;
    const down = p.length() <= R;
    if (down || p.angleTo(kept) > 0.1) {
      way.push({at: p.clone(), time});
      kept = p.clone();
    }
    if (down) return {way, speed};
  }
  return null;
}
