// Admission check for the automatic ascent: a controllable rocket on the home planet, either standing
// upright on the ground with an ignition stage that lifts its weight along the vessel's up axis, or
// already climbing or coasting below orbit with thrust left (the guidance picks its phase from the
// state it finds). A refusal in flight says where the vessel is in orbital terms and what to do.
import * as T from 'three';
import {spec} from './catalog.js';
import {saveFlight, loadFlight} from './flight-save.js';
import {bodyAltitude, bodyUp, bodyGravity, referenceBody} from './celestial.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {PLANET, atmosphere, orbitState} from './planet.js';
import {centerOfMass} from './center-of-mass.js';
import {engineBurn, solidUnspent, stagePerformance} from './resources.js';
import {partRotation} from './aero.js';
import type {Flight} from './core.js';
import {LIGHT_FROM, NOT_LOW, pushesWithLight} from './light-drive.js';

/** Said before the start as well, by the window and by the goal on the pad. */
export const BOOSTERS =
  '固体ブースターは推力を絞れないため、自動では上がれません。手で上がり、切り離したら「投入開始」で続けられます';

// Run on explicit start, not each display frame. The isolated snapshot exercises
// actual staging, including separators, without changing the player's vessel.
export function ascentReadiness(f: Flight | null | undefined): string | null {
  if (
    !f ||
    f.crashed ||
    !f.parts.some(p => spec(p).control) ||
    referenceBody(f.pos, f.universalTime).id !== 'planet'
  )
    return '母星の制御可能なロケットが必要';
  // The guided ascent shapes its trajectory with the throttle; a solid motor leaves it nothing to shape.
  if (solidUnspent(f)) return BOOSTERS;
  const flying = inFlight(f);
  if (flying) {
    const o = orbitState(centerOfMass(f), f.vel),
      km = (m: number) => (m / 1000).toFixed(1) + ' km';
    if (!(o.energy < 0)) return '脱出軌道にいます。自動投入は周回軌道より下からだけ開始できます';
    if (o.periapsis >= PLANET.atmosphereTop)
      return (
        'すでに周回軌道にいます（遠点 ' +
        km(o.apoapsis) +
        ' / 近点 ' +
        km(o.periapsis) +
        '）。軌道を変えるにはマップでマニューバを作成してください'
      );
  } else if (
    new T.Vector3(0, 1, 0).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime)) <
    Math.cos((10 * Math.PI) / 180)
  )
    return '機体を直立させてください';
  return ignitionReadiness(f, flying, copy => {
    const {density, pressure} = atmosphere(bodyAltitude(copy.pos, copy.universalTime));
    return {density, pressure, refusal: thrust => suborbitalReason(copy, thrust)};
  });
}
/** What the surroundings make of the stage that would fly: the air, and why a craft in flight cannot go on. */
interface Surroundings {
  density: number;
  pressure: number;
  /** `thrust`: N at full throttle. */
  refusal: (thrust: number) => string | null;
}
/**
 * Whether the stage that is lit, or will be, lifts and steers the craft: on any body. `leaveDry`: a lit stage
 * without fuel is left where it stands for the next one, as a landing stage is.
 */
