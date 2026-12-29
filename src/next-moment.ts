// The next moment of a flight that is worth being there for, as the goal of one press on the flight screen: the
// burn that is planned, the edge of the Moon's sphere of influence, the point nearest to the Moon, the last quiet
// minute before the air, the touchdown under the parachute. Of several the one that comes first. The warp itself
// and its end are auto-warp.ts and auto-warp-ui.ts. Pure: no DOM, no flight state.
import {hasAir, satelliteById} from './bodies.js';
import {groundHeight} from './terrain.js';
import {named, namedPlace} from './body-names.js';
import type {OrbitState} from './celestial.js';
import {airEntry, airLead} from './air-entry.js';
import {apsisPlan} from './orbit-plan.js';
import {APPROACH_LEAD, POINT_LEAD, type WarpPoint} from './auto-warp.js';
import {followEncounter} from './moon-encounter.js';
import {edgeWords, followLeaving, leavingWarp} from './moon-leaving.js';
import {passesMoon} from './lunar-return.js';
import {altitudeText} from './map-rows.js';

export type MomentKind = 'burn' | 'fall' | 'sphere' | 'moon' | 'leave' | 'air' | 'ground';
export interface Moment {
  kind: MomentKind;
  /** The button's words, and the shorter ones for a narrow screen. */
  label: string;
  short: string;
  /** Where the warp goes; null for the planned burn, which has a warp of its own (warpToBurn). */
  point: WarpPoint | null;
  /** Why it cannot be gone to, '' when it can. */
  refusal: string;
}
export interface MomentInput {
  orbit: OrbitState;
  landed: boolean;
  /** Seconds until the planned burn is lit; null without one that has a time. */
  ignitionIn: number | null;
  /** The craft has been in orbit: a dive into the air is its way home, not a climb that is not over yet. */
  orbited: boolean;
  /** Seconds the craft takes for half a turn on its wheels. */
  turn: number;
  /** Hanging under a parachute: how far it is open (reefed: a little), and how fast the craft falls (m/s). */
  chute: {open: boolean; falling: number} | null;
  /** Nothing left to burn: past the top there is only the way down. */
  powerless?: boolean;
}
/** The button of the last quiet minutes, and of the other two: what the player asked for by these names. */
export const AIR_WARP = '大気の手前まで早送り',
  CLOSEST_WARP = 'モナカのいちばん近くまで早送り',
  GROUND_WARP = '着地の手前まで早送り',
  SPHERE_WARP = 'モナカの重力圏まで早送り',
  BURN_WARP = '噴射前まで早送り',
  FALL_WARP = '落ち始めるまで早送り';
/** Seconds before the touchdown at which the warp ends: about a hundred metres up, time to look down. */
export const GROUND_LEAD = 15;
/** Above a path that would come nearer to the Moon's ground than this (m) the warp is not started. */
const MOON_CLEAR = 1000;
/** From this height (m) on down a reefed parachute opens fully, and how much slower the craft then falls (recovery.ts: 8 % of its area before). */
const FULL_BELOW = 1500,
  SLOWER = Math.sqrt(0.08);
