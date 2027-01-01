// The flow of a flight around the instruments: the goal line under the status bar, the hints after
// lift-off (shown by ui-chrome.ts in its prompt), the one-time arrival in space, the result card when a
// flight ends (broken, landed, splashed down) with its next steps, and the restart entry of the flight
// menu. The texts and decisions come from flight-guide.ts and flight-result.ts; this module samples the
// flight four times a second and owns the three elements (#flightGoal, #flightResult, #restartFlight).
// Plain structure from existing classes: the look belongs to the stylesheets.
import {carriesLight} from './kompeito.js';
import {homeLine} from './kompeito-ui.js';
import {canRevert, KEEP, RECOVER, REVERT, revertButton} from './flight-menu.js';
import {untilText} from './map-rows.js';
import {turnover, turnoverWords} from './light-turnover.js';
import {fuelLeft, pushesWithLight} from './light-drive.js';
import {learnFrom, lessonFrom, teach, type Flown, type Lesson} from './flight-lesson.js';
import {mostFelt} from './felt.js';
import {beginTrack, comeSoFar, fallAhead, fallsBurning, followTrack, staysUp} from './fall-ahead.js';
import {
  AFTER_DISTANCE,
  formerFlights,
  keepFarthest,
  learned,
  recordOfCraft,
  keepFlight,
  THROWN,
  type Former
} from './flight-bests.js';
import {farWishes, kilometres, type FarWish} from './far-words.js';
import {LATE, LOOKED, shotCourse, shutDue, steerOf} from './shot-steer.js';
import {countLeanFrom, leanOf} from './flight-lean.js';
import {keyOf, onReckoned, reckon, reckoned} from './reckoning.js';
import {aim, forOrbit, isAway, onAim, putAway, reachedAim, takeAim, type Aim} from './aims.js';
import type {Wish} from './wishes.js';
import {
  brokeInAir,
  byHand,
  causeOf,
  followOverturn,
  lastPress,
  recordOf,
  tellCause,
  type Cause,
  type Overturn
} from './flight-record.js';
import {tornOff} from './test-flight.js';
import {pushesAhead, rcsState} from './rcs-keys.js';
import type {FailureOrigin} from './failure-events.js';
import {AZUKI, MOON, PRIMARY, SUN, SUN_FIRE, moonsOf, satelliteById, type Satellite} from './bodies.js';
import {boundFor, goodArrival, planetById} from './planet-mission.js';
import {passAhead} from './moon-leaving.js';
import * as T from 'three';
import {orbitCapability, type OrbitCapability} from './orbit-capability.js';
import {askWay, beginStep, noteOffer, putWayAside, restOffer, targetLeads, targetWay} from './target-line.js';
import {lightTo, type Offer, type Way as TargetWay} from './target-way.js';
import {worldTarget} from './world-target.js';
import {spec, typeOnly} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {bodyState, bodyUp, referenceBody} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import {heldByWeight} from './lift-check.js';
import {heatClock, hotGround} from './heat-clock.js';
import {keepWork, longestWork, SOUNDING, soundingReport, type SoundingReport} from './sounding.js';
import {surveyRow, updateSurveyDock} from './survey-album.js';
import {airText, soundingNews, soundingOf} from './sounding-text.js';
import {placeUnder} from './surface-point.js';
import {atmosphere} from './planet.js';
import {climbStability, DESIGN_LIMIT, straightUp} from './aero-stability.js';
import {availableEngineForce} from './descent.js';
import {isElectric} from './electric-motor.js';
import {solidUnspent, unfedEngines} from './resources.js';
import {suborbitalReason} from './ascent-readiness.js';
import {canControl, fleet} from './fleet.js';
import {isGone} from './gone.js';
import {blastsOf} from './grain-blast.js';
import {VESSEL_COLLISION} from './vessel-collision.js';
import {obstacleText, runwayObstacle} from './runway-sight.js';
import {runwaySelection} from './runway-selection.js';
import {RUNWAY, runwayApproach} from './runway-navigation.js';
import {builtLight} from './shape.js';
import {forecastText} from './home-forecast.js';
import {mountRunwaySign, showRunwaySign} from './runway-sign.js';
import {bodyDrag} from './body-drag.js';
import {liftOffOf, strengthOf, weightOf} from './craft-figures.js';
import {engineSubmersion} from './engine-medium.js';
import {stagePlan} from './staging.js';
import {recoveryStatus} from './vessel-recovery.js';
import {
  chuteStays,
  shipStays,
  guidePrompt,
  isDry,
  flightGoal,
  MOON_WARD,
  SPACE_ALTITUDE,
  type Sight,
  type GuideInput,
  type GuidePrompt,
  type Goal
} from './flight-guide.js';
import {
  everReached,
  keepMilestone,
  milestonesNow,
  recallMilestones,
  atMoon,
  greatest,
  milestoneNews,
  recordedMilestone,
  MILESTONES,
  type Milestone
} from './flight-milestones.js';
import {attitudeReading} from './attitude-state.js';
import {autopilotFlying, noOrbit} from './flight-readouts.js';
import {flownByHand, flyByHand, handRest, nodeTiming, noseOff} from './node-timing.js';
import {COACH_FROM} from './burn-coach.js';
import {maneuverUntouched, type ManeuverNodeRecord} from './maneuver-node.js';
import {chainOf} from './maneuver-chain.js';
import {climbAim, insertionRuns, judge, MOON_CLIMB, shotClimb} from './climb-coach.js';
import type {Way} from './shot-judge.js';
import {photograph} from './photo.js';
import {endMoonClimb, moonClimb} from './moon-climb-coach.js';
import {climbFigures, climbSteering, shotKey, nodeKey, type NamedKeys} from './steer-key.js';
import {hasCruiseHardware} from './cruise-pilot.js';
import {hangsFromChute} from './recovery.js';
import {comesHomeByChute} from './return-stages.js';
import {canopySinks} from './fallen-canopy.js';
import {flightOutcome, height, type Outcome, type Struck} from './flight-result.js';
import {named} from './body-names.js';
import {state} from './app-state.js';
import {$, notify, offerInToast} from './ui-common.js';
import {setText, setTitle} from './dom.js';
import {flightPanels} from './flight-panels.js';
import {dockingPilot} from './docking-ui.js';
import {lastStoppedAutopilot} from './autopilot-status.js';
import {
  canRestart,
  requestRestart,
  requestLeaveFlight,
  requestRevert,
  requestRecovery,
  launchSiteName
} from './launch-ui.js';
import {askChoice} from './choice-dialog.js';
import {hasQuickSave, requestQuickLoad} from './quick-save.js';
import {warpToBurn, warpToPoint, warpingToBurn, warpingToPoint} from './auto-warp-ui.js';
import {nextMoment, type Moment} from './next-moment.js';
import {turnSeconds} from './chain-flight.js';
import {homeStep, moonStep} from './moon-mission.js';
import {flyby, strandedBy, strandedWays} from './way-home.js';
import {airEntry, airLead} from './air-entry.js';
import {followEncounter} from './moon-encounter.js';
import {acceptsFlightKey, cameraFrameKey} from './flight-keyboard.js';
import {landingHere} from './lander-settings.js';
import {greatestDepth} from './dive-record.js';
import {placeText, touchedDown} from './landing-readout.js';
import {
  firstGoal,
  GOAL_PLACE,
  goalPlace,
  goalAfter,
  goalsDone,
  goalsNow,
  keepGoals,
  type FirstGoal,
  type Whereabouts
} from './first-goals.js';
import {ailsOf, tailOf} from './plane-ails.js';
import {tailRoom} from './gear-zone.js';
import {findings} from './craft-findings.js';
import {placeSight} from './runway-sight.js';
import {storageKey} from './app-id.js';
import {updateFlightControls} from './flight-controls.js';
import {refreshInstruments} from './instrument-tick.js';
import {whyNoseDown, whyStanding, type NoGo} from './no-go.js';
import {keyAxis, pitchKeys} from './flight-keyboard.js';
import {keys} from './flight-shared.js';
import {overWater, PRIMARY_ROTATION_PERIOD, shoreline} from './surface-frame.js';
/** The first goals that were reached in any flight, read once. */
let goals: Set<FirstGoal> | null = null;
const doneGoals = (): Set<FirstGoal> => {
  if (!goals)
    try {
      goals = goalsDone(localStorage);
    } catch {
      goals = new Set();
    }
  return goals;
};
/** What this module remembers about one flight (a vessel switch or a restored save starts afresh). */
interface Memory {
  /** The craft carries or carried a drive that pushes with light: its flight counts beside the others. */
  byLight?: boolean;
  startAltitude: number;
  /** Universal time at which the craft was last seen flying clear of the ground. */
  flyingAt?: number;
  maxAltitude: number | null;
  /** Both ends of its path have been above the air. */
  orbited: boolean;
  /** What the flight has reached, and the news of it that waits for the engine to stop. */
  reached: Set<Milestone> | null;
  /** Where a practice flight was put to begin with. */
  given: ReadonlySet<Milestone> | null;
  /** What the player had reached before this flight. */
  before: ReadonlySet<Milestone>;
  news: {text: string; since: number | null} | null;
  /** What its probe has done on another planet, as last seen; undefined before the first look. */
  sounding?: {moon: Satellite; stood: number; report: SoundingReport; starved: boolean} | null;
  /** The longest that one had worked there before this one (s). */
  longest?: number;
  /** The greatest speed over the ground (m/s): null where it was first seen under way. */
  fastest: number | null;
  /** The same against the Sun, on the way between the planets; and the greatest height over home (m), wherever it was. */
  bySun: number;
  farthest: number | null;
  /** The burn at the top of the climb runs (climb-coach.ts). */
  inserting: boolean;
  /** The nose is on its way back to where the climb wants it. */
  correcting: boolean;
  /** On the way up from the Moon's ground into an orbit about it. */
  leaving: boolean;
  /** The keys the hints have named. */
  named: NamedKeys;
  /** Since when (flight time) the nose stands off what the SAS holds by itself. */
  pushedSince: number | null;
  /** Since when (flight time) its engines burn and it stands all the same. */
  heavySince: number | null;
  /** The burn by hand whose engine was cut close to its end: what is left, and since when (universal time). */
  burnt: {node: ManeuverNodeRecord; left: number; at: number; done: boolean} | null;
  /** The map was opened in orbit. */
  mapSeen: boolean;
  /** What is missing for the way home, and when that was last worked out. */
  home: {
    stranded: GuideInput['stranded'];
    flyby: GuideInput['flyby'];
    homeBurn: GuideInput['homeBurn'];
    at: number;
  } | null;
  /** Where a path to the Moon's distance meets it, and when (performance.now()) that was last worked out. */
  moonward: {found: GuideInput['moonward']; body: Satellite | null; at: number} | null;
  /** The way between the planets, and when (performance.now()) that was last looked at. */
  voyage: {found: GuideInput['voyage']; at: number} | null;
  /** The plan the engine burns by hand. */
  burning: ManeuverNodeRecord | null;
  /** The view that is offered now, and those the pilot has looked at. */
  offered: Sight | null;
  viewed: Set<Sight>;
  /** Whether the automatic ascent could take over, and when (flight time) that was last worked out. */
  ascent: {ready: boolean; at: number} | null;
  /** What it was while it was whole: a wreck is judged as the craft it came from. */
  craft: 'rocket' | 'aircraft' | 'other' | null;
  /** Up in the air since the last time it stood or rolled. */
  aloft: boolean;
  /** Down again and rolling out: until it stands, or the throttle says it starts again. */
  rolling: boolean;
  /** The last other vessel it hit hard enough to break something. */
  struck: (Struck & {at: number}) | null;
  flew: boolean;
  chuteUsed: boolean;
  /** Since when (flight time) a key is held to no effect, and how the nose stood then. */
  held: {what: 'nose' | 'drive'; since: number; nose: number} | null;
  noGo: NoGo | null;
  /** Whether its parachutes alone would take it home, for its parts and their state. */
  byChute: {parts: Flight['parts']; states: string; can: boolean} | null;
  /** What such flights came to before this one, read once: this one is not among them, however often its card is shown. */
  former?: Former;
  /** It is one that is laid over above the thick air only. */
  lateShot?: boolean;
  /** That it does not come down any more has been written down for the hall. */
  toldGone?: string;
  /** How far this very craft had come before (m). */
  flown?: number;
  /** How far from straight up (degrees) it held its nose while it burnt, weighed by the time. */
  leant?: {up: T.Vector3; sum: number; time: number; at: number; high: {sum: number; time: number}};
  /** While it burnt: how far (m) it would have come with the engine shut there and then, at the best moment, and how high that was. */
  most?: {distance: number; height: number};
  /** Whether the engine is best shut, and when (flight time) that was last worked out. */
  shut?: {at: number; due: 'best' | 'last' | null; edge: boolean};
  /** It has driven on its wheels. */
  drove: boolean;
  /** No engine aboard has anything left to burn, as last looked at. */
  powerless?: boolean;
  /** The map was opened, wherever it was. */
  mapOpened?: boolean;
  /** Since when (flight time) it is out of the way it flew, or back in it: a rocket that turns over on its way up. */
  tumble?: Overturn;
  /** What first went wrong in the air, whenever that was: it gave way, or turned over; and when (performance.now()) that was seen. */
  loss?: {cause: Cause; seen: number; cut: boolean};
  /** How it does as a shot has been asked for. */
  judged?: boolean;
  /** Coming down on a moon, as last seen; and that its nearest point was told. */
  sinks?: boolean;
  passed?: boolean;
  /** It is, or was about to be, a shot over the ground. */
  far?: boolean;
  /** The way to turn has been shown since then (flight time). */
  turnTold?: number;
  /** The speed at which its wing breaks, for its parts and mass; and since when it was told to be near it. */
  breaks?: {parts: Flight['parts']; mass: number; speed: number};
  fast?: {told: number | null};
  /** When the craft came to rest (performance.now()), null while moving. */
  settledAt: number | null;
  /** When it was found broken. */
  crashedAt: number | null;
  /** The result card was shown (and possibly closed): it does not come back by itself. */
  resultShown: boolean;
  /** That of the end was: a craft that has landed may still be stopped by the heat there. */
  endShown?: boolean;
}
const memories = new WeakMap<Flight, Memory>();
function reachedEver(): Set<Milestone> {
  try {
    return everReached(localStorage);
  } catch {
    return new Set();
  }
}
function memory(f: Flight): Memory {
  let m = memories.get(f);
  if (!m) {
    m = {
      startAltitude: f.orbit?.altitude ?? 0,
      maxAltitude: null,
      fastest: f.time < 5 ? 0 : null,
      bySun: 0,
      farthest: f.time < 5 ? 0 : null,
      orbited: false,
      inserting: false,
      leaving: false,
      correcting: false,
      named: {lean: null, node: null},
      reached: null,
      given: null,
      before: reachedEver(),
      pushedSince: null,
      heavySince: null,
      news: null,
      mapSeen: false,
      burnt: null,
      ascent: null,
      home: null,
      moonward: null,
      voyage: null,
      burning: null,
      offered: null,
      viewed: new Set(),
      craft: null,
      aloft: false,
      rolling: false,
      struck: null,
      flew: false,
      chuteUsed: false,
      held: null,
      noGo: null,
      byChute: null,
      drove: false,
      settledAt: null,
      crashedAt: null,
      resultShown: false
    };
    memories.set(f, m);
    beginTrack(f);
  }
  return m;
}
/** What the flight had reached when this page first saw it: kept from before a reload, and in the records. */
function reachedBefore(f: Flight): Set<Milestone> {
  if (state.practiceSession) return new Set();
  const seat = f.parts.find(p => spec(p).control)?.id,
    records = (state.parkedWorld?.history ?? []).flatMap(e =>
      seat && e.partIds?.includes(seat) && e.universalTime <= f.universalTime
        ? (recordedMilestone(e) ?? [])
        : []
    );
  let kept: Milestone[] = [];
  try {
    kept = recallMilestones(f.vesselId, f.universalTime, localStorage);
  } catch {}
  return new Set([...records, ...kept]);
}
/** The views that are home, once it looks round from the ground of another planet. */
function viewsHome(f: Flight): GuideInput['views'] {
  const s = f.landed ? soundingOf(f) : null;
  return s ? {home: soundingReport(s).viewsHome, of: SOUNDING.views, starved: starved(f)} : undefined;
}
/** The electricity is gone: nothing is measured or sent. */
const starved = (f: Flight): boolean => f.landed && !((f.telemetry.power?.ratio ?? 1) > 0);
/** Says what the probe sends home, and keeps how long it worked. */
function followSounding(f: Flight, m: Memory): void {
  const s = f.crashed ? null : soundingOf(f),
    moon = satelliteById(s?.bodyId);
  if (!s || !moon) {
    const last = m.sounding;
    if (f.crashed && last && last.stood > 0 && m.longest === undefined) {
      try {
        m.longest = longestWork(last.moon.id, localStorage);
        if (!state.practiceSession && !m.byLight) keepWork(last.moon.id, last.stood, localStorage);
      } catch {
        m.longest = 0;
      }
    }
    if (!f.crashed) m.sounding = null;
    return;
  }
  const report = soundingReport(s),
    news = m.sounding === undefined ? null : soundingNews(m.sounding?.report ?? null, report, moon);
  m.sounding = {moon, stood: s.stood, report, starved: starved(f)};
  if (news) notify(news, 'milestone');
}
/** Adds what this moment proves; the greatest new one is told at once, or when the engine has stopped. */
function followMilestones(f: Flight, m: Memory): void {
  const o = f.orbit;
  if (!o) return;
  const first = m.reached === null,
    reached = (m.reached ??= reachedBefore(f)),
    fresh = milestonesNow({
      bodyId: o.bodyId,
      altitude: o.altitude,
      periapsis: o.periapsis,
      apoapsis: o.apoapsis,
      surfaceSpeed: f.telemetry.surfaceSpeed ?? 0,
      influence:
        o.body.sphereOfInfluence === undefined ? undefined : o.body.sphereOfInfluence - o.body.radius,
      landed: f.landed,
      crashed: f.crashed,
      place: f.landed ? placeUnder(f)?.id : undefined
    }).filter(k => !reached.has(k) && !m.given?.has(k));
  // A practice flight that begins in orbit has not earned it; any other was simply first seen there.
  if ((first && state.practiceSession) || byLight(f, m)) {
    m.given = new Set([...(m.given ?? []), ...fresh]);
    return;
  }
  for (const k of fresh) {
    reached.add(k);
    if (!state.practiceSession)
      try {
        keepMilestone(f.vesselId, f.universalTime, k, localStorage);
      } catch {}
  }
  const best = MILESTONES.findLast(k => fresh.includes(k));
  if (best && !first) m.news = {text: milestoneNews(best), since: null};
  // (What was reached on the way to a farther goal leaves that one standing.)
  if (fresh.includes('space')) reachedAim(['space']);
  if (fresh.includes('orbit')) reachedAim(['space', 'orbit']);
  if (fresh.some(k => atMoon(k)?.deed === 'landing')) reachedAim(['moon']);
  if (!m.news) return;
  // Not over a burn, and after the line that says the burn is done.
  const now = performance.now();
  if ((f.telemetry.engineForce?.lengthSq() ?? 0) > 1) m.news.since = null;
  else
    m.news.since ??= now + (best === 'orbit' || atMoon(best)?.deed === 'orbit' || f.throttle > 0 ? 1200 : 0);
  if (m.news.since !== null && now >= m.news.since) {
    notify(m.news.text, 'milestone');
    offerInToast('写真をとる', photograph);
    m.news = null;
  }
}
/** So near (m) to a moon that it fills a part of the picture. */
const SIGHT = 600000;
/** Past the lowest point of a pass by a moon: the moment for a picture. */
function followPass(f: Flight, m: Memory): void {
  const o = f.orbit,
    moon = o && !f.landed ? satelliteById(o.bodyId) : null,
    sinks = !!o && o.vertical < 0;
  if (moon && o && m.sinks && !sinks && !m.passed && o.altitude < SIGHT && !state.practiceSession) {
    m.passed = true;
    notify(named('モナカにいちばん近い所です（高度 ', moon) + height(o.altitude) + '）', 'milestone');
    offerInToast('写真をとる', photograph);
  }
  m.sinks = !!moon && sinks;
}
/** Seconds the nose must stay off before the air is blamed: a turn by hand needs some to settle. */
const PUSHED_FOR = 5;
/** How far (degrees) the air holds the nose off the attitude the SAS keeps; 0 while the pilot's own turn settles. */
function pushedOff(f: Flight, m: Memory): number {
  const reading = attitudeReading(f),
    off = reading?.pushed ? (reading.error ?? 0) : 0;
  if (off < 4) m.pushedSince = null;
  else m.pushedSince ??= f.time;
  return m.pushedSince !== null && f.time - m.pushedSince >= PUSHED_FOR ? off : 0;
}
/** The path about the Moon in one word; null outside its sphere. */
function moonPath(f: Flight): GuideInput['moon'] {
  const o = f.orbit;
  if (!o || !satelliteById(o.bodyId)) return null;
  if (f.landed || f.telemetry.groundContact) return 'landed';
  if (o.periapsis < 0) return 'falling';
  return o.eccentricity < 1 && o.body.radius + o.apoapsis < (o.body.sphereOfInfluence ?? Infinity)
    ? 'orbit'
    : 'passing';
}
/** Whether this flight is one of light, also after its drive is gone: it earns none of the ordinary milestones and bests. */
const byLight = (f: Flight, m: Memory): boolean => (m.byLight ||= carriesLight(f.parts));
/** The nose is within 25 degrees of the way back along the orbit. */
const facesBack = (f: Flight): boolean =>
  !!f.orbit &&
  new T.Vector3(0, 1, 0).applyQuaternion(f.q).dot(f.orbit.relativeVelocity) <
    -Math.cos((25 * Math.PI) / 180) * f.orbit.relativeVelocity.length();
