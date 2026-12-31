// Watches the craft that is flown and writes down what it goes through (flown.ts): a few times a second, from what
// the flight knows of itself; nothing goes back into it. Other vessels keep what they have.
import * as T from 'three';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {partRotation} from './part-frame.js';
import {bodyState, referenceBody} from './celestial.js';
import {atmosphere} from './planet.js';
import {inertialToFixed, overWater, surfaceVelocity} from './surface-frame.js';
import {sitePavedAt} from './site-ground.js';
import {CLEAN, flownCode, paintFlown, readFlown, type Flown, type Ground} from './flown.js';

/** Seconds between two looks. */
const EVERY = 0.25,
  /**
   * Heat (W/m2) from the air at which paint begins to brown and at which it is charred: a climb stays below 26 000, a
   * return from a low orbit brings 57 000, one from the Moon 130 000. How hot a part gets says too little: a capsule
   * behind its shield hardly warms. And the seconds it takes.
   */
  HEAT = [28e3, 95e3] as const,
  CHAR = 12,
  /** Kelvin at which a part that glowed shows it. */
  GLOW = [600, 1050] as const,
  /** Seconds of full thrust in thick air, and afloat, metres rolled over open ground: each for all there can be. */
  SOOT = 90,
  SALT = 60,
  ROLL = 300,
  /** Height (m) under which an engine throws up dust, and seconds of it for all there can be. */
  BLOWN = 15,
  BLOW = 8;
