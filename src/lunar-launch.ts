// The automatic ascent from a moon before it flies: which orbit is meant, whether this craft gets there from
// where it is, what it costs and what is left for the way home. The window shows it, the start flies it.
import * as T from 'three';
import {ascentPlane, joinedPlane} from './ascent-plane.js';
import {ignitionReadiness, inFlight} from './ascent-readiness.js';
import {formatAltitude} from './ascent-status.js';
import {burnStages} from './burn-estimate.js';
import {MOON, PRIMARY, SUN, planetOfMoon, satelliteById, type Satellite} from './bodies.js';
import {nextWindow} from './planet-transfer.js';
import {named} from './body-names.js';
import {bodyState, bodyUp, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {canControl} from './fleet.js';
import {
  flownPlane,
  homewardAngle,
  homewardIn,
  homewardPlane,
  launchHeading,
  leastInclination,
  type LaunchPlane
} from './homeward-window.js';
import {Thrust} from './lander-guidance.js';
import {apsides, planClimb} from './lunar-launch-law.js';
import {LAUNCH_TOLERANCE, LunarLaunchPilot, climbAir, launchMotion} from './lunar-launch-pilot.js';
import {lunarLaunchSettings, type LunarLaunchSettings} from './lunar-launch-settings.js';
import {searchLunarReturn} from './lunar-return.js';
import {standHeight} from './rocket-landing.js';
import {reliefAt} from './terrain.js';
import {solidUnspent} from './resources.js';
/** Seconds from the start until the burn for home could come: the way up, half a round and the planning. */
const HOME_AFTER = 2400;
/** Degrees a craft may lean and still be lifted. */
const LEAN = 20;
/** A horizontal speed (m/s) from which a craft in flight has an orbital plane of its own. */
const UNDER_WAY = 50;
/** The moon this craft is at, where this ascent works; null anywhere else. */
export const onMoon = (f: Pick<Flight, 'pos' | 'universalTime'>): Satellite | null =>
  satelliteById(referenceBody(f.pos, f.universalTime).id);
/** Standing on it (or not yet stepped there). */
export const fromGround = (f: Flight): boolean => !inFlight(f);
export interface MeantOrbit extends LaunchPlane {
  altitude: number;
  /** The inclination was left to the game. */
  automatic: boolean;
  /** Degrees clockwise from north; NaN in flight. */
  heading: number;
  /** The normal of its plane. */
  normal: T.Vector3;
}
/** The orbit the settings mean from here; throws when none of that inclination passes over the site. */
export function meantOrbit(f: Flight, settings: LunarLaunchSettings): MeantOrbit {
  const moon = onMoon(f) ?? MOON,
    com = centerOfMass(f),
    up = bodyUp(com, f.universalTime, moon),
    velocity = f.vel.clone().sub(bodyState(moon, f.universalTime).velocity),
    ground = fromGround(f),
    flat = velocity.clone().addScaledVector(up, -velocity.dot(up)).length(),
    automatic = settings.inclination === null,
    own: LaunchPlane =
      settings.inclination !== null
        ? {inclination: settings.inclination, south: settings.south}
        : !ground && flat > UNDER_WAY
          ? flownPlane(up, velocity)
          : homewardPlane(up, f.universalTime + HOME_AFTER, moon),
    least = leastInclination(up);
  if (ground || flat <= UNDER_WAY) {
    // The field shows a tenth of a degree: the site's own latitude, typed as read, is meant.
    if (Math.abs(own.inclination - least) < 0.06) own.inclination = least + 1e-6;
    if (Math.abs(180 - own.inclination - least) < 0.06) own.inclination = 180 - least - 1e-6;
    if (own.inclination < least || own.inclination > 180 - least)
      throw Error(
        '傾斜角は、離陸地点の緯度 ' +
          least.toFixed(1) +
          '° 以上・' +
          (180 - least).toFixed(1) +
          '° 以下にしてください（それより赤道に近い軌道はこの上を通りません）'
      );
    return {
      ...own,
      altitude: settings.altitude,
      automatic,
      heading: launchHeading(up, own),
      normal: ascentPlane(up, own.inclination, own.south)
    };
  }
  return {
    ...own,
    altitude: settings.altitude,
    automatic,
    heading: NaN,
    normal: joinedPlane(up, velocity, own.inclination)
  };
}
/** What the way home from an orbit takes. */
export interface WayHome {
  /** Δv (m/s) of the burn for home, NaN where the search finds none now. */
  deltaV: number;
  /** Seconds until the Moon stands right for it; 0: once the orbit is reached. */
  wait: number;
}
/** The burn for home from a circle in that plane, by the search the map makes its plan with. */
export function wayHome(normal: T.Vector3, altitude: number, time: number, body: Satellite = MOON): WayHome {
  const ready = time + HOME_AFTER;
  if (body.parent === SUN.id) {
    const window = nextWindow(body, PRIMARY, ready, body.radius + altitude, normal);
    return window ? {deltaV: window.burn, wait: window.departure - time} : {deltaV: NaN, wait: Infinity};
  }
  const shut =
      homewardAngle(normal, ready, body) > body.guide.homeward.open ? homewardIn(normal, ready, body) : 0,
    wait = shut > 0 ? HOME_AFTER + shut : 0,
    // A little into the opening the burn is no longer the dearest one of it.
    then = ready + (shut > 0 ? shut + 1800 : 0);
  if (!Number.isFinite(then)) return {deltaV: NaN, wait};
  const moon = bodyState(body, then),
    side = new T.Vector3(0, 1, 0)
      .addScaledVector(normal, -normal.y)
      .add(new T.Vector3(0, 0, 1e-6))
      .normalize(),
    r = body.radius + altitude,
    along = normal.clone().cross(side).normalize();
  try {
    return {
      deltaV: searchLunarReturn(
        moon.position.add(side.multiplyScalar(r)),
        moon.velocity.add(along.multiplyScalar(Math.sqrt(body.mu / r))),
        then,
        {phases: 24, ...(planetOfMoon(body.id) && {targetPeriapsis: planetOfMoon(body.id)?.guide.mend.aim})}
      ).deltaV,
      wait
    };
  } catch {
    return {deltaV: NaN, wait};
  }
}
/** What it takes from the ground of the Moon back into the air of home: the ascent and the burn for home (m/s). */
export interface HomeBudget {
  ascent: number;
  burn: number;
  /** Δv left once the craft stands there. */
  left: number;
}
/**
 * The whole way home from a landing that is still to come: `spent` m/s from now, at the direction `site` (from
 * the Moon's centre), at `time`. By the usual orbit there, or the one asked for. Null when it cannot be worked out.
 */
export function homeBudget(
  f: Flight,
  spent: number,
  site: T.Vector3,
  time: number,
  moon: Satellite = MOON
): HomeBudget | null {
  // (From a moon of another planet the way home is a voyage of its own.)
  if (planetOfMoon(moon.id)) return null;
  const stages = burnStages(f),
    left = stages.reduce((sum, s) => sum + s.dv, 0) - spent,
    up = site.clone().normalize(),
    asked = lunarLaunchSettings(f, moon),
    plane = homewardPlane(up, time + HOME_AFTER, moon),
    ground = moon.radius + reliefAt(up, moon) + standHeight(f),
    after = () => {
      const thrust = new Thrust(stages, 1, true);
      thrust.burn(spent);
      return thrust;
    },
    climb = planClimb(
      {r: ground, up: 0, along: 0, across: 0},
      after,
      moon.radius + asked.altitude,
      moon,
      ground,
      undefined,
      climbAir(f, moon, null, 0)
    ),
    home = wayHome(ascentPlane(up, plane.inclination, plane.south), asked.altitude, time, moon);
  return climb && Number.isFinite(home.deltaV)
    ? {ascent: climb.climb + climb.circle, burn: home.deltaV, left}
    : null;
}
/** Whether that is not enough: a few percent are kept for the corrections. */
export const homeShort = (b: HomeBudget): boolean => b.left < (b.ascent + b.burn) * 1.02;
export interface PlannedLaunch {
  pilot: LunarLaunchPilot;
  orbit: MeantOrbit;
  /** Joined in flight rather than started from the ground. */
  joined: boolean;
  /** Δv (m/s): what the way to the orbit takes, and what the craft has. */
  need: number;
  available: number;
}
const round = (dv: number): string => Math.round(dv).toLocaleString('en-US') + ' m/s';
/** Works the ascent out without touching the craft; throws the reason when it cannot be done. */
export function planLunarLaunch(f: Flight, settings: LunarLaunchSettings): PlannedLaunch {
  if (f.crashed || !canControl(f)) throw Error('操縦できるロケットが必要です');
  if (solidUnspent(f)) throw Error('固体モーターを積んだ機体は誘導上昇に対応していません');
  const moon = onMoon(f) ?? MOON,
    joined = !fromGround(f),
    com = centerOfMass(f),
    at = bodyState(moon, f.universalTime),
    up = com.clone().sub(at.position).normalize(),
    velocity = f.vel.clone().sub(at.velocity),
    flat = velocity.clone().addScaledVector(up, -velocity.dot(up)).length(),
    radius = com.distanceTo(at.position),
    {top, low} = apsides({r: radius, up: velocity.dot(up), along: flat, across: 0}, moon.mu),
    [highest, lowest] = [top - moon.radius, low - moon.radius];
  if (joined) {
    if (!(top < moon.sphereOfInfluence))
      throw Error(
        named('モナカの重力圏を出る道すじです。自動投入はモナカを回る軌道より下からだけ開始できます', moon)
      );
    // An orbit lower than any this ascent makes is one of its own, left before the circle.
    if (
      (lowest >= moon.guide.ascent.least - 1000 &&
        ![highest, lowest].some(h => Math.abs(h - settings.altitude) < 5000)) ||
      [highest, lowest].every(h => Math.abs(h - settings.altitude) <= LAUNCH_TOLERANCE)
    )
      throw Error(
        named('すでにモナカを回る軌道にいます（遠点 ', moon) +
          formatAltitude(highest) +
          ' / 近点 ' +
          formatAltitude(lowest) +
          '）。母星へ帰るには、軌道マップの「母星へ帰るマニューバを作る」'
      );
  }
  if (!joined || f.telemetry.groundContact) {
    const lean = (new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(up) * 180) / Math.PI;
    if (lean > LEAN)
      throw Error('機体が ' + Math.round(lean) + '° 傾いています。' + LEAN + '° 以内に起こしてください');
  }
  const orbit = meantOrbit(f, settings),
    refusal = ignitionReadiness(f, joined, () => ({density: 0, pressure: 0, refusal: () => null}), true);
  if (refusal) throw Error(refusal);
  const pilot = new LunarLaunchPilot({altitude: settings.altitude, inclination: orbit.inclination}, moon);
  pilot.plane = orbit.normal;
  const problem = pilot.begin(f, joined);
  if (problem) throw Error(problem);
  const need = pilot.forecast
      ? pilot.forecast.climb + pilot.forecast.circle
      : pilot.circleNeed(launchMotion(f, moon, orbit.normal, orbit.inclination)),
    available = burnStages(f).reduce((sum, s) => sum + s.dv, 0);
  // Flown, the ascent stays within a few m/s of the plan.
  if (available < need * 1.01 + 3)
    throw Error('Δvが足りません（軌道まで約 ' + round(need) + '・残り ' + round(available) + '）');
  return {pilot, orbit, joined, need, available};
}