/** Whether the automatic return would take it on without fuel: what the landing window asks as well. */
function returnsByChute(f: Flight, m: Memory): boolean {
  const states = [...f.chutes.values()].map(c => c.status).join();
  if (m.byChute?.parts !== f.parts || m.byChute.states !== states)
    m.byChute = {parts: f.parts, states, can: comesHomeByChute(f, referenceBody(f.pos, f.universalTime))};
  return m.byChute.can;
}
function chuteState(f: Flight): GuideInput['chute'] {
  const states = [...f.chutes.values()].map(c => c.status);
  if (!withChute(f)) return 'none';
  if (states.some(s => s === 'reefed' || s === 'open')) return 'open';
  if (states.some(s => s === 'armed')) return 'armed';
  return 'stowed';
}
/** Whether the craft can reach orbit as it was when first seen; asked once per flight. */
const orbitAnswers = new WeakMap<Flight, OrbitCapability | null>();
function orbitAnswer(f: Flight): OrbitCapability | null {
  let answer = orbitAnswers.get(f);
  if (answer === undefined) orbitAnswers.set(f, (answer = orbitCapability(f.parts, f.environment)));
  return answer;
}
function orbitReach(f: Flight): boolean {
  const answer = orbitAnswer(f);
  return !answer || answer.verdict === 'enough';
}
/**
 * Whether the automatic ascent could take over in flight, by what is quick to tell (once a second); its
 * own start looks closer and says why not.
 */
function ascentReady(f: Flight, m: Memory): boolean {
  if (m.orbited || !f.started || f.crashed || !orbitReach(f) || f.orbit?.bodyId !== 'planet') return false;
  if (!m.ascent || Math.abs(f.time - m.ascent.at) >= 1) {
    const air = atmosphere(f.orbit.altitude);
    m.ascent = {
      at: f.time,
      ready:
        f.orbit.energy < 0 &&
        !solidUnspent(f) &&
        suborbitalReason(f, availableEngineForce(f, air.density, air.pressure).length()) === null
    };
  }
  return m.ascent.ready;
}
/** What is missing for the way home, and what a pass by the Moon leaves open, worked out again after a second. */
function wayHome(f: Flight, m: Memory): Pick<GuideInput, 'stranded' | 'flyby' | 'homeBurn'> {
  if (!f.orbit || f.crashed || !f.started) return {stranded: null, flyby: null};
  if (!m.home || Math.abs(f.universalTime - m.home.at) >= 1)
    m.home = {
      at: f.universalTime,
      stranded: strandedBy(f, f.orbit),
      // A craft without a parachute was not made to come home: there the orbit is worth its whole fuel.
      flyby: withChute(f) ? flyby(f, f.orbit) : null,
      homeBurn: homeStep(f, f.orbit)?.state ?? null
    };
  const {stranded, flyby: pass, homeBurn} = m.home;
  return {stranded, flyby: pass, homeBurn};
}
const withChute = (f: Flight): boolean => f.parts.some(p => spec(p).parachute);
/** How long (ms) an answer about the Moon stands while the path changes under a burn. */
const MOONWARD_FOR = 1000;
/** Where a path that reaches the Moon's distance meets it (moon-encounter.ts remembers a coasting craft's). */
function moonward(f: Flight, m: Memory): GuideInput['moonward'] {
  const o = f.orbit;
  if (!o || o.bodyId !== PRIMARY.id || o.periapsis < SPACE_ALTITUDE || !(o.apoapsis > MOON_WARD)) {
    m.moonward = null;
    return undefined;
  }
  const now = performance.now();
  if (!m.moonward || now - m.moonward.at >= MOONWARD_FOR) {
    const pass = followEncounter(o),
      body = satelliteById(pass?.body.id);
    m.moonward = {
      at: now,
      found: pass && {
        meets: pass.enter !== null,
        altitude: pass.altitude,
        // What the map would put right (moon-mission.ts); under a burn nothing is decided yet.
        mend: f.throttle === 0 && moonStep(f, o, body ?? undefined).kind === 'correction'
      },
      body
    };
  }
  return m.moonward.found;
}
/** The way between the planets, looked at again after a second. */
function voyage(f: Flight, m: Memory): GuideInput['voyage'] {
  const o = f.orbit;
  if (!o || f.landed || f.crashed || !(o.bodyId === 'sun' || (o.energy >= 0 && o.vertical > 0))) return null;
  const now = performance.now();
  if (m.voyage && now - m.voyage.at < 1000) return m.voyage.found;
  const underWay = o.bodyId === 'sun',
    pass = passAhead(o),
    planet = pass && planetById(pass.body.id),
    bound = planet && boundFor(o, planet),
    to = !bound ? null : bound.body.id === PRIMARY.id ? 'home' : satelliteById(bound.body.id);
  let found: GuideInput['voyage'] = null;
  if (underWay || to) {
    // (Under light nobody waits for a window: its own button goes there. Lane F.)
    const good = (!!bound && goodArrival(bound)) || carriesLight(f.parts),
      step = !underWay || good ? null : to === 'home' ? homeStep(f, o) : moonStep(f, o, to ?? AZUKI);
    found = {
      to,
      arriveIn: bound?.enter != null ? bound.enter - f.universalTime : null,
      underWay,
      mend: !!step && !step.refusal && !step.planned,
      burns: underWay && o.periapsis < SUN_FIRE && o.vertical < 0
    };
  }
  m.voyage = {at: now, found};
  return found;
}
/**
 * The moon the flight is about: the one it is at, the one its plan or its path leads to, the one it comes from,
 * or the first.
 */
