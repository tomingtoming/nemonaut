// What the way home takes and whether the craft still has it: for the plan that was not found, which says
// what is missing, and for the goal line, which does not recommend what cannot be done. Pure.
import {MOON, satelliteById, type Satellite, homeMoonById} from './bodies.js';
import {named} from './body-names.js';
import {spec} from './catalog.js';
import type {Flight} from './core.js';
import {PRIMARY, type OrbitState} from './celestial.js';
import {burnStages} from './burn-estimate.js';
import {fuelNetworks} from './resources.js';
import {orbitInclination} from './ascent-plane.js';
import {homewardIn} from './homeward-window.js';
import {lunarEscape} from './lunar-return.js';
import {followHome} from './home-pass.js';
import {followLeaving} from './moon-leaving.js';
import {altitudeText, untilText} from './map-rows.js';

/** A path whose lowest point is under this (m) ends at home after some passes through the air. */
const HOME_PERIAPSIS = 60000;
/** Shares of the least Δv: below the first the craft surely cannot do it, whatever the moment. */
const SURE = 0.95;
/** The Δv (m/s) of every stage the craft still carries. */
export const deltaVLeft = (f: Parameters<typeof burnStages>[0]): number =>
  burnStages(f).reduce((sum, s) => sum + s.dv, 0);
/** The least Δv (m/s) that brings the craft home from this path; null where there is no simple answer. */
export function homeNeed(o: OrbitState): number | null {
  const {mu, radius} = o.body,
    moon = homeMoonById(o.bodyId);
  if (moon) {
    if (o.energy >= 0) {
      const exit = lunarEscape(
        o.r.clone().add(o.center),
        o.relativeVelocity.clone().add(o.bodyVelocity),
        o.universalTime
      );
      // On the pass itself, or once it is over: whichever takes less.
      const ways = [
        exit && homeNeed(exit.orbit),
        ...[o, exit?.orbit].map(way => way && followHome(way, {aim: HOME_PERIAPSIS, lead: 0})?.deltaV)
      ].filter(dv => typeof dv === 'number');
      return ways.length ? Math.min(...ways) : null;
    }
    // At the lowest point, where a burn does most; from the ground the climb comes before it.
    const low = Math.max(o.periapsis, 0) + radius,
      escape = Math.sqrt(moon.guide.homeSpeed ** 2 + (2 * mu) / low);
    return o.periapsis < 0 ? null : escape - Math.sqrt(2 * (o.energy + mu / low));
  }
  // About the Sun home is a planet to fly to, not a matter of coming down.
  if (o.bodyId !== PRIMARY.id) return null;
  if (o.periapsis <= PRIMARY.atmosphereTop) return 0;
  // At the highest point, where the least brings the lowest one down.
  if (o.energy >= 0) return null;
  const high = radius + o.apoapsis,
    low = radius + HOME_PERIAPSIS,
    speed = (r: number) => Math.sqrt((2 * mu * r) / (high * (high + r)));
  return speed(radius + o.periapsis) - speed(low);
}
/** The least Δv (m/s) from a moon's ground to an orbit about it and home: together the speed that leaves from there. */
export const groundNeed = (moon: Satellite = MOON): number =>
  Math.sqrt(moon.guide.homeSpeed ** 2 + (2 * moon.mu) / moon.radius);
export interface Shortfall {
  need: number;
  have: number;
}
/** What is missing when the craft surely cannot get home any more; null while it can, or may. */
export function strandedBy(
  f: Parameters<typeof burnStages>[0] & {landed?: boolean},
  o: OrbitState
): Shortfall | null {
  const moon = f.landed ? homeMoonById(o.bodyId) : null,
    need = moon ? groundNeed(moon) : homeNeed(o);
  if (!need || need < 1) return null;
  const have = deltaVLeft(f);
  return have < need * SURE ? {need, have} : null;
}
/**
 * Whether another craft can bring this one propellant. It takes a free docking port from which propellant reaches a tank
 * that feeds a rocket engine: 'open'. 'shut': it would, were the 燃料通過 of the separators (or of the port) between them
 * switched on, which can be done in flight. null: nobody can refuel it. (Nor fetch its crew: they stay in their craft.)
 */
export function refuelWay(f: {readonly parts: Flight['parts']}): 'open' | 'shut' | null {
  const reaches = (parts: Flight['parts']): boolean => {
    const {network} = fuelNetworks(parts);
    return parts.some(p => {
      const supply = spec(p).docking && !p.dockPartner ? network.get(p.id) : null;
      return (
        !!supply?.tanks.some(t => !spec(t).solidMotor) &&
        supply.engines.some(e => spec(e).oxidizerSource === 'onboard')
      );
    });
  };
  if (reaches(f.parts)) return 'open';
  return reaches(f.parts.map(p => (spec(p).decoupler || spec(p).docking ? {...p, fuelCrossfeed: true} : p)))
    ? 'shut'
    : null;
}
/**
 * What can be done with a craft that has not the fuel to come home, a line each: only what this one can really do.
 * `practice`: it goes with the practice, and nobody is there to bring fuel but what the practice itself put up.
 */