export function ignitionReadiness(
  f: Flight,
  flying: boolean,
  around: (copy: Flight) => Surroundings,
  leaveDry = false
): string | null {
  const data = saveFlight(f);
  data.detached = [];
  data.targetPartId = null;
  data.dockingPorts = null;
  const copy = loadFlight(data);
  try {
    const last = Math.max(-1, ...copy.parts.filter(p => spec(p).thrust).map(p => p.stage));
    const burns = () =>
      !leaveDry ||
      [...copy.active].some(id =>
        copy.networks.network.get(id)?.tanks.some(t => (copy.fuel.get(t.id) ?? 0) > 0.001)
      );
    while ((!copy.active.size || !burns()) && copy.stage < last) copy.stageNext();
    if (!copy.parts.some(p => spec(p).control)) return '点火までの段分離で制御装置を失います';
    const engines = copy.parts.filter(p => copy.active.has(p.id) && spec(p).thrust);
    if (
      !engines.length ||
      engines.some(p => spec(p).thrustMedium === 'air' || spec(p).thrustMedium === 'water')
    )
      return 'ロケットエンジンの点火段が必要';
    if (engines.some(pushesWithLight) && bodyAltitude(copy.pos, copy.universalTime) < LIGHT_FROM)
      return NOT_LOW;
    const air = around(copy);
    const thrust = engineBurn(copy.networks, copy.fuel, copy.active, 1, air.density, 0.01, air.pressure);
    const force = new T.Vector3();
    const up = bodyUp(copy.pos, copy.universalTime);
    for (const p of engines) {
      const direction = new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p));
      force.addScaledVector(direction, thrust.get(p.id) || 0);
    }
    if (flying) {
      const reason = air.refusal(force.length());
      if (reason) return reason;
      // In the air the guidance stages a dry stage away itself; it needs thrust in this stage or a later one.
      if (force.lengthSq() <= 0 && !copy.parts.some(p => spec(p).thrust && p.stage > copy.stage))
        return '燃料の残る段がありません。自動投入を続けられません';
      if (force.lengthSq() <= 0) return null;
    } else {
      const vertical = force.clone().applyQuaternion(copy.q).dot(up);
      if (vertical <= 0) return '点火段へ燃料が届かないか、上向きの推力がありません';
      if (vertical <= copy.stats.mass * bodyGravity(copy.pos, copy.universalTime).length())
        return '地上での推力が重量を下回っています';
    }
    // The gravity turn aims assembly +Y; compare the combined force, so symmetric cant is allowed.
    if (force.angleTo(new T.Vector3(0, 1, 0)) > 0.01)
      return '主エンジンの推力軸を機体の上方向へ揃えてください';
    const reaction =
      copy.reactionEnabled &&
      copy.parts.some(p => spec(p).reactionTorque && p.reactionEnabled !== false) &&
      [...copy.charge.values()].some(v => v > 0);
    const gimbal = engines.some(
      p => spec(p).gimbal && p.gimbalEnabled !== false && (thrust.get(p.id) || 0) > 0
    );
    if (!reaction && !gimbal) return '作動できる姿勢制御装置が必要';
    return null;
  } finally {
    copy.dispose();
  }
}
/**
 * Why a vessel below orbit cannot reach one any more, in the terms of its trajectory; null when it can
 * try. Both bounds are lower ones (no drag, no gravity loss): what they refuse is out of reach.
 */
export function suborbitalReason(f: Flight, thrust: number): string | null {
  const com = centerOfMass(f),
    o = orbitState(com, f.vel),
    across = Math.sqrt(Math.max(0, f.vel.lengthSq() - o.vertical * o.vertical)),
    // The cheapest way into any orbit: at the apoapsis, just enough to lift the periapsis out of the air.
    space = PLANET.radius + PLANET.atmosphereTop,
    apsis = Math.max(space, PLANET.radius + o.apoapsis),
    needed = Math.sqrt((2 * PLANET.mu * space) / (apsis * (apsis + space))) - (across * o.radius) / apsis,
    left = stagePerformance(f.parts, f.fuel, f.thermal, {rocketOnly: true}).reduce((s, p) => s + p.dv, 0);
  if (left < needed)
    return (
      '軌道に乗るΔvが足りません（残り ' +
      Math.round(left) +
      ' m/s · 遠点で周回に入るまで少なくとも ' +
      Math.round(needed) +
      ' m/s）'
    );
  // Falling: thrust straight up must stop the descent before the ground, after the time to turn.
  if (thrust > 0 && o.vertical < 0) {
    const net = thrust / f.stats.mass - (PLANET.mu / (o.radius * o.radius) - (across * across) / o.radius),
      height = net > 0 ? (o.vertical * o.vertical) / (2 * net) - o.vertical * TURN_TIME : Infinity;
    if (height > o.altitude)
      return (
        '降下中（' +
        Math.round(o.vertical) +
        ' m/s・高度 ' +
        (o.altitude / 1000).toFixed(1) +
        ' km）で、地表までに上昇へ転じられません。機首を上げて全開で降下を止めてください'
      );
  }
  return null;
}
/** Seconds a falling vessel is given to point its thrust up before it brakes. */
const TURN_TIME = 5;
/** Off the ground or moving over it: the ascent is joined in flight rather than started from rest. */
export function inFlight(f: Pick<Flight, 'pos' | 'vel' | 'universalTime'>): boolean {
  return (
    bodyAltitude(f.pos, f.universalTime) > 100 ||
    surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length() > 2
  );
}