function aboutMoon(f: Flight, m: Memory): Satellite {
  const met = m.moonward,
    node = f.maneuver;
  return (
    satelliteById(f.orbit?.bodyId) ??
    (node?.departure && !node.complete ? satelliteById(node.departure.body) : null) ??
    (met?.body && (met.found?.meets || !m.reached?.size) ? met.body : null) ??
    atMoon(greatest(m.reached ?? new Set()))?.moon ??
    met?.body ??
    MOON
  );
}
/** Δv (m/s) past the end of a plan burnt by hand while the engine still runs. */
function overrun(f: Flight, m: Memory, thrusting: boolean, pending: boolean): number | undefined {
  const node = f.maneuver;
  if (!thrusting || !node || autopilotFlying()) m.burning = null;
  else if (pending) m.burning = node;
  if (!m.burning || m.burning !== node) return undefined;
  // What is left points backward: the engine has pushed past the end.
  const back = node.remaining.reduce((sum, v, axis) => sum + v * node.impulse[axis], 0) < 0;
  return node.complete || back ? Math.hypot(...node.remaining) : undefined;
}
/** The fall into the air that is ahead, and how the craft stands for it. */
function entry(f: Flight): Pick<GuideInput, 'airIn' | 'airLead' | 'retroOff' | 'tail'> {
  const ahead = f.orbit && airEntry(f.orbit);
  if (!ahead || !f.orbit) return {};
  const engine = f.parts.some(p => spec(p).thrust),
    shield = f.parts.some(p => spec(p).heatShield);
  return {
    airIn: ahead.wait,
    airLead: airLead(turnSeconds(f)),
    retroOff: noseOff(f, f.orbit.relativeVelocity.clone().negate()) ?? undefined,
    tail: engine ? (shield ? 'both' : 'engine') : shield ? 'shield' : 'base'
  };
}
/** Seconds the engine rests before a burn by hand that ended close enough counts as finished: a tap more still counts. */
const REST_TIME = 3;
/**
 * The clock of the plan that is burnt by hand. Once the coach takes it on, it is timed for the thrust the coach
 * asks for; cut close enough to its end it is finished, for the map and the sequence as for the coach.
 */
function handTiming(f: Flight, m: Memory): ReturnType<typeof nodeTiming> {
  const node = f.maneuver,
    timing = node && !node.complete ? nodeTiming(f) : null;
  if (!node || !timing || autopilotFlying()) return timing;
  if (!flownByHand(node)) {
    // The engine burns already, or the ignition is near and nobody else will do it.
    if (timing.ignitionIn > COACH_FROM || timing.overdue || !$('#orbitOverlay', 'section').hidden)
      return timing;
    flyByHand(node);
    return nodeTiming(f);
  }
  const close =
    f.throttle === 0 &&
    (f.telemetry.engineForce?.lengthSq() ?? 0) <= 1 &&
    timing.remaining < handRest(timing.total) &&
    !maneuverUntouched(node) &&
    timing.partial;
  if (!close) m.burnt = null;
  else if (m.burnt?.node !== node) m.burnt = {node, left: timing.remaining, at: f.universalTime, done: false};
  else if (f.universalTime - m.burnt.at >= REST_TIME) {
    m.burnt = {...m.burnt, left: timing.remaining, done: true};
    node.complete = true;
    return null;
  }
  return timing;
}
/** The take-off speed of each flown craft, worked out once for its parts: some milliseconds. */
const takeOffs = new WeakMap<readonly object[], ReturnType<typeof liftOffOf>>();
/**
 * The speed at which the stick is to be pulled: the workshop's own figure (craft-figures.ts), which knows whether the
 * tail can raise the nose. NaN for a craft that does not take off by itself.
 */
function takeOffSpeed(f: Flight): number {
  const off = takeOff(f);
  return off && off !== 'none' ? off.speed : NaN;
}
function takeOff(f: Flight): ReturnType<typeof liftOffOf> {
  let off = takeOffs.get(f.parts);
  if (off === undefined) {
    const weight = weightOf(f.parts);
    off = liftOffOf(f.parts, weight, (flow, density, sound) =>
      bodyDrag(f.bodyAerodynamics, new T.Quaternion(), flow, density, sound, weight.com)
    );
    takeOffs.set(f.parts, off);
  }
  return off;
}
/** How far (rad) the nose may have come up and still count as down. */
const STAYED = 0.05;
/** A key held to no effect: the stick back with the nose down, the drive of a car that stands. */
function followHeld(f: Flight, m: Memory): void {
  const ground = !f.crashed && (f.landed || !!f.telemetry.groundContact),
    pitch = keyAxis(keys, pitchKeys),
    speed = f.telemetry.surfaceSpeed ?? 0,
    nose = Math.asin(
      T.MathUtils.clamp(
        new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime)),
        -1,
        1
      )
    ),
    what =
      !ground || autopilotFlying() || !canControl(f)
        ? null
        : hasCruiseHardware(f) && pitch < 0 && speed > 25
          ? 'nose'
          : isCar(f) && pitch > 0 && speed < 0.5
            ? 'drive'
            : null;
  if (isCar(f) && ground && speed > 3) m.drove = true;
  // What was said stands until the craft does what it should.
  if (!ground || (m.noGo && m.held?.what === 'drive' && speed > 1)) m.noGo = null;
  if (!what) {
    m.held = null;
    return;
  }
  if (m.held?.what !== what || (what === 'nose' && nose > m.held.nose + STAYED)) {
    m.held = {what, since: f.time, nose};
    return;
  }
  const held = f.time - m.held.since;
  if (what === 'nose')
    m.noGo =
      whyNoseDown({
        held,
        speed,
        off: takeOff(f),
        scrapes: tailRoom(f.parts) < SCRAPES,
        tail: tailOf(f.parts).length > 0
      }) ?? m.noGo;
  else {
    const wheels = f.parts.filter(p => spec(p).wheel).length;
    m.noGo =
      whyStanding({
        held,
        brake: f.brake,
        driven: f.driveEnabled
          ? f.parts.filter(p => spec(p).poweredWheel && p.driveEnabled !== false).length
          : 0,
        touching: f.telemetry.contacts,
        wheels,
        power: (f.telemetry.power?.ratio ?? 1) > 0
      }) ?? m.noGo;
  }
}
/** Less room (rad) than this under the tail, and it touches before the nose is up. */
const SCRAPES = (6 * Math.PI) / 180;
/** It goes on wheels that drive it, whatever else pushes it, and has no wings: its goal is one on the ground. */
const rolls = (f: Flight): boolean =>
  !f.rocketAxes && !hasCruiseHardware(f) && f.parts.some(p => spec(p).poweredWheel);
const isCar = (f: Flight): boolean =>
  !f.rocketAxes && !f.parts.some(p => spec(p).thrust) && f.parts.some(p => spec(p).poweredWheel);
/** Whether this craft has moved on its wheels in this flight: the keys for it are known. */
export const hasDriven = (f: Flight): boolean => memory(f).drove;
/** Where the craft is as the first goals see it, and the next of them; worked out with the goal line. */
function whereabouts(f: Flight): Whereabouts {
  const to = (place: T.Vector3) => placeSight(f, place)?.distance ?? Infinity;
  return {
    sea: to(GOAL_PLACE.sea),
    coast: to(GOAL_PLACE.coast),
    altitude: f.orbit?.altitude ?? 0,
    over: overWater(f.pos, f.universalTime),
    shore: Math.max(0, shoreline(f.pos, f.universalTime).distance)
  };
}
const goalKind = (f: Flight): 'aircraft' | 'car' | null =>
  hasCruiseHardware(f) ? 'aircraft' : rolls(f) ? 'car' : null;
function followGoals(f: Flight, m: Memory): Pick<GuideInput, 'first' | 'car'> {
  const kind = goalKind(f);
  if (
    !kind ||
    byLight(f, memory(f)) ||
    state.practiceSession ||
    f.orbit?.bodyId !== 'planet' ||
    !['land', 'runway'].includes(f.environment)
  )
    return {car: kind === 'car'};
  const at = whereabouts(f),
    done = doneGoals(),
    fresh = f.crashed || (kind === 'aircraft' && !m.flew) ? [] : goalsNow(kind, at).filter(g => !done.has(g));
  if (fresh.length) {
    for (const g of fresh) done.add(g);
    keepGoals(done, localStorage);
    reachedAim(fresh);
    notify(GOAL_NEWS[fresh[fresh.length - 1]], 'milestone');
  }
  return {car: kind === 'car', first: firstGoal(kind, at, done)};
}
const GOAL_NEWS: Readonly<Record<FirstGoal, string>> = {
  high: '高度1000 mまで上がりました！',
  sea: '海の上に出ました！',
  coast: '海岸に着きました！'
};
/** What an aircraft on its wheels has to know: its brake, when the wing carries it, what stands in the way. */
function groundRun(f: Flight): Pick<GuideInput, 'braked' | 'liftSpeed' | 'runwayBlocked'> {
  const wheels = f.parts.some(p => spec(p).wheel),
    obstacle = runwayObstacle(f, fleet(f)),
    lift = wheels ? takeOffSpeed(f) : NaN;
  return {
    braked: wheels ? f.brake : null,
    ...(Number.isFinite(lift) ? {liftSpeed: lift} : {}),
    ...(obstacle ? {runwayBlocked: obstacleText(obstacle)} : {})
  };
}
/** Farther from the runway than this (m) an aircraft at rest is not back. */
const AWAY = 400;
/** What an aircraft from the runway is told of it: how long the automatic return takes, or how far off it stands. */
function runwayWords(f: Flight): Pick<GuideInput, 'homeTakes' | 'homeAtRisk' | 'awayFromRunway'> {
  if (f.environment !== 'runway' || f.orbit?.bodyId !== 'planet' || !hasCruiseHardware(f)) return {};
  if (!f.landed && !f.telemetry.groundContact) {
    const takes = flightPanels().cruisePanel.forecast();
    return takes ? {homeTakes: forecastText(takes), homeAtRisk: !!takes.warning} : {};
  }
  const at = runwayApproach(f.pos, f.universalTime, runwaySelection.end),
    distance = at ? Math.hypot(Math.max(0, at.remaining, -RUNWAY.length - at.remaining), at.crossTrack) : 0;
  return distance > AWAY ? {awayFromRunway: distance} : {};
}
/** How a landing roll begins and ends (Memory.rolling). */
function followRoll(f: Flight, m: Memory): void {
  const ground = f.landed || !!f.telemetry.groundContact;
  if (!ground && m.flew) m.aloft = true;
  if (ground && m.aloft) {
    m.aloft = false;
    m.rolling = true;
  }
  // At rest: told so by the goal line, or damaged and only still.
  const still = (f.telemetry.surfaceSpeed ?? 0) < 1 && (m.settledAt !== null || !!brokenNow(f, m));
  if (m.rolling && (still || f.throttle >= 0.5)) m.rolling = false;
}
/** A hit long before the break-up (s) did not cause it. */
const STRUCK_FOR = 60;
/** The hit that began the break-up; null when it came from something else, or the hit came after it. */
const struckBy = (failure: {time: number} | null, struck: Memory['struck']): Struck | null =>
  failure && struck && failure.time > struck.at - 0.1 && failure.time - struck.at < STRUCK_FOR
    ? struck
    : null;
