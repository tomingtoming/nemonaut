// What becomes of craft nobody flies while time runs fast (coast-flight.ts). Far from the flown craft they are not worth
// the player's hours: what has come to rest rests, and what falls or glides has its way down worked out once, coarsely,
// and follows it; at its end it stands or floats there, or it is broken. Nothing of this below 100x: there every vessel
// is stepped with the full physics, from wherever its way has brought it by then. Pure; the vessels are only read.
import * as T from 'three';
import {boxCenter, partCenter, partRotation, type AeroPart} from './aero.js';
import {createBodyAerodynamics} from './body-drag.js';
import {hasAir, type CelestialBody} from './bodies.js';
import {dragAt, MACHS, type Capsule} from './capsule-forecast.js';
import {spec} from './catalog.js';
import {bodyState, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {crewed} from './fleet.js';
import {groundVelocity} from './lander-guidance.js';
import {bodyAir, VACUUM} from './planet.js';
import {parachuteStep, type ParachuteState} from './recovery.js';
import {
  overWater,
  surfaceAngularVelocity,
  surfaceOrientation,
  surfaceRelativeVelocity
} from './surface-frame.js';
import {groundHeight, highestGround, reliefAt} from './terrain.js';

/** Nearer than this (m) to the flown craft a vessel is stepped as ever: it may be seen, met or hit. */
export const LEFT_FAR = 25000;
export interface LeftVessel {
  parts: readonly (AeroPart & {id: string})[];
  pos: T.Vector3;
  q: T.Quaternion;
  vel: T.Vector3;
  omega: T.Vector3;
  universalTime: number;
  time: number;
  crashed?: boolean;
  landed?: boolean;
  landedTime: number;
  stats: {com: T.Vector3; mass: number};
  telemetry: {contacts: number; groundContact?: boolean};
  chutes?: ReadonlyMap<string, ParachuteState>;
}
/** How a way down ends: it stands or floats whole, it is broken, or it leaves the air again on another orbit. */
export type FallEnd = 'stands' | 'floats' | 'broken' | 'leaves';
export interface Fall {
  body: CelestialBody;
  /** Universal time, position and velocity about the body's centre (axes that do not turn). */
  way: readonly {t: number; r: T.Vector3; v: T.Vector3; chute: ParachuteState}[];
  end: FallEnd;
  /** Speed over the ground there (m/s). */
  speed: number;
  /** Under a parachute. */
  chute: boolean;
  /** Somebody sits in it. */
  crew: boolean;
}
export const endOf = (fall: Fall): number => fall.way[fall.way.length - 1].t;
const over = (v: LeftVessel) => {
  const body = referenceBody(v.pos, v.universalTime),
    c = centerOfMass(v);
  return {
    body,
    c,
    altitude: c.distanceTo(bodyState(body, v.universalTime).position) - body.radius,
    speed: surfaceRelativeVelocity(c, v.vel, v.universalTime, body).length(),
    span: v.parts.reduce((r, p) => Math.max(r, partCenter(p).distanceTo(v.stats.com)), 0)
  };
};
/** Slower than this (m/s) over the ground a craft that touches it is on its last metres. */
const ROLLS = 45;
/**
 * Whether a vessel nobody flies has come to rest, whatever still spins or bobs: a wheel that broke off turns for ever
 * where it lies, and what is heavier than water sinks without end. `far`: also what still rolls out.
 */
export function atRestAlone(v: LeftVessel, far: boolean): boolean {
  if (v.time <= 0.5) return false;
  const {body, c, altitude, speed, span} = over(v);
  if (overWater(c, v.universalTime, body)) return altitude < -span - 1 || (altitude < span + 1 && speed < 2);
  const touches = !!v.landed || v.telemetry.contacts > 0 || !!v.telemetry.groundContact;
  return touches && (speed < 0.8 || (far && speed < ROLLS));
}
/** At rest and too far from `eye` to be seen moving. */
export const liesFar = (v: LeftVessel, eye: T.Vector3): boolean =>
  v.pos.distanceTo(eye) > LEFT_FAR && atRestAlone(v, true);
/** Metres a second a craft may touch the ground at (vessel-collision.ts breaks it at 9), and the water. */
const SOFT = 9,
  SPLASH = 13;
/** How a craft with wings and nobody at the stick comes down: metres forward for one down, at this lift coefficient. */
const GLIDE = 7,
  LIFT = 0.5,
  /** So flat (m/s down) and slow (m/s) it may touch down on wheels. */
  FLAT = 4,
  SLOW = 45;
/** Between two points of the way (s), and the longest that is followed. */
const EVERY = 2,
  LONGEST = 12000;
/** The mean drag area (m²) of what tumbles, by Mach number. */
function tumbling(parts: LeftVessel['parts']): Capsule['drag'] {
  const aero = createBodyAerodynamics([...parts], true);
  try {
    const ways = [new T.Vector3(1, 0, 0), new T.Vector3(0, -1, 0), new T.Vector3(0, 0, 1)];
    return MACHS.map(m => [m, ways.reduce((sum, way) => sum + aero.dragArea(way, m), 0) / 3] as const);
  } finally {
    aero.dispose();
  }
}
/**
 * The way down of a vessel nobody flies, from where it is. A craft that can still be steered lets its own parachutes go;
 * one with wings glides. `flies`: it can be steered.
 */
export function fallOf(v: LeftVessel, flies: boolean): Fall {
  const body = referenceBody(v.pos, v.universalTime),
    about = bodyState(body, v.universalTime),
    r = centerOfMass(v).sub(about.position),
    vel = v.vel.clone().sub(about.velocity),
    mass = Math.max(1, v.stats.mass),
    air = hasAir(body),
    chutes = v.parts.flatMap(p => {
      const s = v.chutes?.get(p.id);
      return s && s.status !== 'cut' && s.status !== 'landed' ? [{s, area: spec(p).parachute ?? 0}] : [];
    }),
    furthest = [...chutes].sort((a, b) => b.s.fraction - a.s.fraction)[0]?.s,
    chute: ParachuteState = {
      status: !furthest ? 'cut' : furthest.status === 'stowed' && flies ? 'armed' : furthest.status,
      fraction: furthest?.fraction ?? 0
    },
    area = chutes.reduce((sum, c) => sum + c.area, 0) * 1.5,
    wings = flies && area === 0 ? v.parts.reduce((sum, p) => sum + (spec(p).wing ?? 0), 0) : 0,
    wheels = v.parts.some(p => spec(p).wheel),
    drag = air ? tumbling(v.parts) : [],
    way: Fall['way'][number][] = [],
    tops = highestGround(body),
    began = v.universalTime,
    done = (end: FallEnd, speed: number, t: number): Fall => {
      way.push({t, r: r.clone(), v: vel.clone(), chute: {...chute}});
      return {body, way, end, speed, chute: chute.fraction > 0.5, crew: crewed(v)};
    };
  let t = began,
    next = began,
    speed = 0;
  if (body.id === 'sun') return done('broken', vel.length(), t);
  // On the ground and too fast to roll out.
  if (v.landed || v.telemetry.contacts > 0 || v.telemetry.groundContact)
    return done('broken', surfaceRelativeVelocity(centerOfMass(v), v.vel, t, body).length(), t);
  const a = new T.Vector3(),
    wind = new T.Vector3();
  while (t < began + LONGEST) {
    const radius = r.length(),
      high = radius - body.radius,
      place = () => r.clone().add(bodyState(body, t).position),
      height =
        tops && high < tops + 6000
          ? high - reliefAt(r.clone().applyQuaternion(surfaceOrientation(t, body).invert()).normalize(), body)
          : high;
    if (t >= next) {
      way.push({t, r: r.clone(), v: vel.clone(), chute: {...chute}});
      next = t + EVERY;
    }
    wind.copy(vel).sub(groundVelocity(body, r));
    speed = wind.length();
    const vertical = wind.dot(r) / radius;
    if (height <= 0) {
      const water = overWater(place(), t, body);
      if (speed <= (water ? SPLASH : SOFT)) return done(water ? 'floats' : 'stands', speed, t);
      return wheels && wings && !water && -vertical < FLAT && speed < SLOW
        ? done('stands', speed, t)
        : done('broken', speed, t);
    }
    const top = air ? body.atmosphereTop : Math.max(1000, tops);
    if (high > top + 10 && vertical > 0) return done('leaves', speed, t);
    const here = air ? bodyAir(body, high) : VACUUM,
      dt = Math.min(!air || high < 25000 ? 0.25 : 1, Math.max(0.02, vertical < 0 ? height / -vertical : 1));
    if (chute.status !== 'cut')
      parachuteStep(chute, {altitude: height, speed, vertical, density: here.density, landed: false}, dt);
    // Slow enough for its wings to carry it, it sinks along its glide.
    if (wings && here.density > 0.05 && speed < 0.8 * here.soundSpeed) {
      const glides = Math.sqrt((2 * mass * body.mu) / (radius * radius * here.density * wings * LIFT)),
        up = r.clone().divideScalar(radius),
        ahead = wind.clone().addScaledVector(up, -vertical);
      if (ahead.lengthSq() < 1e-6) ahead.copy(new T.Vector3(1, 0, 0).cross(up));
      wind.copy(ahead.setLength(glides)).addScaledVector(up, -glides / GLIDE);
      vel.copy(groundVelocity(body, r)).add(wind);
      r.addScaledVector(vel, dt);
      t += dt;
      continue;
    }
    r.addScaledVector(vel, dt / 2);
    a.copy(r).multiplyScalar(-body.mu / r.length() ** 3);
    const brake =
        (0.5 * here.density * speed * (dragAt(drag, speed / here.soundSpeed) + area * chute.fraction)) / mass,
      still = groundVelocity(body, r);
    // What drag there is slows towards the speed at which it carries the craft, and never throws it back.
    wind
      .copy(vel)
      .sub(still)
      .addScaledVector(a, dt)
      .multiplyScalar(1 / (1 + brake * dt));
    vel.copy(still).add(wind);
    r.addScaledVector(vel, dt / 2);
    t += dt;
  }
  return done('broken', speed, t);
}
/** Where a vessel on its way down is at a time within it (inertial frame of the world). */
export function fallAt(
  fall: Fall,
  time: number
): {position: T.Vector3; velocity: T.Vector3; chute: ParachuteState} {
  const {way, body} = fall;
  let i = 1;
  while (i < way.length - 1 && way[i].t < time) i++;
  const from = way[Math.max(0, i - 1)],
    to = way[Math.min(i, way.length - 1)],
    share = to.t > from.t ? T.MathUtils.clamp((time - from.t) / (to.t - from.t), 0, 1) : 1,
    at = bodyState(body, time);
  return {
    position: from.r.clone().lerp(to.r, share).add(at.position),
    velocity: from.v.clone().lerp(to.v, share).add(at.velocity),
    chute: share < 1 ? from.chute : to.chute
  };
}
const UP = new T.Vector3(0, 1, 0);
/** How a craft stands or floats at a place of the ground or the water below `position`: upright, on its lowest point. */
export function setDown(
  v: Pick<LeftVessel, 'parts' | 'stats' | 'q'>,
  position: T.Vector3,
  time: number,
  body: CelestialBody,
  afloat: boolean
): {pos: T.Vector3; q: T.Quaternion; omega: T.Vector3} {
  const middle = bodyState(body, time).position,
    up = position.clone().sub(middle).normalize(),
    // Turned the least that sets it upright.
    q = new T.Quaternion().setFromUnitVectors(UP.clone().applyQuaternion(v.q), up).multiply(v.q).normalize(),
    lowest = Math.min(
      ...v.parts.map(p => {
        const [x, y, z] = spec(p).size,
          e = new T.Matrix4().makeRotationFromQuaternion(partRotation(p)).elements;
        return boxCenter(p).y - (Math.abs(e[1]) * x + Math.abs(e[5]) * y + Math.abs(e[9]) * z) / 2;
      })
    ),
    base = body.radius + (afloat ? 0 : groundHeight(position, time, body)),
    // (Afloat about half of it is under water; the flight's own steps settle it when somebody looks.)
    lift = afloat ? -v.stats.com.y - 0.2 : -lowest + 0.02,
    foot = middle.clone().addScaledVector(up, base + lift),
    side = v.stats.com.clone().applyQuaternion(q);
  side.addScaledVector(up, -side.dot(up));
  return {pos: foot.sub(side), q, omega: surfaceAngularVelocity(body)};
}
