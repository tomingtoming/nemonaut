// The way to a moon and back as the map offers it: which of the three plans comes next for the piloted
// craft (the transfer from an orbit about the planet, the capture into an orbit about the Moon, the return),
// why it cannot be made now in terms of its orbit and engine, and the plan itself. The searches are those of
// the 機体 panel's guides (lunar-departure.ts, lunar-capture.ts, lunar-return.ts). No DOM.
import {followCorrection, goodPass} from './moon-correction.js';
import {
  MOON,
  PRIMARY,
  SUN,
  clearHeight,
  hasAir,
  moonsOf,
  planetOfMoon,
  satelliteById,
  type OrbitingBody,
  type Satellite
} from './bodies.js';
import {
  boundFor,
  followFromSun,
  followWindow,
  goodArrival,
  planetDepartureNode,
  setsOut
} from './planet-mission.js';
import {named} from './body-names.js';
import {
  WIDE,
  captureBurnEstimate,
  captureNode,
  ellipseDeltaV,
  lunarCapturePlan,
  type LunarCapturePlan
} from './lunar-capture.js';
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
import {followHome, homeWindow, moonOfPath, searchHome, type HomeBurn} from './home-pass.js';
import {soonLead} from './maneuver-operations.js';
import {forecastEntry} from './capsule-forecast.js';
import {returnStages} from './return-stages.js';
import {createManeuverNode, maneuverUntouched} from './maneuver-node.js';
import {plannedOrbit} from './plan-forecast.js';
import {apsisPlan} from './orbit-plan.js';
import {slowness} from './chain-flight.js';
import {burnStages} from './burn-estimate.js';
import {burnAcross} from './staged-burn.js';
import {
  deltaVLeft,
  homeNeed,
  nextStageText,
  returnMissing,
  returnShort,
  shortText,
  strandedBy
} from './way-home.js';
import {homewardAngle} from './homeward-window.js';
import {followEncounter, moonEncounter, type MoonEncounter} from './moon-encounter.js';
import {canControl} from './fleet.js';
import {spec} from './catalog.js';
import {circlesMoon, satelliteOrbit, type OrbitState} from './celestial.js';
import {orbitInclination} from './ascent-plane.js';
import {altitudeText, untilText} from './map-rows.js';
import type {Flight} from './core.js';
import type {ManeuverNodeRecord} from './maneuver-node.js';

/** 'correction': on the way there, the small burn that puts the pass right (moon-correction.ts). */
/** 'ellipse': the cheap way to stay at a planet with air, wide and to be brought down by that (air-capture.ts). */
export type MoonStepKind = 'departure' | 'correction' | 'capture' | 'ellipse' | 'return';
export interface MoonStep {
  kind: MoonStepKind;
  /** The moon it is about. */
  moon: Satellite;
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
  /** It goes there, and lacks so much (m/s) for the way round the moon and home. */
  lack?: number;
  /** What brings it on is the braking by air, which is flown and not planned: the press opens its form. */
  air?: boolean;
  /** Its plan is put after the last one instead of taking the place of the present one. */
  adds?: boolean;
}
/**
 * `ready`: it can be made now; `home`: the path leads home already; `stage`: a stage has to be lit for it;
 * `later`: only once the Moon's sphere is left; `short`: the craft lacks the Δv; `none`: there is none now.
 */