/** Remembers whom the flown craft hits: the record of a failure does not say it. */
function watchCollisions(): void {
  VESSEL_COLLISION.onContact = e => {
    const f = state.flight;
    if (!f || e.speed <= VESSEL_COLLISION.impactSpeed || (e.a !== f.vesselId && e.b !== f.vesselId)) return;
    const other = fleet(f).find(v => v !== f && (v.vesselId === e.a || v.vesselId === e.b));
    // (A piece of itself that the air or the ground has torn off is no other vessel.)
    if (!other || tornOff(other.vesselName)) return;
    const m = memory(f);
    // What broke off flies among the pieces: the first hit is the news.
    if (m.struck && f.universalTime - m.struck.at < STRUCK_FOR) return;
    m.struck = {
      name: other.vesselName,
      speed: e.speed,
      parked: other.landed,
      // By its name, or, when one of them was renamed since, by the departure they share.
      own:
        (!!f.vesselName && other.vesselName.startsWith(f.vesselName + ' / ')) ||
        [f, other].every(v => v.parts.some(p => state.launchPartOrigins.has(p.id))),
      inSpace: !!f.orbit && f.orbit.altitude > f.orbit.body.atmosphereTop,
      at: f.universalTime
    };
  };
}
/** A rocket that has turned over on its way up through the air (flight-record.ts). */
function tumbled(f: Flight, m: Memory): boolean {
  if (!f.rocketAxes || f.landed || m.orbited || (m.maxAltitude ?? 0) >= SPACE_ALTITUDE) m.tumble = undefined;
  else m.tumble = followOverturn(recordOf(f), m.tumble ?? null);
  const over = !!m.tumble?.over;
  if (over && !m.loss) {
    const record = recordOf(f),
      at = f.universalTime;
    m.loss = {
      cause: {
        kind: 'tumble',
        at,
        speed: record.at(-1)?.speed ?? 0,
        ...(byHand(record, at) && {by: 'pull' as const})
      },
      seen: performance.now(),
      cut: false
    };
  }
  return over;
}
const TOLD_TURN = storageKey('told-turn');
/** How long (s) after lift-off, and how high (m), the way to turn is shown, until a turn was flown: once for a player. */
const TURN_TIP = {after: 60, for: 14};
function turnTip(f: Flight, m: Memory): boolean {
  const now = recordOf(f).at(-1);
  if (
    !now ||
    now.ground ||
    now.altitude < TURN_TIP.after ||
    now.stalled ||
    now.off > 15 ||
    !hasCruiseHardware(f) ||
    autopilotFlying()
  )
    return false;
  try {
    if (m.turnTold === undefined) {
      if (localStorage.getItem(TOLD_TURN)) return false;
      m.turnTold = f.time;
    }
    const done = f.time - m.turnTold > TURN_TIP.for || (now.top < 0.94 && now.pull > 0.3);
    if (done) localStorage.setItem(TOLD_TURN, '1');
    return !done;
  } catch {
    return false;
  }
}
/** Near the speed that breaks it (a share of it, by the push of the air), and how long (s) that is said by itself. */
const TOO_FAST = {share: 0.95, calm: 0.85, for: 8};
/** An aircraft near the speed at which a hard pull breaks its wing: said once, and again whenever it is pulled round there. */
function tooFast(f: Flight, m: Memory): GuideInput['tooFast'] {
  const now = recordOf(f).at(-1);
  if (!now || now.ground || now.auto || !hasCruiseHardware(f)) return null;
  if (m.breaks?.parts !== f.parts || Math.abs(m.breaks.mass / f.stats.mass - 1) > 0.1) {
    const weight = weightOf(f.parts);
    m.breaks = {parts: f.parts, mass: f.stats.mass, speed: strengthOf(f.parts, weight)?.speed ?? Infinity};
  }
  // (That speed is reckoned in the air at the sea; higher up it may be faster.)
  const share = Math.sqrt((2 * now.pressure) / 1.225) / m.breaks.speed,
    fast = (m.fast ??= {told: null});
  if (share < TOO_FAST.calm) fast.told = null;
  if (share < TOO_FAST.share) return null;
  if (Math.abs(now.side) > 0.5 || Math.abs(now.pull) > 0.5) return 'turn';
  fast.told ??= f.time;
  return f.time - fast.told < TOO_FAST.for ? 'fast' : null;
}
/** No engine of it is fed by a tank with anything in it, so that none will light. */
export function noneFed(f: Flight): boolean {
  const engines = f.parts.filter(p => spec(p).thrust && spec(p).thrustMedium !== 'water');
  if (!engines.length || f.lastThrust > 0) return false;
  const without = new Set(unfedEngines(f.parts, f.fuel).map(p => p.id));
  // (One whose tank is burnt out lacks no tank.)
  return engines.every(p => without.has(p.id) && !(f.started && f.networks.network.get(p.id)?.tanks.length));
}
/** Told to burn, and none of the engines that are lit gets any fuel. */
const unfed = (f: Flight): boolean => {
  if (!f.started || !(f.throttle > 0) || f.lastThrust > 0 || f.crashed) return false;
  const lit = f.parts.filter(p => spec(p).thrust && spec(p).thrustMedium !== 'water' && f.active.has(p.id)),
    without = new Set(unfedEngines(f.parts, f.fuel).map(p => p.id));
  // (One whose tank is burnt out lacks no tank.)
  return lit.length > 0 && lit.every(p => without.has(p.id) && !f.networks.network.get(p.id)?.tanks.length);
};
/** The screws are told to turn, and none of them is in the water the craft floats on. */
const screwsDry = (f: Flight): boolean => {
  if (!f.afloat || !f.started || !(f.throttle > 0.05)) return false;
  const screws = f.parts.filter(p => spec(p).thrustMedium === 'water' && f.active.has(p.id));
  return screws.length > 0 && screws.every(p => engineSubmersion(f, p) < 0.2);
};
/** Seconds an engine is given to come up to its thrust. */
const COMES_UP = 1.5;
function tooHeavy(f: Flight, m: Memory): GuideInput['tooHeavy'] {
  const held = f.started ? heldByWeight(f) : null;
  if (!held) m.heavySince = null;
  else m.heavySince ??= f.time;
  return m.heavySince !== null && f.time - m.heavySince >= COMES_UP ? held : null;
}
/** How long (ms) it is said that something gave way: long enough to be read, whatever the time warp. */
const LOSS_SAID = 15000;
/** What has just gone wrong, why, and what became of the thrust. */
const lossText = ({cause, cut}: NonNullable<Memory['loss']>): string =>
  tellCause(cause).replace(/。$/, '') + (cut ? ' · そのとき推力は0%になりました' : '');
/** Air that pushes so hard (Pa) breaks what is laid over in it. */
const HARD_AIR = 20000;
/** How the craft that flies is held for the farthest it bears; null for one who is not after distance, or while that is not known. */
/** Something broke, or it is out of control: one that has come round goes on as it was meant to. */
const lostNow = (m: Memory): boolean => !!m.loss && (m.loss.cause.kind !== 'tumble' || !!m.tumble?.over);
/** For a rocket without a parachute that has shot nowhere yet, and whose player has said nothing: what the hall told of it. */
function firstShot(f: Flight, m: Memory, wanted: Aim | null | undefined): GuideInput['farFirst'] {
  const parts = state.lastLaunch?.design.parts;
  if (
    !parts ||
    !f.rocketAxes ||
    (wanted && wanted !== 'far') ||
    withChute(f) ||
    formerOf(m).best.distance !== undefined
  )
    return undefined;
  const now = reckoned(parts);
  if (!now) reckon(parts);
  const best = now?.verdict?.best;
  return best && !now.verdict?.rough && best.range < Infinity
    ? {lean: best.lean, range: best.range, ...(best.late !== undefined && {late: best.late})}
    : undefined;
}
/** The keys do a quarter of what they do. */
const fineControl = (): boolean =>
  document.getElementById('precisionControl')?.getAttribute('aria-pressed') === 'true';
function shotWay(f: Flight, m: Memory, wanted: Aim | null | undefined): Way | null {
  const parts = state.lastLaunch?.design.parts;
  if (!parts || !f.rocketAxes || state.practiceSession || m.orbited || lostNow(m)) return null;
  if (wanted !== 'far' && (wanted || formerOf(m).thrown < AFTER_DISTANCE)) return null;
  const now = reckoned(parts);
  if (!now) reckon(parts, {than: 0});
  const best = now?.verdict?.best;
  return best && !now.verdict?.rough && best.range < Infinity ? learned(best, recordBy(parts)) : null;
}
const BENT = storageKey('told-bend');
/** How long (s) after lift-off it is said, once for a player, how a rocket is bent. */
const BEND_TIP = {from: 3, to: 14};
function bendTip(f: Flight): boolean {
  if (!f.rocketAxes || f.time < BEND_TIP.from || f.time > BEND_TIP.to || autopilotFlying()) return false;
  try {
    if (localStorage.getItem(BENT)) return false;
    if (f.time > BEND_TIP.to - 1) localStorage.setItem(BENT, '1');
    return true;
  } catch {
    return false;
  }
}
/** What the goal line has to know of one who is after distance. */
function shooting(f: Flight, m: Memory, wanted: Aim | null | undefined): Partial<GuideInput> {
  const way = shotWay(f, m, wanted);
  const {best, thrown} = formerOf(m),
    often = thrown >= AFTER_DISTANCE || wanted === 'far',
    farFirst = firstShot(f, m, wanted);
  return {
    ...(farFirst && {farFirst}),
    ...(often && best.distance !== undefined && {farBefore: best.distance}),
    ahead: fallAhead(f)?.distance ?? null,
    ...(often && {...shutNow(f, m), shooter: true, gone: f.started && staysUp(f)}),
    ...(way && {
      shotWay: {
        lean: way.lean,
        throttle: way.throttle,
        now: f.throttle,
        told: way.range,
        ...(way.stop !== undefined && {stop: way.stop}),
        ...(way.late !== undefined && {late: way.late}),
        steer: steerOf(f, way.lean, way.late !== undefined, fineControl()),
        fast: 0.5 * (f.telemetry.atmosphere?.density ?? 0) * (f.telemetry.surfaceSpeed ?? 0) ** 2 > HARD_AIR
      }
    }),
    shot: wanted === 'far' || (often && !wanted && !withChute(f))
  };
}
function guideInput(f: Flight, touch: boolean): GuideInput {
  const {maneuverPanel, orbitalPanel, landingPanel, cruisePanel} = flightPanels(),
    m = memory(f),
    next = stagePlan(f.parts).find(s => s.stage === f.stage + 1),
    timing = handTiming(f, m),
    push = f.telemetry.engineForce?.length() ?? 0,
    thrusting = push > 1,
    reachesOrbit = orbitReach(f),
    wanted = aimOf(),
    best = shotWay(f, m, wanted),
    engineReady = f.parts.some(
      p =>
        spec(p).thrust &&
        f.active.has(p.id) &&
        (isElectric(p) || !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) || 0) > 0.001))
    ),
    nextStage = next ? next.actions.filter(a => a.effective).map(a => a.kind) : [],
    figures = climbFigures(f),
    climb = {
      altitude: f.orbit?.altitude ?? 0,
      vertical: f.orbit?.vertical ?? 0,
      apoapsis: f.orbit?.apoapsis ?? 0,
      periapsis: f.orbit?.periapsis ?? 0,
      thrusting,
      reachesOrbit,
      uprightTo: straightUp(f)?.leanFrom,
      ...figures,
      ...(!forOrbit(wanted) && !m.leaving && {reachesOrbit: false}),
      inserting: m.inserting,
      dry: isDry({thrusting, engineReady, nextStage, stageAbove: figures.stageAbove}),
      throttled: f.throttle === 0,
      ...(m.leaving && !f.landed && !f.telemetry.groundContact
        ? {programme: MOON_CLIMB, guided: moonClimb(f, thrusting)}
        : {}),
      ...(best && {
        programme: shotClimb(best.lean, shotCourse(f), best.late === undefined ? undefined : LATE.height),
        reachesOrbit: true,
        uprightTo: undefined
      })
    };
  // (Counted from the straight up of its start only while it burns: far off the ground has turned away under it.)
  countLeanFrom(f, (best && thrusting && m.leant?.up) || null);
  const tilt = leanOf(f),
    asked = best && thrusting ? steerOf(f, best.lean, best.late !== undefined, fineControl()).press : null,
    steered = climbSteering(f, climb, touch, m.named),
    key = asked ? shotKey(f, asked === 'more', touch, m.named) : '',
    steering = key ? {...steered, leanKey: key} : steered,
    correcting = (m.correcting = judge(climbAim(climb), tilt, steering.heading, m.correcting) !== 'good');
  const powerless = !thrusting && !engineReady && !figures.stageAbove && !solidUnspent(f);
  // Nothing is left to burn anywhere: an open throttle is no thrust, and holds the fast time up for nothing.
  if (powerless && f.started && f.throttle > 0 && fuelLeft(f) < 0.0005 && f.parts.some(p => spec(p).thrust)) {
    f.throttle = 0;
    updateFlightControls(document, f);
  }
  m.powerless = powerless;
  return {
    rocket: f.rocketAxes,
    aircraft: hasCruiseHardware(f),
    fromHome: ['land', 'runway'].includes(f.environment) && f.orbit?.bodyId === 'planet',
    started: f.started,
    tooHeavy: tooHeavy(f, m),
    onGround: f.landed || !!f.telemetry.groundContact,
    crashed: f.crashed,
    rollingOut: m.rolling,
    ...(hasCruiseHardware(f) && (f.landed || f.telemetry.groundContact) ? groundRun(f) : {}),
    controllable: canControl(f),
    ...(solidUnspent(f) && {boosters: true}),
    ...(screwsDry(f) && {screwsDry: true}),
    piloted:
      maneuverPanel.active ||
      orbitalPanel.active ||
      landingPanel.active ||
      cruisePanel.active ||
      dockingPilot.active,
    ...climb,
    reachesOrbit,
    aim: wanted,
    passed: isAway,
    ...(f.rocketAxes && !state.practiceSession && shooting(f, m, wanted)),
    sas: f.sas ? f.sasMode : undefined,
    flown: m.flew,
    floating: f.afloat && isCar(f) && !f.parts.some(p => spec(p).thrustMedium === 'water'),
    bendTip: bendTip(f),
    speed: f.telemetry.surfaceSpeed ?? 0,
    powerless,
    returnsAlone: !powerless || !withChute(f) || returnsByChute(f, m),
    rammed: f.failureEvents.some(e => e.origin),
    aborted: lastStoppedAutopilot()?.done === false,
    engineReady,
    tilt,
    correcting,
    ...steering,
    nodeOff: noseOff(f) ?? undefined,
    nodeLeft: timing?.remaining,
    nodeTotal: timing?.total,
    nodePower: timing?.planThrottle,
    nodeDone:
      m.burnt?.done && m.burnt.node === f.maneuver
        ? {left: m.burnt.left, ago: f.universalTime - m.burnt.at}
        : null,
    warping: Number($('#warp', 'select').value) > 4,
    // The clock beside the navball, at the thrust that burns now.
    nodeTime: timing && push > 1 ? (timing.burnTime ?? (timing.remaining * f.stats.mass) / push) : undefined,
    nodeOver: overrun(f, m, thrusting, !!timing && timing.ignitionIn < COACH_FROM),
    nodeKey: timing?.direction ? nodeKey(f, timing.direction, touch, m.named) : undefined,
    nextStage,
    chute: chuteState(f),
    chuteStays: chuteStays(f.parts, f.stage),
    pushing: pushesAhead(rcsState(f)),
    shipStays: shipStays(f.parts, f.stage),
    facesBack: facesBack(f),
    chuteLost: !withChute(f) && f.failureEvents.some(e => spec(typeOnly(e.type)).parachute),
    planned: !!f.maneuver,
    pending: !!f.maneuver && !f.maneuver.complete,
    between: !timing && chainOf(f).later.length > 0,
    ignitionIn: timing ? (timing.onAlignment || timing.partial ? 0 : timing.ignitionIn) : undefined,
    pushedOff: pushedOff(f, m),
    reached: m.reached ?? undefined,
    before: m.before,
    ...(m.noGo && {noGo: m.noGo.text + ' · ' + m.noGo.help}),
    ...followGoals(f, m),
    fromMoon: [...(m.given ?? [])].some(k => ['orbit', 'landing'].includes(atMoon(k)?.deed ?? '')),
    moon: moonPath(f),
    ascending: orbitalPanel.active,
    landing: landingPanel.active,
    legs: f.parts.some(p => spec(p).landingLeg),
    clock: heatClock(f)?.left,
    views: viewsHome(f),
    measured: !f.landed && soundingOf(f) ? airText(f) : undefined,
    ...wayHome(f, m),
    moonward: moonward(f, m),
    voyage: voyage(f, m),
    about: aboutMoon(f, m),
    capturing: !!f.maneuver?.capture && !f.maneuver.complete,
    ...entry(f),
    viewed: m.viewed,
    orbited: m.orbited,
    mapSeen: m.mapSeen,
    mapOpened: m.mapOpened,
    tumbled: tumbled(f, m),
    ...(m.loss?.cause.kind === 'load' &&
      performance.now() - m.loss.seen < LOSS_SAID && {loss: lossText(m.loss)}),
    turnTip: turnTip(f, m),
    tooFast: tooFast(f, m),
    unfed: unfed(f),
    broken: !!brokenNow(f, m),
    ascentReady: ascentReady(f, m),
    maxAltitude: m.maxAltitude ?? 0,
    // At rest after losing parts to a failure is not "home safely".
    backHome: m.settledAt !== null && !brokenNow(f, m),
    ...runwayWords(f),
    touch
  };
}
/**
 * Down and at rest after a flight (or a hit on the ground that ended it before), as the tracking station judges a recovery, except that a throttle left
 * open on a craft whose engines no longer burn (an empty tank, a pod without an engine) does not count.
 */
