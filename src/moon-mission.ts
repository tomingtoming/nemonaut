// The way to the Moon and back as the map offers it: which of the three plans comes next for the piloted
// craft (the transfer from an orbit about the planet, the capture into an orbit about the Moon, the return),
// why it cannot be made now in terms of its orbit and engine, and the plan itself. The searches are those of
// the 機体 panel's guides (lunar-departure.ts, lunar-capture.ts, lunar-return.ts). No DOM.
import {captureBurnEstimate, captureNode, lunarCapturePlan, type LunarCapturePlan} from './lunar-capture.js';
import {lunarDepartureNode, lunarDeparturePlan, type LunarDeparturePlan} from './lunar-departure.js';
import {
  homePeriapsis,
  lunarEscape,
  lunarReturnNode,
  lunarReturnPlan,
  passTooLate,
  passesMoon,
  type LunarReturnPlan
} from './lunar-return.js';
import {followHome, homeWindow, searchHome, type HomeBurn} from './home-pass.js';
import {soonLead} from './maneuver-operations.js';
import {createManeuverNode, maneuverUntouched} from './maneuver-node.js';
import {plannedOrbit} from './plan-forecast.js';
import {apsisPlan} from './orbit-plan.js';
import {slowness} from './chain-flight.js';
import {deltaVLeft, nextStageText, returnMissing, shortText, strandedBy} from './way-home.js';
import {HOMEWARD_SHUT, homewardAngle} from './homeward-window.js';
import {followEncounter} from './moon-encounter.js';
import {canControl} from './fleet.js';
import {PARTS} from './catalog.js';
import {MOON, type OrbitState} from './celestial.js';
import {orbitInclination} from './ascent-plane.js';
import {altitudeText, untilText} from './map-rows.js';
import type {Flight} from './core.js';
import type {ManeuverNodeRecord} from './maneuver-node.js';

export type MoonStepKind = 'departure' | 'capture' | 'return';
export interface MoonStep {
  kind: MoonStepKind;
  /** The entry of the planner's list, and the button that makes the plan. */
  name: string;
  action: string;
  /** Why the plan cannot be made now; '' when it can. */
  refusal: string;
  /** What the step does, or what is awaited. */
  note: string;
  /** On the way to the Moon already: when it enters the Moon's sphere of influence. */
  arrival: number | null;
  /** This very step is planned already and not burnt yet. */
  planned: boolean;
  /** Of 「母星へ帰る」 on a pass or after it: whether the burn is there, and what stands in its way. */
  state?: HomeBurnState;
  /** Its plan is put after the last one instead of taking the place of the present one. */
  adds?: boolean;
}
/**
 * `ready`: it can be made now; `home`: the path leads home already; `stage`: a stage has to be lit for it;
 * `later`: only once the Moon's sphere is left; `short`: the craft lacks the Δv; `none`: there is none now.
 */
