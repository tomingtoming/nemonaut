// A craft of which nothing is left (grain-blast.ts): it has no parts any more, stands still over the world where it was, so
// that the view stays there, and breaks, burns and meets nothing. What it was is kept beside it: a record of the flight
// needs a craft with parts, also in older builds of the game, and is written with those and a mark. Such a craft is part of
// the flight that is looked at only; the world that is saved has it no longer (world-save.ts).
import * as T from 'three';
import {bodyOrbitState, bodyState} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {fuelNetworks} from './resources.js';
import {fixedToInertial, inertialToFixed} from './surface-frame.js';
import {homeParts} from './tether.js';

/** All that a record tells of a craft part by part. */
export type Whole = Pick<
  Flight,
  | 'parts'
  | 'fuel'
  | 'charge'
  | 'observations'
  | 'thermal'
  | 'active'
  | 'deflections'
  | 'gimbals'
  | 'wheelMotion'
  | 'chutes'
>;
interface Was extends Whole {
  /** Its velocity then, with the axes of the world it was at turning on with that from this time. */
  vel: T.Vector3;
  time: number;
}
const were = new WeakMap<object, Was>();
export const isGone = (f: object): boolean => were.has(f);
/** Its parts, or those it had. */
export const partsOf = <P extends {id: string}>(v: {
  readonly parts: readonly P[];
}): readonly {readonly id: string}[] => were.get(v)?.parts ?? v.parts;
/** The velocity for the record: where the ground has taken the place by now, on the same way round. */
export function lastWay(f: Flight): T.Vector3 {
  const was = were.get(f);
  if (!was) return f.vel;
  const body = f.orbit.body,
    about = was.vel.clone().add(bodyState(body, was.time).position);
  return fixedToInertial(inertialToFixed(about, was.time, body), f.universalTime, body)
    .sub(bodyState(body, f.universalTime).position)
    .add(bodyState(body, f.universalTime).velocity);
}
/** The craft as it is, or as it was before it was gone. */
export const wholeOf = (f: Flight): Whole => were.get(f) ?? f;
/** Takes all of it away where it is. `placed`: it stands already where its middle was, as a record has it. */
export function vanish(f: Flight, placed = false): void {
  if (were.has(f)) return;
  const {fuel, charge, observations, thermal, active, deflections, gimbals, wheelMotion, chutes} = f,
    middle = centerOfMass(f),
    last = bodyOrbitState(middle, f.vel, f.universalTime);
  were.set(f, {
    ...{parts: homeParts(f), fuel, charge, observations, thermal, active},
    ...{deflections, gimbals, wheelMotion, chutes, time: f.universalTime},
    vel: f.vel.clone().sub(bodyState(last.body, f.universalTime).velocity)
  });
  f.parts = [];
  f.fuel = new Map();
  f.charge = new Map();
  f.observations = new Map();
  f.thermal = new Map();
  f.active = new Set();
  f.deflections = new Map();
  f.gimbals = new Map();
  f.wheelMotion = new Map();
  f.chutes = new Map();
  f.crashed = true;
  // (Not a wreck that tumbles on: core.ts keeps it over the ground.)
  f.failureDynamics = f.landed = f.sas = f.rcsEnabled = false;
  f.throttle = f.lastThrust = 0;
  f.engineThrust = new Map();
  f.rcsJets = [];
  f.heat = null;
  f.maneuver = f.transferGuide = f.navigationTarget = f.dockingPorts = null;
  f.targetPartId = null;
  f.networks = fuelNetworks(f.parts);
  f.buildColliders();
  f.stats = {...f.vesselStats(), twr: 0, dv: 0, com: new T.Vector3()};
  if (!placed) f.pos.copy(middle);
  // What the map draws is the way it was on, not that of a place over the ground.
  Object.defineProperty(f, 'orbit', {get: () => last, set: () => {}, configurable: true, enumerable: true});
  if (f.telemetry.engineForce) f.telemetry.engineForce = new T.Vector3();
}
