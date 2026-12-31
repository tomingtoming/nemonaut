import {runwaySelection, runwaySelector} from './runway-selection.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {
  CruisePilot,
  cruiseReadiness,
  cruiseSettings,
  cruiseTargetReadiness,
  cruiseAuthority,
  hasCruiseHardware,
  cruisePropulsion,
  minimumCruiseSpeed,
  slowestCruise,
  SLOWEST,
  thrustSignature,
  type CruiseSettings,
  type CruisePrevious
} from './cruise-pilot.js';
import {
  TakeoffSession,
  departureReadiness,
  type TakeoffPilot,
  type AutopilotCommands
} from './takeoff-session.js';
import {TakeoffPreviewClient} from './takeoff-preview-client.js';
import {LandingSession, landingReadiness} from './landing-session.js';
import {LandingPlanClient} from './landing-plan-client.js';
import {ReturnSession} from './return-session.js';
import {approachSpeedLimit, quickerEnd, returnReadiness} from './runway-return-pilot.js';
import {isElectric} from './electric-motor.js';
import {usesTankPropellant} from './resources.js';
import {homeForecast, type HomeForecast} from './home-forecast.js';
import {approachShape} from './slow-approach.js';
import {returnChecklist} from './return-checklist.js';
import {runwayApproach, runwayThreshold} from './runway-navigation.js';
import {compassHeading} from './navigation.js';
import {bodyAltitude} from './celestial.js';
import {surfaceRelativeVelocity} from './surface-frame.js';
import {acceptsFlightKey} from './flight-keyboard.js';
import {preserveManualControlEdit, isControlTarget} from './manual-control-edit.js';
import {noteAutopilotStart, noteAutopilotStop, registerAutopilot} from './autopilot-status.js';
import {isAttitudeKey, takeoverControl, takeoverKey} from './pilot-takeover.js';
import {PARTS} from './catalog.js';
import * as T from 'three';
import {element, setText} from './dom.js';
import {metrics} from './metrics.js';
import type {Flight} from './core.js';
import type {PilotRelease} from './pilot-release.js';
/** The takeoff, landing and return sessions snapshot the whole vessel, so the panel works on a Flight. */
export type CruisePanelFlight = Flight;
export interface CruisePanelState {
  flight: CruisePanelFlight | null | undefined;
  atCenter: boolean;
}
export interface CruisePanelHooks {
  claim(): void;
  sync(): void;
  /** A notice for the player when an autopilot stops by itself. */
  notice?(text: string): void;
}
export interface CruisePanel {
  update(): void;
  /**
   * Home and down by one press, from wherever the craft flies: at once where the return can begin, else level and at its
   * height first. Its window beside it where there is room; '' or why it cannot.
   */
  begin(): string;
  /** A return on which time may run faster: it is on its way and not yet near the landing. */
  readonly passenger: boolean;
  /** `manual`: the player holds an attitude key this step (cruise then yields the attitude). */
  step(f: CruisePanelFlight, dt: number, manual?: boolean): AutopilotCommands | undefined;
  /** Stops whatever flies; the reason is shown ('' when the flight itself ends). */
  stop(reason?: string): void;
  close(): void;
  readonly active: boolean;
  /** While an autopilot flies: what it is doing and, on a return, how far the runway is; else null. */
  progress(): string | null;
  /** What the return would take from here, for a craft slow enough that it matters; null for the others or where it cannot begin. */
  forecast(): HomeForecast | null;
  /** While flying: the settings its stop restores, for a flight record that does not resume it. */
  release(): PilotRelease | null;
}
type CruiseNumberKey = Exclude<keyof CruiseSettings, 'mode'>;
/** What the cruise says while it brings the craft to where the return can begin. */
const HOMING = '帰り支度：水平にもどし、高さをそろえています';
const RETURN_STATUS: Readonly<Record<string, string | undefined>> = {
  return: '帰投',
  capture: '進入へ整列',
  planning: '着陸計算中',
  approach: '進入',
  rollout: '着陸滑走',
  'go-around': '復行',
  recovery: '高度を取りなおし中',
  'recovery-hold': '回復後の保持'
};
const LANDING_STATUS: Readonly<Record<string, string | undefined>> = {
  approach: '進入',
  rollout: '着陸滑走',
  'go-around': '復行',
  recovery: '復行後の高度捕捉',
  'recovery-hold': '復行後の保持'
};
const TAKEOFF_STATUS: Readonly<Record<string, string | undefined>> = {
  roll: '滑走',
  rotate: '機首上げ',
  climb: '上昇',
  capture: '巡航へ移行',
  abort: '離陸中止',
  stopped: '停止'
};