/** Seconds to the ground under a parachute, at the speed the craft falls with. */
export function descentTime(altitude: number, {open, falling}: {open: boolean; falling: number}): number {
  if (!(falling > 0.5)) return Infinity;
  const above = open ? 0 : Math.max(0, altitude - FULL_BELOW);
  return above / falling + (altitude - above) / (above > 0 ? falling * SLOWER : falling);
}
/** The orbit about the planet on which a craft that leaves the Moon arrives there, or its own. */
function homeward(o: OrbitState): {orbit: OrbitState; from: number} | null {
  if (!satelliteById(o.bodyId)) return {orbit: o, from: 0};
  const way = followLeaving(o);
  return way && {orbit: way.orbit, from: way.exit - o.universalTime};
}
/** All that lie ahead, in no order: seconds from now, and what they are. */
function ahead(i: MomentInput): (Moment & {time: number})[] {
  const {orbit: o} = i,
    now = o.universalTime,
    atMoon = !!satelliteById(o.bodyId),
    // Its lowest point lies in the air of a world away from home: the air comes first.
    dips = atMoon && hasAir(o.body) && o.periapsis < o.body.atmosphereTop,
    found: (Moment & {time: number})[] = [];
  if (i.ignitionIn !== null && i.ignitionIn > APPROACH_LEAD + 5)
    found.push({
      ...{kind: 'burn', label: BURN_WARP, short: '噴射前まで早送り', point: null, refusal: ''},
      time: i.ignitionIn
    });
  if (atMoon && !dips) {
    const low = passesMoon(o) && o.vertical < 0 ? apsisPlan(o).periapsis?.time : null;
    if (low) {
      const hits = o.periapsis < MOON_CLEAR;
      found.push({
        ...{kind: 'moon', label: named(CLOSEST_WARP, o.body), short: '最接近まで早送り', time: low},
        refusal: hits
          ? named(
              'このままだとモナカに当たります。先に軌道マップ（M）のマニューバで近点 Pe を1 km以上に上げてください',
              o.body
            )
          : '',
        point: hits
          ? null
          : {
              event: named('モナカのいちばん近くまで', o.body),
              universalTime: now + low,
              reached:
                named('モナカのいちばん近く（高さ ', o.body) +
                altitudeText(o.periapsis) +
                '）を通ります：1倍へ戻しました'
            }
      });
      // Nothing after it counts where the ground ends the way.
      if (hits) return found;
    }
  } else if (!atMoon) {
    const met = followEncounter(o),
      enter = met?.enter;
    if (enter != null)
      found.push({
        ...{
          kind: 'sphere',
          label: namedPlace(SPHERE_WARP, met?.body),
          short: '重力圏まで早送り',
          time: enter - now,
          refusal: ''
        },
        point: {
          event: namedPlace('モナカの重力圏まで', met?.body),
          universalTime: enter + 5,
          lead: 0,
          reached: namedPlace('モナカの重力圏に入りました：1倍へ戻しました', met?.body)
        }
      });
  }
  // Above the air, on the way up of a path that comes down again, with nothing left to do but wait.
  const top =
    i.powerless && o.vertical > 0 && o.altitude > o.body.atmosphereTop && o.periapsis < o.body.atmosphereTop
      ? apsisPlan(o).apoapsis?.time
      : null;
  if (top)
    found.push({
      ...{kind: 'fall', label: FALL_WARP, short: FALL_WARP, time: top, refusal: ''},
      point: {
        event: '落ち始めるまで',
        universalTime: now + top,
        lead: 0,
        reached: 'いちばん高い所を過ぎて、落ち始めました：1倍へ戻しました'
      }
    });
  const home = dips ? {orbit: o, from: 0} : homeward(o),
    down = home && airEntry(home.orbit),
    returning = atMoon || i.orbited || o.vertical < 0;
  if (home && down && returning) {
    const lead = airLead(i.turn),
      time = home.from + down.wait;
    found.push({
      ...{kind: 'air', label: AIR_WARP, short: '大気手前まで早送り', time, refusal: ''},
      point: {
        event: '大気まで',
        universalTime: now + time,
        lead,
        // What to do now stands in the hint (flight-guide.ts entryPrompt).
        reached: '大気まで あと約' + lead + '秒：1倍へ戻しました'
      }
    });
  } else {
    const leave = leavingWarp(o);
    if (leave)
      found.push({
        ...{
          kind: 'leave',
          label: edgeWords(o.body).warp,
          short: '重力圏の外まで早送り',
          time: leave.universalTime - now
        },
        ...{point: leave, refusal: ''}
      });
  }
  return found;
}
/** The first of them that is still far enough away to be warped to; null when there is none. */
export function nextMoment(i: MomentInput): Moment | null {
  const {orbit: o} = i;
  if (i.landed) return null;
  if (i.chute && o.altitude < o.body.atmosphereTop) {
    const left = descentTime(
      o.altitude - groundHeight(o.r.clone().add(o.center), o.universalTime, o.body),
      i.chute
    );
    return left - GROUND_LEAD > 5 && Number.isFinite(left)
      ? {
          ...{kind: 'ground', label: GROUND_WARP, short: '着地手前まで早送り', refusal: ''},
          point: {
            event: '着地まで',
            universalTime: o.universalTime + left,
            lead: GROUND_LEAD,
            most: 10,
            reached: 'まもなく着地（あと約' + GROUND_LEAD + '秒）：1倍へ戻しました'
          }
        }
      : null;
  }
  const [next] = ahead(i)
    .filter(m => m.time - (m.point?.lead ?? (m.kind === 'burn' ? APPROACH_LEAD : POINT_LEAD)) > 5)
    .sort((a, b) => a.time - b.time);
  if (!next) return null;
  const {time: _, ...moment} = next;
  return moment;
}
