import * as T from 'three';
import RAPIER, {sharedPhysics} from './physics.js';

import {spec, type Part} from './catalog.js';
import type {Shaped} from './shape.js';
import {OBORO, PRIMARY, SATELLITES, WORLDS} from './bodies.js';
import {CLOUD} from './cloud-air.js';
import {center} from './planet.js';
import {isFolded, panelNormal} from './solar-wings.js';
import {bodyState, sunStrength, sunward} from './celestial.js';
await RAPIER.init();
let chargeBuffer: Float64Array | undefined;
const AT_HOME = [PRIMARY, ...SATELLITES],
  ABOUT_SUN = WORLDS.filter(b => !SATELLITES.includes(b));
/** The part fields the electric model reads (a catalog Part satisfies it). */
export type PowerPart = Pick<Part, 'id' | 'type' | 'shape' | 'r' | 'reactionEnabled' | 'solarOpen'>;
/** Stored charge (EC) by battery part id. */
export type ChargeMap = Map<string, number>;
/** Pitch/yaw/roll command magnitudes driving reaction-wheel load. */
export interface PowerCommands {
  pitch: number;
  yaw: number;
  roll: number;
}
/** One powerStep result: rates in EC/s, eclipse when the sun is hidden. */
export interface PowerReading {
  stored: number;
  capacity: number;
  generation: number;
  demand: number;
  consumption: number;
  ratio: number;
  eclipse: boolean;
  net: number;
}
export function createCharge(parts: readonly Pick<Part, 'id' | 'type' | 'shape'>[]): ChargeMap {
  return new Map<string, number>(
    parts.flatMap((p): [string, number][] => {
      const battery = spec(p).battery;
      return battery ? [[p.id, battery]] : [];
    })
  );
}
export function powerTotals(
  parts: readonly (Shaped & {id: string})[],
  charge: ReadonlyMap<string, number>
): {stored: number; capacity: number} {
  return {
    stored: parts.reduce((s, p) => s + (charge.get(p.id) || 0), 0),
    capacity: parts.reduce((s, p) => s + (spec(p).battery || 0), 0)
  };
}
/** In the shadow of a planet or a moon, which is as wide as the body and ends with its sphere of influence. */
export function inEclipse(pos: T.Vector3, time = 0): boolean {
  const sun = sunward(pos, time),
    near = pos.distanceToSquared(center) < PRIMARY.sphereOfInfluence ** 2 ? AT_HOME : ABOUT_SUN;
  return near.some(body => {
    const r = pos.clone().sub(bodyState(body, time).position),
      along = r.dot(sun);
    return along < 0 && along > -body.sphereOfInfluence && r.lengthSq() - along * along < body.radius ** 2;
  });
}
/** What comes through the cloud of the veiled planet: a tenth, from the whole sky. */
const THROUGH_CLOUD = 0.1;
/** Which way is up under or in that cloud, and the share of the sunlight that the cloud has taken; null elsewhere. */
function clouded(pos: T.Vector3, time: number): {up: T.Vector3; taken: number} | null {
  const up = pos.clone().sub(bodyState(OBORO, time).position),
    height = up.length() - OBORO.radius;
  return height < CLOUD.top
    ? {up: up.normalize(), taken: Math.min(1, (CLOUD.top - height) / (CLOUD.top - CLOUD.foot))}
    : null;
}
export function solarGeneration(
  parts: readonly PowerPart[],
  pos: T.Vector3,
  q: T.Quaternion,
  time = 0
): number {
  if (inEclipse(pos, time)) return 0;
  const sun = sunward(pos, time),
    strength = sunStrength(pos, time);
  let cloud: ReturnType<typeof clouded> | undefined;
  return parts.reduce((sum, p) => {
    const rate = isFolded(p) ? 0 : spec(p).solarPower || 0;
    if (!rate) return sum;
    const normal = panelNormal(p, q, sun);
    if (cloud === undefined) cloud = clouded(pos, time);
    if (cloud) {
      const sky = THROUGH_CLOUD * Math.max(0, cloud.up.dot(sun)) * (0.5 + 0.5 * normal.dot(cloud.up));
      return sum + rate * strength * (Math.max(0, normal.dot(sun)) * (1 - cloud.taken) + sky * cloud.taken);
    }
    return sum + rate * strength * Math.max(0, normal.dot(sun));
  }, 0);
}
export function powerStep(
  parts: readonly PowerPart[],
  charge: ChargeMap,
  pos: T.Vector3,
  q: T.Quaternion,
  commands: PowerCommands,
  enabled: boolean,
  dt: number,
  time = 0,
  load = 0
): PowerReading {
  const generation = solarGeneration(parts, pos, q, time),
    reaction = enabled
      ? parts.reduce((s, p) => s + (p.reactionEnabled === false ? 0 : spec(p).reactionTorque || 0), 0)
      : 0,
    demand = load + (reaction / 1000) * Math.hypot(commands.pitch, commands.yaw, commands.roll);
  return {...distributeCharge(parts, charge, generation, demand, dt), eclipse: inEclipse(pos, time)};
}

// One vessel update, shared by fixed physics ticks and adaptive coast steps.
// Geometry, eclipse and actuator demand have already been evaluated by the caller.
export function distributeCharge(
  parts: readonly Pick<Part, 'id' | 'type' | 'shape'>[],
  charge: ChargeMap,
  generation: number,
  demand: number,
  dt: number
): Omit<PowerReading, 'eclipse'> {
  const engine = sharedPhysics();
  if (!engine) throw Error('Rust電力計算を初期化できませんでした');
  const batteries = parts.filter(p => spec(p).battery);
  const length = 5 + 2 * batteries.length;
  if (!chargeBuffer || chargeBuffer.length !== length || chargeBuffer.buffer !== engine.memory.buffer) {
    const ptr = engine.charge_prepare(batteries.length);
    chargeBuffer = new Float64Array(engine.memory.buffer, ptr, length);
  }
  const buf = chargeBuffer;
  for (const [i, p] of batteries.entries()) {
    buf[5 + 2 * i] = spec(p).battery ?? 0;
    buf[6 + 2 * i] = charge.get(p.id) ?? 0;
  }
  engine.charge_distribute(generation, demand, dt);
  for (const [i, p] of batteries.entries()) charge.set(p.id, buf[6 + 2 * i]);
  return {
    stored: buf[0],
    capacity: buf[1],
    generation,
    demand,
    consumption: buf[2],
    ratio: buf[3],
    net: buf[4]
  };
}