function atRest(f: Flight, m: Memory) {
  if (f.crashed || !(m.flew || m.struck) || (f.telemetry.engineForce?.lengthSq() ?? 0) > 1) return null;
  return recoveryStatus({
    pos: f.pos,
    vel: f.vel,
    universalTime: f.universalTime,
    stats: f.stats,
    q: f.q,
    omega: f.omega,
    throttle: 0,
    environment: f.environment,
    parts: f.parts,
    crashed: f.crashed,
    time: f.time,
    landed: f.landed
  });
}
/** The hint for the prompt above the console once the craft has left the ground (ui-chrome.ts shows it). */
export function flightGuidePrompt(f: Flight, touch: boolean): GuidePrompt | null {
  followRoll(f, memory(f));
  // (By hand under light, towards a world: when to turn over. Lane F.)
  const runs = flightPanels().lightPanel.active ? null : turnoverWords(turnover(f), untilText);
  if (runs) return {key: '', text: runs, level: 'warn', first: true};
  const prompt = guidePrompt(guideInput(f, touch));
  memory(f).offered = prompt?.sight ?? null;
  return prompt;
}
/** The failure that began the break-up: the earliest of the last burst of failures on the controlled vessel. */
function firstFailure(f: Flight) {
  const events = [...(f.failureEvents ?? [])].sort((a, b) => a.time - b.time),
    last = events.at(-1);
  return last ? (events.find(e => last.time - e.time < 5) ?? last) : null;
}
/** What a stage that was let go did in all: it may have begun with a crumpled wall and ended with an explosion. */
const rammedBy = (f: Flight, origin: FailureOrigin): FailureOrigin =>
  f.failureEvents.some(e => e.origin?.blast) ? {...origin, blast: true} : origin;
/** The craft went with grains that went off: told so, whatever broke first. */
function exploded(f: Flight) {
  const blast = blastsOf(f).find(b => b.flown),
    parts = blast?.gone?.parts ?? f.parts;
  return blast && parts.length
    ? {
        ...{type: parts[0].type, cause: 'thermal' as const, speed: 0},
        origin: {by: 'light' as const, blast: true}
      }
    : null;
}
/** What broke this long (s) before the craft last flew was behind it: it flew on without the part. */
const FLEW_ON = 30;
/** The failure that ended the flight, or marred this landing; not one the craft flew on after. */
function brokenNow(f: Flight, m: Memory) {
  const failure = firstFailure(f);
  return failure && (f.crashed || !flewOn(failure.time, m.flyingAt)) ? failure : null;
}
/** It stands, still under control, and nothing went on touchdown but its heat shield; or its probe works on whatever went. */
const landedWithout = (f: Flight, m: Memory): boolean =>
  !f.crashed &&
  canControl(f) &&
  ((m.sounding?.stood ?? 0) > 0 ||
    f.failureEvents
      .filter(e => !flewOn(e.time, m.flyingAt))
      .every(e => e.cause === 'impact' && !e.origin && !!spec(typeOnly(e.type)).heatShield));
const flewOn = (failed: number, flying: number | undefined): boolean =>
  flying !== undefined && flying - failed > FLEW_ON;
/** A proposal as the line shows it: what an autopilot does has the buttons it always had. */
const goalOfWay = ({text, offer}: TargetWay): Goal => ({
  text,
  action:
    !offer || offer.act === 'light'
      ? null
      : offer.act === 'ascent' || offer.act === 'home'
        ? offer.act
        : offer.act === 'land'
          ? 'moon'
          : 'step',
  ...(offer && {label: offer.label}),
  done: false
});
/** Under this width (px) the goal and its button have one line only with the shorter words. */
const NARROW = 1400,
  /** A phone held upright. */
  UPRIGHT = 480;
const MOMENT_TIP =
  '時間を進め、手前で1倍へ戻します。もう一度押すか、時間倍率を変えると止まります。操縦キーを押している間は1倍です';
/** What the player is out for; undefined on a practice, which has a goal of its own. */
const aimOf = (): Aim | null | undefined =>
  state.practiceSession
    ? undefined
    : // (Whoever goes to a world wants the orbit on the way there, and is shown the way into it.)
      targetLeads(state.flight) && satelliteById(worldTarget(state.flight)?.id)
      ? 'moon'
      : targetLeads(state.flight) && state.flight?.navigationTarget
        ? 'orbit'
        : aim();
const firing = (f: Flight): boolean => (f.telemetry.engineForce?.lengthSq() ?? 0) > 1;
/** How a craft hangs under its parachutes: null while none carries it. */
function chuteFall(f: Flight): {open: boolean; falling: number} | null {
  const states = [...f.chutes.values()].map(c => c.status);
  return hangsFromChute(f)
    ? {open: states.includes('open'), falling: Math.max(0, -(f.orbit?.vertical ?? 0))}
    : null;
}
/** What the hall has foreseen of the design that flies here. */
function foreseen(m: Memory): Set<string> {
  const parts = state.lastLaunch?.design.parts;
  if (!parts || !canRevert()) return new Set();
  return new Set([
    ...findings().flatMap(f => f.id ?? []),
    ...(m.craft === 'aircraft' ? ailsOf(parts).map(a => a.id) : [])
  ]);
}
/** What this flight tells of its design; nothing on a practice, and of a craft that did not leave from here. */
function flownBy(
  f: Flight,
  m: Memory,
  {fromHome}: GuideInput,
  cause: Cause | null
): {flown: Flown; of: ReadonlySet<string>} | null {
  const last = state.lastLaunch,
    broke = cause?.broke ?? firstFailure(f);
  // (Hit by its own stage: that is no matter of the design.)
  if (!last || state.practiceSession || !canRevert() || broke?.origin) return null;
  const parts = last.design.parts;
  return {
    flown: {
      rocket: m.craft === 'rocket' && fromHome && !m.reached?.size,
      flew: m.flew,
      cause: cause && {
        kind: cause.kind,
        byHand: cause.kind === 'tumble' && !!cause.by,
        what: tellCause(cause)
      },
      failure: broke && {
        type: broke.type,
        cause: broke.cause,
        speed: broke.speed,
        part: last.origins.get(broke.partId)
      },
      chuteUsed: m.chuteUsed,
      maxAltitude: m.maxAltitude ?? 0,
      ...(wasThrown(f, m, !!broke) && {
        thrown: {distance: comeSoFar(f)?.distance ?? 0, before: formerOf(m).last.distance}
      }),
      mass: weightOf(parts).mass
    },
    of: new Set(parts.map(p => p.id))
  };
}
/** The wing of the design that broke, and whether it has a tank to make longer: what the hall can change after this. */
function changeable(failure: {type: string; partId: string} | null): {
  design: boolean;
  tank: boolean;
  wing?: string;
  lightWing?: boolean;
} {
  const last = state.lastLaunch;
  if (!last || !canRevert()) return {design: false, tank: false};
  const {parts} = last.design,
    id = failure ? last.origins.get(failure.partId) : undefined,
    part = parts.find(p => p.id === id);
  return {
    design: true,
    tank: parts.some(p => p.shape?.kind === 'body' && !!spec(p).fuel),
    ...(part && spec(part).wing && {wing: part.id, lightWing: builtLight(part)})
  };
}
/** How long (ms) the place where a shot has hit is seen before the card. */
const SEEN = 5000;
/** The kind of craft whose flights are compared. */
const kindOfCraft = (m: Memory) => m.craft ?? 'other';
/** What such flights came to before this one. */
function formerOf(m: Memory): Former {
  // (Which kind of craft it is shows at the first look round.)
  if (!m.craft) return {last: {}, best: {}, thrown: 0};
  if (!m.former)
    try {
      m.former = formerFlights(kindOfCraft(m), localStorage);
    } catch {
      m.former = {last: {}, best: {}, thrown: 0};
    }
  return m.former;
}
/** After distance: he has said so, has shot far before, or this one went far (or was about to) with nothing to slow it. */
function shootsFar(f: Flight, m: Memory): boolean {
  if (kindOfCraft(m) !== 'rocket' || m.orbited || m.chuteUsed || state.practiceSession) return false;
  if (aim()) return aim() === 'far';
  m.far ||=
    formerOf(m).thrown > 0 || Math.max(comeSoFar(f)?.distance ?? 0, fallAhead(f)?.distance ?? 0) > THROWN;
  return m.far;
}
/** Whether the hall sees nothing to change of the design that flew: straight up it does not turn over. */
function holdsUpright(): boolean {
  const parts = state.lastLaunch?.design.parts;
  return !!parts && (climbStability(parts)?.worst.share ?? 0) <= DESIGN_LIMIT;
}
/** The judgement of its design is asked for on the way: the card has it by the time it comes down. */
function askJudgement(f: Flight, m: Memory): void {
  const parts = state.lastLaunch?.design.parts;
  if (m.judged || !parts || !m.flew || !canRevert() || !shootsFar(f, m)) return;
  m.judged = true;
  reckon(parts, {than: 0});
}
function recordBy(parts: readonly FlightPart[]): ReturnType<typeof recordOfCraft> {
  try {
    return recordOfCraft(keyOf(parts), localStorage);
  } catch {
    return null;
  }
}
/** What would have carried it farther, most first, by the design it was; while that is worked out, that it is. */
function fartherWishes(m: Memory, went: number): FarWish[] {
  const parts = state.lastLaunch?.design.parts,
    now = parts && reckoned(parts);
  if (!parts || !canRevert()) return [];
  // (Read once: this flight is not among them, however often its card is shown.)
  const flown = (m.flown ??= recordBy(parts)?.far ?? 0),
    late = now?.verdict?.best?.late !== undefined,
    leant = leantBy(m, late);
  m.lateShot = late;
  if (!now?.verdict || now.verdict.rough || (!now.done && !now.better?.length))
    return [{how: PENDING, label: ''}];
  // (What is known already is told; more may come.)
  if (!now.done)
    return [...farWishes(now.verdict, now.better, went, leant, flown).slice(0, 1), {how: PENDING, label: ''}];
  return farWishes(now.verdict, now.better, went, leant, flown);
}
const PENDING = '計算中…';
/** How far from straight up it was held while it burnt (degrees). */
const leantBy = (m: Memory, late: boolean): number | null => {
  const part = late ? m.leant?.high : m.leant;
  return part && part.time > 3 ? part.sum / part.time : null;
};
/** Above this height (m) a shot that went straight up through the thick air has been laid over. */
const LAID_HIGH = 32000;
/** A part that has given way to the air is noted as it does. */
function followBreaks(f: Flight, m: Memory): void {
  if (m.loss?.cause.kind === 'load' || f.landed || f.telemetry.groundContact) return;
  const event = f.failureEvents.find(e => e.cause === 'structural' && !e.origin);
  if (event)
    m.loss = {
      // (What turned over first and then broke has turned over.)
      cause: m.loss && m.loss.cause.at < event.time - 0.5 ? m.loss.cause : brokeInAir(recordOf(f), event),
      seen: performance.now(),
      cut: f.throttle === 0
    };
}
/** A shot that does not come down has no card: the hall hears of it all the same. */
function followGone(f: Flight, m: Memory): void {
  const last = state.lastLaunch,
    moon = satelliteById(f.orbit?.bodyId);
  if (!last || state.practiceSession || (f.lastThrust ?? 0) > 0 || !staysUp(f) || !m.flew || !shootsFar(f, m))
    return;
  // (That it has come to a moon is worth another word.)
  if (m.toldGone && !(moon && m.toldGone !== moon.id)) return;
  m.toldGone = moon ? moon.id : 'gone';
  teach(
    {
      id: 'gone',
      text: moon
        ? named('モナカまで行きました。地面には当たっていません', moon)
        : '母星に落ちてこない道すじに乗りました',
      parts: []
    },
    new Set(last.design.parts.map(p => p.id))
  );
}
/** Below this height (m) nobody shuts the engine of a shot; and so far (m) it has to carry by then. */
const SHUT_FROM = 25000,
  SHUT_WORTH = 100000,
  /** While it turns faster (rad/s) the place where it comes down says nothing. */
  SHUT_TURNS = 0.1;