export function strandedWays(
  f: {
    readonly parts: Flight['parts'];
    readonly landed: boolean;
    readonly detached: readonly {readonly parts: Flight['parts']}[];
  },
  practice = false
): string[] {
  const way = refuelWay(f),
    alone = practice && !f.detached.some(v => v.parts.some(p => spec(p).docking && !p.dockPartner)),
    stays = practice
      ? '練習なので、この機体は残りません。宇宙センターか組立棟へもどると、練習は終わります。'
      : f.landed
        ? 'このまま、ここに残せます。あとから追跡施設で見られます。'
        : 'このまま宇宙に残せます。飛びつづけて、あとから追跡施設で見られます。';
  if (!way)
    return [
      stays,
      '帰ってきたいなら、つぎの機体にタンクをもう1本。ドッキングポートも付けておくと、燃料が足りなくなっても、別の機体で給油に行けます。'
    ];
  return [
    stays,
    ...(alone
      ? []
      : ['燃料を積んだ別の機体とドッキングできれば、給油して帰れます。相手にもドッキングポートが要ります。']),
    ...(way === 'shut' && !alone
      ? [
          '給油するときは、ドッキングポートと、そこからタンクまでにある分離装置の「燃料通過」を入れてください。'
        ]
      : []),
    '帰ってきたいなら、つぎの機体にタンクをもう1本。'
  ];
}
/** A pass by the Moon: what staying there takes, and where the path goes without a burn. */
export interface Flyby {
  /** The Δv the craft has pays for a circle at the lowest point and for the way home from it. */
  affords: boolean;
  /** The height (m) over the planet at which the path passes it after the Moon; null: it does not come back. */
  home: number | null;
}
export function flyby(f: Parameters<typeof burnStages>[0], o: OrbitState): Flyby | null {
  const moon = homeMoonById(o.bodyId);
  if (!moon || o.energy <= 0) return null;
  const {mu, radius} = moon,
    low = Math.max(o.periapsis, 0) + radius,
    round = Math.sqrt(mu / low),
    capture = Math.sqrt(2 * (o.energy + mu / low)) - round,
    back = Math.sqrt(moon.guide.homeSpeed ** 2 + (2 * mu) / low) - round,
    way = followLeaving(o);
  return {
    affords: deltaVLeft(f) >= (capture + back) * SURE,
    home: way && way.time !== null && way.orbit.energy < 0 ? way.periapsis : null
  };
}
/**
 * What is lacking (m/s) to go into an orbit about this moon and home again, once `spent` is burnt to get there; null: it
 * has that, or was not made to come home. Reckoned with the speed that the way home leaves with, which it comes with as well.
 */
export function returnShort(
  f: Parameters<typeof burnStages>[0] & Pick<Flight, 'parts'>,
  moon: Satellite,
  spent: number
): number | null {
  if (!homeMoonById(moon.id) || !f.parts.some(p => spec(p).parachute)) return null;
  const low = moon.radius + moon.guide.mend.aim,
    turn = Math.sqrt(moon.guide.homeSpeed ** 2 + (2 * moon.mu) / low) - Math.sqrt(moon.mu / low),
    lack = 2 * turn - (deltaVLeft(f) - spent);
  return lack > 0 ? lack : null;
}
/** Metres a second for a sentence. */
const dv = (n: number) => String(Math.round(n));
/** What a burn of `need` m/s lacks, in one sentence; '' when the craft has it. */
export function shortText(need: number, have: number, about = '約'): string {
  return have >= need
    ? ''
    : '必要なΔvは' +
        about +
        ' ' +
        dv(need) +
        ' m/s、残りは ' +
        dv(have) +
        ' m/s：あと約 ' +
        dv(Math.max(1, need - have)) +
        ' m/s 足りません';
}
/** The lit stage lacks it, the craft does not. */
export const nextStageText = (need: number, lit: number): string =>
  '必要なΔvは約 ' + dv(need) + ' m/s、いまの段は ' + dv(lit) + ' m/s まで。次の段に点火してから作れます';
/** What to do about too little Δv, for a craft that can be helped so. */
const REFUEL = '。燃料のある機体とドッキングして給油すれば帰れます';
/** Why no plan home was found from this orbit about the Moon, and what helps. `need`: of the plan that was found but not affordable. */
export function returnMissing(
  f: Parameters<typeof burnStages>[0] & Pick<Flight, 'parts'>,
  o: OrbitState,
  need: number | null,
  lit: number
): string {
  const have = deltaVLeft(f),
    // (The least there is, as the flight tells it: one figure for one thing.)
    sure = homeNeed(o),
    least = sure !== null && have < sure ? sure : (need ?? sure);
  if (least !== null && have < least)
    return shortText(least, have, need ? '約' : '少なくとも') + (refuelWay(f) ? REFUEL : '');
  if (need !== null && lit < need) return nextStageText(need, lit);
  const wait = homewardIn(o.normal, o.universalTime, satelliteById(o.bodyId) ?? MOON),
    tilt = (orbitInclination(o.r, o.relativeVelocity) ?? 0).toFixed(1);
  if (wait > 0 && Number.isFinite(wait))
    return (
      named('今のモナカの位置では、傾斜角 ', o.body) +
      tilt +
      '° のこの軌道から母星へ帰る噴射がありません。あと約 ' +
      untilText(Math.ceil(wait / 600) * 600) +
      ' で作れます（燃料は足りています：少なくとも約 ' +
      dv(least ?? 0) +
      '・残り ' +
      dv(have) +
      ' m/s）'
    );
  return o.eccentricity > 0.1
    ? '軌道が細長い（近点 ' +
        altitudeText(o.periapsis) +
        '・遠点 ' +
        altitudeText(o.apoapsis) +
        '）ため、帰る噴射が見つかりません。先に円軌道化すると見つかります'
    : '';
}
