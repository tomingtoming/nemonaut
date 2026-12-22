// The flow of a flight around the instruments: the goal line under the status bar, the hints after
// lift-off (shown by ui-chrome.ts in its prompt), the one-time arrival in space, the result card when a
// flight ends (broken, landed, splashed down) with its next steps, and the restart entry of the flight
// menu. The texts and decisions come from flight-guide.ts and flight-result.ts; this module samples the
// flight four times a second and owns the three elements (#flightGoal, #flightResult, #restartFlight).
// Plain structure from existing classes: the look belongs to the stylesheets.
import * as T from 'three';
import {orbitCapability} from './orbit-capability.js';
import {PARTS} from './catalog.js';
import type {Flight} from './core.js';
import {bodyUp} from './celestial.js';
import {atmosphere} from './planet.js';
import {availableEngineForce} from './descent.js';
import {solidUnspent} from './resources.js';
import {suborbitalReason} from './ascent-readiness.js';
import {canControl, fleet} from './fleet.js';
import {stagePlan} from './staging.js';
import {recoveryStatus} from './vessel-recovery.js';
import {
  chuteStays,
  guidePrompt,
  flightGoal,
  reachedSpace,
  SPACE_ALTITUDE,
  type GuideInput,
  type GuidePrompt,
  type Goal
} from './flight-guide.js';
import {climbSteering} from './steer-key.js';
import {hasCruiseHardware} from './cruise-pilot.js';
import {flightOutcome, type Outcome} from './flight-result.js';
import {state} from './app-state.js';
import {$, notify} from './ui-common.js';
import {setText} from './dom.js';
import {flightPanels} from './flight-panels.js';
import {dockingPilot} from './docking-ui.js';
import {lastStoppedAutopilot} from './autopilot-status.js';
import {canRestart, requestRestart, requestLeaveFlight, launchSiteName} from './launch-ui.js';
import {askChoice} from './choice-dialog.js';
/** What this module remembers about one flight (a vessel switch or a restored save starts afresh). */
interface Memory {
  startAltitude: number;
  maxAltitude: number | null;
  /** Both ends of its path have been above the air. */
  orbited: boolean;
  /** The map was opened in orbit. */
  mapSeen: boolean;
  /** Whether the automatic ascent could take over, and when (flight time) that was last worked out. */
  ascent: {ready: boolean; at: number} | null;
  flew: boolean;
  chuteUsed: boolean;
  /** When the craft came to rest (performance.now()), null while moving. */
  settledAt: number | null;
  /** When it was found broken. */
  crashedAt: number | null;
  /** The result card was shown (and possibly closed): it does not come back by itself. */
  resultShown: boolean;
}
const memories = new WeakMap<Flight, Memory>();
function memory(f: Flight): Memory {
  let m = memories.get(f);
  if (!m) {
    m = {
      startAltitude: f.orbit?.altitude ?? 0,
      maxAltitude: null,
      orbited: false,
      mapSeen: false,
      ascent: null,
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
function chuteState(f: Flight): GuideInput['chute'] {
  const states = [...f.chutes.values()].map(c => c.status);
  if (!f.parts.some(p => PARTS[p.type].parachute)) return 'none';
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
function guideInput(f: Flight, touch: boolean): GuideInput {
  const {maneuverPanel, orbitalPanel, cruisePanel} = flightPanels(),
    m = memory(f),
    next = stagePlan(f.parts).find(s => s.stage === f.stage + 1);
  return {
    rocket: f.rocketAxes,
    aircraft: hasCruiseHardware(f),
    fromHome: ['land', 'runway'].includes(f.environment) && f.orbit?.bodyId === 'planet',
    started: f.started,
    onGround: f.landed || !!f.telemetry.groundContact,
    crashed: f.crashed,
    controllable: canControl(f),
    piloted:
      !!state.launchPilot ||
      maneuverPanel.active ||
      orbitalPanel.active ||
      cruisePanel.active ||
      dockingPilot.active,
    altitude: f.orbit?.altitude ?? 0,
    vertical: f.orbit?.vertical ?? 0,
    speed: f.telemetry.surfaceSpeed ?? 0,
    thrusting: (f.telemetry.engineForce?.lengthSq() ?? 0) > 1,
    aborted: lastStoppedAutopilot()?.done === false,
    throttled: f.throttle === 0,
    engineReady: f.parts.some(
      p =>
        PARTS[p.type].thrust &&
        f.active.has(p.id) &&
        !!f.networks.network.get(p.id)?.tanks.some(t => (f.fuel.get(t.id) || 0) > 0.001)
    ),
    tilt: T.MathUtils.radToDeg(
      new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(bodyUp(f.pos, f.universalTime))
    ),
    ...climbSteering(f, touch),
    apoapsis: f.orbit?.apoapsis ?? 0,
    periapsis: f.orbit?.periapsis ?? 0,
    nextStage: next ? next.actions.filter(a => a.effective).map(a => a.kind) : [],
    chute: chuteState(f),
    chuteStays: chuteStays(f.parts, f.stage),
    planned: !!f.maneuver,
    pending: !!f.maneuver && !f.maneuver.complete,
    orbited: m.orbited,
    mapSeen: m.mapSeen,
    ascentReady: ascentReady(f, m),
    maxAltitude: m.maxAltitude ?? 0,
    // At rest after losing parts to a failure is not "home safely".
    backHome: m.settledAt !== null && !f.failureEvents?.length,
    touch,
    reachesOrbit: orbitReach(f)
  };
}
/**
 * Down and at rest after a flight, as the tracking station judges a recovery, except that a throttle left
 * open on a craft whose engines no longer burn (an empty tank, a pod without an engine) does not count.
 */
function atRest(f: Flight, m: Memory) {
  if (f.crashed || !m.flew || (f.telemetry.engineForce?.lengthSq() ?? 0) > 1) return null;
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
  return guidePrompt(guideInput(f, touch));
}
/** The failure that began the break-up: the earliest of the last burst of failures on the controlled vessel. */
function firstFailure(f: Flight) {
  const events = [...(f.failureEvents ?? [])].sort((a, b) => a.time - b.time),
    last = events.at(-1);
  return last ? (events.find(e => last.time - e.time < 5) ?? last) : null;
}
export function mountFlightFlow(): void {
  const hud = $('#flightHud', 'div'),
    goal = document.createElement('div'),
    goalText = document.createElement('span'),
    goalAction = document.createElement('button'),
    card = document.createElement('section'),
    restart = document.createElement('button');
  goal.id = 'flightGoal';
  goal.setAttribute('role', 'status');
  goal.hidden = true;
  goalAction.hidden = true;
  goal.append(goalText, goalAction);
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
  let goalRun: (() => void) | null = null;
  goalAction.onclick = () => goalRun?.();
  const showGoal = (shown: Goal | null, status: string | null) => {
    const text = status ?? shown?.text ?? '',
      offered = document.getElementById('autopilotBar'),
      // Stopped just now, the ascent offers its 再開 above the console: one way in is enough.
      action =
        status || (shown?.action === 'ascent' && offered?.hidden === false) ? null : (shown?.action ?? null),
      label = action === 'ascent' ? '自動で軌道へ' : action === 'landing' ? '着陸アシスト' : '';
    if (goal.hidden !== !text) goal.hidden = !text;
    setText(goalText, text);
    if (goal.classList.contains('done') !== !!shown?.done) goal.classList.toggle('done', !!shown?.done);
    if (goalAction.hidden !== !label) goalAction.hidden = !label;
    setText(goalAction, label);
    goal.classList.toggle('short', !!label && text.length < 14);
    // Both helpers live in the 機器 drawer; the goal line opens their windows from where the pilot looks.
    goalRun =
      action === 'ascent'
        ? () => document.querySelector<HTMLButtonElement>('#openOrbitalAscent')?.click()
        : action === 'landing'
          ? () => document.querySelector<HTMLButtonElement>('#openCruise')?.click()
          : null;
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
    if (canRestart(f))
      add('もう一度（' + launchSiteName(f.environment) + 'から）', () => requestRestart(restart), true);
    add('組立棟へ', () => requestLeaveFlight($('#back', 'button')), !canRestart(f));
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
      if (!card.hidden) card.hidden = true;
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
    if (reachedSpace(m.maxAltitude, altitude) && f.orbit?.bodyId === 'planet' && !f.crashed)
      notify('高度70 km：ここから宇宙です！');
    // A flight that was saved and loaded brings its greatest height along.
    m.maxAltitude = Math.max(m.maxAltitude ?? f.maxAltitude, altitude);
    if (!f.landed && (f.orbit?.periapsis ?? 0) >= SPACE_ALTITUDE) m.orbited = true;
    // A flight that begins in the air (a drop test) has flown once it has fallen as well.
    if (!f.landed && !f.telemetry.groundContact && Math.abs(altitude - m.startAltitude) > 15) m.flew = true;
    const chute = chuteState(f);
    if (chute === 'armed' || chute === 'open') m.chuteUsed = true;
    const input = guideInput(f, touch),
      status = flightPanels().cruisePanel.progress();
    showGoal(flightGoal(input), status);
    // The result card: a moment after the break-up, or once the craft has been at rest for two seconds.
    const now = performance.now();
    if (!f.crashed) m.crashedAt = null;
    else m.crashedAt ??= now;
    const rest = atRest(f, m);
    if (!rest?.recoverable) m.settledAt = null;
    else m.settledAt ??= now;
    const due = f.crashed
      ? m.crashedAt !== null && now - m.crashedAt > 1500
      : m.settledAt !== null && now - m.settledAt > 2000;
    if (due && !m.resultShown && !$('#modal', 'dialog').open) {
      const failure = firstFailure(f),
        outcome = flightOutcome({
          crashed: f.crashed,
          failure: failure ? {type: failure.type, cause: failure.cause, speed: failure.speed} : null,
          // A rover that stops after a bump has not "landed": only rockets and aircraft get that card.
          settled:
            rest?.recoverable && (input.rocket || input.aircraft)
              ? rest.reason.startsWith('着水')
                ? 'water'
                : 'land'
              : null,
          flew: m.flew,
          maxAltitude: m.maxAltitude ?? 0,
          time: f.time,
          chute: fleet(f).some(v => v.parts.some(p => PARTS[p.type].parachute)),
          chuteUsed: m.chuteUsed
        });
      if (outcome) {
        m.resultShown = true;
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