export type HomeBurnState = 'ready' | 'home' | 'stage' | 'later' | 'short' | 'none';
const NAMES: Record<MoonStepKind, readonly [string, string]> = {
  departure: ['月へ移る', '月へ行くマニューバを作る'],
  capture: ['月を回る軌道に入る', '月を回るマニューバを作る'],
  return: ['母星へ帰る', '母星へ帰るマニューバを作る']
};
/** The Δv (m/s) that raises the orbit from its lowest point to the Moon's distance: the least a departure takes. */
export function transferDeltaV(o: OrbitState): number {
  const {mu, radius} = o.body,
    low = radius + o.periapsis;
  return Math.max(
    0,
    Math.sqrt(2 * mu * (1 / low - 1 / (low + MOON.orbitRadius))) - Math.sqrt(2 * (o.energy + mu / low))
  );
}
/** The engine that would burn: '' or what is missing for a burn of `dv` m/s. */
function engineRefusal(f: Flight, dv: number): string {
  if (f.throttle !== 0) return '噴射中です。推力を0%にしてください';
  try {
    const burn = captureBurnEstimate(f, dv);
    return burn.enough ? '' : shortText(dv, deltaVLeft(f)) || nextStageText(dv, burn.achievableDeltaV);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
/** The return aims lower with a heat shield: the capsule then comes down at once. */
const returnAim = (f: Flight): number => (f.parts.some(p => PARTS[p.type].heatShield) ? 15000 : 35000);
/** A lowest point over the planet between these (m) ends the flight at home: neither too steep nor a pass above the air. */
const HOME_LOW = 10000,
  HOME_HIGH = 60000;
const comesHome = (periapsis: number | null): boolean =>
  periapsis !== null && periapsis >= HOME_LOW && periapsis <= HOME_HIGH;
/** From the turn of a half circle and its settling to the start of a burn (s). */
const homeLead = (f: Flight): number => soonLead(Math.PI, 0, slowness(f)) + 30;
/** About the planet, on a path that comes down from the Moon's distance: too high up for the plans from an orbit. */
const fromAfar = (o: OrbitState): boolean =>
  o.bodyId === 'planet' && o.body.radius + o.apoapsis >= MOON.orbitRadius - MOON.sphereOfInfluence;
/** The cheapest burn home of a craft that passes the Moon or comes down from it, remembered between the readings. */
const homeSearch = (f: Flight): {aim: number; lead: number} => ({aim: returnAim(f), lead: homeLead(f)});
/** On a pass: the burn that waits until the Moon's sphere is left, where it takes clearly less; else null. */
function laterHome(f: Flight, o: OrbitState, need: number): HomeBurn | null {
  if (!passesMoon(o)) return null;
  const exit = lunarEscape(
      o.r.clone().add(o.center),
      o.relativeVelocity.clone().add(o.bodyVelocity),
      o.universalTime
    ),
    burn = exit && followHome(exit.orbit, homeSearch(f));
  return burn && burn.deltaV < Math.min(need - 10, need * 0.9) ? burn : null;
}
/** The burn in numbers: what it takes and what there is, where it leads, and when. */
function homeNote(f: Flight, o: OrbitState, burn: HomeBurn): string {
  const later = laterHome(f, o, burn.deltaV);
  return (
    'Δv 約 ' +
    Math.ceil(burn.deltaV) +
    ' m/s（残り ' +
    Math.round(deltaVLeft(f)) +
    ' m/s）で、母星近点 ' +
    altitudeText(returnAim(f)) +
    '（大気に入る）の帰り道に移ります。噴射は あと ' +
    untilText(Math.max(0, burn.time - o.universalTime)) +
    (later ? '。急がなければ、月の重力圏を出たあとで作ると 約 ' + Math.ceil(later.deltaV) + ' m/s' : '')
  );
}
/** A plan of the vessel that is still to be burnt and brings it home. */
function homePlanned(f: Flight): boolean {
  const node = f.maneuver;
  if (!node || node.complete) return false;
  if (node.returnPlan) return true;
  if (node.capture || node.departure || node.rendezvous || !maneuverUntouched(node)) return false;
  const after = plannedOrbit(node);
  return after.bodyId === 'planet' && after.energy < 0 && fromAfar(after) && comesHome(after.periapsis);
}
/**
 * 「母星へ帰る」 for a craft on no closed orbit about the Moon: one that passes it, or comes down from its
 * distance and would miss the air. Null where the way home is another one (moonStep has it).
 */
export function homeStep(f: Flight, o: OrbitState): MoonStep | null {
  if (f.landed || !(passesMoon(o) || fromAfar(o))) return null;
  const step = (state: HomeBurnState, refusal: string, note = ''): MoonStep => ({
      kind: 'return',
      state,
      name: NAMES.return[0],
      action: NAMES.return[1],
      refusal: canControl(f) ? refusal : 'この機体は操縦できません',
      note: refusal ? '' : note,
      arrival: null,
      planned: homePlanned(f)
    }),
    home = o.bodyId === 'moon' ? homePeriapsis(o) : o.energy < 0 ? o.periapsis : null;
  if (o.bodyId === 'planet') {
    // On its way to the Moon it goes there; the way home begins after it.
    const enter = followEncounter(o)?.enter;
    if (enter != null && enter - o.universalTime < (apsisPlan(o).periapsis?.time ?? 0)) return null;
  }
  if (comesHome(home))
    return step(
      'home',
      '母星へ帰る道すじに乗っています' +
        (o.bodyId === 'moon' ? '（月を出たあとの母星近点 ' : '（母星近点 ') +
        altitudeText(home ?? 0) +
        '）。' +
        (o.bodyId === 'moon'
          ? '時間倍率を上げて進み、月の重力圏を出たら「自動着陸」'
          : '時間倍率を上げて進み、大気の手前で逆行を向きます')
    );
  const search = homeSearch(f),
    engine = engineRefusal(f, 1);
  if (engine) return step(f.throttle ? 'ready' : 'stage', engine);
  // Some seconds more than the least: half of the burn has to fit in as well.
  if (!homeWindow(o, {...search, spare: 90})) {
    if (o.bodyId === 'planet') return step('none', PASSED);
    if (o.periapsis < 0 && o.vertical < 0) return step('none', passTooLate(o));
    const after = laterHome(f, o, Infinity)?.deltaV ?? 0;
    return after > deltaVLeft(f) ? step('short', homeShort(f, o, after)) : step('later', passTooLate(o));
  }
  const burn = followHome(o, search);
  if (!burn) return step('none', 'この道すじから母星へ帰る噴射は見つかりません');
  if (!engineRefusal(f, burn.deltaV)) return step('ready', '', homeNote(f, o, burn));
  const have = deltaVLeft(f),
    later = have < burn.deltaV ? laterHome(f, o, burn.deltaV) : null;
  return step(
    have >= burn.deltaV ? 'stage' : later && later.deltaV < have ? 'later' : 'short',
    homeShort(f, o, burn.deltaV)
  );
}
const PASSED = '母星のいちばん近くまで、もう時間がありません。通り過ぎてから、もう一度作れます';
/** What the cheapest burn home lacks: the craft, or only its lit stage. */
function homeShort(f: Flight, o: OrbitState, need: number): string {
  const have = deltaVLeft(f),
    later = have < need ? laterHome(f, o, need) : null;
  if (later && later.deltaV < have)
    return (
      'いま帰る噴射は 約 ' +
      Math.ceil(need) +
      ' m/s（残り ' +
      Math.round(have) +
      ' m/s）で足りません。月の重力圏を出たあとなら 約 ' +
      Math.ceil(later.deltaV) +
      ' m/s：出てから、もう一度ここで作れます'
    );
  if (have < need) return '母星へ帰るいちばん少ない噴射でも、' + shortText(need, have);
  try {
    return nextStageText(need, captureBurnEstimate(f, 10000).achievableDeltaV);
  } catch {
    return engineRefusal(f, need);
  }
}
/** The plan of 「母星へ帰る」 on a path about the planet: an ordinary one, in the cheapest direction. */
function comeDownNode(f: Flight, o: OrbitState): ManeuverNodeRecord {
  const step = homeStep(f, o);
  if (step?.refusal) throw Error(step.refusal);
  let search = homeSearch(f),
    burn = followHome(o, search);
  const length = (dv: number) => captureBurnEstimate(f, dv).duration;
  if (burn && burn.time - length(burn.deltaV) / 2 < o.universalTime + search.lead) {
    search = {...search, lead: search.lead + length(burn.deltaV) / 2};
    burn = searchHome(o, search);
  }
  if (!burn) throw Error(PASSED);
  return {
    ...createManeuverNode(
      {
        universalTime: burn.time,
        time: burn.time - o.universalTime,
        deltaV: burn.deltaV,
        burnPos: burn.position,
        afterVel: burn.velocity.clone().add(burn.impulse),
        impulse: burn.impulse
      },
      f.time
    ),
    // From out there half a metre a second is some kilometres at the planet.
    tolerance: 0.05,
    executionThrottle: length(burn.deltaV) < 3 ? 0.1 : 1
  };
}
/** The Δv (m/s) that turns this pass into a circle at its lowest point; null once that is behind. */
function captureNeed(o: OrbitState): number | null {
  const low = apsisPlan(o).periapsis;
  return low?.time && low.deltaV !== null ? -low.deltaV : null;
}
/** What comes next on the way to the Moon and back, from orbit `o`. */
export function moonStep(f: Flight, o: OrbitState): MoonStep {
  const node = f.maneuver,
    step = (kind: MoonStepKind, refusal: string, note = '', arrival: number | null = null): MoonStep => ({
      kind,
      name: NAMES[kind][0],
      action: NAMES[kind][1],
      refusal: canControl(f) ? refusal : 'この機体は操縦できません',
      note: refusal ? '' : note,
      arrival,
      planned: !!node && !node.complete && !!node[kind === 'return' ? 'returnPlan' : kind]
    });
  if (o.bodyId === 'moon') {
    const closed = o.energy < 0 && o.body.radius + o.apoapsis < MOON.sphereOfInfluence;
    if (f.landed) return step('return', '月面にいます。先に離陸して月を回る軌道に乗せてください（自動投入）');
    if (closed)
      return step(
        'return',
        o.periapsis < 1000
          ? '近点 ' + altitudeText(o.periapsis) + ' は月面に近すぎます。1 km以上に上げてください'
          : homewardAngle(o.normal, o.universalTime) > HOMEWARD_SHUT || strandedBy(f, o)
            ? returnMissing(f, o, null, Infinity)
            : engineRefusal(f, 1),
        '月を離れ、母星の大気へ近点 ' +
          returnAim(f) / 1000 +
          ' km を狙って入る噴射を探します。噴射に時間がかかるぶん、マニューバの近点は少しずれます'
      );
    const back = homeStep(f, o),
      need = captureNeed(o);
    // Past the lowest point, or without the fuel to stay, the way home is what is left.
    if (back && (o.vertical >= 0 || (need !== null && deltaVLeft(f) < need))) return back;
    return step(
      'capture',
      o.vertical >= 0
        ? '月の近点を過ぎました。このままだと月の重力圏を出ます'
        : o.periapsis < 1000
          ? '近点 ' +
            altitudeText(o.periapsis) +
            ' では月面にぶつかります。先に近点を1 km以上に上げてください'
          : engineRefusal(f, 1),
      '近点 ' + altitudeText(o.periapsis) + ' で減速し、月を回る円軌道に入ります'
    );
  }
  if (f.landed) return step('departure', '地上にいます。先に母星を回る軌道に乗せてください（自動投入）');
  const encounter = followEncounter(o);
  if (encounter?.enter != null) {
    const wait = encounter.enter - o.universalTime;
    return {
      ...step('capture', '月の重力圏に入ると作れます（あと ' + untilText(wait) + '）'),
      arrival: encounter.enter
    };
  }
  // Back from the Moon: the way home comes before a new one there.
  const back = homeStep(f, o);
  if (back) return back;
  if (!o.stable)
    return step(
      'departure',
      o.energy >= 0
        ? '母星を離れる軌道です。月へは母星を回る軌道から出ます'
        : '近点を大気（70 km）より上にしてください（今の近点 ' + altitudeText(o.periapsis) + '）'
    );
  if (o.body.radius + o.apoapsis >= MOON.orbitRadius - MOON.sphereOfInfluence)
    return step(
      'departure',
      '遠点 ' + altitudeText(o.apoapsis) + ' が月の軌道に近すぎます。遠点を下げてから作ってください'
    );
  const dv = transferDeltaV(o),
    tilt = orbitInclination(o.r, o.relativeVelocity) ?? 0;
  return step(
    'departure',
    engineRefusal(f, Math.max(1, dv)),
    // The least there is: from an ellipse the low point seldom looks the right way for the Moon.
    'Δv 少なくとも約' +
      Math.round(dv) +
      ' m/s。先の2周から、いちばん少ないΔvの出発を探します' +
      (o.eccentricity > 0.05
        ? '（楕円軌道なので、月の位置しだいで大きく増えます。円に近い軌道ほど確実です）'
        : '') +
      (tilt > 5 ? '（傾斜角 ' + tilt.toFixed(1) + '°：0°に近いほどΔvが減ります）' : '')
  );
}
/** Why a search came to nothing, by what is missing: Δv against what the craft has, the orbit, or the moment. */
export function stepFailure(
  kind: MoonStepKind,
  f: Flight,
  o: OrbitState,
  plan: {deltaV: number; burn: {enough: boolean}} | null,
  message: string
): string {
  // A plan was found and the fuel is there: the plan's own warning is the reason.
  if (plan?.burn.enough) return message;
  let lit = 0;
  try {
    lit = captureBurnEstimate(f, 10000).achievableDeltaV;
  } catch {
    return message;
  }
  if (kind === 'return') {
    if (!passesMoon(o) && o.bodyId === 'moon')
      return returnMissing(f, o, plan?.deltaV ?? null, lit) || message;
    return plan ? homeShort(f, o, plan.deltaV) : message;
  }
  const have = deltaVLeft(f),
    need = plan?.deltaV ?? (kind === 'departure' ? transferDeltaV(o) : 0);
  if (have < need) return shortText(need, have, plan ? '約' : '少なくとも');
  if (plan) return nextStageText(need, lit);
  if (kind !== 'departure') return message;
  const tilt = orbitInclination(o.r, o.relativeVelocity) ?? 0;
  return (
    '燃料は足りています（少なくとも約 ' +
    Math.round(need) +
    '・残り ' +
    Math.round(have) +
    ' m/s）が、' +
    (tilt > 5
      ? '傾斜角 ' + tilt.toFixed(1) + '° のこの軌道は月の道すじから外れています。0°に近づけると見つかります'
      : o.eccentricity > 0.05
        ? '軌道が細長く、いまの月の位置に合いません。先に円軌道化すると見つかります'
        : 'この先2周では月の位置に合いません。時間を進めてから、もう一度')
  );
}
/** The node of the next step, made for this moment; throws with the reason when there is none. */
export function moonStepNode(f: Flight, o: OrbitState, kind = moonStep(f, o).kind): ManeuverNodeRecord {
  let plan: LunarCapturePlan | LunarReturnPlan | LunarDeparturePlan | null = null;
  try {
    if (kind === 'capture') return captureNode((plan = lunarCapturePlan(f)), f);
    if (kind === 'return') {
      if (o.bodyId === 'planet') return comeDownNode(f, o);
      const search = {
        targetPeriapsis: returnAim(f),
        ...(passesMoon(o) ? {preparation: homeLead(f)} : {})
      };
      return lunarReturnNode((plan = lunarReturnPlan(f, search)), f);
    }
    return lunarDepartureNode((plan = lunarDeparturePlan(f)), f);
  } catch (error) {
    throw Error(stepFailure(kind, f, o, plan, error instanceof Error ? error.message : String(error)));
  }
}
