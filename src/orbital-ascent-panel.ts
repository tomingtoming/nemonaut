import {HELD} from './attitude-hold.js';
import {hasVacuumEngine} from './engine-medium.js';
import {AscentSession, type AscentSettings} from './ascent-session.js';
import {keepAscentTarget, lastAscentTarget, orbitalAscentSettings} from './orbital-ascent-settings.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {acceptsFlightKey} from './flight-keyboard.js';
import {preserveManualControlEdit, isControlTarget} from './manual-control-edit.js';
import {element, elements, missing, setText} from './dom.js';
import {ascentReadout, formatAltitude, insertionNumbers} from './ascent-status.js';
import {readoutRows, type ReadoutRows} from './autopilot-rows.js';
import {solidUnspent, stagePerformance} from './resources.js';
import {
  RELEASED,
  autopilotStatus,
  noteAutopilotStart,
  noteAutopilotStop,
  registerAscentBurn,
  registerAutopilot
} from './autopilot-status.js';
import {takeoverControl, takeoverKey} from './pilot-takeover.js';
import {metrics} from './metrics.js';
import {attitudeReading} from './attitude-state.js';
import {thrustTurn} from './thrust-turn.js';
import type {Flight} from './core.js';
import type {PilotRelease} from './pilot-release.js';
import {ascentPhase, launchPhase, type AutoWarpPhase} from './auto-warp.js';
import type {AscentWait} from './warp-refusal.js';
import {autoWarpToggle} from './auto-warp-ui.js';
import {onMoon} from './lunar-launch.js';
import {LunarLaunchPilot} from './lunar-launch-pilot.js';
import {launchReadout} from './lunar-launch-readout.js';
import {lunarLaunchSettings} from './lunar-launch-settings.js';
import {lunarLaunchView, type LunarLaunchView} from './lunar-launch-view.js';
import {ascentSettingsUi, type AscentSettingsUi} from './ascent-settings-ui.js';
import {ascentOptions} from './ascent-options.js';
import {ascentForecast} from './ascent-estimate.js';
import {burnStages} from './burn-estimate.js';
import {countdown, onPad, planeLaunch, restsOnPad, type PlaneLaunch} from './launch-window.js';
import {formatDuration} from './orbit-plan.js';
import {stageKey} from './flight-keyboard.js';
import {BOOSTERS, ascentReadiness, inFlight} from './ascent-readiness.js';
import type {Vector3} from 'three';