export type HomeBurnState = 'ready' | 'home' | 'stage' | 'later' | 'short' | 'none';
const NAMES: Record<MoonStepKind, readonly [string, string]> = {
  departure: ['モナカへ移る', 'モナカへ行くマニューバを作る'],
  correction: ['モナカへの道すじを直す', 'モナカへの道すじを直すマニューバを作る'],
  capture: ['モナカを回る軌道に入る', 'モナカを回るマニューバを作る'],
  ellipse: ['モナカを回る細長い軌道に入る', '少ないΔvで細長い軌道に入る'],
  return: ['母星へ帰る', '母星へ帰るマニューバを作る']
};
/** The Δv (m/s) that raises the orbit from its lowest point to the moon's distance: the least a departure takes. */
export function transferDeltaV(o: OrbitState, moon: Satellite = MOON): number {
  const {mu, radius} = o.body,
    low = radius + o.periapsis;
  return Math.max(
    0,
    Math.sqrt(2 * mu * (1 / low - 1 / (low + moon.orbitRadius))) - Math.sqrt(2 * (o.energy + mu / low))
  );
}
/** The engine that would burn: '' or what is missing for a burn of `dv` m/s. */
function engineRefusal(f: Flight, dv: number, across = false): string {
  if (f.throttle !== 0) return '噴射中です。推力を0%にしてください';
  try {
    const {burn, why} = across ? burnAcross(f, dv) : {burn: captureBurnEstimate(f, dv), why: ''};
    return burn.enough
      ? ''
      : shortText(dv, deltaVLeft(f)) ||
          nextStageText(dv, burn.achievableDeltaV) + (why && '（自動では進めません：' + why + '）');
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
/** That a burn goes on with the next stage, for the note beside its button; '' where the lit one holds it. */
export function acrossText(f: Flight, dv: number, before = 0): string {
  const lit = burnStages(f)[0]?.dv ?? 0;
  return dv > 0 && lit > before && before + dv > lit && deltaVLeft(f) >= before + dv
    ? '。いまの段だけでは足りないので、燃えつきたら次の段に点火して続けます'
    : '';
}
/** The return aims lower with a heat shield: the capsule then comes down at once. */
const returnAim = (f: Flight): number => (f.parts.some(p => spec(p).heatShield) ? 15000 : 35000);
/** A lowest point over the planet between these (m) ends the flight at home: neither too steep nor a pass above the air. */
const HOME_LOW = 10000,
  HOME_HIGH = 60000;
const comesHome = (periapsis: number | null): boolean =>
  periapsis !== null && periapsis >= HOME_LOW && periapsis <= HOME_HIGH;
/**
 * The same of a path that falls in from round the Sun: too fast to be held by the top of the air, it would leave again.
 * Told by the same fall as the automatic landing's (capsule-plan.ts), so that the two say the same.
 */
function staysHome(f: Flight, o: OrbitState): boolean {
  if (!comesHome(o.periapsis)) return false;
  const key = [o.p.toFixed(0), o.eccentricity.toFixed(5), f.parts.length].join();
  if (fallen?.key !== key) {
    const stages = returnStages(f, PRIMARY);
    fallen = {
      key,
      stays:
        typeof stages === 'string'
          ? o.periapsis <= HOME_SURE
          : forecastEntry({r: o.r, v: o.relativeVelocity, t: o.universalTime}, stages.capsule) !== null
    };
  }
  return fallen.stays;
}
let fallen: {key: string; stays: boolean} | null = null;
/** Of a craft that is not brought down under a parachute: low enough at the speed of any arrival. */
const HOME_SURE = 40000;
/** From the turn of a half circle and its settling to the start of a burn (s). */
const homeLead = (f: Flight): number => soonLead(Math.PI, 0, slowness(f)) + 30;
/** About the planet, on a path that comes down from the distance of a moon: too high up for the plans from an orbit. */
const fromAfar = (o: OrbitState): boolean => moonsOf(o.body).some(moon => tooHigh(o, moon));
const tooHigh = (o: OrbitState, moon: Satellite): boolean =>
  o.body.radius + o.apoapsis >= moon.orbitRadius - moon.sphereOfInfluence;
/** The cheapest burn home of a craft that passes the Moon or comes down from it, remembered between the readings. */
const homeSearch = (f: Flight): {aim: number; lead: number} => ({aim: returnAim(f), lead: homeLead(f)});
/**
 * The search on a path that falls in from round the Sun: so far out half a metre a second is too much. The same
 * change then waits until it takes a burn that can be planned.
 */
function plannable(f: Flight, o: OrbitState): {aim: number; lead: number} {
  const search = homeSearch(f),
    fall = o.energy >= 0 && o.vertical < 0 ? (apsisPlan(o).periapsis?.time ?? 0) : 0;
  for (const share of [0, 0.3, 0.5, 0.7, 0.85]) {
    const later = {...search, lead: Math.max(search.lead, share * fall)},
      burn = followHome(o, later);
    if (!burn || burn.deltaV >= 0.7) return burn ? later : search;
  }
  return search;
}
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
    (later
      ? named('。急がなければ、モナカの重力圏を出たあとで作ると 約 ', o.body) +
        Math.ceil(later.deltaV) +
        ' m/s'
      : '')
  );
}
/** A plan of the vessel that is still to be burnt and brings it home. */
function homePlanned(f: Flight): boolean {
  const node = f.maneuver;
  if (!node || node.complete) return false;
  if (node.returnPlan || setsOut(node, PRIMARY)) return true;
  if (node.capture || node.departure || node.rendezvous || !maneuverUntouched(node)) return false;
  const after = plannedOrbit(node);
  return (
    after.bodyId === PRIMARY.id &&
    comesHome(after.periapsis) &&
    (after.energy < 0 ? fromAfar(after) : after.periapsis <= HOME_SURE)
  );
}
/** 「母星へ帰る」 from a path about the Sun, or from one that leaves another planet for it. */
function wayFromSun(
  f: Flight,
  o: OrbitState,
  step: (state: HomeBurnState, refusal: string, note?: string) => MoonStep
): MoonStep | null {
  const bound = boundFor(o, PRIMARY),
    until = (time: number) => untilText(Math.max(0, time - o.universalTime));
  if (o.bodyId !== SUN.id) {
    // Still at the planet it leaves. Without home ahead there is another next step (moonStep).
    const out = bound && lunarEscape(...stateOf(o));
    return out
      ? step(
          'home',
          '母星へ帰る道すじに乗っています。道すじを直すのは、' +
            named('モナカの重力圏を出てからです（あと ', o.body) +
            until(out.time) +
            '）'
        )
      : null;
  }
  if (bound?.enter != null && goodArrival(bound))
    return {
      ...step(
        'home',
        '母星へ帰る道すじに乗っています。重力圏に入ったら、もう一度「母星へ帰る」で大気へ入る道すじに直します（あと ' +
          until(bound.enter) +
          '）'
      ),
      arrival: bound.enter
    };
  const engine = engineRefusal(f, 1);
  if (engine) return step(f.throttle ? 'ready' : 'stage', engine);
  const burn = followFromSun(o, PRIMARY, homeLead(f));
  if (!burn) return step('none', 'この道すじから母星へ帰る噴射は、この先1周では見つかりません');
  const have = deltaVLeft(f);
  if (have < burn.deltaV)
    return step('short', '母星へ帰るいちばん少ない噴射でも、' + shortText(burn.deltaV, have));
  const refusal = engineRefusal(f, burn.deltaV);
  if (refusal) return step('stage', refusal);
  return step(
    'ready',
    '',
    'Δv 約 ' +
      Math.ceil(burn.deltaV) +
      ' m/s（残り ' +
      Math.round(have) +
      ' m/s）で、母星に着く道すじに移ります。噴射は あと ' +
      until(burn.time) +
      '、着くのは あと ' +
      until(burn.arrival)
  );
}
const stateOf = (o: OrbitState) =>
  [o.r.clone().add(o.center), o.relativeVelocity.clone().add(o.bodyVelocity), o.universalTime] as const;
