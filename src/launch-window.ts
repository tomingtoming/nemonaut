// The launch into the orbital plane of the target (MechJeb's "Launch into plane of target"): when the ground
// carries the pad through that plane, and the plane the ascent then steers into. Not a rendezvous: where the
// target is in its orbit at that moment is not looked at. Pure.
import type * as T from 'three';
import {bodyOrbitState} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {targetMoonOrbit} from './moon-target.js';
import {isParked} from './ground-rest.js';
import {launchPlaneGuide} from './launch-plane.js';
import {playerName} from './player-name.js';
export interface PlaneLaunch {
  /** The target's name, its inclination (degrees) and the normal of its orbit. */
  target: string;
  inclination: number;
  normal: T.Vector3;
  /** Universal time of the launch, and seconds until then. */
  epoch: number;
  wait: number;
}
/** Closer to the plane than this (degrees) the ascent steers the rest out: there is nothing to wait for. */
const CLOSE = 0.1,
  /**
   * Seconds before the crossing at which it launches. The pad carries the craft across the plane, and the ascent
   * takes about two minutes to cancel that: launched on the crossing it ends beside the plane by what it drifted
   * meanwhile, 5 km towards a 30° orbit (tests/ascent-settings.test.mjs, and flown with five craft).
   */
  EARLY = 60,
  /** Seconds past that moment that still count as on time. */
  LATE = 20;
/** The next launch into the target's plane; a reason when there is none; '' without a target or off the pad. */
export function planeLaunch(f: Flight): PlaneLaunch | string {
  const {navigationTarget: target} = f;
  if (!onPad(f)) return '';
  const own = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime),
    moon = target ? null : targetMoonOrbit(f, own),
    orbit = target ? bodyOrbitState(centerOfMass(target), target.vel, f.universalTime) : moon;
  if (!orbit) return '';
  const guide = launchPlaneGuide(own, orbit);
  if (!guide) return '目標が母星の安定した周回軌道にいないため、軌道面へ発射できません';
  const inclination =
    (Math.acos(Math.min(1, Math.max(-1, orbit.normal.clone().normalize().x))) * 180) / Math.PI;
  if (guide.status === 'unreachable')
    return (
      '目標の軌道面（傾斜角 ' +
      inclination.toFixed(1) +
      '°）は発射地点の緯度を通りません。上がってから軌道面を合わせてください'
    );
  const wait = guide.error < CLOSE && inclination < 1 ? 0 : Math.max(0, guide.wait - EARLY);
  return {
    target: moon ? moon.moon.name : playerName(target?.vesselName) || '目標',
    inclination,
    normal: orbit.normal.clone().normalize(),
    epoch: f.universalTime + wait,
    wait
  };
}
/** Before its launch: standing on its pad, nothing lit. */
export const onPad = (f: Flight): boolean =>
  !f.crashed && f.rocketAxes && !f.active.size && (f.landed || !!f.telemetry.groundContact || !f.started);
/** What a countdown to `epoch` does now: go on, launch, or give up because the pad has moved past the plane. */
export function countdown(f: Flight, epoch: number): 'wait' | 'launch' | 'missed' {
  const left = epoch - f.universalTime;
  return left > 0 ? 'wait' : left > -LATE ? 'launch' : 'missed';
}
/** Fast time carries a craft that stands still on its pad; one that rocks there has to be stepped. */
export const restsOnPad = (f: Flight): boolean => onPad(f) && !!isParked(f);