/** Why the target cannot be typed over while the ascent flies to it. */
const LOCKED = '飛行中は変えられません。停止してから変更し、「再開」で続けます';
/** How the pilot reports the plain case (ascent-prototype.ts). */
const ON_TARGET = '目標軌道に到達しました';
/** Seconds before a timed launch from which every step is flown. */
const LAUNCH_STILL = 10;
/** Seconds the window says how an ascent joined in flight goes on; then the phase above speaks for itself. */
const JOINED_NOTE = 20;
export type OrbitalAscentFlight = Flight;
export interface OrbitalAscentState {
  flight: OrbitalAscentFlight | null | undefined;
  atCenter: boolean;
}
export interface OrbitalAscentHooks {
  claim(): void;
  sync(): void;
  onRemoved(id: string): void;
  /** It waits for the player now: back to normal speed. */
  attention(why: string): void;
}
export interface OrbitalAscentPanel {
  update(): void;
  /** Starts at once with the settings as they are, its window beside it where there is room; '' or why it cannot. */
  begin(): string;
  /** `manual`: the player holds an attitude key this step. */
  step(f: OrbitalAscentFlight, dt: number, manual?: boolean): void;
  /** Offers on the indicator to go on with the ascent this vessel was flying when it was saved. */
  offer(f: OrbitalAscentFlight, reason: string): void;
  /** Stops the ascent; the reason is shown ('' when the flight itself ends). */
  stop(reason?: string): void;
  close(): void;
  readonly active: boolean;
  /** What the flying ascent does, as the warp's refusals read it; null while it does not fly. */
  readonly warpWait: AscentWait | null;
  /** Seconds fast time may still run before a timed launch; Infinity without one. */
  launchBudget(f: OrbitalAscentFlight): number;
  /** Why fast time of `level` is refused just before a timed launch; '' otherwise. */
  launchRefusal(level: number): string;
  /** Waiting for a timed launch at rest on the pad: fast time may run there. */
  readonly onPad: boolean;
  /** The coast automatic time warp may skip (auto-warp.ts); null in every other phase. */
  autoWarp(): AutoWarpPhase | null;
  /** While flying: the settings its stop restores, for a flight record that does not resume it. */
  release(): PilotRelease | null;
}
export function mountOrbitalAscent(
  root: Document,
  getState: () => OrbitalAscentState,
  {claim, sync, onRemoved, attention}: OrbitalAscentHooks
): OrbitalAscentPanel {
  const session = new AscentSession(),
    button = root.createElement('button');
  button.id = 'openOrbitalAscent';
  button.textContent = '自動投入';
  const systems = root.querySelector('#flightSystems');
  if (!systems) throw Error('画面要素が見つかりません: #flightSystems');
  systems.append(button);
  let panel: FloatingWindow | null = null,
    shown: OrbitalAscentFlight | null = null,
    bound: OrbitalAscentFlight | null | undefined = null,
    message = '待機',
    /** The body the message is about, and whether it tells of the orbit reached: over once the craft has left it or come down. */
    news: {body: string; done: boolean} | null = null,
    readout: ReadoutRows | null = null,
    /** On the Moon the window has another inside (lunar-launch-view.ts). */
    moonView: LunarLaunchView | null = null,
    /** The moon whose form is shown; null for the one of home. */
    viewMoon: ReturnType<typeof onMoon> = null,
    details: AscentSettingsUi | null = null,
    /** The launch into the target's plane that is counted down to. */
    timed: {flight: OrbitalAscentFlight; launch: PlaneLaunch} | null = null,
    /** What the forecast said of the settings before the start; worked out again when they or the craft change. */
    foreseen = {key: '', warning: '', refusal: ''},
    noteUntil = 0;
  const close = () => {
    panel?.remove();
    panel = null;
    shown = null;
    readout = moonView = null;
    details = null;
  };
  /** The ascent gave the vessel back: say why, in the window until the next start and on the indicator. */
  const ended = (f: OrbitalAscentFlight, reason: string, done = false) => {
    const o = f.orbit,
      moon = onMoon(f),
      // Into a target's plane, or without the circularisation, the pilot says what was reached.
      reached = reason === ON_TARGET ? '目標軌道に到達' : reason;
    message = done
      ? reached +
        ' · 遠点 ' +
        formatAltitude(o?.apoapsis ?? NaN) +
        ' / 近点 ' +
        formatAltitude(o?.periapsis ?? NaN) +
        '（目標 ' +
        formatAltitude(
          (moon ? lunarLaunchSettings(f, moon) : orbitalAscentSettings(f.orbitalAscentSettings ?? {}))
            .altitude
        ) +
        '）' +
        (moon ? ' · つぎは軌道マップで「母星へ帰るマニューバを作る」' : '')
      : '停止：' + reason + ' · 「投入開始」で今の状態から再開';
    news = {body: o?.bodyId ?? '', done};
    noteAutopilotStop(
      '自動投入',
      done ? reached : reason,
      done
        ? {done}
        : {
            resume: () => engage(f, f.orbitalAscentSettings ?? {}),
            resumable: () => getState().flight === f && !f.crashed
          }
    );
  };
  const untilLaunch = () => (timed ? timed.launch.epoch - timed.flight.universalTime : Infinity);
  /** Ends a countdown: the craft stays on its pad, nothing was lit. */
  const abort = (reason: string) => {
    if (!timed) return;
    const {flight} = timed;
    timed = null;
    message = reason ? '発射を取りやめました：' + reason : '待機';
    if (reason) noteAutopilotStop('自動投入', '発射の取りやめ（' + reason + '）', {});
    if (getState().flight === flight) update();
  };
  const stop = (reason = '停止ボタン') => {
    abort(reason);
    const f = session.owner;
    if (!f) return;
    session.stop('cancelled', reason);
    if (reason) ended(f, reason);
    else message = '待機';
    sync();
  };
  /** Starts the ascent from the state the vessel is in; returns '' or why it does not. */
  const engage = (
    f: OrbitalAscentFlight,
    target: Parameters<typeof orbitalAscentSettings>[0],
    plane: Vector3 | null = null
  ): string => {
    try {
      // On the Moon the session flies to the orbit asked for there; the one for home stays as it is.
      const settings = onMoon(f) ? null : orbitalAscentSettings(target);
      timed = null;
      const {refusal} = !settings || inFlight(f) ? {refusal: ''} : foresee(f, settings);
      if (refusal) throw Error(refusal);
      session.start(f, settings ?? undefined, plane);
      metrics.autopilot('ascent');
      // The plane of a target is its own: the player's inclination stays what it was set to.
      if (settings && !plane) {
        f.orbitalAscentSettings = settings;
        keepAscentTarget(settings);
      }
      claim();
      noteAutopilotStart();
      news = null;
      message = session.joined
        ? (f.orbit?.vertical ?? 0) < 0
          ? '飛行中から開始 · 降下を止めてから遠点を上げ直します'
          : '飛行中から開始 · 今の軌道から続けます'
        : '';
      noteUntil = f.universalTime + JOINED_NOTE;
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
      return message;
    } finally {
      update();
    }
    return '';
  };
  /** What these settings come to for this craft on its pad: '' where the forecast sees nothing against them. */
  function foresee(f: OrbitalAscentFlight, settings: ReturnType<typeof orbitalAscentSettings>) {
    const options = ascentOptions(settings.options),
      key = f.vesselId + JSON.stringify(settings) + f.parts.length + Math.round(f.fuelRatio * 1000);
    if (foreseen.key === key) return foreseen;
    const {lifts, missing} = ascentForecast(burnStages(f), options, settings.altitude);
    foreseen = {
      key,
      refusal:
        lifts !== 'no'
          ? ''
          : 'この上限では推力が重量を下回り、離陸できません。推力か加速度の上限を上げてください',
      warning:
        lifts === 'no'
          ? 'この上限では推力が重量を下回り、離陸できません'
          : lifts === 'hardly'
            ? 'この上限では推力が重量をほとんど上回らず、離陸できないおそれがあります'
            : missing > 0
              ? 'この設定では軌道に届かない見込みです' +
                (Number.isFinite(missing)
                  ? '（空気抵抗を除いても Δv が約 ' + Math.ceil(missing / 10) * 10 + ' m/s 足りません）'
                  : '（上がりきれずに落ちます）')
              : ''
    };
    return foreseen;
  }
  /** Counts down to the target's plane, or launches at once when the pad is in it. */
  function launchToPlane(f: OrbitalAscentFlight): void {
    try {
      const found = planeLaunch(f);
      if (typeof found === 'string') throw Error(found || '発射台の上で、目標を決めてから使えます');
      const settings = orbitalAscentSettings({
          ...(f.orbitalAscentSettings ?? lastAscentTarget()),
          inclination: found.inclination
        }),
        reason = ascentReadiness(f) || foresee(f, settings).refusal;
      if (reason) throw Error(reason);
      if (found.wait <= 0) {
        engage(f, settings, found.normal);
        return;
      }
      claim();
      noteAutopilotStart();
      timed = {flight: f, launch: found};
      message = '';
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    update();
  }
  /** Each step of a countdown: launches when the pad comes into the plane. */
  function count(f: OrbitalAscentFlight): void {
    if (!timed) return;
    if (f !== timed.flight || !onPad(f)) {
      abort(f !== timed.flight ? '機体の切り替え' : '機体が発射台にいません');
      return;
    }
    const due = countdown(f, timed.launch.epoch);
    if (due === 'wait') return;
    if (due === 'missed') {
      const next = planeLaunch(f);
      if (typeof next === 'string') abort(next || '軌道面を通り過ぎました');
      else timed = {flight: f, launch: next};
      return;
    }
    const {normal, inclination} = timed.launch,
      refused = engage(
        f,
        {...(f.orbitalAscentSettings ?? lastAscentTarget()), inclination},
        // As it is now: seen from the pad the plane has not moved, but the target may have burnt.
        (found => (typeof found === 'string' ? normal : found.normal))(planeLaunch(f))
      );
    if (refused) noteAutopilotStop('自動投入', refused, {});
  }
  function render(f: OrbitalAscentFlight) {
    if (!panel) throw Error('自動投入の窓がありません');
    const content = panel.content;
    content.replaceChildren();
    shown = f;
    readout = moonView = null;
    viewMoon = onMoon(f);
    if (viewMoon) {
      moonView = lunarLaunchView(root, content, f, {
        session,
        locked: LOCKED,
        start: () => void engage(f, {}),
        stop: () => stop(),
        message: () => (message === '待機' ? '' : message),
        clear: () => (message = '待機')
      });
      return;
    }
    const settings = orbitalAscentSettings(f.orbitalAscentSettings ?? lastAscentTarget()),
      inputs: Record<string, HTMLInputElement> = {};
    for (const [key, label, min, max, value] of [
      ['altitude', '軌道高度 km', 80, 500, settings.altitude / 1000],
      ['inclination', '軌道傾斜角 °', 0, 180, settings.inclination]
    ] as const) {
      const row = root.createElement('label'),
        input = root.createElement('input');
      row.textContent = label;
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = '1';
      input.value = String(value);
      input.setAttribute('aria-label', label);
      input.style.width = '90px';
      row.style.cssText = 'display:flex;justify-content:space-between;gap:12px;margin:6px 0';
      row.append(input);
      content.append(row);
      inputs[key] = input;
    }
    const locked = root.createElement('small');
    locked.className = 'apLocked';
    locked.textContent = LOCKED;
    locked.hidden = true;
    content.append(locked);
    const read = () => {
      if (Object.values(inputs).some(input => input.value.trim() === ''))
        throw Error('目標を入力してください');
      return orbitalAscentSettings({
        altitude: Number(inputs.altitude.value) * 1000,
        inclination: Number(inputs.inclination.value),
        options: details?.read()
      });
    };
    const edited = () => {
      try {
        f.orbitalAscentSettings = read();
        keepAscentTarget(f.orbitalAscentSettings);
        // The limits and the path apply at once, in flight too.
        if (session.owner === f) session.homePilot?.configure(f.orbitalAscentSettings.options);
        message = session.owner ? '' : '待機';
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
      }
      update();
    };
    for (const input of Object.values(inputs)) input.onchange = edited;
    details = ascentSettingsUi(root, edited);
    details.fill(ascentOptions(settings.options));
    const start = root.createElement('button'),
      halt = root.createElement('button'),
      status = root.createElement('output');
    start.textContent = '投入開始';
    halt.textContent = '停止';
    halt.className = 'apStop';
    status.setAttribute('role', 'status');
    start.onclick = () => {
      try {
        engage(f, read());
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
        update();
      }
    };
    halt.onclick = () => {
      stop();
      update();
    };
    readout = readoutRows(root);
    const plane = root.createElement('div'),
      planeButton = root.createElement('button'),
      planeText = root.createElement('small');
    plane.className = 'planeLaunch';
    planeButton.type = 'button';
    planeButton.textContent = '目標の軌道面へ発射';
    planeButton.title =
      '発射台が目標の軌道面を通る時刻まで待って発射し、その面の軌道に乗ります。会合はしません（追いつくのは軌道に乗ってから）';
    planeButton.onclick = () => launchToPlane(f);
    plane.append(planeButton, planeText);
    content.append(start, halt, autoWarpToggle(root), plane, readout.element, status, details.element);
  }
  function update() {
    const {flight: f, atCenter} = getState();
    if (session.owner && (session.owner !== f || atCenter)) stop('機体の切り替え');
    if (timed && (timed.flight !== f || atCenter)) abort('機体の切り替え');
    if (bound !== f) {
      bound = f;
      message = '待機';
    }
    if (f && news && !session.owner && ((news.done && f.landed) || f.orbit?.bodyId !== news.body)) {
      message = '待機';
      news = null;
    }
    button.hidden = !f || atCenter || !hasVacuumEngine(f.parts);
    if (button.hidden || !f) {
      close();
      return;
    }
    button.textContent = session.pilot ? '自動投入 · ' + session.pilot.phase : '自動投入';
    if (!panel) return;
    // The bar of the autopilot and the prompt come and go under it.
    panel.clamp();
    if (shown !== f || onMoon(f)?.id !== viewMoon?.id) {
      // What was said about the other body is over.
      if (shown === f && !session.owner) message = '待機';
      render(f);
    }
    if (moonView) {
      if (session.owner && message && f.universalTime > noteUntil) message = '';
      moonView.update();
      return;
    }
    const flying = !!session.owner,
      counting = timed?.flight === f,
      settings = orbitalAscentSettings(f.orbitalAscentSettings ?? lastAscentTarget()),
      told = flying || counting ? autopilotStatus() : null,
      {phase, next, rows} = ascentReadout(session.pilot, f, settings.altitude),
      stages = stagePerformance(f.parts, f.fuel, f.thermal, {rocketOnly: true}),
      current = stages.filter(s => s.stage <= Math.max(f.stage, 0)).at(-1),
      speed = (dv: number) => Math.round(dv).toLocaleString('en-US') + ' m/s';
    readout?.set(
      flying && session.manual ? '手動操縦中' : told?.warn || counting ? (told?.phase ?? '') : phase,
      session.manual && flying ? RELEASED : told?.warn || counting ? (told?.next ?? '') : next,
      [
        ...rows,
        [
          'Δv 残り この段 / 全段',
          (current ? speed(current.dv) : '—') + ' / ' + speed(stages.reduce((s, p) => s + p.dv, 0))
        ]
      ]
    );
    if (flying && message && f.universalTime > noteUntil) message = '';
    const boosters = !flying && !counting && solidUnspent(f);
    setText(
      element(panel.content, 'output', 'output'),
      boosters && (!message || message === '待機') ? BOOSTERS : message
    );
    const [start, halt] = elements(panel.content, ':scope > button', 'button');
    start.disabled = flying || counting || boosters;
    halt.disabled = !flying && !counting;
    const pad = flying || counting ? '' : planeLaunch(f),
      place = element(panel.content, '.planeLaunch', 'div');
    place.hidden = !pad;
    if (pad) {
      element(place, 'button', 'button').disabled = typeof pad === 'string';
      setText(
        element(place, 'small', 'small'),
        typeof pad === 'string'
          ? pad
          : pad.target +
              '：傾斜角 ' +
              pad.inclination.toFixed(1) +
              '° · ' +
              (pad.wait > 0 ? '発射まで ' + formatDuration(pad.wait) : 'いま発射できます')
      );
    }
    details?.refresh(f, {
      limiters: session.homePilot?.limiters ?? [],
      record: session.record && session.owner === f ? session.record : null,
      target: settings.altitude,
      warning: onPad(f) ? foresee(f, settings).warning : ''
    });
    for (const input of elements(panel.content, ':scope > label input[type=number]', 'input')) {
      input.disabled = flying || counting;
      input.title = flying ? LOCKED : '';
    }
    element(panel.content, '.apLocked', 'small').hidden = !flying;
  }
  function step(f: OrbitalAscentFlight, dt: number, manual = false) {
    count(f);
    if (!session.owner) return;
    const ids = new Set(f.parts.map(p => p.id)),
      was = session.owner,
      stage = f.stage,
      waited = !!session.homePilot?.waiting,
      sas = f.sas;
    session.step(f, dt, manual);
    for (const id of ids) if (!f.parts.some(p => p.id === id)) onRemoved(id);
    if (session.homePilot?.waiting && !waited) attention(session.homePilot.phase);
    if (!session.owner) ended(was, session.message, session.state === 'complete');
    if (stage !== f.stage || sas !== f.sas || !session.owner) sync();
  }
  const open = () => {
    if (panel) {
      panel.front();
      return;
    }
    panel = floatingWindow(root.body, {
      title: '自動投入',
      x: innerWidth - 330,
      y: 150,
      onClose: close,
      above: true
    });
    panel.element.classList.add('ascentWindow');
    render(getState().flight ?? missing('自動投入の対象機体'));
    update();
  };
  button.onclick = open;
  // The burn at the apoapsis, for the rows beside the navball: the numbers of the window above.
  let burnOf: unknown = null,
    burnMost = 0;
  registerAscentBurn(() => {
    const f = session.owner,
      pilot = session.pilot;
    if (!f || !pilot) return null;
    const due = pilot.insertion !== 'raise',
      n =
        pilot instanceof LunarLaunchPilot
          ? {
              circularDv: due ? pilot.circleDv : (pilot.forecast?.circle ?? NaN),
              circularBurn: pilot.circleBurn
            }
          : insertionNumbers(f, pilot.burnAcceleration);
    if (!Number.isFinite(n.circularDv)) return null;
    if (burnOf !== pilot || !due) burnMost = 0;
    burnOf = pilot;
    burnMost = Math.max(burnMost, n.circularDv);
    return {
      remainingDv: n.circularDv,
      totalDv: burnMost,
      burnTime: due && pilot.ignitionIn === 0 ? pilot.nextIn : n.circularBurn,
      ignitionIn: due ? pilot.ignitionIn : NaN,
      direction: due ? pilot.command : null
    };
  });
  /** On the Moon a weak burn turns the craft before the circle where its wheels have no electricity, as in a landing. */
  const moonStatus = (pilot: LunarLaunchPilot, f: OrbitalAscentFlight) => {
    const {phase, next} = launchReadout(pilot, f),
      powerless = pilot.byThrust && attitudeReading(f)?.sas === 'power';
    return {
      id: 'ascent' as const,
      name: '自動投入',
      phase: phase + (powerless && !pilot.turning ? '（電力切れ）' : ''),
      next: powerless ? next + ' · 向きはその前に弱い噴射で合わせます' : next,
      warn: powerless,
      // The engine steers while it burns.
      steers: powerless || f.throttle > 0,
      manual: session.manual,
      stop: () => {
        stop();
        update();
      }
    };
  };
  registerAutopilot(() => {
    if (timed)
      return {
        id: 'ascent',
        name: '自動投入',
        phase:
          '発射待ち：' +
          timed.launch.target +
          'の軌道面（傾斜角 ' +
          timed.launch.inclination.toFixed(1) +
          '°）',
        next: '発射まで ' + formatDuration(Math.max(0, untilLaunch())),
        // Nothing to steer on the pad: a key does nothing to it.
        steers: true,
        stop: () => {
          abort('停止ボタン');
          update();
        }
      };
    const f = session.owner;
    if (!f || !session.pilot) return null;
    const {pilot} = session;
    if (pilot instanceof LunarLaunchPilot) return moonStatus(pilot, f);
    const {phase, next} = ascentReadout(pilot, f, pilot.altitude);
    // At the circularisation its engine turns the craft (ascent-prototype.ts): wheels without electricity do
    // not stop it.
    const powerless =
      session.pilot.insertion !== 'raise' &&
      attitudeReading(f)?.sas === 'power' &&
      thrustTurn(f, 90) !== null;
    return {
      id: 'ascent',
      name: '自動投入',
      phase: powerless ? phase + '（電力切れ）' : phase,
      next: powerless ? [next, '向きはその前に弱い噴射で合わせます'].filter(Boolean).join(' · ') : next,
      warn: powerless,
      steers: powerless,
      manual: session.manual,
      stop: () => {
        stop();
        update();
      }
    };
  });
  /** The next stage is not the ascent's to fire. */
  const byHand = (): boolean => {
    const {options} = session.homePilot ?? {},
      f = session.owner;
    return (
      !!f &&
      !!options &&
      (!options.autostage || (options.lastStage.on && f.stage + 1 > options.lastStage.value))
    );
  };
  for (const type of ['input', 'click', 'change'])
    root.addEventListener(
      type,
      e => {
        const target = e.target;
        if (timed && isControlTarget(target) && takeoverControl(target)) {
          abort(takeoverControl(target));
          return;
        }
        if (!session.owner || !isControlTarget(target)) return;
        // Where the staging is the player's, the stage button is not a takeover.
        if (byHand() && target.closest?.('#stage')) return;
        const reason = takeoverControl(target);
        if (reason) preserveManualControlEdit(target, () => stop(reason));
      },
      true
    );
  window.addEventListener(
    'keydown',
    e => {
      if (timed && acceptsFlightKey(e.target, e.code) && takeoverKey(e)) {
        abort(takeoverKey(e));
        return;
      }
      const f = session.owner;
      if (!f || !acceptsFlightKey(e.target, e.code)) return;
      if (byHand() && e.code === stageKey) return;
      const reason = takeoverKey(e);
      if (!reason) return;
      stop(reason);
      if (e.code === 'KeyX' || e.code === 'KeyZ') {
        f.throttle = e.code === 'KeyZ' ? 1 : 0;
        sync();
      }
      update();
    },
    true
  );
  return {
    update,
    begin() {
      const {flight: f} = getState();
      if (!f) return '';
      const refused = solidUnspent(f) ? BOOSTERS : engage(f, f.orbitalAscentSettings ?? lastAscentTarget());
      if (!root.body.classList.contains('touch')) open();
      return refused;
    },
    step,
    offer: (f, reason) => {
      bound = f;
      ended(f, reason);
    },
    stop,
    close,
    get active() {
      return !!session.owner || !!timed;
    },
    launchBudget: f => (timed?.flight === f ? Math.max(0.001, untilLaunch() - LAUNCH_STILL + 1) : Infinity),
    launchRefusal: level => (level > 4 && untilLaunch() <= LAUNCH_STILL ? '発射の直前です（4倍まで）' : ''),
    get onPad() {
      return !!timed && restsOnPad(timed.flight);
    },
    get warpWait() {
      return !session.owner ? null : ascentPhase(session.pilot) ? 'coast' : 'powered';
    },
    autoWarp: () => (timed ? launchPhase(untilLaunch()) : session.owner ? ascentPhase(session.pilot) : null),
    release: () =>
      session.owner ? {name: '自動投入', owner: session.owner, settings: {...HELD, throttle: 0}} : null
  };
}