/** What comes next on the way to another planet, from an orbit about home or about the Sun. */
function planetStep(
  f: Flight,
  o: OrbitState,
  goal: Satellite,
  step: (kind: MoonStepKind, refusal: string, note?: string, arrival?: number | null) => MoonStep
): MoonStep {
  const about = (text: string) => named(text, goal),
    until = (time: number) => untilText(Math.max(0, time - o.universalTime)),
    bound = boundFor(o, goal);
  if (bound?.enter != null && goodArrival(bound))
    return step(
      'capture',
      about('モナカの重力圏に入ると作れます（あと ') + until(bound.enter) + '）',
      '',
      bound.enter
    );
  if (o.bodyId === SUN.id) {
    const kind = bound ? 'correction' : 'departure',
      burn = followFromSun(o, goal, homeLead(f));
    if (!burn) return step(kind, about('この道すじからモナカへ行く噴射は、この先1周では見つかりません'));
    return step(
      kind,
      engineRefusal(f, burn.deltaV),
      about('モナカの最接近を ') +
        altitudeText(goal.guide.mend.aim) +
        ' に直します：Δv 約 ' +
        burn.deltaV.toFixed(1) +
        ' m/s・あと ' +
        until(burn.time),
      bound?.enter ?? null
    );
  }
  const out = bound && o.energy > 0 ? lunarEscape(...stateOf(o)) : null;
  if (out)
    return step(
      'correction',
      '道すじを直すのは、母星の重力圏を出てからです（あと ' + until(out.time) + '）',
      '',
      bound?.enter ?? null
    );
  if (!o.stable)
    return step(
      'departure',
      o.energy >= 0
        ? about('母星を離れる軌道です。モナカへは母星を回る軌道から出ます')
        : '近点を大気（70 km）より上にしてください（今の近点 ' + altitudeText(o.periapsis) + '）'
    );
  if (o.body.radius + o.apoapsis > FAR_OUT * o.body.radius)
    return step('departure', '遠点が高すぎます。1000 kmより低い、まるい軌道から出てください');
  return windowStep(f, o, goal, 'departure', step);
}
/** Of its radius: orbits that reach farther out are no place to begin a transfer from. */
const FAR_OUT = 3;
/** The next window to another planet, or home from there: when, how much and how long. */
function windowStep(
  f: Flight,
  o: OrbitState,
  goal: OrbitingBody,
  kind: MoonStepKind,
  step: (kind: MoonStepKind, refusal: string, note?: string, arrival?: number | null) => MoonStep
): MoonStep {
  const window = followWindow(o, goal, homeLead(f)),
    until = (seconds: number) => untilText(Math.max(0, seconds));
  if (!window) return step(kind, 'この軌道から惑星へ移る時期が見つかりません');
  const stop = satelliteById(goal.id),
    engine = engineRefusal(f, window.burn),
    when =
      '次の時期は あと ' +
      until(window.departure - o.universalTime) +
      '。Δv 約 ' +
      Math.round(window.burn) +
      ' m/s（残り ' +
      Math.round(deltaVLeft(f)) +
      ' m/s）・片道 ' +
      until(window.arrival - window.departure) +
      (stop
        ? named('。着いてモナカを回る軌道に入るのに 約 ', stop) +
          Math.round(window.cost - window.burn) +
          ' m/s'
        : '。着いたら大気で減速します');
  // The window is worth knowing before the engine is ready for it.
  return step(kind, engine && engine + '。' + when, when);
}
/**
 * 「母星へ帰る」 for a craft on no closed orbit about the Moon: one that passes it, or comes down from its
 * distance and would miss the air. Null where the way home is another one (moonStep has it).
 */