/** The moment to shut the engine of a shot: it carries as far as was reckoned, or every second more brings it down nearer. */
function shutNow(f: Flight, m: Memory): Partial<GuideInput> {
  if (
    !m.most ||
    m.most.distance < SHUT_WORTH ||
    !(f.lastThrust > 0) ||
    (f.orbit?.altitude ?? 0) < SHUT_FROM ||
    f.omega.length() > SHUT_TURNS
  )
    return {};
  if (!m.shut || f.time < m.shut.at || f.time - m.shut.at >= 1) {
    const ahead = fallsBurning(f, LOOKED);
    m.shut = {at: f.time, due: shutDue(ahead), edge: ahead[0] === null};
  }
  const now = fallAhead(f)?.distance ?? null,
    {due, edge} = m.shut;
  // (The last moment is past, and it may still come down: the hint does not go out just then.)
  if (now !== null && edge) return {shutNow: now, shutEdge: true};
  if (!due || now === null) return {};
  return {
    shutNow: now,
    ...(due === 'last' && {shutLast: true}),
    // (The best is behind it: that is said, not that it is here.)
    ...(now < m.most.distance * 0.98 && {shutPassed: m.most.distance})
  };
}
/** That it burnt past the moment that would have carried it farthest, and what came of that; '' where it did not. */
function pastBest(f: Flight, m: Memory, went: number | undefined): string {
  if (!m.most || m.orbited || !went || went > m.most.distance * 0.7) return '';
  const turned = Math.round((f.time / PRIMARY_ROTATION_PERIOD) * 360);
  return (
    '高度 ' +
    height(m.most.height) +
    ' でエンジンを止めていれば、' +
    kilometres(m.most.distance) +
    ' 先でした。そのあとも噴いて 高度 ' +
    height(m.maxAltitude ?? 0) +
    (turned >= 30
      ? ' まで上がり、落ちてくるまでに 母星が ' + turned + '° 回りました。'
      : ' まで上がりました。')
  );
}
/** How the nose is held on the way up through the air, against the straight up of the start. */
function followLean(f: Flight, m: Memory): void {
  if (!f.rocketAxes || !f.orbit || f.orbit.bodyId !== 'planet') return;
  if (!m.leant) {
    if (f.time < 5)
      m.leant = {up: bodyUp(f.pos, f.universalTime), sum: 0, time: 0, at: f.time, high: {sum: 0, time: 0}};
    return;
  }
  const passed = f.time - m.leant.at;
  m.leant.at = f.time;
  if (passed > 0 && passed < 30 && f.lastThrust > 0 && (f.telemetry.surfaceSpeed ?? 0) > 60) {
    const lean = T.MathUtils.radToDeg(new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(m.leant.up)),
      parts = [m.leant, ...((f.orbit.altitude ?? 0) > LAID_HIGH ? [m.leant.high] : [])];
    for (const part of parts) {
      part.sum += lean * passed;
      part.time += passed;
    }
    const ahead = (f.orbit.altitude ?? 0) > SHUT_FROM ? fallAhead(f) : null;
    if (ahead && ahead.distance > (m.most?.distance ?? 0))
      m.most = {distance: ahead.distance, height: f.orbit.altitude};
  }
}
/** Shot far off and hit, with nothing to slow it: what one does who is after distance. */
const wasThrown = (f: Flight, m: Memory, hit: boolean): boolean =>
  hit && kindOfCraft(m) === 'rocket' && !m.orbited && !m.chuteUsed && (comeSoFar(f)?.distance ?? 0) > THROWN;