export function mountCruisePanel(
  root: Document,
  getState: () => CruisePanelState,
  {claim, sync, notice = () => {}}: CruisePanelHooks
): CruisePanel {
  let panel: FloatingWindow | null = null,
    pilot: CruisePilot | null = null,
    owner: CruisePanelFlight | null = null,
    shown: CruisePanelFlight | null = null,
    message = '待機',
    inputError: string | null = null;
  // An attitude key is held over the cruise pilot.
  let overridden = false;
  /** The cruise only brings the craft to where the return can begin. */
  let homing = false,
    /** When the return is asked for again (universal time). */
    homeAsked = 0;
  let takeoff: TakeoffPilot | null = null,
    takeoffPrevious: CruisePrevious | null = null,
    landingNotice: string | null = null;
  // The lit engines when an autopilot took the vessel: a change stops every aircraft autopilot.
  let thrustAtStart: string | null = null;
  const departure = new TakeoffSession(
    new TakeoffPreviewClient(
      () => new Worker(new URL('./takeoff-forecast-worker.js', import.meta.url), {type: 'module'})
    )
  );
  const landing = new LandingSession(
    new LandingPlanClient(
      () => new Worker(new URL('./landing-plan-worker.js', import.meta.url), {type: 'module'})
    )
  );
  const returning = new ReturnSession(
    new LandingPlanClient(
      () => new Worker(new URL('./landing-plan-worker.js', import.meta.url), {type: 'module'})
    )
  );
  const returnStatus = () => (returning.owner ? RETURN_STATUS[returning.state] || returning.state : null);
  const activeLanding = () => (returning.landing.pilot ? returning.landing : landing);
  const landingStatus = () => {
    const phase = landing.pilot?.phase;
    return phase === undefined ? undefined : LANDING_STATUS[phase];
  };
  const takeoffStatus = () =>
    takeoff?.cruise && Math.abs(takeoff.cruise.target.speed - takeoff.target.speed) > 1
      ? '捕捉中'
      : (takeoff?.cruise?.status ?? (takeoff ? TAKEOFF_STATUS[takeoff.phase] : undefined) ?? '待機');
  /** Seconds to the runway on a return or a landing in the air; null while unknown. */
  const secondsLeft = (f: CruisePanelFlight): number | null => {
    if (returning.pilot && !returning.landing.pilot) {
      const left = returning.pilot.timeLeft();
      return left === null || returning.pilot.outbound ? left : onFinal(f);
    }
    return activeLanding().pilot?.phase === 'approach' ? onFinal(f) : null;
  };
  /** From the final approach on it flies straight at the runway. */
  const onFinal = (f: CruisePanelFlight): number | null => {
    const at = runwayApproach(f.pos, f.universalTime, runwaySelection.end),
      speed = f.telemetry.surfaceSpeed ?? 0;
    return at && speed > 8 && at.remaining > 0 ? at.remaining / speed : null;
  };
  /** The time as a passenger is told it: to ten seconds in the last two minutes, else to the half minute. */
  const timeText = (f: CruisePanelFlight): string => {
    const seconds = secondsLeft(f);
    if (seconds === null) return '';
    const step = seconds < 120 ? 10 : 30,
      rounded = Math.max(step, Math.round(seconds / step) * step);
    return (
      '着陸まで 約' +
      (rounded >= 60 ? Math.floor(rounded / 60) + '分' : '') +
      (rounded % 60 ? (rounded % 60) + '秒' : '')
    );
  };
  /** What a return does now: the way round, and why it may lead away from the runway. */
  const returnPhase = (): string =>
    returning.pilot?.outbound && returning.state === 'return'
      ? '進入の始点（' + Math.round(returning.pilot.finalLeg / 1000) + ' km手前）へ回りこみ中'
      : (returnStatus() ?? '');
  /** How far the runway is, for the status of a return or a landing in the air. */
  const runwayDistance = (f: CruisePanelFlight) => {
    if (!returning.owner && !landing.pilot) return '';
    const approach = runwayApproach(f.pos, f.universalTime, runwaySelection.end);
    return approach && !f.telemetry.contacts
      ? '滑走路まで ' + (approach.distance / 1000).toFixed(1) + ' km'
      : '';
  };
  const button = root.createElement('button');
  button.id = 'openCruise';
  button.textContent = '自動操縦';
  const systems = root.querySelector('#flightSystems');
  if (!systems) throw Error('画面要素が見つかりません: #flightSystems');
  systems.append(button);
  const close = () => {
    panel?.remove();
    panel = null;
    shown = null;
  };
  const ownerFlight = (): CruisePanelFlight => {
    if (!owner) throw Error('自動操縦の対象機体がありません');
    return owner;
  };
  const stopText = (reason: string) => (reason === '異常停止' || !reason ? reason : '停止：' + reason);
  /** The name of what flies now, as the player knows it ('' while nothing does). */
  const flyingName = () =>
    takeoff
      ? '自動離陸'
      : pilot
        ? '自動操縦'
        : landing.pilot
          ? '自動着陸'
          : returning.owner
            ? '自動帰投'
            : '';
  const stop = (reason = '停止ボタン') => {
    homing = false;
    const name = flyingName();
    if (name && reason) noteAutopilotStop(name, reason);
    landingNotice = null;
    const pending = departure.state !== 'idle' || landing.state !== 'idle' || !!returning.owner,
      wasLanding = !!landing.pilot || !!returning.owner;
    returning.stop(reason === '異常停止' ? 'fault' : 'manual');
    departure.cancel();
    landing.stop(reason === '異常停止' ? 'fault' : 'manual');
    if (wasLanding) sync();
    if (takeoff) {
      const o = ownerFlight();
      Object.assign(o, takeoffPrevious);
      o.holdQ = o.q.clone();
      if (reason === '異常停止') o.throttle = 0;
      takeoff = null;
      message = stopText(reason);
      sync();
    }
    if (pilot) {
      pilot.stop(ownerFlight(), reason === '異常停止' ? 'fault' : 'manual');
      pilot = null;
      message = stopText(reason);
      sync();
    } else if (pending) message = stopText(reason);
    if (!reason) message = '待機';
  };
  /** Nothing but electricity drives it: slow, and with little to climb on. */
  const electric = (f: CruisePanelFlight): boolean =>
    f.parts.some(p => isElectric(p)) && f.parts.every(p => !usesTankPropellant(p));
  /** What a take-off asks for: 90 m/s, or of a craft that electricity pulls a quarter more than it needs at that height. */
  const groundSpeed = (f: CruisePanelFlight): number =>
    electric(f) ? Math.min(90, Math.max(SLOWEST, 1.25 * minimumCruiseSpeed(f, 600))) : 90;
  function defaults(f: CruisePanelFlight): CruiseSettings {
    const heading = compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), f.pos, f.universalTime) ?? 90;
    if (f.cruiseSettings) return f.cruiseSettings;
    const ground = f.environment === 'runway' && bodyAltitude(f.pos, f.universalTime) < 30;
    const value = {
      speed: Math.round(
        Math.max(
          ground ? groundSpeed(f) : slowestCruise(f),
          Math.min(350, surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length())
        )
      ),
      altitude: ground
        ? electric(f)
          ? 300
          : 600
        : Math.round(Math.max(300, Math.min(15000, bodyAltitude(f.pos, f.universalTime)))),
      heading: Math.round(heading) % 360,
      mode: 'altitude',
      vertical: 0
    };
    while (ground && value.speed < 350 && cruiseTargetReadiness(f, value)) value.speed += 5;
    return value;
  }
  function returnNow(f: CruisePanelFlight, speed: number): void {
    claim();
    stop();
    owner = f;
    returning.start(f, {speed, end: runwaySelection.end});
    metrics.autopilot('return');
    noteAutopilotStart();
    message = '帰投';
    sync();
  }
  /** The speed a return is asked for: it flies as fast as its approach lets it (approachSpeedLimit). */
  const RETURN_SPEED = 120;
  /** What a return would take from here, looked at every few seconds; null where it cannot be asked for. */
  interface Foreseen {
    f?: CruisePanelFlight;
    at: number;
    end: string;
    says: HomeForecast | null;
  }
  const chosen: Foreseen = {at: 0, end: '', says: null},
    soonest: Foreseen = {at: 0, end: '', says: null};
  /** To the end that is chosen in the window, or to the one the assist takes: the one reached sooner. */
  function foresee(f: CruisePanelFlight, kept: Foreseen): HomeForecast | null {
    if (
      kept.f !== f ||
      Math.abs(f.universalTime - kept.at) > 5 ||
      (kept === chosen && kept.end !== runwaySelection.end)
    ) {
      const ready = !returnReadiness(f, RETURN_SPEED, runwaySelection.end),
        end = kept === soonest && ready ? quickerEnd(f, RETURN_SPEED) : runwaySelection.end;
      Object.assign(kept, {f, end, at: f.universalTime, says: homeForecast(f, RETURN_SPEED, end)});
    }
    return kept.says;
  }
  /** One press: home from here, to the end of the runway that is reached sooner. */
  function goHome(f: CruisePanelFlight): string {
    const authority = cruiseAuthority(f) || cruisePropulsion(f);
    if (authority) return authority;
    if (f.telemetry.contacts || !f.started) return '離陸してから使えます';
    if (!runwayApproach(f.pos, f.universalTime)) return 'この星には滑走路がありません';
    try {
      if (returnReadiness(f, RETURN_SPEED, runwaySelection.end)) {
        // Too high, too far, on the way up or leaning over: it flies level towards the runway until it can.
        const speed = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length();
        const least = slowestCruise(f);
        if (speed < least)
          return '遅すぎます（' + Math.round(speed) + ' m/s）。機首を下げて' + least + ' m/s以上に';
        claim();
        stop();
        owner = f;
        homing = true;
        pilot = new CruisePilot(f, homeward(f));
        noteAutopilotStart();
        message = '';
        sync();
      } else {
        runwaySelection.set(quickerEnd(f, RETURN_SPEED));
        returnNow(f, RETURN_SPEED);
      }
      return '';
    } catch (error) {
      homing = false;
      return error instanceof Error ? error.message : String(error);
    } finally {
      update();
    }
  }
  /** Level, at the height of a return, towards the runway. */
  function homeward(f: CruisePanelFlight): CruiseSettings {
    const at = runwayThreshold(runwaySelection.end, f.universalTime).sub(f.pos),
      least = approachSpeedLimit(f),
      far = at.length() > 38000,
      now = compassHeading(new T.Vector3(0, 0, 1).applyQuaternion(f.q), f.pos, f.universalTime) ?? 90;
    return cruiseSettings({
      speed: Math.round(Math.max(least, Math.min(far ? 220 : 1.3 * least, 350))),
      altitude: 1200,
      heading: Math.round(far ? (compassHeading(at, f.pos, f.universalTime) ?? now) : now) % 360,
      mode: 'altitude',
      vertical: 0
    });
  }
  function render(f: CruisePanelFlight) {
    const win = panel;
    if (!win) throw Error('自動操縦の窓が開いていません');
    inputError = null;
    win.content.replaceChildren();
    const settings = defaults(f),
      inputs: Record<string, HTMLInputElement> = {};
    for (const [key, label, min, max, step] of [
      ['speed', '対気速度 m/s', SLOWEST, 350, 1],
      ['altitude', '高度 m', 300, 15000, 10],
      ['vertical', '昇降率 m/s', -10, 10, 0.5],
      ['heading', '針路 °', 0, 359, 1]
    ] as const satisfies readonly (readonly [CruiseNumberKey, string, number, number, number])[]) {
      const row = root.createElement('label'),
        input = root.createElement('input');
      row.textContent = label;
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(settings[key]);
      input.setAttribute('aria-label', label);
      input.style.width = '90px';
      row.style.cssText = 'display:flex;justify-content:space-between;gap:12px;margin:6px 0';
      row.append(input);
      win.content.append(row);
      inputs[key] = input;
    }
    const mode = root.createElement('select');
    mode.setAttribute('aria-label', '垂直制御');
    for (const [value, label] of [
      ['altitude', '高度保持'],
      ['vertical', '昇降率保持']
    ]) {
      const o = root.createElement('option');
      o.value = value;
      o.textContent = label;
      mode.append(o);
    }
    mode.value = settings.mode;
    const settingsNow = () =>
      cruiseSettings({
        ...Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, Number(v.value)])),
        mode: mode.value
      });
    const apply = () => {
      departure.cancel();
      if (takeoff || landing.pilot || returning.owner) stop();
      try {
        const next = settingsNow();
        const problem = cruiseTargetReadiness(f, next);
        if (problem) throw Error(problem);
        inputError = null;
        f.cruiseSettings = next;
        if (pilot && owner === f) {
          pilot.target = {...next};
          pilot.duration = 0;
          pilot.settled = 0;
        }
        message = '待機';
      } catch (error) {
        inputError = error instanceof Error ? error.message : String(error);
      }
      update();
    };
    for (const input of Object.values(inputs)) {
      input.oninput = apply;
      input.onchange = apply;
    }
    mode.onchange = apply;
    const start = root.createElement('button');
    start.id = 'cruiseStart';
    start.textContent = '開始';
    start.onclick = () => {
      try {
        const next = cruiseSettings({
          ...Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, Number(v.value)])),
          mode: mode.value
        });
        inputError = null;
        const reason = cruiseReadiness(f) || cruiseTargetReadiness(f, next);
        if (reason) {
          refuse(() => cruiseReadiness(f) || cruiseTargetReadiness(f, next), reason);
          return;
        }
        claim();
        stop();
        owner = f;
        f.cruiseSettings = next;
        pilot = new CruisePilot(f, next);
        metrics.autopilot('cruise');
        noteAutopilotStart();
        message = '捕捉中';
        sync();
      } catch (error) {
        inputError = error instanceof Error ? error.message : String(error);
      }
      update();
    };
    const halt = root.createElement('button');
    halt.textContent = '停止';
    halt.onclick = () => {
      stop();
      update();
    };
    const predict = root.createElement('button');
    predict.id = 'takeoffForecast';
    predict.textContent = '離陸予測';
    const forecast = async () => {
      stop();
      owner = f;
      inputError = null;
      message = '予測中';
      update();
      try {
        const next = settingsNow();
        f.cruiseSettings = next;
        const result = await departure.prepare(f, next, second => {
          message = `予測中 · 離陸から ${second} 秒`;
          update();
        });
        if (getState().flight !== f) return;
        if (result.status === 'cancelled') return;
        message =
          result.status === 'stale'
            ? '状態が変わりました · 再予測'
            : result.accepted
              ? '離陸準備完了'
              : result.status === 'airborne'
                ? '滑走路の余裕不足'
                : '離陸を予測できません';
      } catch (error) {
        inputError = error instanceof Error ? error.message : String(error);
      }
      update();
    };
    predict.onclick = forecast;
    const depart = root.createElement('button');
    depart.id = 'takeoffStart';
    depart.textContent = '離陸開始';
    depart.onclick = async () => {
      // Without a forecast it is made first: one press is enough.
      if (departure.state !== 'ready') {
        await forecast();
        if (departure.state !== 'ready' || getState().flight !== f) return;
      }
      try {
        inputError = null;
        const next = settingsNow(),
          candidate = departure.start(f, next);
        claim();
        if (pilot) {
          pilot.stop(ownerFlight());
          pilot = null;
        }
        owner = f;
        // Given back, the craft holds its attitude: a direction followed before does not come back.
        takeoffPrevious = {sas: f.sas, sasMode: 'hold', trim: f.trim};
        takeoff = candidate;
        metrics.autopilot('takeoff');
        noteAutopilotStart();
        message = '滑走';
        sync();
      } catch (error) {
        inputError = error instanceof Error ? error.message : String(error);
      }
      update();
    };
    const prepareLanding = root.createElement('button');
    prepareLanding.id = 'landingPrepare';
    prepareLanding.textContent = '着陸準備';
    prepareLanding.onclick = async () => {
      owner = f;
      inputError = null;
      message = '着陸計算中';
      landingNotice = null;
      try {
        const pending = landing.prepare(f, {end: runwaySelection.end});
        update();
        const result = await pending;
        if (getState().flight !== f || result.status === 'cancelled') return;
        landingNotice =
          result.status === 'ready'
            ? `着陸準備完了 · ${runwaySelection.end}`
            : result.status === 'stale'
              ? '進入状態が変わりました · 再準備'
              : '着陸速度を算出できません';
      } catch (error) {
        inputError =
          (error instanceof Error ? error.message : String(error)) +
          // (The list below is that of the return, which brings the craft to where this one begins.)
          (returnReadiness(f, defaults(f).speed, runwaySelection.end)
            ? ''
            : '。「帰投・着陸」なら、ここから始められます');
      }
      update();
    };
    const land = root.createElement('button');
    land.id = 'landingStart';
    land.textContent = '着陸開始';
    land.onclick = () => {
      try {
        inputError = null;
        if (!landing.readyFor(f)) throw Error('進入状態が変わりました。着陸を再準備してください');
        claim();
        departure.cancel();
        if (pilot) {
          pilot.stop(ownerFlight());
          pilot = null;
        }
        if (takeoff) {
          const o = ownerFlight();
          Object.assign(o, takeoffPrevious);
          o.holdQ = o.q.clone();
          takeoff = null;
        }
        owner = f;
        landing.start(f);
        metrics.autopilot('landing');
        noteAutopilotStart();
        landingNotice = null;
        message = '進入';
        sync();
      } catch (error) {
        inputError = error instanceof Error ? error.message : String(error);
      }
      update();
    };
    const returnButton = root.createElement('button');
    returnButton.id = 'aircraftReturn';
    returnButton.textContent = '帰投・着陸';
    returnButton.onclick = () => {
      try {
        inputError = null;
        const next = settingsNow(),
          reason = returnReadiness(f, next.speed, runwaySelection.end);
        if (reason) {
          refuse(() => returnReadiness(f, next.speed, runwaySelection.end), reason);
          return;
        }
        returnNow(f, next.speed);
      } catch (error) {
        inputError = error instanceof Error ? error.message : String(error);
      }
      update();
    };
    const goAround = root.createElement('button');
    goAround.id = 'landingGoAround';
    goAround.textContent = '復行';
    goAround.onclick = () => {
      activeLanding().goAround(f);
      update();
    };
    const out = root.createElement('output');
    out.id = 'cruiseStatus';
    out.style.cssText = 'display:block;margin-top:8px';
    const direction = runwaySelector(root);
    direction.id = 'autopilotRunwayEnd';
    // What 帰投・着陸 needs, each with its value now (return-checklist.ts).
    const checklist = root.createElement('ul');
    checklist.id = 'returnChecklist';
    checklist.className = 'flightChecklist';
    checklist.setAttribute('aria-label', '帰投・着陸の条件');
    win.content.append(
      mode,
      direction,
      start,
      predict,
      depart,
      returnButton,
      prepareLanding,
      land,
      goAround,
      halt,
      out,
      checklist
    );
    shown = f;
  }
  /** A start that was refused, and what asks again whether it would be now. */
  let refused: {why: () => string | null; text: string} | null = null;
  function refuse(why: () => string | null, text: string): void {
    refused = {why, text};
    inputError = text;
    notice(text);
    update();
  }
  /** The reason follows the flight; when nothing is in the way any more, the panel says that. */
  function askAgain(): void {
    if (!refused) return;
    if (inputError !== refused.text) {
      refused = null;
      return;
    }
    const text = refused.why();
    if (text) refused.text = text;
    else {
      refused = null;
      message = '条件がそろいました。もう一度押すと始まります';
    }
    inputError = text;
  }
  function update(): void {
    const {flight: f, atCenter} = getState();
    if (
      (pilot || takeoff || returning.owner || departure.state !== 'idle' || landing.state !== 'idle') &&
      (owner !== f || atCenter)
    )
      stop('機体の切り替え');
    runwaySelection.bind(f);
    button.hidden = !f || atCenter || !hasCruiseHardware(f);
    if (button.hidden || !f) {
      close();
      return;
    }
    const doing =
        returnStatus() ||
        landingStatus() ||
        (takeoff ? takeoffStatus() : overridden ? '手動操縦中' : homing ? HOMING : pilot?.status),
      status = doing ? [doing, runwayDistance(f)].filter(Boolean).join(' · ') : doing;
    button.textContent = status ? '自動操縦 · ' + status : '自動操縦';
    if (!panel) return;
    if (shown !== f) render(f);
    element(panel.content, '#autopilotRunwayEnd', 'select').value = runwaySelection.end;
    const ground = f.environment === 'runway' && bodyAltitude(f.pos, f.universalTime) < 30;
    if (departure.state === 'ready' && !departure.readyFor(f, defaults(f)))
      message = '状態が変わりました · 再予測';
    if (landing.state === 'ready' && !landing.readyFor(f)) landingNotice = '進入状態が変わりました · 再準備';
    const preparing =
      landing.state === 'planning'
        ? '着陸計算中'
        : landing.state === 'ready'
          ? `着陸準備完了 · ${runwaySelection.end}`
          : null;
    askAgain();
    const out = element(panel.content, 'output', 'output');
    out.classList.toggle('refused', !!inputError);
    out.textContent =
      inputError ||
      (returning.owner && returning.message && [returning.message, status].filter(Boolean).join(' · ')) ||
      preparing ||
      landingNotice ||
      (returning.pilot?.outbound && !returning.landing.pilot
        ? returnPhase() +
          '。向き・高さ・速さをそろえるため、いったん滑走路から離れることがあります。' +
          [runwayDistance(f), timeText(f)].filter(Boolean).join(' · ')
        : '') ||
      status ||
      (message === '待機'
        ? (ground ? departureReadiness(f, defaults(f)) : cruiseReadiness(f)) || message
        : message);
    element(panel.content, '#cruiseStart', 'button').disabled =
      !!pilot ||
      !!takeoff ||
      !!landing.pilot ||
      !!returning.owner ||
      landing.state === 'planning' ||
      departure.state === 'predicting';
    element(panel.content, '#takeoffForecast', 'button').hidden = !ground;
    element(panel.content, '#takeoffForecast', 'button').disabled =
      !!pilot ||
      !!takeoff ||
      !!landing.pilot ||
      !!returning.owner ||
      landing.state === 'planning' ||
      departure.state === 'predicting';
    element(panel.content, '#landingPrepare', 'button').hidden = ground;
    element(panel.content, '#landingPrepare', 'button').disabled =
      !!landing.pilot || !!returning.owner || landing.state === 'planning';
    element(panel.content, '#landingPrepare', 'button').title =
      landingReadiness(f, runwaySelection.end) || '';
    element(panel.content, '#landingGoAround', 'button').hidden = !activeLanding().pilot;
    element(panel.content, '#landingGoAround', 'button').disabled =
      activeLanding().pilot?.phase !== 'approach';
    element(panel.content, '#landingStart', 'button').hidden = ground;
    element(panel.content, '#landingStart', 'button').disabled =
      landing.state !== 'ready' || !!returning.owner;
    element(panel.content, '#takeoffStart', 'button').hidden = !ground;
    element(panel.content, '#takeoffStart', 'button').disabled =
      departure.state === 'predicting' ||
      !!pilot ||
      !!takeoff ||
      !!landing.pilot ||
      !!returning.owner ||
      landing.state === 'planning';
    element(panel.content, '#aircraftReturn', 'button').hidden = ground;
    element(panel.content, '#aircraftReturn', 'button').disabled =
      !!returning.owner ||
      !!landing.pilot ||
      landing.state === 'planning' ||
      departure.state === 'predicting';
    element(panel.content, '#aircraftReturn', 'button').title =
      returnReadiness(f, defaults(f).speed, runwaySelection.end) || '';
    // The conditions of the return with their live values, while it can still be asked for.
    const list = element(panel.content, '#returnChecklist', 'ul'),
      rows =
        ground || returning.owner || landing.pilot
          ? []
          : returnChecklist(f, defaults(f).speed, runwaySelection.end, foresee(f, chosen));
    list.hidden = !rows.length;
    if (list.childElementCount !== rows.length)
      list.replaceChildren(...rows.map(() => root.createElement('li')));
    for (const [i, item] of [...list.children].entries()) {
      const row = rows[i];
      item.className = row.ok ? 'ok' : 'warn';
      setText(item, (row.ok ? '✓ ' : '! ') + row.label + ' · ' + row.value);
    }
  }
  /** Down whole and standing: however the pilot has ended its roll, that is a landing. */
  const atRest = (f: CruisePanelFlight): boolean =>
    !f.crashed && !!f.telemetry.groundContact && (f.telemetry.surfaceSpeed ?? 9) < 3;
  /** The autopilot that has just ended by itself: `message` says how. */
  const ended = (name: string, done = false) => noteAutopilotStop(name, message, {done});
  function step(f: CruisePanelFlight, dt: number, manual = false): AutopilotCommands | undefined {
    overridden = manual && !!pilot;
    if (!pilot && !takeoff && !landing.pilot && !returning.owner) thrustAtStart = null;
    else {
      const thrust = thrustSignature(f);
      thrustAtStart ??= thrust;
      if (thrust !== thrustAtStart) {
        const wasTakeoff = !!takeoff,
          name = flyingName();
        stop('異常停止');
        message = (wasTakeoff ? '離陸中止' : '異常停止') + ' · エンジンの推力が変わりました。手動操縦へ';
        ended(name);
        notice(message);
        thrustAtStart = null;
        update();
        return {};
      }
    }
    if (returning.owner) {
      const wasSas = f.sas,
        wasMode = f.sasMode,
        commands = returning.step(f, dt);
      if (!returning.owner) {
        message =
          returning.state === 'landed' || atRest(f)
            ? '着陸完了'
            : returning.state === 'failed'
              ? '異常停止 · ' + (returning.message || '制御不能')
              : returning.message || '待機';
        ended('自動帰投', returning.state === 'landed' || atRest(f));
        sync();
      } else if (wasSas !== f.sas || wasMode !== f.sasMode) sync();
      return commands;
    }
    if (landing.pilot) {
      // A landing started on its own (着陸開始) that went around flies the return circuit for another try.
      if (landing.pilot.phase === 'recovery-hold') {
        landing.stop('manual');
        try {
          returning.start(f, {speed: defaults(f).speed, end: runwaySelection.end});
          owner = f;
          message = '再進入';
        } catch (error) {
          message = '異常停止 · ' + (error instanceof Error ? error.message : String(error));
          ended('自動着陸');
          notice(message);
        }
        sync();
        update();
        return {};
      }
      const wasSas = f.sas,
        wasMode = f.sasMode,
        commands = landing.step(f, dt);
      if (!landing.pilot) {
        message =
          landing.state === 'landed'
            ? '着陸完了'
            : landing.state === 'failed'
              ? '異常停止 · ' + (landing.faultMessage || '制御不能')
              : '待機';
        ended('自動着陸', landing.state === 'landed');
        sync();
      } else if (wasSas !== f.sas || wasMode !== f.sasMode) sync();
      return commands;
    }
    if (takeoff) {
      if (f !== owner) {
        stop('機体の切り替え');
        return {};
      }
      const fault = cruiseAuthority(f) || cruisePropulsion(f);
      if (fault) {
        stop('異常停止');
        message = fault;
        ended('自動離陸');
        return {};
      }
      const wasSas = f.sas,
        wasMode = f.sasMode;
      const commands = takeoff.update(f, dt);
      if (takeoff.phase === 'stopped') {
        const reason = takeoff.reason;
        stop('異常停止');
        if (reason) {
          message = '離陸中止 · ' + reason;
          ended('自動離陸');
          notice(message);
        }
      } else if (wasSas !== f.sas || wasMode !== f.sasMode) sync();
      return commands;
    }
    if (!pilot) return;
    if (f !== owner) {
      stop('機体の切り替え');
      return;
    }
    if (homing && !manual && f.universalTime >= homeAsked) {
      homeAsked = f.universalTime + 1;
      if (!returnReadiness(f, RETURN_SPEED, runwaySelection.end)) {
        runwaySelection.set(quickerEnd(f, RETURN_SPEED));
        returnNow(f, RETURN_SPEED);
        update();
        return {};
      }
      pilot.target = homeward(f);
    }
    if (!hasCruiseHardware(f)) {
      stop('異常停止');
      return;
    }
    // The player flies while an attitude key is held; the captured target is flown again on release.
    if (manual) {
      pilot.settled = 0;
      pilot.duration = 0;
      return;
    }
    const wasSas = f.sas,
      wasMode = f.sasMode;
    pilot.update(f, dt);
    if (!pilot.running) {
      const detail = pilot.faultMessage;
      stop('異常停止');
      if (detail) message = '異常停止 · ' + detail;
      ended('自動操縦');
    } else if (wasSas !== f.sas || wasMode !== f.sasMode) sync();
  }
  const open = () => {
    if (panel) {
      panel.front();
      return;
    }
    panel = floatingWindow(root.body, {title: '自動操縦', x: innerWidth - 330, y: 150, onClose: close});
    panel.element.classList.add('cruiseWindow');
    const f = getState().flight;
    if (!f) throw Error('自動操縦の対象機体がありません');
    render(f);
    update();
  };
  button.onclick = open;
  /** What the runway pilots and the cruise do next, as far as it is known. */
  const upcoming = (f: CruisePanelFlight): string => {
    if (takeoff) return '浮揚後は 自動操縦（高度 ' + Math.round(takeoff.target.altitude) + ' m）へ';
    if (pilot)
      return (
        '目標 ' +
        Math.round(pilot.target.speed) +
        ' m/s · ' +
        (pilot.target.mode === 'vertical'
          ? '昇降率 ' + pilot.target.vertical + ' m/s'
          : '高度 ' + Math.round(pilot.target.altitude) + ' m') +
        ' · 針路 ' +
        String(Math.round(pilot.target.heading)).padStart(3, '0') +
        '°'
      );
    return [runwayDistance(f), timeText(f)].filter(Boolean).join(' · ');
  };
  registerAutopilot(() => {
    const name = flyingName();
    if (!name || !owner) return null;
    return {
      id: 'cruise',
      name,
      phase:
        returnPhase() ||
        landingStatus() ||
        (takeoff ? takeoffStatus() : homing ? HOMING : pilot?.status) ||
        '',
      next: homing ? '整ったら、自動で滑走路へ向かいます' : upcoming(owner),
      manual: overridden,
      stop: () => {
        stop();
        update();
      }
    };
  });
  for (const type of ['input', 'click', 'change'])
    root.addEventListener(
      type,
      e => {
        const target = e.target;
        if (!isControlTarget(target)) return;
        const reason = takeoverControl(target);
        if (reason)
          preserveManualControlEdit(target, () => {
            stop(reason);
            update();
          });
      },
      true
    );
  window.addEventListener(
    'keydown',
    e => {
      if (!acceptsFlightKey(e.target, e.code)) return;
      const controlled = pilot || takeoff || landing.pilot || returning.owner ? owner : null,
        // Level flight yields to an attitude key; the runway pilots cannot take it back safely near the
        // ground, and a prepared take-off or landing no longer fits: those end.
        reason =
          takeoverKey(e, !!pilot && !takeoff) || (!controlled && isAttitudeKey(e.code) ? '操縦キー' : '');
      if (!reason) return;
      stop(reason);
      // The throttle command that releases cruise is applied here as well, so it also
      // holds while paused, where the main key handler ignores keys.
      if (controlled && (e.code === 'KeyX' || e.code === 'KeyZ')) {
        controlled.throttle = e.code === 'KeyX' ? 0 : 1;
        sync();
      }
      update();
    },
    true
  );
  runwaySelection.subscribe(() => {
    if (landing.state !== 'idle' || returning.owner) stop('着陸方向の変更');
    inputError = null;
    landingNotice = null;
    update();
  });
  return {
    update,
    begin() {
      const {flight: f} = getState();
      if (!f) return '';
      const refused = goHome(f);
      if (!root.body.classList.contains('touch')) open();
      return refused;
    },
    get passenger() {
      return homing || (returning.state === 'return' && !!returning.pilot?.outbound);
    },
    step,
    stop,
    close,
    get active() {
      return !!pilot || !!takeoff || !!landing.pilot || !!returning.owner;
    },
    progress() {
      const status =
        returnStatus() || landingStatus() || (takeoff ? takeoffStatus() : homing ? HOMING : pilot?.status);
      if (!owner || !status) return null;
      // The distance stands beside it (runway-sign.ts), and why the last approach was broken off stays there.
      const left = timeText(owner);
      return (
        '自動操縦：' +
        status +
        (returning.owner && returning.message ? ' · ' + returning.message : '') +
        (left ? ' · ' + left : '')
      );
    },
    forecast() {
      const {flight: f} = getState();
      return f && !flyingName() && hasCruiseHardware(f) && !f.telemetry.contacts && approachShape(f).slow
        ? foresee(f, soonest)
        : null;
    },
    release() {
      const returnPrevious = returning.owner
          ? (returning.pilot?.previous ?? returning.landing.previous)
          : null,
        [name, previous] = takeoff
          ? ['自動離陸', takeoffPrevious]
          : pilot
            ? ['自動操縦', pilot.previous]
            : landing.pilot
              ? ['自動着陸', landing.previous]
              : ['自動帰投', returnPrevious];
      return owner && previous && (takeoff || pilot || landing.pilot || returning.owner)
        ? {name, owner, settings: {...previous}}
        : null;
    }
  };
}
