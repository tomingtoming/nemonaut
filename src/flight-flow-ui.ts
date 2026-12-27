// The flow of a flight around the instruments: the goal line under the status bar, the hints after
// lift-off (shown by ui-chrome.ts in its prompt), the one-time arrival in space, the result card when a
// flight ends (broken, landed, splashed down) with its next steps, and the restart entry of the flight
// menu. The texts and decisions come from flight-guide.ts and flight-result.ts; this module samples the
// flight four times a second and owns the three elements (#flightGoal, #flightResult, #restartFlight).
// Plain structure from existing classes: the look belongs to the stylesheets.
import {canRevert, REVERT, revertButton} from './flight-menu.js';
import {pushesAhead, rcsState} from './rcs-keys.js';
import type {FailureOrigin} from './failure-events.js';
import {AZUKI, MOON, PRIMARY, SUN_FIRE, moonsOf, satelliteById, type Satellite} from './bodies.js';
import {boundFor, goodArrival, planetById} from './planet-mission.js';
import {passAhead} from './moon-leaving.js';
import * as T from 'three';
import {orbitCapability} from './orbit-capability.js';
import {spec, typeOnly} from './catalog.js';
import type {Flight} from './core.js';
import {bodyUp} from './celestial.js';
import {heldByWeight} from './lift-check.js';
import {heatClock, hotGround} from './heat-clock.js';
import {keepWork, longestWork, SOUNDING, soundingReport, type SoundingReport} from './sounding.js';
import {surveyRow, updateSurveyDock} from './survey-album.js';
import {airText, soundingNews, soundingOf} from './sounding-text.js';
import {placeUnder} from './surface-point.js';
import {atmosphere} from './planet.js';
import {straightUp} from './aero-stability.js';
import {availableEngineForce} from './descent.js';
import {solidUnspent} from './resources.js';
import {suborbitalReason} from './ascent-readiness.js';
import {canControl, fleet} from './fleet.js';
import {VESSEL_COLLISION} from './vessel-collision.js';
import {obstacleText, runwayObstacle} from './runway-sight.js';
import {mountRunwaySign, showRunwaySign} from './runway-sign.js';
import {bodyDrag} from './body-drag.js';
import {liftOffOf, weightOf} from './craft-figures.js';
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
import {autopilotFlying} from './flight-readouts.js';
import {flownByHand, flyByHand, handRest, nodeTiming, noseOff} from './node-timing.js';
import {COACH_FROM} from './burn-coach.js';
import {maneuverUntouched, type ManeuverNodeRecord} from './maneuver-node.js';
import {chainOf} from './maneuver-chain.js';
import {climbAim, insertionRuns, judge, MOON_CLIMB} from './climb-coach.js';
import {endMoonClimb, moonClimb} from './moon-climb-coach.js';
import {climbFigures, climbSteering, nodeKey, type NamedKeys} from './steer-key.js';
import {hasCruiseHardware} from './cruise-pilot.js';
import {hangsFromChute} from './recovery.js';
import {canopySinks} from './fallen-canopy.js';
import {flightOutcome, type Outcome, type Struck} from './flight-result.js';
import {state} from './app-state.js';
import {$, notify} from './ui-common.js';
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
import {flyby, strandedBy} from './way-home.js';
import {airEntry, airLead} from './air-entry.js';
import {followEncounter} from './moon-encounter.js';
import {acceptsFlightKey, cameraFrameKey} from './flight-keyboard.js';
import {landingHere} from './lander-settings.js';
import {greatestDepth} from './dive-record.js';
import {placeText, touchedDown} from './landing-readout.js';
/** What this module remembers about one flight (a vessel switch or a restored save starts afresh). */
interface Memory {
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
  news: {text: string; since: number | null} | null;
  /** What its probe has done on another planet, as last seen; undefined before the first look. */
  sounding?: {moon: Satellite; stood: number; report: SoundingReport; starved: boolean} | null;
  /** The longest that one had worked there before this one (s). */
  longest?: number;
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
function memory(f: Flight): Memory {
  let m = memories.get(f);
  if (!m) {
    m = {
      startAltitude: f.orbit?.altitude ?? 0,
      maxAltitude: null,
      orbited: false,
      inserting: false,
      leaving: false,
      correcting: false,
      named: {lean: null, node: null},
      reached: null,
      given: null,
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
      settledAt: null,
      crashedAt: null,
      resultShown: false
    };
    memories.set(f, m);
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
        if (!state.practiceSession) keepWork(last.moon.id, last.stood, localStorage);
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
  if (first && state.practiceSession) {
    m.given = new Set(fresh);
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
  if (!m.news) return;
  // Not over a burn, and after the line that says the burn is done.
  const now = performance.now();
  if ((f.telemetry.engineForce?.lengthSq() ?? 0) > 1) m.news.since = null;
  else
    m.news.since ??= now + (best === 'orbit' || atMoon(best)?.deed === 'orbit' || f.throttle > 0 ? 1200 : 0);
  if (m.news.since !== null && now >= m.news.since) {
    notify(m.news.text, 'milestone');
    m.news = null;
  }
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
/** The nose is within 25 degrees of the way back along the orbit. */
const facesBack = (f: Flight): boolean =>
  !!f.orbit &&
  new T.Vector3(0, 1, 0).applyQuaternion(f.q).dot(f.orbit.relativeVelocity) <
    -Math.cos((25 * Math.PI) / 180) * f.orbit.relativeVelocity.length();
function chuteState(f: Flight): GuideInput['chute'] {
  const states = [...f.chutes.values()].map(c => c.status);
  if (!withChute(f)) return 'none';
  if (states.some(s => s === 'reefed' || s === 'open')) return 'open';
  if (states.some(s => s === 'armed')) return 'armed';
  return 'stowed';
}
/** Whether the craft can reach orbit as it was when first seen; asked once per flight. */
const orbitAnswers = new WeakMap<Flight, boolean>();
function orbitReach(f: Flight): boolean {
  let answer = orbitAnswers.get(f);
  if (answer === undefined) {
    const orbit = orbitCapability(f.parts, f.environment);
    answer = !orbit || orbit.verdict === 'enough';
    orbitAnswers.set(f, answer);
  }
  return answer;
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
    const good = !!bound && goodArrival(bound),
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
const takeOffs = new WeakMap<readonly object[], number>();
/**
 * The speed at which the stick is to be pulled: the workshop's own figure (craft-figures.ts), which knows whether the
 * tail can raise the nose. NaN for a craft that does not take off by itself.
 */
function takeOffSpeed(f: Flight): number {
  let speed = takeOffs.get(f.parts);
  if (speed === undefined) {
    const weight = weightOf(f.parts),
      off = liftOffOf(f.parts, weight, (flow, density, sound) =>
        bodyDrag(f.bodyAerodynamics, new T.Quaternion(), flow, density, sound, weight.com)
      );
    speed = off && off !== 'none' ? off.speed : NaN;
    takeOffs.set(f.parts, speed);
  }
  return speed;
}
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
    if (!other) return;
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
function guideInput(f: Flight, touch: boolean): GuideInput {
  const {maneuverPanel, orbitalPanel, landingPanel, cruisePanel} = flightPanels(),
    m = memory(f),
    next = stagePlan(f.parts).find(s => s.stage === f.stage + 1),
    timing = handTiming(f, m),
    push = f.telemetry.engineForce?.length() ?? 0,
    thrusting = push > 1,
    reachesOrbit = orbitReach(f),
    engineReady = f.parts.some(
      p =>
        spec(p).thrust &&
        f.active.has(p.id) &&
        !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) || 0) > 0.001)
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
      inserting: m.inserting,
      dry: isDry({thrusting, engineReady, nextStage, stageAbove: figures.stageAbove}),
      throttled: f.throttle === 0,
      ...(m.leaving && !f.landed && !f.telemetry.groundContact
        ? {programme: MOON_CLIMB, guided: moonClimb(f, thrusting)}
        : {})
    };
  const tilt = T.MathUtils.radToDeg(
      new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(bodyUp(f.pos, f.universalTime))
    ),
    steering = climbSteering(f, climb, touch, m.named),
    correcting = (m.correcting = judge(climbAim(climb), tilt, steering.heading, m.correcting) !== 'good');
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
    speed: f.telemetry.surfaceSpeed ?? 0,
    powerless: !thrusting && !engineReady && !figures.stageAbove && !solidUnspent(f),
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
    ascentReady: ascentReady(f, m),
    maxAltitude: m.maxAltitude ?? 0,
    // At rest after losing parts to a failure is not "home safely".
    backHome: m.settledAt !== null && !brokenNow(f, m),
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
/** Under this width (px) the goal and its button have one line only with the shorter words. */
const NARROW = 1400;
const MOMENT_TIP =
  '時間を進め、手前で1倍へ戻します。もう一度押すか、時間倍率を変えると止まります。操縦キーを押している間は1倍です';
const firing = (f: Flight): boolean => (f.telemetry.engineForce?.lengthSq() ?? 0) > 1;
/** How a craft hangs under its parachutes: null while none carries it. */
function chuteFall(f: Flight): {open: boolean; falling: number} | null {
  const states = [...f.chutes.values()].map(c => c.status);
  return hangsFromChute(f)
    ? {open: states.includes('open'), falling: Math.max(0, -(f.orbit?.vertical ?? 0))}
    : null;
}
export function mountFlightFlow(): void {
  watchCollisions();
  const hud = $('#flightHud', 'div'),
    goal = document.createElement('div'),
    goalText = document.createElement('span'),
    goalAction = document.createElement('button'),
    momentWarp = document.createElement('button'),
    card = document.createElement('section'),
    restart = document.createElement('button');
  goal.id = 'flightGoal';
  goal.setAttribute('role', 'status');
  goal.hidden = true;
  goalAction.hidden = momentWarp.hidden = true;
  momentWarp.id = 'nextMoment';
  goal.append(goalText);
  mountRunwaySign(goal, hud);
  goal.append(goalAction, momentWarp);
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
  let goalRun: (() => void) | null = null;
  goalAction.onclick = () => goalRun?.();
  const showGoal = (shown: Goal | null, status: string | null) => {
    const text = status ?? shown?.text ?? '',
      offered = document.getElementById('autopilotBar'),
      // Stopped just now, the ascent offers its 再開 above the console: one way in is enough.
      action =
        status || (!!shown?.action && shown.action !== 'landing' && offered?.hidden === false)
          ? null
          : (shown?.action ?? null),
      label = action
        ? {
            ascent: '自動で軌道へ',
            landing: '着陸アシスト',
            home: '自動で帰る',
            moon: '自動で着陸',
            stranded: document.body.classList.contains('touch') ? 'できること' : 'これからできること'
          }[action]
        : '';
    if (goal.hidden !== !text) goal.hidden = !text;
    setText(goalText, text);
    if (goal.classList.contains('done') !== !!shown?.done) goal.classList.toggle('done', !!shown?.done);
    if (goalAction.hidden !== !label) goalAction.hidden = !label;
    setText(goalAction, label);
    goal.classList.toggle('short', !!label && (text.length < 14 || action === 'stranded'));
    // Both helpers live in the 機器 drawer; the goal line opens their windows from where the pilot looks.
    goalRun =
      action === 'ascent'
        ? () => document.querySelector<HTMLButtonElement>('#openOrbitalAscent')?.click()
        : action === 'landing'
          ? () => document.querySelector<HTMLButtonElement>('#openCruise')?.click()
          : action === 'home' || action === 'moon'
            ? () => document.querySelector<HTMLButtonElement>('#openLanding')?.click()
            : action === 'stranded'
              ? askStranded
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
    if (underway(f)) {
      if (under?.point) warpToPoint(null);
      else if (f.maneuver) warpToBurn(f.maneuver);
      under = null;
    } else if (offered?.refusal) notify(offered.refusal);
    else if (offered) {
      under = offered;
      if (under.point) {
        under.point.arrived = text => notify(text);
        warpToPoint(under.point);
      } else if (f.maneuver) warpToBurn(f.maneuver);
    }
    showMoment(f);
  };
  const warpBox = document.getElementById('flightQuickNav');
  let laidOut = '';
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
      next = Math.round(foot) + ' ' + Math.round(shift);
    if (next === laidOut) return;
    laidOut = next;
    document.body.style.setProperty('--goal-foot', Math.round(foot) + 'px');
    goal.style.setProperty('--goal-shift', Math.round(shift) + 'px');
  }
  /**
   * The one button that takes the player to the next moment worth being there for (next-moment.ts), beside the
   * goal. On the way it ends the warp, and the time of its goal follows the flight: a pass from the Moon's
   * gravity into the planet's, or a parachute that opens, moves it a little.
   */
  function showMoment(f: Flight): void {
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
            turn: turnSeconds(f),
            chute: falling
          });
    if (going && under?.point && offered?.point && offered.kind === under.kind)
      under.point.universalTime = offered.point.universalTime;
    const shown = going ? under : offered,
      narrow = innerWidth < NARROW;
    if (momentWarp.hidden !== !shown) momentWarp.hidden = !shown;
    if (!shown) return;
    setText(momentWarp, going ? '加速をやめる' : narrow ? shown.short : shown.label);
    momentWarp.dataset.kind = shown.kind;
    setTitle(momentWarp, going ? '1倍へ戻します' : shown.refusal || MOMENT_TIP);
    const off = String(!going && !!shown.refusal);
    if (momentWarp.getAttribute('aria-disabled') !== off) momentWarp.setAttribute('aria-disabled', off);
    if (goal.hidden) goal.hidden = false;
  }
  /** Home is out of reach: every way on, none of them a loss. */
  const askStranded = () => {
    const f = state.flight;
    if (!f) return;
    askChoice(
      'この機体は、母星へ帰る燃料がもうありません',
      [
        'このまま宇宙に残せます。飛びつづけて、あとから追跡施設で見たり、燃料を積んだ別の機体でむかえに行ったりできます。',
        'つぎの機体は、タンクをもう1本。'
      ],
      [
        {
          label: '宇宙に残して、宇宙センターへ',
          primary: true,
          run: () => $('#toCenter', 'button').click()
        },
        ...(hasQuickSave() ? [{label: 'クイックセーブからやり直す', run: requestQuickLoad}] : []),
        ...(canRestart(f) ? [{label: '発射前からやり直す', run: () => requestRestart(restart)}] : []),
        {label: 'もうすこし飛ぶ'}
      ]
    );
  };
  const showResult = (f: Flight, outcome: Outcome) => {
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
    if (recover)
      add('回収', () => requestRecovery($('#toCenter', 'button')), true).title =
        '機体を回収して宇宙センターへ。軌道や衛星からの帰還は、回収すると運用記録に残ります';
    if (onward) add('飛行をつづける', () => {}, true);
    else if (canRestart(f))
      add('もう一度（' + launchSiteName(f.environment) + 'から）', () => requestRestart(restart), !recover);
    if (canRevert()) add(REVERT, () => requestRevert(revert, true)).title = revert.title;
    add(
      canRevert() ? '残して組立棟へ' : '組立棟へ',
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
    if (
      document.getElementById('orbitOverlay')?.hidden === false &&
      (f.orbit?.periapsis ?? 0) >= SPACE_ALTITUDE
    )
      m.mapSeen = true;
    if (restart.hidden !== !canRestart(f)) restart.hidden = !canRestart(f);
    if (revert.hidden !== !canRevert()) revert.hidden = !canRevert();
    followMilestones(f, m);
    followSounding(f, m);
    updateSurveyDock(f, hud, !card.hidden);
    // A flight that was saved and loaded brings its greatest height along.
    m.maxAltitude = Math.max(m.maxAltitude ?? f.maxAltitude, f.orbit?.bodyId === 'sun' ? 0 : altitude);
    if (!f.landed && (f.orbit?.periapsis ?? 0) >= SPACE_ALTITUDE) m.orbited = true;
    // A flight that begins in the air (a drop test) has flown once it has fallen as well.
    if (!f.landed && !f.telemetry.groundContact && Math.abs(altitude - m.startAltitude) > 15) m.flew = true;
    if (!f.landed && !f.telemetry.groundContact && altitude > 30) m.flyingAt = f.universalTime;
    followRoll(f, m);
    const chute = chuteState(f);
    if (chute === 'armed' || chute === 'open') m.chuteUsed = true;
    if (!satelliteById(f.orbit?.bodyId)) m.leaving = false;
    else if (f.landed || f.telemetry.groundContact) {
      m.leaving = true;
      endMoonClimb(f);
    }
    const input = guideInput(f, touch),
      status = flightPanels().cruisePanel.progress();
    if (!m.craft || !f.failureEvents?.length)
      m.craft = input.rocket ? 'rocket' : input.aircraft ? 'aircraft' : 'other';
    // Round the Moon, and the engine out: from here on the map has the word.
    if (m.leaving && !input.thrusting && input.guided?.done) {
      m.leaving = false;
      endMoonClimb(f);
    }
    m.inserting = insertionRuns(input) && (m.inserting || !m.orbited);
    const shownGoal = flightGoal(input);
    showGoal(shownGoal, status);
    showRunwaySign(shownGoal?.runway ? f : null);
    showMoment(f);
    layGoal();
    // The result card: a moment after the break-up, or once the craft has been at rest for two seconds.
    const now = performance.now();
    if (!f.crashed) m.crashedAt = null;
    else m.crashedAt ??= now;
    const rest = atRest(f, m);
    if (!rest?.recoverable) m.settledAt = null;
    else m.settledAt ??= now;
    const due = f.crashed
      ? m.crashedAt !== null && now - m.crashedAt > 1500
      : m.settledAt !== null &&
        now - m.settledAt > 2000 &&
        // (Not over a parachute that is just coming down.)
        (!canopySinks(f) || now - m.settledAt > 8000);
    if (due && (!m.resultShown || (f.crashed && !m.endShown)) && !$('#modal', 'dialog').open) {
      const broke = brokenNow(f, m),
        shed = broke && landedWithout(f, m) ? broke : null,
        failure = shed ? null : broke,
        lost = broke ? null : firstFailure(f),
        outcome = flightOutcome({
          crashed: f.crashed,
          failure: failure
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
          craft: m.craft,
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
          ...(rest?.recoverable && input.rocket
            ? {place: placeText(touchedDown(f, landingHere(f).target))}
            : {})
        });
      if (outcome) {
        m.resultShown = true;
        m.endShown = outcome.kind === 'crashed';
        showResult(f, outcome);
      }
    }
    // Flying on after a landing closes its card and lets the next landing show one.
    if (m.resultShown && !f.crashed && !rest?.recoverable && (f.telemetry.surfaceSpeed ?? 0) > 5) {
      card.hidden = true;
      m.resultShown = false;
    }
  }, 250);
}