/** How far from its start over the ground, how fast at the most, and how fast at the end. */
function figuresAtEnd(f: Flight, m: Memory, failure: {cause: string; speed: number; time: number} | null) {
  const record = recordOf(f),
    home = f.orbit?.bodyId === 'planet',
    // (What came down and rolls or lies there has its last speed in the air behind it.)
    end = failure ? record.findLast(k => k.at <= failure.time) : (record.findLast(k => !k.ground) ?? null);
  return {
    // (Once round the planet the ground it has passed says nothing any more.)
    ...(!m.orbited && comeSoFar(f)),
    // (Out of home's gravity, or at another world.)
    ...([...(m.reached ?? [])].some(k => atMoon(k)) || (m.farthest ?? 0) > PRIMARY.sphereOfInfluence
      ? {voyage: {farthest: m.farthest, bySun: m.bySun}}
      : {}),
    ...(m.fastest !== null && {
      fastest: Math.max(m.fastest, failure?.cause === 'impact' ? failure.speed : 0)
    }),
    // (Of a flight that was seen from its start.)
    ...(m.fastest !== null && {felt: mostFelt(f) ?? undefined}),
    ...(failure?.cause === 'impact' ? {last: failure.speed} : end ? {last: end.speed} : {}),
    onWater: home && overWater(f.pos, f.universalTime)
  };
}
export function mountFlightFlow(): void {
  watchCollisions();
  const hud = $('#flightHud', 'div'),
    goal = document.createElement('div'),
    goalText = document.createElement('span'),
    goalAction = document.createElement('button'),
    goalTake = document.createElement('button'),
    goalLeave = document.createElement('button'),
    momentWarp = document.createElement('button'),
    more = document.createElement('button'),
    card = document.createElement('section'),
    restart = document.createElement('button');
  goal.id = 'flightGoal';
  goal.setAttribute('role', 'status');
  goal.hidden = true;
  goalAction.hidden = goalTake.hidden = goalLeave.hidden = momentWarp.hidden = true;
  goalTake.className = 'take';
  goalTake.textContent = 'めざす';
  goalTake.title = '目標にして、あとどれだけかを数えます';
  goalLeave.className = 'leave';
  goalLeave.textContent = '×';
  goalTake.onclick = () => {
    if (offeredAim) takeAim(offeredAim);
    goalTake.blur();
  };
  // The target's: what else one could do, and where else one could go.
  let way: TargetWay | null = null;
  more.className = 'more';
  more.hidden = true;
  more.onclick = () => {
    more.blur();
    if (state.flight) askWay(state.flight, way, follow);
  };
  goalLeave.onclick = () => {
    if (way && state.flight) {
      putWayAside(state.flight, way);
      goalLeave.blur();
      refreshInstruments();
      return;
    }
    const now = offeredAim ?? aim();
    if (now) putAway(now);
    goalLeave.blur();
  };
  momentWarp.id = 'nextMoment';
  goal.append(goalText);
  mountRunwaySign(goal, hud);
  // (A trip to another world, for a craft that carries the light drive. Lane F.)
  const {lightPanel, tetherPanel} = flightPanels();
  goal.append(goalTake, goalAction, lightPanel.button, more, ...tetherPanel.buttons, momentWarp, goalLeave);
  card.id = 'flightResult';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', '飛行の結果');
  card.hidden = true;
  hud.append(goal);
  // On the body, above every HUD box: on a phone the stage box covered the card's close button.
  document.body.append(card);
  restart.id = 'restartFlight';
  restart.textContent = '発射前からやり直す';
  restart.title = '出発の直前にもどって、同じ機体でもう一度飛びます';
  $('#back', 'button').after(restart);
  const revert = revertButton('revertFlight');
  $('#back', 'button').before(revert);
  const restartNow = () => {
    card.hidden = true;
    requestRestart(restart);
  };
  restart.onclick = () => {
    const f = state.flight;
    if (!f || f.crashed || !f.started) restartNow();
    else
      askChoice(
        '発射前からやり直しますか？',
        ['出発の直前にもどります。この飛行でしたことは取り消されます。'],
        [{label: 'やり直す', primary: true, run: restartNow}, {label: '飛行をつづける'}]
      );
  };
  // The view was turned: the hint that offered it has done its work.
  window.addEventListener('keydown', e => {
    const f = state.flight;
    if (e.code !== cameraFrameKey || !f || state.atCenter || !acceptsFlightKey(e.target, e.code)) return;
    const {offered, viewed} = memory(f);
    if (offered) viewed.add(offered);
  });
  /** Draws the card anew once what it waits for is known. */
  let renew: (() => void) | null = null;
  onReckoned(() => renew?.());
  let goalRun: (() => void) | null = null,
    offeredAim: Aim | null = null;
  onAim(refreshInstruments);
  /** Why an offer could not begin, and until when (performance.now()) the line says so. */
  let refused: {text: string; until: number} | null = null;
  const begin = (panel: {begin(): string}, yes: string, no: string) => {
    // One window at a time beside the flight.
    const {orbitalPanel, landingPanel, cruisePanel} = flightPanels();
    for (const other of [orbitalPanel, landingPanel, cruisePanel]) if (other !== panel) other.close();
    const why = panel.begin();
    goalAction.blur();
    refused = why ? {text: no + '：' + why, until: performance.now() + 12000} : null;
    notify(
      refused
        ? refused.text
        : yes +
            (landingPanel.sheds && '。' + landingPanel.sheds) +
            '。操縦キーを押すと、いつでも自分の操縦にもどります',
      refused ? 'warn' : undefined
    );
    refreshInstruments();
  };
  goalAction.onclick = () => {
    if (state.flight && way?.offer) noteOffer(state.flight, way.key);
    goalRun?.();
  };
  /** What a press begins of the target's proposals. */
  const follow = (offer: Offer) => {
    const f = state.flight;
    if (!f) return;
    const {orbitalPanel, landingPanel} = flightPanels();
    if (way) noteOffer(f, way.key);
    if (offer.act === 'ascent') begin(orbitalPanel, '自動で軌道へ向かいます', '自動で軌道へは行けません');
    else if (offer.act === 'land') begin(landingPanel, '自動で着陸します', '自動では着陸できません');
    else if (offer.act === 'home') begin(landingPanel, '自動で帰ります', '自動では帰れません');
    else if (offer.act === 'light') lightPanel.ask(lightTo(offer));
    else {
      const why = beginStep(f, offer);
      if (why && way) restOffer(f, way.key, 12000);
      refused = why ? {text: why, until: performance.now() + 12000} : null;
      if (why) notify(why, 'warn');
      refreshInstruments();
    }
  };
  const showGoal = (shown: Goal | null, status: string | null) => {
    const text = status ?? shown?.text ?? '',
      offered = document.getElementById('autopilotBar'),
      // Stopped just now, the ascent offers its 再開 above the console: one way in is enough. (What has ended well hides nothing.)
      action =
        status ||
        (shown?.action === 'ascent' && offered?.hidden === false && offered.dataset.kind === 'stopped')
          ? null
          : (shown?.action ?? null),
      label = action
        ? {
            step: shown?.label ?? '',
            ascent: '自動で軌道へ',
            landing: '着陸アシスト',
            home: '自動で帰る',
            moon: '自動で着陸',
            back: '戻って変える',
            stranded: document.body.classList.contains('touch') ? 'できること' : 'これからできること'
          }[action]
        : '';
    if (goal.hidden !== !(text || label)) goal.hidden = !(text || label);
    offeredAim = status ? null : (shown?.offer ?? null);
    if (goalTake.hidden !== !offeredAim) goalTake.hidden = !offeredAim;
    // What was taken can be left again, as what is offered can be put away.
    const leave = !!text && !status && !state.practiceSession && (!!way || !!offeredAim || !!aim());
    if (goalLeave.hidden !== !leave) goalLeave.hidden = !leave;
    setTitle(
      goalLeave,
      way?.offer
        ? 'この提案をしまう（▾ でまた出せます）'
        : offeredAim
          ? 'しまう（組立棟の「?」でまた出せます）'
          : 'この目標をやめる'
    );
    setText(goalText, text);
    if (goal.classList.contains('done') !== !!shown?.done) goal.classList.toggle('done', !!shown?.done);
    if (goalAction.hidden !== !label) goalAction.hidden = !label;
    setText(goalAction, label);
    goal.classList.toggle('short', !!label && (text.length < 14 || action === 'stranded'));
    // A press begins it: the pilot takes over at once, and the window with its numbers opens beside the flight.
    goalRun =
      action === 'ascent'
        ? () => {
            // (Who asks for the way into an orbit is out for one.)
            if (!forOrbit(aimOf()) && !satelliteById(state.flight?.orbit?.bodyId)) takeAim('orbit');
            begin(flightPanels().orbitalPanel, '自動で軌道へ向かいます', '自動で軌道へは行けません');
          }
        : action === 'landing'
          ? () =>
              begin(
                flightPanels().cruisePanel,
                '自動で滑走路へもどって着陸します',
                '着陸アシストは始められません'
              )
          : action === 'home' || action === 'moon'
            ? () =>
                begin(
                  flightPanels().landingPanel,
                  action === 'home' ? '自動で帰ります' : '自動で着陸します',
                  action === 'home' ? '自動では帰れません' : '自動では着陸できません'
                )
            : action === 'step'
              ? () => way?.offer && follow(way.offer)
              : action === 'stranded'
                ? askStranded
                : action === 'back'
                  ? goBack
                  : null;
  };
  /** The moment the button offers, and the one its warp is on the way to. */
  let offered: Moment | null = null,
    under: Moment | null = null;
  const underway = (f: Flight): boolean =>
    !!under && (under.point ? warpingToPoint() === under.point : warpingToBurn() === f.maneuver);
  momentWarp.onclick = () => {
    const f = state.flight;
    momentWarp.blur();
    if (!f) return;
    if (flightPanels().cruisePanel.passenger) {
      hurry(Number($('#warp', 'select').value) > 1 ? 1 : HURRY);
      showMoment(f);
      return;
    }
    if (underway(f)) {
      if (under?.point) warpToPoint(null);
      else if (f.maneuver) warpToBurn(f.maneuver);
      under = null;
    } else if (offered?.refusal) notify(offered.refusal);
    else if (offered) {
      under = offered;
      // (An open throttle on empty tanks burns nothing, and holds the fast time up.)
      if (offered.kind === 'fall' && f.throttle) {
        f.throttle = 0;
        updateFlightControls(document, f);
      }
      if (under.point) {
        under.point.arrived = text => notify(text);
        warpToPoint(under.point);
      } else if (f.maneuver) warpToBurn(f.maneuver);
    }
    showMoment(f);
  };
  /** The fastest time in which every step is flown: what an aircraft that is flown home by itself can take. */
  const HURRY = 4;
  /** The player has asked for it: it ends when the landing begins. */
  let hurried = false;
  function hurry(level: number): void {
    const warp = $('#warp', 'select');
    hurried = level > 1;
    if (warp.value === String(level)) return;
    warp.value = String(level);
    warp.dispatchEvent(new Event('change', {bubbles: true}));
  }
  const warpBox = document.getElementById('flightQuickNav');
  let laidOut = '';
  /** The height of one row of chips (px). */
  const ONE_ROW = 28;
  /** Room for the goal: right of the box with the warp; on a phone the orbit rows stand under it (flow.css). */
  function layGoal(): void {
    const touch = document.body.classList.contains('touch'),
      foot = touch && !goal.hidden ? goal.offsetTop + goal.offsetHeight : 0,
      shift = touch
        ? 0
        : Math.max(
            0,
            (warpBox?.getBoundingClientRect().right ?? 0) + 8 - (innerWidth - goal.offsetWidth) / 2
          ),
      // (More chips than one row holds push it down.)
      chips = Math.max(0, (document.getElementById('flightStatusBar')?.offsetHeight ?? 0) - ONE_ROW),
      next = [foot, shift, chips].map(Math.round).join(' ');
    if (next === laidOut) return;
    laidOut = next;
    document.body.style.setProperty('--goal-foot', Math.round(foot) + 'px');
    goal.style.setProperty('--goal-shift', Math.round(shift) + 'px');
    document.body.style.setProperty('--chips-more', Math.round(chips) + 'px');
  }
  /**
   * The one button that takes the player to the next moment worth being there for (next-moment.ts), beside the
   * goal. On the way it ends the warp, and the time of its goal follows the flight: a pass from the Moon's
   * gravity into the planet's, or a parachute that opens, moves it a little.
   */
  function showMoment(f: Flight): void {
    if (flightPanels().cruisePanel.passenger) {
      const fast = Number($('#warp', 'select').value) > 1;
      if (momentWarp.hidden) momentWarp.hidden = false;
      setText(momentWarp, fast ? '1倍にもどす' : '早送り（' + HURRY + '倍）');
      momentWarp.dataset.kind = 'home';
      setTitle(momentWarp, '滑走路の手前で、1倍へ戻ります');
      momentWarp.removeAttribute('aria-disabled');
      return;
    }
    if (hurried) {
      hurry(1);
      notify('もうすぐ着陸です：1倍へ戻しました');
    }
    const timing = f.maneuver && !f.maneuver.complete ? nodeTiming(f) : null,
      falling = chuteFall(f),
      going = underway(f);
    if (!going) under = null;
    offered =
      !f.orbit || f.crashed || !canControl(f) || autopilotFlying() || (!going && firing(f))
        ? null
        : nextMoment({
            orbit: f.orbit,
            landed: f.landed || !!f.telemetry.groundContact,
            ignitionIn: timing && !timing.onAlignment && !timing.partial ? timing.ignitionIn : null,
            orbited: memory(f).orbited,
            // (One who shoots and has shut the engine waits for the fall, whatever is left in the tank.)
            powerless:
              (memory(f).powerless || (f.throttle === 0 && !(f.lastThrust > 0) && shootsFar(f, memory(f)))) &&
              !firing(f),
            turn: turnSeconds(f),
            chute: falling
          });
    if (going && under?.point && offered?.point && offered.kind === under.kind)
      under.point.universalTime = offered.point.universalTime;
    const shown = going ? under : offered,
      narrow = innerWidth < NARROW;
    if (momentWarp.hidden !== !shown) momentWarp.hidden = !shown;
    if (!shown) return;
    setText(momentWarp, going ? '早送りをやめる' : narrow ? shown.short : shown.label);
    momentWarp.dataset.kind = shown.kind;
    setTitle(momentWarp, going ? '1倍へ戻します' : shown.refusal || MOMENT_TIP);
    const off = String(!going && !!shown.refusal);
    if (momentWarp.getAttribute('aria-disabled') !== off) momentWarp.setAttribute('aria-disabled', off);
    if (goal.hidden) goal.hidden = false;
  }
  /** The arrow of the target; and for a craft with the light drive the way to choose one. */
  function showMore(f: Flight, {onGround, piloted}: GuideInput): void {
    const choose =
        !way &&
        !worldTarget(f) &&
        !f.navigationTarget &&
        !onGround &&
        !piloted &&
        f.parts.some(pushesWithLight) &&
        f.rocketAxes &&
        !f.crashed &&
        (f.orbit?.altitude ?? 0) > SPACE_ALTITUDE,
      shows = !!way || choose;
    if (more.hidden !== !shows) more.hidden = !shows;
    if (!shows) return;
    setText(more, !choose ? '▾' : innerWidth < UPRIGHT ? '行き先 ▾' : '行き先を選ぶ ▾');
    more.classList.toggle('bare', !choose);
    setTitle(more, choose ? 'どの天体へ行くかを選びます' : 'ほかにできることと、行き先');
    if (goal.hidden) goal.hidden = false;
  }
  /** To the hall, where the craft stands beside what would help it. */
  const goBack = () => {
    const f = state.flight,
      last = state.lastLaunch,
      why = f && memory(f).noGo;
    if (!f || !canRevert()) {
      requestLeaveFlight($('#back', 'button'));
      return;
    }
    if (why?.id && last)
      teach({id: why.id, text: why.text, parts: []}, new Set(last.design.parts.map(p => p.id)));
    requestRevert(revert);
  };
  /** Home is out of reach: every way on, none of them a loss. */
  const askStranded = () => {
    const f = state.flight;
    if (!f) return;
    const practice = !!state.practiceSession;
    askChoice('残りの燃料は、母星へ帰る分より少なくなりました', strandedWays(f, practice), [
      {
        label: practice
          ? '練習を終えて宇宙センターへ'
          : f.landed
            ? 'ここに残して、宇宙センターへ'
            : '宇宙に残して、宇宙センターへ',
        primary: true,
        run: () => $('#toCenter', 'button').click()
      },
      ...(hasQuickSave() ? [{label: 'クイックセーブからやり直す', run: requestQuickLoad}] : []),
      ...(canRestart(f) ? [{label: '発射前からやり直す', run: () => requestRestart(restart)}] : []),
      {label: 'もうすこし飛ぶ'}
    ]);
  };
  /** The wishes, each with what would serve it and, where a press can do it, its button. */
  const wishRows = (wishes: readonly Wish[], pick: (wish: Wish) => void): HTMLElement => {
    const list = document.createElement('ul');
    list.className = 'wishes';
    for (const wish of wishes) {
      const row = document.createElement('li'),
        words = document.createElement('span'),
        how = document.createElement('b');
      words.textContent = wish.wish + ' → ';
      how.textContent = wish.how;
      words.append(how);
      row.append(words);
      if (wish.label) {
        const b = document.createElement('button');
        b.textContent = wish.label;
        b.title = wish.aim
          ? '次の飛行の目標にします'
          : '組立棟に戻って変えます。作った機体の設計はそのまま残っています';
        b.onclick = () => {
          if (wish.aim) {
            takeAim(wish.aim);
            b.disabled = true;
            b.textContent = '目標にしました';
            return;
          }
          card.hidden = true;
          pick(wish);
        };
        row.append(b);
      }
      list.append(row);
    }
    return list;
  };
  const showResult = (f: Flight, outcome: Outcome, pick: (wish: Wish) => void) => {
    const title = document.createElement('h2'),
      actions = document.createElement('div'),
      close = document.createElement('button');
    title.textContent = outcome.title;
    card.replaceChildren(title);
    card.dataset.kind = outcome.kind;
    for (const line of outcome.lines) {
      const p = document.createElement('p');
      p.textContent = line;
      card.append(p);
    }
    const brought = outcome.kind === 'crashed' ? null : homeLine(f);
    if (brought) {
      const p = document.createElement('p');
      p.className = 'broughtHome';
      p.textContent = brought;
      card.append(p);
    }
    if (outcome.figures.length) {
      const figures = document.createElement('dl');
      for (const [label, value, note] of outcome.figures) {
        const cell = document.createElement('div'),
          name = document.createElement('dt'),
          figure = document.createElement('dd');
        name.textContent = label;
        figure.textContent = value;
        cell.append(name, figure);
        if (note) {
          const beside = document.createElement('small');
          beside.textContent = note;
          cell.append(beside);
        }
        figures.append(cell);
      }
      card.append(figures);
    }
    const pictures = outcome.kind === 'crashed' && surveyRow(f);
    if (pictures) card.append(pictures);
    actions.className = 'choiceActions';
    const add = (label: string, run: () => void, primary = false) => {
      const b = document.createElement('button');
      b.textContent = label;
      if (primary) b.className = 'primary';
      b.onclick = () => {
        card.hidden = true;
        run();
      };
      actions.append(b);
      return b;
    };
    // On the Moon the flight is only half done: its way on comes first.
    const onward = outcome.kind !== 'crashed' && !!satelliteById(f.orbit?.bodyId);
    // Down whole at home: only recovered does the flight stand in the operations record as one that came back.
    const recover = outcome.kind !== 'crashed' && f.orbit?.bodyId === 'planet' && !state.practiceSession;
    // What serves a wish stands ready in the hall (first-build.ts): on the way there the craft itself is not lost.
    if (outcome.wishes.length)
      card.append(
        wishRows(outcome.wishes, wish => {
          pick(wish);
          if (recover) requestRecovery($('#toCenter', 'button'));
          else requestRevert(revert, wish.id === 'torn');
        })
      );
    if (recover)
      add(RECOVER, () => requestRecovery($('#toCenter', 'button')), true).title =
        '機体を引きとって組立棟へ。軌道や衛星からの帰還は、回収すると運用記録に残ります';
    if (onward) add('飛行をつづける', () => {}, true);
    else if (canRestart(f))
      add('もう一度（' + launchSiteName(f.environment) + 'から）', () => requestRestart(restart), !recover);
    if (canRevert()) add(REVERT, () => requestRevert(revert, true)).title = revert.title;
    add(
      (canRevert() || recover) && !isGone(f) ? KEEP : '組立棟へ',
      () => requestLeaveFlight($('#back', 'button')),
      !onward && !recover && !canRestart(f)
    );
    add('宇宙センターへ', () => $('#toCenter', 'button').click());
    close.className = 'resultClose';
    close.textContent = '×';
    close.title = outcome.kind === 'crashed' ? 'とじて機体を見る' : 'とじて飛行をつづける';
    close.setAttribute('aria-label', close.title);
    close.onclick = () => (card.hidden = true);
    card.append(actions, close);
    card.hidden = false;
  };
  setInterval(() => {
    const f = state.flight;
    if (!f || state.atCenter) {
      if (!goal.hidden) goal.hidden = true;
      showRunwaySign(null);
      if (!card.hidden) card.hidden = true;
      updateSurveyDock(null, hud, true);
      return;
    }
    const m = memory(f),
      altitude = f.orbit?.altitude ?? 0,
      touch = document.body.classList.contains('touch');
    if (document.getElementById('orbitOverlay')?.hidden === false) {
      m.mapOpened = true;
      if ((f.orbit?.periapsis ?? 0) >= SPACE_ALTITUDE) m.mapSeen = true;
    }
    if (restart.hidden !== !canRestart(f)) restart.hidden = !canRestart(f);
    if (revert.hidden !== !canRevert()) revert.hidden = !canRevert();
    followMilestones(f, m);
    followSounding(f, m);
    followPass(f, m);
    updateSurveyDock(f, hud, !card.hidden);
    // A flight that was saved and loaded brings its greatest height along.
    m.maxAltitude = Math.max(m.maxAltitude ?? f.maxAltitude, f.orbit?.bodyId === 'sun' ? 0 : altitude);
    if (!f.landed && (f.orbit?.periapsis ?? 0) >= SPACE_ALTITUDE) m.orbited = true;
    // A flight that begins in the air (a drop test) has flown once it has fallen as well.
    if (!f.landed && !f.telemetry.groundContact && Math.abs(altitude - m.startAltitude) > 15) m.flew = true;
    if (!f.landed && !f.telemetry.groundContact && altitude > 30) m.flyingAt = f.universalTime;
    if (m.farthest !== null)
      m.farthest = Math.max(
        m.farthest,
        centerOfMass(f).distanceTo(bodyState(PRIMARY, f.universalTime).position) - PRIMARY.radius
      );
    if (f.orbit?.bodyId === SUN.id) m.bySun = Math.max(m.bySun, f.orbit.speed);
    // (High up the ground turns away faster than any craft flies: there the speed of the orbit counts, as on the instruments.)
    else if (m.fastest !== null && f.orbit)
      m.fastest = Math.max(
        m.fastest,
        altitude < Math.max(10000, f.orbit.body.atmosphereTop)
          ? (recordOf(f).at(-1)?.speed ?? 0)
          : f.orbit.speed
      );
    followTrack(f);
    followLean(f, m);
    followBreaks(f, m);
    followGone(f, m);
    askJudgement(f, m);
    followRoll(f, m);
    followHeld(f, m);
    document.body.classList.toggle('no-orbit', noOrbit(f));
    const chute = chuteState(f);
    if (chute === 'armed' || chute === 'open') m.chuteUsed = true;
    if (!satelliteById(f.orbit?.bodyId)) m.leaving = false;
    else if (f.landed || f.telemetry.groundContact) {
      m.leaving = true;
      endMoonClimb(f);
    }
    const input = guideInput(f, touch),
      status = flightPanels().cruisePanel.progress() ?? lightPanel.progress() ?? tetherPanel.progress();
    if (!m.craft || !f.failureEvents?.length)
      m.craft = input.rocket ? 'rocket' : input.aircraft ? 'aircraft' : 'other';
    // Round the Moon, and the engine out: from here on the map has the word.
    if (m.leaving && !input.thrusting && input.guided?.done) {
      m.leaving = false;
      endMoonClimb(f);
    }
    m.inserting = insertionRuns(input) && (m.inserting || !m.orbited);
    way =
      status || state.practiceSession
        ? null
        : targetWay(f, {guide: input, reach: orbitAnswer(f), light: lightPanel.look});
    // (Out of fuel for the way home: what is still possible stands before a proposal that has no button.)
    const own = flightGoal(input);
    if (own?.action === 'stranded' && !way?.offer) way = null;
    const shownGoal = way ? goalOfWay(way) : own;
    if (refused && (performance.now() > refused.until || status)) refused = null;
    showGoal(refused && shownGoal ? {...shownGoal, text: refused.text, done: false} : shownGoal, status);
    const kind = goalKind(f),
      // (On its way home by itself the runway is the goal, whatever was.)
      place = shownGoal?.place && kind && !status ? goalPlace(kind, doneGoals()) : null;
    showRunwaySign(
      refused ? null : place || shownGoal?.runway || (status && kind === 'aircraft') ? f : null,
      place
    );
    showMoment(f);
    if (lightPanel.update(f, way?.offer?.act === 'light' ? lightTo(way.offer) : null) && goal.hidden)
      goal.hidden = false;
    showMore(f, input);
    if (tetherPanel.update(f) && goal.hidden) goal.hidden = false;
    layGoal();
    // The result card: a moment after the break-up, or once the craft has been at rest for two seconds.
    const now = performance.now();
    if (!f.crashed) m.crashedAt = null;
    else m.crashedAt ??= now;
    const rest = atRest(f, m);
    if (!rest?.recoverable) m.settledAt = null;
    else m.settledAt ??= now;
    // (One who shoots sees it hit before the card lies over it.)
    const hits = shootsFar(f, m);
    const due = f.crashed
      ? m.crashedAt !== null && now - m.crashedAt > (hits ? SEEN : 1500)
      : m.settledAt !== null &&
        now - m.settledAt > (hits ? SEEN : 2000) &&
        // (Not over a parachute that is just coming down.)
        (!canopySinks(f) || now - m.settledAt > 8000);
    if (due && (!m.resultShown || (f.crashed && !m.endShown)) && !$('#modal', 'dialog').open) {
      const broke = brokenNow(f, m),
        shed = broke && landedWithout(f, m) ? broke : null,
        failure = shed ? null : broke,
        lost = broke ? null : firstFailure(f),
        burst = f.crashed ? exploded(f) : null,
        cause =
          !burst && (f.crashed || failure) && f.orbit?.bodyId === 'planet'
            ? // (A rocket says what first went wrong in the air, however long it flew on.)
              (m.craft === 'rocket' && m.loss?.cause) ||
              causeOf(recordOf(f), f.failureEvents, m.craft ?? 'other', foreseen(m))
            : null,
        figures = figuresAtEnd(f, m, failure ?? (f.crashed ? null : broke)),
        threw = !cause && wasThrown(f, m, !!failure || f.crashed),
        shoots = shootsFar(f, m),
        [firstLost] = f.failureEvents.filter(e => !e.origin),
        told = (): Outcome | null =>
          flightOutcome({
            crashed: f.crashed,
            failure: burst
              ? burst
              : failure
                ? {
                    type: failure.type,
                    cause: failure.cause,
                    speed: failure.speed,
                    ...(failure.origin && {origin: rammedBy(f, failure.origin)})
                  }
                : null,
            lost: lost
              ? {type: lost.type, cause: lost.cause, ...(lost.origin && {origin: rammedBy(f, lost.origin)})}
              : null,
            shed: shed && {type: shed.type, speed: shed.speed},
            craft: m.craft ?? 'other',
            told: cause && tellCause(cause),
            cause: cause && {kind: cause.kind, byHand: cause.kind === 'tumble' && !!cause.by},
            ...changeable(m.loss?.cause.broke ?? failure),
            ...figures,
            ...(!m.orbited && {former: formerOf(m)}),
            first: firstLost && {type: firstLost.type, cause: firstLost.cause},
            ...(shoots && {
              far: fartherWishes(m, figures.distance ?? 0),
              past: pastBest(f, m, figures.distance),
              shoots: formerOf(m).thrown >= AFTER_DISTANCE || aim() === 'far',
              ...(cause?.kind === 'tumble' && {
                press: lastPress(recordOf(f), cause.at),
                holds: holdsUpright()
              })
            }),
            aim: aim(),
            struck: struckBy(failure, m.struck),
            // A rover that stops after a bump has not "landed": only rockets, aircraft and what dived get that card.
            settled:
              rest?.recoverable && (m.craft !== 'other' || greatestDepth(f) > 0)
                ? rest.reason.startsWith('着水')
                  ? 'water'
                  : 'land'
                : null,
            flew: m.flew,
            reached: m.reached ?? new Set(),
            atSun: f.orbit?.bodyId === 'sun',
            onMoon: satelliteById(f.orbit?.bodyId),
            ...(m.sounding && m.sounding.stood > 0 && {worked: {...m.sounding, longest: m.longest ?? 0}}),
            hotAir: !!f.orbit && hotGround(f.orbit.body) && altitude < f.orbit.body.atmosphereTop,
            maxAltitude: m.maxAltitude ?? 0,
            maxDepth: greatestDepth(f),
            time: f.time,
            chute: fleet(f).some(v => v.parts.some(p => spec(p).parachute)),
            chuteUsed: m.chuteUsed,
            ...(m.craft === 'aircraft' && f.environment === 'runway' && {next: goalAfter(doneGoals())}),
            ...(rest?.recoverable && input.rocket
              ? {place: placeText(touchedDown(f, landingHere(f).target))}
              : {})
          }),
        outcome = told();
      if (outcome) {
        m.resultShown = true;
        m.endShown = outcome.kind === 'crashed';
        const former = formerOf(m);
        if (
          threw &&
          !m.byLight &&
          figures.distance !== undefined &&
          figures.distance > (former.best.distance ?? 0)
        )
          reachedAim(['far']);
        if (
          threw &&
          !m.byLight &&
          figures.distance !== undefined &&
          state.lastLaunch &&
          !state.practiceSession
        )
          keepFarthest(
            keyOf(state.lastLaunch.design.parts),
            {far: figures.distance, lean: leantBy(m, m.lateShot ?? false)},
            localStorage
          );
        if (!state.practiceSession && !m.byLight && m.flew && !m.orbited && f.orbit?.bodyId === 'planet')
          keepFlight(
            kindOfCraft(m),
            {
              distance: figures.distance,
              height: m.maxAltitude ?? 0,
              ...(outcome.kind === 'crashed' && {speed: figures.last})
            },
            // (One who shoots goes on shooting, though this one was lost.)
            threw || shoots,
            former,
            localStorage
          );
        const about = flownBy(f, m, input, cause),
          lesson = about && learnFrom(about.flown, about.of);
        const show = (now: Outcome) =>
          showResult(f, now, wish => {
            if (!about || !wish.id) return;
            const own = lesson?.id === wish.id ? lesson : lessonFrom(about.flown, wish.id, wish.parts);
            teach(wish.id === 'far' ? {...own, parts: wish.parts ?? []} : own, about.of, true);
          });
        show(outcome);
        // What would carry it farther may still be worked out: it comes to the card that stands.
        renew = outcome.wishes.some(w => w.how === PENDING)
          ? () => {
              const now = card.hidden || state.flight !== f ? null : told();
              if (now?.wishes.some(w => w.how === PENDING)) return;
              renew = null;
              if (now) show(now);
            }
          : null;
      }
    }
    // Flying on after a landing closes its card and lets the next landing show one.
    if (m.resultShown && !f.crashed && !rest?.recoverable && (f.telemetry.surfaceSpeed ?? 0) > 5) {
      card.hidden = true;
      m.resultShown = false;
    }
  }, 250);
}