/** What happens to the whole craft at one look. */
export interface Surroundings {
  /** The craft's way through the air and up, in the craft's axes. */
  wind: T.Vector3;
  up: T.Vector3;
  /** Height (m) of the craft's origin over the sea or the ground. */
  height: number;
  /** Air, as a share of what there is at sea level. */
  air: number;
  /** Engines burning, 0 to 1. */
  thrust: number;
  /** Half the craft's width (m). */
  wide: number;
  speed: number;
  touching: boolean;
  afloat: boolean;
  /** What lies there; null: paving, or water. */
  ground: Ground | null;
}
const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** What a part is like after `dt` seconds more. `low`: height (m) of its lowest point over the craft's lowest. */
export function wearOn(
  f: Flown,
  p: Pick<FlightPart, 'p' | 'r' | 'type' | 'shape'>,
  now: Surroundings,
  dt: number,
  heat: {flux: number; temperature: number; ablated: number},
  low: number,
  clearance: number,
  /** Metres of its origin behind the craft's front in the air. */
  behind = 0
): Flown {
  let next = f;
  const back = partRotation(p).invert(),
    own = (v: T.Vector3): [number, number, number] => {
      const [x, y, z] = v.clone().applyQuaternion(back).toArray();
      return [x, y, z];
    },
    share = (v: number, [from, to]: readonly [number, number]) => clamp((v - from) / (to - from)),
    most = Math.max(share(heat.flux, HEAT), share(heat.temperature, GLOW), clamp(3 * heat.ablated)),
    hot = f.scorch + (most - f.scorch) * (1 - Math.exp(-dt / CHAR));
  if (most > f.scorch && now.air > 0 && now.speed > 300) {
    // Where the air came from counts by how much more it burnt.
    const w = own(now.wind).map((c, i) => c * (hot - f.scorch) + f.wind[i] * f.scorch),
      long = Math.hypot(...w) || 1;
    next = {...next, scorch: hot, wind: [w[0] / long, w[1] / long, w[2] / long], behind, wide: now.wide};
  }
  if (now.thrust > 0 && now.air > 0.02)
    next = {...next, soot: clamp(next.soot + (dt / SOOT) * now.thrust * Math.min(1, 2 * now.air))};
  if (now.ground) {
    const blown =
        now.thrust > 0 && clearance < BLOWN ? (dt / BLOW) * now.thrust * (1 - clearance / BLOWN) : 0,
      rolled = now.touching ? (dt * now.speed) / ROLL : 0,
      more = (blown + rolled) * Math.exp(-low / 2);
    if (more > 0.0005) next = {...next, dust: clamp(next.dust + more), ground: now.ground, up: own(now.up)};
  }
  if (now.afloat) {
    // How high the water stands on the part, along its own up.
    const level = -now.height - now.up.dot(new T.Vector3(...p.p)),
      {size} = spec(p);
    if (level > -Math.hypot(...size) / 2) {
      const share = next.salt > 0 ? 0.1 : 1;
      next = {
        ...next,
        salt: clamp(next.salt + dt / SALT),
        up: own(now.up),
        level: next.level + (level - next.level) * share
      };
    }
  }
  return next;
}
/** The finer values behind the codes, and how much ablator a shield began with. */
const fine = new WeakMap<FlightPart, {f: Flown; code: string; ablator: number}>();
function historyOf(p: FlightPart) {
  let known = fine.get(p);
  if (!known) {
    const f = readFlown(p.paint) ?? CLEAN;
    fine.set(p, (known = {f, code: flownCode(f), ablator: spec(p).ablator ?? 0}));
  }
  return known;
}
/** Grains stick to a part: as many as this at least (kompeito-watch.ts). */
export function stickGrains(p: FlightPart, grains: number): void {
  const known = historyOf(p);
  if (known.f.grains >= grains) return;
  known.f = {...known.f, grains};
  known.code = flownCode(known.f);
  p.paint = paintFlown(p.paint, known.f);
}
const lastLook = new WeakMap<Flight, number>();
/** Call once a frame; returns the parts whose history can be told from what it was (null: it is not time to look). */
export function watchFlown(flight: Flight): FlightPart[] | null {
  const time = flight.universalTime,
    before = lastLook.get(flight);
  if (before !== undefined && time >= before && time - before < EVERY) return null;
  lastLook.set(flight, time);
  const dt = before === undefined ? 0 : Math.min(1, Math.max(0, time - before)),
    now = surroundings(flight),
    lows = flight.parts.map(p => now.up.dot(new T.Vector3(...p.p)) - Math.min(...spec(p).size) / 2),
    lowest = Math.min(...lows),
    // How far each part reaches toward the hot air.
    ahead = flight.parts.map(p => now.wind.dot(new T.Vector3(...p.p))),
    // (Of the craft's body: a nozzle that stands out of it is in the fire altogether.)
    front = Math.max(
      ...flight.parts.map((p, i) =>
        halfWidth(p) > 0.6 * now.wide ? ahead[i] + reach(p, now.wind) : -Infinity
      )
    ),
    changed: FlightPart[] = [];
  for (const [i, p] of flight.parts.entries()) {
    const thermal = flight.thermal.get(p.id);
    const known = historyOf(p);
    const heat = {
        flux: flight.telemetry.thermal?.parts.get(p.id)?.flux ?? 0,
        temperature: thermal?.temperature ?? 288,
        ablated: known.ablator ? 1 - (thermal?.ablator ?? known.ablator) / known.ablator : 0
      },
      f = wearOn(known.f, p, now, dt, heat, lows[i] - lowest, now.height + lowest, front - ahead[i]);
    if (f === known.f) continue;
    known.f = f;
    const code = flownCode(f);
    if (code === known.code) continue;
    known.code = code;
    const paint = paintFlown(p.paint, f);
    if (paint) p.paint = paint;
    changed.push(p);
  }
  return changed;
}
/** Half of how wide a part's body is across its axis (m); 0 for a wing or a panel. */
function halfWidth(p: FlightPart): number {
  const {size, wing, solarPanels, thrust} = spec(p);
  return wing || solarPanels || thrust ? 0 : Math.min(size[0], size[2]) / 2;
}
/** Half the length of a part's box along a direction of the craft. */
function reach(p: FlightPart, way: T.Vector3): number {
  const v = way.clone().applyQuaternion(partRotation(p).invert()).toArray();
  return spec(p).size.reduce((sum, s, i) => sum + (s / 2) * Math.abs(v[i]), 0);
}
function surroundings(flight: Flight): Surroundings {
  const time = flight.universalTime,
    body = referenceBody(flight.pos, time),
    from = flight.pos.clone().sub(bodyState(body, time).position),
    height = from.length() - body.radius,
    back = flight.q.clone().invert(),
    relative = flight.vel.clone().sub(surfaceVelocity(flight.pos, time, body)),
    speed = relative.length(),
    home = body.id === 'planet';
  let thrust = 0,
    most = 0;
  for (const p of flight.parts) {
    const d = spec(p);
    if (!d.thrust || d.thrustMedium === 'water' || d.motor) continue;
    most += d.thrust;
    thrust += flight.engineThrust.get(p.id) ?? 0;
  }
  const near = height < 300,
    wet = home && near && overWater(flight.pos, time);
  let ground: Ground | null = null;
  if (near && !wet) {
    const fixed = inertialToFixed(flight.pos, time, body);
    if (!home) ground = body.id === 'icemoon' ? 'ice' : 'regolith';
    else if (fixed.y < 0.9 * body.radius || sitePavedAt(fixed.x, fixed.z) > 0) ground = 'soil';
  }
  return {
    wind: relative.normalize().applyQuaternion(back),
    up: from.normalize().applyQuaternion(back),
    height,
    air: home ? (flight.telemetry.atmosphere ?? atmosphere(height)).density / 1.225 : 0,
    thrust: most ? clamp((3 * thrust) / most) : 0,
    wide: Math.min(12, Math.max(0.3, ...flight.parts.map(halfWidth))),
    speed,
    touching: flight.telemetry.contacts > 0 && speed > 0.5,
    afloat: flight.afloat,
    ground
  };
}