export function homeStep(f: Flight, o: OrbitState): MoonStep | null {
  const at = satelliteById(o.bodyId),
    planetary = at?.parent === SUN.id;
  if (f.landed || planetOfMoon(o.bodyId) || !(o.bodyId === SUN.id || passesMoon(o) || fromAfar(o)))
    return null;
  const step = (state: HomeBurnState, refusal: string, note = ''): MoonStep => ({
      kind: 'return',
      moon: planetary ? at : moonOfPath(o),
      state,
      name: NAMES.return[0],
      action: NAMES.return[1],
      refusal: canControl(f) ? refusal : 'この機体は操縦できません',
      note: refusal ? '' : note,
      arrival: null,
      planned: homePlanned(f)
    }),
    // (Falling in from round the Sun it is not bound: the air ends that.)
    home = at ? homePeriapsis(o) : o.energy < 0 || o.vertical < 0 ? o.periapsis : null;
  if (o.bodyId === SUN.id || planetary) return wayFromSun(f, o, step);
  if (!at) {
    // On its way to the Moon it goes there; the way home begins after it.
    const enter = followEncounter(o)?.enter;
    if (enter != null && enter - o.universalTime < (apsisPlan(o).periapsis?.time ?? 0)) return null;
  }
  if (at || o.energy < 0 ? comesHome(home) : home !== null && staysHome(f, o))
    return step(
      'home',
      '母星へ帰る道すじに乗っています' +
        (at ? named('（モナカを出たあとの母星近点 ', at) : '（母星近点 ') +
        altitudeText(home ?? 0) +
        '）。' +
        (at
          ? named('時間倍率を上げて進み、モナカの重力圏を出たら「自動着陸」', at)
          : '時間倍率を上げて進み、大気の手前で逆行を向きます')
    );
  const search = plannable(f, o),
    engine = engineRefusal(f, 1);
  if (engine) return step(f.throttle ? 'ready' : 'stage', engine);
  // Some seconds more than the least: half of the burn has to fit in as well.
  if (!homeWindow(o, {...search, spare: 90})) {
    if (!at) return step('none', PASSED);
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
/** The least that brings it home, as the goal line tells it, where even that is more than it has. */
function leastHome(o: OrbitState, need: number, have: number): number {
  const least = homeNeed(o);
  return least !== null && have < least ? Math.min(least, need) : need;
}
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
      named(' m/s）で足りません。モナカの重力圏を出たあとなら 約 ', o.body) +
      Math.ceil(later.deltaV) +
      ' m/s：出てから、もう一度ここで作れます'
    );
  if (have < need) return '母星へ帰るいちばん少ない噴射でも、' + shortText(leastHome(o, need, have), have);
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
  let search = plannable(f, o),
    burn = followHome(o, search);
  const length = (dv: number) => captureBurnEstimate(f, dv).duration;
  if (burn && burn.time - length(burn.deltaV) / 2 < o.universalTime + search.lead) {
    search = {...search, lead: search.lead + length(burn.deltaV) / 2};
    burn = searchHome(o, search);
  }
  if (!burn) throw Error(PASSED);
  return smallBurn(f, o, burn);
}
/** A burn far out as an ordinary plan. */
function smallBurn(
  f: Flight,
  o: OrbitState,
  burn: Pick<HomeBurn, 'time' | 'deltaV' | 'position' | 'velocity' | 'impulse'>
): ManeuverNodeRecord {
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
    executionThrottle: captureBurnEstimate(f, burn.deltaV).duration < 3 ? 0.1 : 1
  };
}
/** The plan of 「モナカへの道すじを直す」: an ordinary one, burnt to the centimetre a second. */
function correctionNode(f: Flight, o: OrbitState, moon: Satellite): ManeuverNodeRecord {
  const fix = followCorrection(o, moon, homeLead(f));
  if (!fix) throw Error(named('この道すじからモナカへ寄せる噴射は見つかりません', moon));
  const refusal = engineRefusal(f, fix.deltaV);
  if (refusal) throw Error(refusal);
  return smallBurn(f, o, fix);
}
/** A burn on the way round the Sun, to a planet or home. */
function fromSunNode(f: Flight, o: OrbitState, goal: OrbitingBody): ManeuverNodeRecord {
  const burn = followFromSun(o, goal, homeLead(f));
  if (!burn) throw Error('この道すじから惑星へ移る噴射は見つかりません');
  const refusal = engineRefusal(f, burn.deltaV);
  if (refusal) throw Error(refusal);
  return smallBurn(f, o, burn);
}
/** The Δv (m/s) that turns this pass into a circle at its lowest point; null once that is behind. */
export function captureNeed(o: OrbitState): number | null {
  const low = apsisPlan(o).periapsis;
  return low?.time && low.deltaV !== null ? -low.deltaV : null;
}
/** An ordinary plan, still to be burnt, that leads to a good pass of the moon. */
function corrects(node: ManeuverNodeRecord, moon: Satellite): boolean {
  if (node.departure || node.capture || node.returnPlan || node.rendezvous || !maneuverUntouched(node))
    return false;
  const pass = followEncounter(plannedOrbit(node));
  return pass?.body.id === moon.id && goodPass(pass);
}
/** The nearest point to one moon of another planet, remembered for as long as the panels ask about the same path. */
let passed: {key: string; at: number; found: MoonEncounter | null} | null = null;
function passBy(o: OrbitState, moon: Satellite): MoonEncounter | null {
  const key = [
    moon.id,
    o.p.toFixed(0),
    o.eccentricity.toFixed(6),
    o.evec.x.toFixed(6),
    o.evec.y.toFixed(6)
  ].join();
  if (passed?.key !== key || Math.abs(o.universalTime - passed.at) > 600)
    passed = {key, at: o.universalTime, found: moonEncounter(o, [moon])};
  return passed.found;
}
/** On the way out to a moon, on a path that comes to it or by it before it turns back home. */
function onTheWay(o: OrbitState, moon: Satellite): MoonEncounter | null {
  const next = followEncounter(o),
    // (A small moon on a tilted orbit is passed well below it, at first.)
    pass = next?.body.id !== moon.id && o.bodyId === planetOfMoon(moon.id)?.id ? passBy(o, moon) : next;
  return pass?.body.id === moon.id &&
    (pass.enter !== null || tooHigh(o, moon) || o.body.radius + o.apoapsis > 0.9 * moon.orbitRadius) &&
    pass.time - o.universalTime < (apsisPlan(o).periapsis?.time ?? Infinity)
    ? pass
    : null;
}
/** Degrees between the plane of an orbit about the planet and that of a moon. */
const planeOff = (o: OrbitState, moon: Satellite): number =>
  (Math.acos(Math.min(1, Math.abs(o.normal.dot(satelliteOrbit(moon, o.universalTime).normal)))) * 180) /
  Math.PI;
/** Where the way to `goal` goes first from here: to a moon of another planet it leads by way of that planet. */
export function nextStop(o: Pick<OrbitState, 'bodyId'>, goal: Satellite): Satellite {
  const planet = planetOfMoon(goal.id);
  return !planet || o.bodyId === planet.id || o.bodyId === goal.id ? goal : planet;
}
/** From an orbit about a moon of another planet back to that planet, where every way on begins. */
function backStep(
  f: Flight,
  o: OrbitState,
  planet: Satellite,
  step: (kind: MoonStepKind, refusal: string, note?: string) => MoonStep
): MoonStep {
  const about = (text: string) => named(text, planet);
  return {
    ...step(
      'departure',
      f.landed
        ? named('モナカにいます。先に離陸してモナカを回る軌道に乗せてください（自動投入）', o.body)
        : o.periapsis < 1000
          ? '近点 ' +
            altitudeText(o.periapsis) +
            named(' はモナカに近すぎます。1 km以上に上げてください', o.body)
          : engineRefusal(f, 1),
      about('モナカの上空 ') + altitudeText(planet.guide.mend.aim) + ' を通る軌道へ戻る噴射を探します'
    ),
    moon: planet,
    name: about(NAMES.departure[0]),
    action: about(NAMES.departure[1]),
    planned: !!f.maneuver && setsOut(f.maneuver, planet)
  };
}
/** The Δv (m/s) of that ellipse. */
export const ellipseNeed = (o: OrbitState): number =>
  ellipseDeltaV(o, WIDE * (o.body.sphereOfInfluence ?? Infinity));
/** From the orbit round a planet to another one: when it leaves, what it burns, what staying there takes, when it is there. */
export function tripOut(
  f: Flight,
  o: OrbitState,
  goal: Satellite
): {leaves: number; burn: number; stay: number; arrives: number} | null {
  const window = followWindow(o, goal, homeLead(f));
  return (
    window && {
      leaves: window.departure,
      burn: window.burn,
      stay: window.cost - window.burn,
      arrives: window.arrival
    }
  );
}
/**
 * Beside the circle: a wide ellipse at a planet whose air can bring it down afterwards. Null where there is nothing to
 * choose: about a moon, past the lowest point, or while the way there hits the air.
 */
export function ellipseStep(f: Flight, o: OrbitState): MoonStep | null {
  const at = satelliteById(o.bodyId);
  if (!at || at.parent !== SUN.id || !hasAir(at) || f.landed || !(o.energy >= 0)) return null;
  if (o.vertical >= 0 || o.periapsis < clearHeight(at)) return null;
  const need = ellipseDeltaV(o, WIDE * at.sphereOfInfluence),
    round = captureNeed(o);
  if (!(need > 0.5) || round === null) return null;
  return {
    kind: 'ellipse',
    moon: at,
    name: named(NAMES.ellipse[0], at),
    action: named(NAMES.ellipse[1], at),
    refusal: canControl(f) ? engineRefusal(f, need, true) : 'この機体は操縦できません',
    note:
      'Δv 約 ' +
      Math.ceil(need) +
      ' m/s（まるい軌道なら 約 ' +
      Math.round(round) +
      ' m/s）。そのあと「大気ブレーキ」で低くできます',
    arrival: null,
    planned: !!f.maneuver?.capture && !f.maneuver.complete
  };
}
/** What comes next on the way to a moon and back, from orbit `o`; `goal`: where a departure is to go. */
export function moonStep(f: Flight, o: OrbitState, wish: Satellite = MOON): MoonStep {
  const goal = nextStop(o, wish),
    here = satelliteById(o.bodyId),
    // From a planet on to one of its moons.
    outward = !!here && goal.parent === here.id,
    at = outward ? null : here,
    moon = at ?? goal,
    about = (text: string) => named(text, moon),
    node = f.maneuver,
    step = (kind: MoonStepKind, refusal: string, note = '', arrival: number | null = null): MoonStep => ({
      kind,
      moon,
      name: about(NAMES[kind][0]),
      action: about(NAMES[kind][1]),
      refusal: canControl(f) ? refusal : 'この機体は操縦できません',
      note: refusal ? '' : note,
      arrival,
      planned:
        !!node &&
        !node.complete &&
        (kind === 'departure'
          ? moon.parent === SUN.id
            ? setsOut(node, moon)
            : !!node.departure && (node.departure.body ?? MOON.id) === moon.id
          : kind === 'correction'
            ? moon.parent === SUN.id
              ? setsOut(node, moon)
              : corrects(node, moon)
            : kind === 'return' && moon.parent === SUN.id
              ? setsOut(node, PRIMARY)
              : !!node[kind === 'return' ? 'returnPlan' : 'capture'])
    });
  if (at) {
    const closed = circlesMoon(o),
      planet = planetOfMoon(at.id);
    if (planet && (closed || f.landed)) return backStep(f, o, planet, step);
    const tooLow =
      '近点 ' +
      altitudeText(o.periapsis) +
      (hasAir(moon)
        ? about(' はモナカの大気の中です。大気の上端 ') + moon.atmosphereTop / 1000 + ' kmより上げてください'
        : about(' はモナカに近すぎます。1 km以上に上げてください'));
    if (f.landed)
      return step(
        'return',
        about('モナカにいます。先に離陸してモナカを回る軌道に乗せてください（自動投入）')
      );
    if (closed && moon.parent === SUN.id)
      return o.periapsis < clearHeight(moon)
        ? step('return', tooLow)
        : o.radius > FAR_OUT * moon.radius || o.body.radius + o.apoapsis > FAR_OUT * moon.radius
          ? hasAir(moon) && canControl(f)
            ? {
                ...step(
                  'return',
                  '',
                  '母星へは、もっと低い、まるい軌道から出ます。大気ブレーキなら、少ないΔvで遠点（今 ' +
                    altitudeText(o.apoapsis) +
                    '）を下げられます'
                ),
                action: '大気ブレーキで遠点を下げる',
                air: true
              }
            : step('return', '遠点が高すぎます。もっと低い、まるい軌道から出てください')
          : windowStep(f, o, PRIMARY, 'return', step);
    if (closed)
      return step(
        'return',
        o.periapsis < clearHeight(moon)
          ? tooLow
          : homewardAngle(o.normal, o.universalTime, moon) > moon.guide.homeward.shut || strandedBy(f, o)
            ? returnMissing(f, o, null, Infinity)
            : engineRefusal(f, 1),
        about('モナカを離れ、母星の大気へ近点 ') +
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
        ? about('モナカの近点を過ぎました。このままだとモナカの重力圏を出ます')
        : o.periapsis < clearHeight(moon)
          ? hasAir(moon)
            ? tooLow
            : '近点 ' +
              altitudeText(o.periapsis) +
              about(' ではモナカにぶつかります。先に近点を1 km以上に上げてください')
          : engineRefusal(f, Math.max(1, need ?? 1), true),
      '近点 ' +
        altitudeText(o.periapsis) +
        about(' で減速し、モナカを回る円軌道に入ります') +
        acrossText(f, need ?? 0) +
        (hasAir(moon) ? '。「マニューバの種類」の「大気ブレーキ」なら、Δvはずっと少なくて済みます' : '')
    );
  }
  if (outward && (f.landed || !o.stable))
    return step(
      'departure',
      named('モナカを回る、大気に入らない軌道に乗ると作れます', here) +
        (f.landed ? '' : '（今の近点 ' + altitudeText(o.periapsis) + '）')
    );
  if (f.landed) return step('departure', '地上にいます。先に母星を回る軌道に乗せてください（自動投入）');
  if (moon.parent === SUN.id) return planetStep(f, o, moon, step);
  if (o.bodyId === SUN.id)
    return step(
      'departure',
      about('太陽を回っています。ここからモナカへは行けません。モナカへは母星を回る軌道から出ます')
    );
  const coming = onTheWay(o, moon);
  if (coming && !goodPass(coming)) {
    const fix = followCorrection(o, moon, homeLead(f));
    if (fix)
      return {
        ...step(
          'correction',
          engineRefusal(f, fix.deltaV),
          about('モナカの最接近を ') +
            altitudeText(moon.guide.mend.aim) +
            ' に直します：Δv 約 ' +
            fix.deltaV.toFixed(1) +
            ' m/s・あと ' +
            untilText(Math.max(0, fix.time - o.universalTime)) +
            (coming.enter === null
              ? about('。このままだとモナカの重力圏に入りません')
              : coming.altitude < 0
                ? about('。このままだとモナカに当たります')
                : '（今は ' + altitudeText(coming.altitude) + '）')
        ),
        arrival: coming.enter
      };
  }
  const encounter = followEncounter(o);
  if (encounter?.enter != null && encounter.body.id === moon.id) {
    const wait = encounter.enter - o.universalTime;
    return {
      ...step('capture', about('モナカの重力圏に入ると作れます（あと ') + untilText(wait) + '）'),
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
        ? about('母星を離れる軌道です。モナカへは母星を回る軌道から出ます')
        : '近点を大気（70 km）より上にしてください（今の近点 ' + altitudeText(o.periapsis) + '）'
    );
  if (tooHigh(o, moon))
    return step(
      'departure',
      '遠点 ' +
        altitudeText(o.apoapsis) +
        about(' がモナカの軌道に近すぎます。遠点を下げてから作ってください')
    );
  const dv = transferDeltaV(o, moon),
    off = planeOff(o, moon),
    tilt = orbitInclination(o.r, o.relativeVelocity) ?? 0;
  const lack = returnShort(f, moon, dv),
    made = step(
      'departure',
      engineRefusal(f, Math.max(1, dv)),
      // The least there is: from an ellipse the low point seldom looks the right way for the Moon.
      'Δv 少なくとも約' +
        Math.round(dv) +
        ' m/s。先の2周から、いちばん少ないΔvの出発を探します' +
        (o.eccentricity > 0.05
          ? about('（楕円軌道なので、モナカの位置しだいで大きく増えます。円に近い軌道ほど確実です）')
          : '') +
        (moon.orbit.inclination
          ? off > 1
            ? about('（モナカの軌道面は、いまの軌道から ') +
              off.toFixed(1) +
              '° 傾いています。途中でもう一度、小さく噴いて移る行き方も探します）'
            : ''
          : tilt > 5
            ? '（傾斜角 ' + tilt.toFixed(1) + '°：0°に近いほどΔvが減ります）'
            : '') +
        (lack === null
          ? ''
          : '。行けます。回って帰るには、燃料があと 約 ' + Math.ceil(lack / 10) * 10 + ' m/s 要ります')
    );
  return lack === null ? made : {...made, lack: Math.ceil(lack / 10) * 10};
}
/** Why a search came to nothing, by what is missing: Δv against what the craft has, the orbit, or the moment. */
export function stepFailure(
  kind: MoonStepKind,
  f: Flight,
  o: OrbitState,
  plan: {deltaV: number; burn: {enough: boolean}} | null,
  message: string,
  goal: Satellite = MOON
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
    if (!passesMoon(o) && satelliteById(o.bodyId))
      return returnMissing(f, o, plan?.deltaV ?? null, lit) || message;
    return plan ? homeShort(f, o, plan.deltaV) : message;
  }
  const have = deltaVLeft(f),
    need = plan?.deltaV ?? (kind === 'departure' ? transferDeltaV(o, goal) : 0);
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
      ? '傾斜角 ' +
        tilt.toFixed(1) +
        named('° のこの軌道はモナカの道すじから外れています。0°に近づけると見つかります', goal)
      : o.eccentricity > 0.05
        ? named('軌道が細長く、いまのモナカの位置に合いません。先に円軌道化すると見つかります', goal)
        : named('この先2周ではモナカの位置に合いません。時間を進めてから、もう一度', goal))
  );
}
/** The node of the next step, made for this moment; throws with the reason when there is none. */
export function moonStepNode(
  f: Flight,
  o: OrbitState,
  wanted?: MoonStepKind,
  wish: Satellite = MOON
): ManeuverNodeRecord {
  const goal = nextStop(o, wish),
    planet = planetOfMoon(o.bodyId),
    kind = wanted ?? moonStep(f, o, goal).kind;
  let plan: LunarCapturePlan | LunarReturnPlan | LunarDeparturePlan | null = null;
  try {
    if (goal.parent === SUN.id && kind === 'departure' && o.bodyId === PRIMARY.id)
      return planetDepartureNode(f, o, goal, homeLead(f));
    if (o.bodyId === SUN.id) return fromSunNode(f, o, kind === 'return' ? PRIMARY : goal);
    if (planet && kind !== 'capture')
      return lunarReturnNode((plan = lunarReturnPlan(f, {targetPeriapsis: planet.guide.mend.aim})), f);
    if (kind === 'return' && satelliteById(o.bodyId)?.parent === SUN.id)
      return planetDepartureNode(f, o, PRIMARY, homeLead(f));
    if (kind === 'correction') return correctionNode(f, o, goal);
    if (kind === 'capture') return captureNode((plan = lunarCapturePlan(f, dv => burnAcross(f, dv))), f);
    if (kind === 'ellipse') {
      const at = satelliteById(o.bodyId);
      if (!at) throw Error('惑星の重力圏へ入ってから計画してください');
      plan = lunarCapturePlan(f, dv => burnAcross(f, dv), WIDE * at.sphereOfInfluence);
      return captureNode(plan, f);
    }
    if (kind === 'return') {
      if (!satelliteById(o.bodyId)) return comeDownNode(f, o);
      const search = {
        targetPeriapsis: returnAim(f),
        ...(passesMoon(o) ? {preparation: homeLead(f)} : {})
      };
      return lunarReturnNode((plan = lunarReturnPlan(f, search)), f);
    }
    return lunarDepartureNode((plan = lunarDeparturePlan(f, goal)), f);
  } catch (error) {
    throw Error(stepFailure(kind, f, o, plan, error instanceof Error ? error.message : String(error), goal));
  }
}
