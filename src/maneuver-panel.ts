import {satelliteById} from './bodies.js';
import {namedPlace as aboutMoon} from './body-names.js';
import {HELD} from './attitude-hold.js';
import {spec} from './catalog.js';
import {canControl} from './fleet.js';
import {storageKey} from './app-id.js';
import {ManeuverSession, remainingBurnPlan} from './maneuver-session.js';
import {formatAltitude} from './ascent-status.js';
import {formatDuration} from './orbit-plan.js';
import {readoutRows, type ReadoutRows} from './autopilot-rows.js';
import {
  RELEASED,
  autopilotStatus,
  burnStartLabel,
  noteAutopilotStart,
  noteAutopilotStop,
  registerAutopilot,
  registerBurnExecution,
  registerBurnTiming,
  registerThrustTurn,
  type BurnTiming,
  type TurnOffer
} from './autopilot-status.js';
import {takeoverControl, takeoverKey} from './pilot-takeover.js';
import {offAxisText} from './node-timing.js';
import * as T from 'three';
import {attitudeReading} from './attitude-state.js';
import {
  batteryOut,
  degreesTo,
  holdRunsOut,
  powerWays,
  turnShortage,
  wheelsFallShort
} from './autopilot-power.js';
import {pushText, thrustTurn, TURN_EARLIEST, turnLead, turnWithin} from './thrust-turn.js';
import {maneuverWarpBudget, WARP_LEAD} from './maneuver-warp.js';
import type {BurnWait} from './warp-refusal.js';
import {burnPhase, burnReady, type AutoWarpPhase} from './auto-warp.js';
import {autoWarpToggle} from './auto-warp-ui.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {acceptsFlightKey} from './flight-keyboard.js';
import {preserveManualControlEdit, isControlTarget} from './manual-control-edit.js';
import {element, missing, setText, setTitle} from './dom.js';
import type {Flight} from './core.js';
import {metrics} from './metrics.js';
import {maneuverUntouched, type ManeuverNodeRecord} from './maneuver-node.js';
import {plannedOrbit} from './plan-forecast.js';
import {chainOf, planCount, planLabel, planNumber} from './maneuver-chain.js';
import {advanceChain} from './chain-flight.js';
import {followEncounter} from './moon-encounter.js';
import type {PilotRelease} from './pilot-release.js';

const AUTOSTAGE_KEY = storageKey('burn-autostage');
function kept(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function keep(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {}
}
/** What the button of a run of all does. */
export const ALL_TIP =
  '残りのマニューバを順に全部噴射します。1つ終わるごとに、次のマニューバを実際の軌道から計算し直します。待つ間の加速は「自動で時間加速」です';
const NO_POWER = '電力切れで向きを変えられませんでした',
  TURN = '向き合わせ';
export type ManeuverPanelFlight = Flight;
interface ManeuverWindow {
  panel: FloatingWindow;
  halt: HTMLButtonElement;
  power: HTMLSelectElement;
  timing: HTMLSelectElement;
  start: HTMLButtonElement;
  /** Offered while more than one plan is left. */
  all: HTMLButtonElement;
  status: HTMLOutputElement;
  readout: ReadoutRows;
}
export interface ManeuverPanelState {
  flight: ManeuverPanelFlight | null | undefined;
  atCenter: boolean;
}
export interface ManeuverPanelHooks {
  claim(): void;
  sync(): void;
  /** Says that a plan is done and the next one is on. */
  say?(text: string): void;
}
export interface ManeuverPanel {
  update(): void;
  /** `manual`: the player holds an attitude key this step. */
  step(f: ManeuverPanelFlight, dt: number, manual?: boolean): void;
  /** Offers on the indicator to go on with the burn this vessel had engaged when it was saved. */
  offer(f: ManeuverPanelFlight, reason: string): void;
  /** Stops the burn; the reason is shown ('' when the flight itself ends). */
  stop(reason?: string): void;
  close(): void;
  readonly active: boolean;
  warpBudget(f: ManeuverPanelFlight): number;
  /** What the engaged burn waits for, as the warp's refusals read it; null while it is not engaged. */
  burnWait(f: ManeuverPanelFlight): BurnWait | null;
  /** The engaged burn is pointed and steady: fast time may run close to the ignition. */
  readonly burnReady: boolean;
  /** What automatic time warp may skip before the burn (auto-warp.ts); null while it burns or is idle. */
  autoWarp(f: ManeuverPanelFlight): AutoWarpPhase | null;
  /** While burning: the settings its stop restores, for a flight record that does not resume it. */
  release(): PilotRelease | null;
}
/** Stands in a message for the words the start button has when it is read: they follow the clock. */
const START = '\u0001';
export function mountManeuverPanel(
  root: Document,
  getState: () => ManeuverPanelState,
  {claim, sync, say = () => {}}: ManeuverPanelHooks
): ManeuverPanel {
  const session = new ManeuverSession(),
    button = root.createElement('button');
  button.id = 'openManeuverAutopilot';
  button.textContent = '自動噴射';
  const systems = root.querySelector('#flightSystems');
  if (!systems) throw Error('画面要素が見つかりません: #flightSystems');
  systems.append(button);
  let ui: ManeuverWindow | null = null,
    bound: ManeuverPanelFlight | null | undefined = null,
    node: ManeuverNodeRecord | null | undefined = null,
    message = '待機',
    /** The thrust and timing the next start uses: the window's selects, kept while it is closed. */
    chosen = {throttle: 0.1, timing: 'center'},
    /** A stage that runs dry is dropped and the next one lit: off until the player ticks it, then remembered. */
    autostage = kept(AUTOSTAGE_KEY),
    /** The charge was not expected to cover the turn of this run: said until the craft is pointed. */
    shortage = '',
    /** The plan the craft was last pointed along by the player's button. */
    aligned: ManeuverNodeRecord | null | undefined = null,
    /**
     * Between two plans of a run of all: the way to the Moon is burnt, the burn into its orbit is worked out
     * in the Moon's sphere of influence. The vessel coasts, its attitude is the player's.
     */
    transit: ManeuverPanelFlight | null = null;
  /** The vessel's chain has more to fly after its present plan. */
  const more = (f: ManeuverPanelFlight): boolean => chainOf(f).later.length > 0;
  const label = (f: ManeuverPanelFlight | null | undefined): string => (f ? planLabel(f) : '');
  const named = (f: ManeuverPanelFlight | null | undefined): string =>
    '自動噴射' + (label(f) && ' ' + label(f));
  const close = () => {
    ui?.panel.remove();
    ui = null;
  };
  /**
   * How far the finished burn's orbit is from the planned one, '' within a kilometre: a burn that was
   * interrupted or pushed off its direction ends with its Δv spent and another orbit than planned.
   */
  const shortfall = (f: ManeuverPanelFlight, plan: ManeuverNodeRecord | null | undefined): string => {
    if (!plan || !f.orbit || plan.capture || plan.returnPlan || plan.departure) return '';
    const planned = plannedOrbit(plan),
      off = [
        ['Ap', f.orbit.apoapsis - planned.apoapsis],
        ['Pe', f.orbit.periapsis - planned.periapsis]
      ] as const;
    if (planned.bodyId !== f.orbit.bodyId || planned.energy >= 0 || f.orbit.energy >= 0) return '';
    const parts = off
      .filter(([, by]) => Math.abs(by) >= 1000)
      .map(([name, by]) => name + ' ' + (by > 0 ? '+' : '−') + (Math.abs(by) / 1000).toFixed(1) + ' km');
    return parts.length ? ' · 予定との差 ' + parts.join(' / ') : '';
  };
  /** The burn did not start for want of attitude, and that for want of electricity. */
  const endReason = (f: ManeuverPanelFlight): string =>
    session.state === 'failed' && !session.lit && attitudeReading(f)?.sas === 'power'
      ? NO_POWER
      : session.message;
  /** The burn gave the vessel back: say why, in the window until the next start and on the indicator. */
  const ended = (f: ManeuverPanelFlight, reason: string, done = false, turned = false) => {
    if (turned && done) {
      message = 'マニューバの向きにそろいました。点火の時刻に噴射してください（「' + START + '」なら自動）';
      noteAutopilotStop(TURN, reason, {
        done,
        resume: () => engage(),
        resumeLabel: '自動で噴射',
        resumable: () => {
          const now = getState().flight;
          return now === f && !!f.maneuver && f.maneuver === aligned && !aligned.complete && !f.throttle;
        }
      });
      aligned = f.maneuver;
      return;
    }
    const plan = f.maneuver,
      left = f.maneuver ? Math.hypot(...f.maneuver.remaining) : NaN,
      rest = Number.isFinite(left) ? ' · 残り ' + left.toFixed(1) + ' m/s' : '';
    message = done
      ? '噴射完了' +
        rest +
        ' · 遠点 ' +
        formatAltitude(f.orbit?.apoapsis ?? NaN) +
        ' / 近点 ' +
        formatAltitude(f.orbit?.periapsis ?? NaN) +
        shortfall(f, plan)
      : '停止：' +
        reason +
        rest +
        (plan ? ' · 「' + START + '」で再開' : '') +
        (reason === NO_POWER ? ' · ' + powerWays(f, false) : '');
    // The rest of the chain is said with it: what the player may go on with.
    const {number, total} = planNumber(f),
      next = done && more(f) ? ' · 次はマニューバ ' + (number + 1) + '/' + total : '';
    if (next) message += next;
    noteAutopilotStop(
      turned ? TURN : named(f),
      done ? '予定噴射を完了' + shortfall(f, plan) + next : reason,
      done
        ? {done}
        : plan
          ? {
              resume: () => engage(turned, !turned && chainOf(f).all),
              resumable: () => getState().flight === f && f.maneuver === plan && !plan.complete && !f.crashed
            }
          : {}
    );
  };
  /** The run of all stands still before plan `next`: why, and the way on. */
  const paused = (f: ManeuverPanelFlight, reason: string) => {
    const {edits} = chainOf(f);
    message = '停止：' + reason;
    noteAutopilotStop(f.maneuver && !f.maneuver.complete ? named(f) : '自動噴射', reason, {
      resume: () => goOn(f, false),
      // Until the plans are others than those it stopped at.
      resumable: () =>
        getState().flight === f && !f.crashed && planCount(f) > 0 && chainOf(f).edits === edits && !f.throttle
    });
  };
  /**
   * A run of all goes on with the next plan: computed for the orbit that was reached, then engaged; on the way
   * to the Moon it waits. '' or why it cannot.
   */
  const goOn = (f: ManeuverPanelFlight, on = true): string => {
    const {number} = planNumber(f),
      finished = !!f.maneuver?.complete,
      way = advanceChain(f),
      ready = way.kind === 'next' || (!!f.maneuver && !f.maneuver.complete);
    chainOf(f).all = true;
    if (way.kind === 'wait') {
      if (transit !== f) {
        noteAutopilotStart();
        if (!on) claim();
      }
      transit = f;
      message = aboutMoon('モナカの重力圏に入ると、次のマニューバを計算し直して続けます', moonAhead(f));
      return '';
    }
    transit = null;
    const refused = ready
      ? engage(false, true, on)
      : 'マニューバ ' + (number + 1) + '：' + (way.reason || '続けられません');
    if (refused) paused(f, refused);
    else if (finished) say('マニューバ ' + number + ' を完了 → ' + label(f));
    return refused;
  };
  /** The burn of a run of all is done: on with the chain, else as after any burn. */
  const finished = (f: ManeuverPanelFlight, reason: string, done: boolean, turned: boolean) => {
    if (done && !turned && chainOf(f).all && more(f)) goOn(f);
    else ended(f, reason, done, turned);
  };
  const stop = (reason = '停止ボタン') => {
    if (transit) {
      const waiting = transit;
      transit = null;
      if (reason) paused(waiting, reason);
      else message = '待機';
      return;
    }
    const f = session.owner,
      turned = session.turnOnly;
    if (!f) return;
    session.stop('cancelled', reason);
    if (reason) ended(f, reason, false, turned);
    else message = '待機';
    sync();
  };
  /**
   * Burns the fixed node, or what is left of it; returns '' or why it does not. `turnOnly`: only points the craft
   * along it. `all`: the plans after it too. `on`: a run of all goes on, the vessel is its own already.
   */
  const engage = (turnOnly = false, all = false, on = false): string => {
    const f = getState().flight,
      // Who asks for the autopilot gives it the throttle: it is not left to the player to close it first.
      open = f?.throttle ?? 0;
    try {
      update();
      if (f && !session.owner) f.throttle = 0;
      session.start(f, {...chosen, autostage}, turnOnly);
      transit = null;
      if (f && !turnOnly) chainOf(f).all = all;
      if (!on) {
        metrics.autopilot('maneuver');
        claim();
      }
      if (!f) missing('自動噴射の対象機体');
      noteAutopilotStart();
      const left = session.planned.toFixed(1) + ' m/s',
        clock = timing();
      shortage = f.maneuver
        ? turnShortage(f, new T.Vector3(...f.maneuver.remaining), clock?.ignitionIn ?? 0)
        : '';
      message = session.plan?.late
        ? '予定時刻を過ぎています · 残り ' + left + ' を姿勢がそろい次第いま噴射します'
        : session.resumed
          ? '残り ' + left + ' を噴射します'
          : '予定どおり噴射します';
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
      if (f && !session.owner) f.throttle = open;
      return message;
    } finally {
      update();
    }
    if (open) sync();
    return '';
  };
  /** The weak burn for a player who flies the burn by hand: worked out at most four times a second. */
  let offered: {f: ManeuverPanelFlight; at: number; offer: TurnOffer | null} | null = null;
  const turnOffer = (): TurnOffer | null => {
    const {flight: f, atCenter} = getState();
    if (!f || atCenter) return null;
    if (offered?.f !== f || Math.abs(performance.now() - offered.at) > 200)
      offered = {f, at: performance.now(), offer: makeOffer(f)};
    return offered.offer;
  };
  function makeOffer(f: ManeuverPanelFlight): TurnOffer | null {
    const plan = f.maneuver;
    if (session.owner || !plan || plan.complete || f.throttle || f.landed || !canControl(f)) return null;
    if (autopilotStatus()) return null;
    const angle = degreesTo(f, new T.Vector3(...plan.remaining)),
      ignition = timing()?.ignitionIn ?? 0;
    if (angle < 2 || !wheelsFallShort(f, angle, Math.max(0, ignition))) return null;
    const early = ignition > TURN_EARLIEST + 5,
      turn = thrustTurn(f, angle, turnWithin(early ? TURN_EARLIEST : ignition));
    if (!turn) return null;
    return {
      text: '弱い噴射' + pushText(turn) + 'でマニューバの向きへ回せます',
      wait: early
        ? '点火の直前（60秒前から）に使います。早いと軌道が変わり、マニューバとずれます'
        : ignition < 0 && maneuverUntouched(plan) && !plan.onAlignment
          ? '予定時刻を過ぎています。先に予定時刻を選び直してください'
          : '',
      early,
      only: batteryOut(f)
    };
  }
  const fixed = (n: ManeuverNodeRecord | null | undefined) =>
    !!(n?.capture || n?.returnPlan || n?.departure || n?.rendezvous || n?.plannedThrottle !== undefined);
  /** The clock of the fixed node: the running burn's plan, or the one a start now would make. */
  function timing(): BurnTiming | null {
    const f = getState().flight,
      n = f?.maneuver;
    if (!f || !n || n.complete) return null;
    const remainingDv = Math.hypot(...n.remaining);
    let burnTime = NaN,
      ignitionIn = n.universalTime - f.universalTime;
    try {
      const plan = remainingBurnPlan(f, n, {...(n === node ? chosen : {}), autostage});
      burnTime = plan.duration;
      // An overdue plan's own start is only its alignment deadline.
      ignitionIn = plan.late
        ? Math.min(0, ignitionIn - (plan.centered ? plan.duration / 2 : 0))
        : plan.onAlignment
          ? 0
          : plan.startTime - f.universalTime;
    } catch {
      // No lit engine, too little fuel in the stage, or a burn too long to fly: the time of the node itself is all there is.
    }
    if (session.owner === f && session.plan)
      ignitionIn =
        session.lit || session.plan.onAlignment ? 0 : Math.max(0, session.plan.startTime - f.universalTime);
    return {
      ignitionIn,
      burnTime,
      remainingDv,
      turning: session.owner === f && (session.steering || session.righting > 0)
    };
  }
  /** What the player's key did to the burn, and what letting it go will do. */
  const released = () =>
    session.lit ? '離すと自動が向きを戻して噴射を再開（自分で飛ぶなら停止）' : RELEASED;
  /** Pointed and waiting, with a charge that does not hold the craft there until the burn is over. */
  function runsLow(clock: BurnTiming | null): boolean {
    return (
      !!clock &&
      !!session.owner &&
      !session.lit &&
      !session.turn &&
      !session.manual &&
      session.state === 'waiting' &&
      holdRunsOut(session.owner, clock.ignitionIn + (clock.burnTime || 0), session.stable > 45)
    );
  }
  /** What the burn does now and next, as the window and the indicator say it. */
  function doing(clock: BurnTiming | null): {phase: string; next: string} {
    if (!session.owner || !clock) return {phase: '—', next: ''};
    // Pointed, or the panels came into the sun: the charge is enough after all.
    if (shortage)
      shortage =
        !session.turn && session.state === 'aligning' && !session.lit && session.node
          ? turnShortage(session.owner, new T.Vector3(...session.node.remaining), clock.ignitionIn)
          : '';
    if (session.manual) return {phase: '手動操縦中', next: released()};
    const lack = batteryOut(session.owner) ? '電力切れ' : '電力不足';
    if (session.steering && session.turn) {
      const angle = degreesTo(session.owner, new T.Vector3(...(session.node?.remaining ?? [0, 0, 0])));
      return {
        phase: lack + 'のため弱い噴射' + pushText(session.turn, false) + 'で向きを合わせています',
        next:
          '向きの差 ' +
          angle.toFixed(1) +
          '° · ' +
          (session.turnOnly
            ? 'そろうと推力を0にします'
            : clock.ignitionIn > 0
              ? '点火まで ' + formatDuration(clock.ignitionIn)
              : 'そろい次第点火')
      };
    }
    if (session.turn && session.state === 'aligning' && !session.lit && !session.turnOnly)
      return {
        phase: '待機中：' + lack,
        next:
          '点火まで ' +
          formatDuration(clock.ignitionIn) +
          ' · その約' +
          Math.round(turnLead(session.turn) / 5) * 5 +
          '秒前に弱い噴射' +
          pushText(session.turn) +
          'で向きを合わせます'
      };
    if (session.state === 'burning' && session.righting > 0)
      return {
        phase: '噴射を中断し、弱い噴射（' + Math.round(session.righting * 100) + '%）で向きを戻しています',
        next: '向きの差 ' + ((session.angle * 180) / Math.PI).toFixed(1) + '° · そろうと噴射を再開'
      };
    if (session.state === 'burning')
      return session.offAxis > 0
        ? session.overridden
          ? {phase: '手動操縦のあと向きを戻しています', next: 'そろうと噴射を再開（自分で飛ぶなら停止）'}
          : {phase: '方向ずれで噴射停止', next: '姿勢がそろうと噴射を再開'}
        : {phase: '噴射中', next: '噴射終了まで ' + formatDuration(clock.burnTime)};
    if (runsLow(clock)) {
      const f = session.owner;
      return {
        phase: '噴射待機：' + (batteryOut(f) ? '電力切れ' : '電力わずか'),
        next:
          '点火まで ' +
          formatDuration(clock.ignitionIn) +
          ' · ' +
          (thrustTurn(f, 10) ? '向きがずれたら、点火の前に弱い噴射で直します' : powerWays(f, false))
      };
    }
    return {
      phase:
        session.overridden && session.stable < 0.5 ? '手動操縦のあと向きを戻しています' : session.message,
      next:
        (shortage && shortage + ' · ') +
        (session.plan?.onAlignment && !session.lit
          ? '姿勢がそろい次第点火'
          : '点火まで ' + formatDuration(clock.ignitionIn))
    };
  }
  function update() {
    const {flight: f, atCenter} = getState();
    if (transit && (transit !== f || atCenter || !more(transit)))
      stop(more(transit) ? '機体の切り替え' : 'マニューバの変更');
    if (session.owner && (session.owner !== f || atCenter)) stop('機体の切り替え');
    else if (session.owner && session.node !== f?.maneuver) stop('マニューバの変更');
    if (bound !== f || node !== f?.maneuver) {
      // A stop keeps its reason; a new vessel or plan starts afresh.
      if (bound !== f || f?.maneuver) message = '待機';
      bound = f;
      node = f?.maneuver;
      chosen = fixed(node)
        ? {
            throttle: node?.rendezvous ? (node.rendezvous.burnThrottle ?? 1) : (node?.plannedThrottle ?? 1),
            timing: 'start'
          }
        : {throttle: node?.executionThrottle ?? 1, timing: 'center'};
      if (ui) configure(ui);
    }
    button.hidden =
      !f || atCenter || !canControl(f) || !f.parts.some(p => spec(p).thrustMedium === 'independent');
    if (button.hidden || !f) {
      close();
      return;
    }
    const clock = session.owner || ui ? timing() : null,
      run = session.owner ?? transit,
      // With an autopilot's trouble in it, as the indicator has it.
      {phase, next} = (run && autopilotStatus()) || doing(clock);
    button.textContent = run ? '自動噴射 · ' + phase : '自動噴射';
    if (!ui) return;
    const {start, all, halt, power, timing: when, status, readout} = ui,
      flying = !!run;
    const press = burnStartLabel(
      !node || maneuverUntouched(node),
      flying || !node || node.complete ? null : clock
    );
    setText(start, press.label);
    setTitle(start, press.note);
    // With later plans the finished one makes way for the next.
    start.disabled = flying || ((!node || node.complete) && !more(f));
    all.hidden = !more(f);
    all.disabled = flying;
    halt.disabled = !flying;
    power.disabled = when.disabled = fixed(node) || flying;
    setText(
      status,
      flying && session.lit
        ? session.plan?.late
          ? '予定より遅れて噴射中'
          : '予定どおり噴射中'
        : !node && !flying && message === '待機'
          ? 'マップでマニューバを作成してください'
          : // Burnt by hand after a stop: there is nothing left to resume.
            !flying && node?.complete && message.startsWith('停止')
            ? 'このマニューバは噴射済みです'
            : message.replace(START, press.label)
    );
    readout.set((label(f) && label(f) + ' · ') + phase, next, [
      [
        'Δv 残り / 予定',
        node
          ? Math.hypot(...node.remaining).toFixed(1) + ' / ' + Math.hypot(...node.impulse).toFixed(1) + ' m/s'
          : '—'
      ],
      [
        '点火まで',
        !clock
          ? '—'
          : session.lit && flying
            ? '噴射中'
            : clock.ignitionIn < 0
              ? '予定超過 ' + formatDuration(-clock.ignitionIn)
              : formatDuration(clock.ignitionIn)
      ],
      [
        node?.returnPlan || node?.departure
          ? '噴射時間（100→10→1%）'
          : '噴射時間（推力 ' + Math.round(chosen.throttle * 100) + '%）',
        clock && Number.isFinite(clock.burnTime) ? clock.burnTime.toFixed(1) + ' 秒' : '—'
      ],
      ['噴射方向とのずれ', offAxisText(f)]
    ]);
  }
  function configure({power, timing}: ManeuverWindow) {
    element(power, '[value="1"]', 'option').textContent =
      node?.returnPlan || node?.departure || node?.rendezvous?.burnThrottle === null ? '100→10→1%' : '100%';
    power.value = String(chosen.throttle);
    timing.value = chosen.timing;
  }
  function open() {
    if (ui) {
      ui.panel.front();
      return;
    }
    const panel = floatingWindow(root.body, {title: '自動噴射', x: innerWidth - 330, y: 160, onClose: close});
    panel.element.classList.add('maneuverWindow');
    const power = root.createElement('select');
    power.setAttribute('aria-label', '自動噴射の推力');
    for (const [value, label] of [
      [0.01, '1%'],
      [0.1, '10%'],
      [1, '100%']
    ] as const) {
      const option = root.createElement('option');
      option.value = String(value);
      option.textContent = label;
      power.append(option);
    }
    const timing = root.createElement('select');
    timing.setAttribute('aria-label', '自動噴射の時刻基準');
    for (const [value, label] of [
      ['center', '噴射の中央を予定時刻に'],
      ['start', '予定時刻に点火']
    ]) {
      const option = root.createElement('option');
      option.value = value;
      option.textContent = label;
      timing.append(option);
    }
    const start = root.createElement('button');
    start.textContent = '実行開始';
    const all = root.createElement('button');
    all.textContent = 'すべて実行';
    all.title = ALL_TIP;
    const halt = root.createElement('button');
    halt.textContent = '停止';
    const status = root.createElement('output');
    status.setAttribute('role', 'status');
    const readout = readoutRows(root);
    start.onclick = () => void engage();
    all.onclick = () => void begin(true);
    halt.className = 'apStop';
    halt.onclick = () => {
      stop();
      update();
    };
    power.onchange = timing.onchange = () => {
      chosen = {throttle: Number(power.value), timing: timing.value};
      // The plan carries its thrust: the map's rows and the clock beside the navball follow this choice.
      if (node && !fixed(node)) node.executionThrottle = chosen.throttle;
      update();
    };
    const labelled = (text: string, control: HTMLElement) => {
      const label = root.createElement('label');
      label.className = 'apSetting';
      label.append(text, control);
      return label;
    };
    const staging = root.createElement('input'),
      staged = root.createElement('label');
    staging.type = 'checkbox';
    staging.checked = autostage;
    staged.className = 'autoWarp burnStaging';
    staged.title =
      '燃え尽きた段を切り離し、次の段に点火して続けます。燃料の残る段や操縦席は切り離さず、パラシュートの段の前では止まります';
    staged.append(staging, '自動で次段へ進む');
    staging.onchange = () => {
      autostage = staging.checked;
      keep(AUTOSTAGE_KEY, autostage);
      session.setAutostage(autostage);
      if (!session.owner && !message.startsWith('停止')) message = '待機';
      update();
    };
    panel.content.append(
      labelled('推力', power),
      labelled('点火の時刻', timing),
      staged,
      start,
      all,
      halt,
      autoWarpToggle(root),
      readout.element,
      status
    );
    ui = {panel, power, timing, start, all, halt, status, readout};
    configure(ui);
    update();
  }
  function step(f: ManeuverPanelFlight, dt: number, manual = false) {
    if (transit) {
      if (transit !== f) stop('機体の切り替え');
      else if (satelliteById(f.orbit?.bodyId) || !encounterAhead(f)) goOn(f);
      return;
    }
    const was = session.owner;
    if (!was) return;
    const phase = session.state,
      {steering, turnOnly: turned} = session;
    session.step(f, dt, manual);
    if (!session.owner) finished(was, endReason(was), session.state === 'complete', turned);
    if (phase !== session.state || steering !== session.steering) sync();
  }
  button.onclick = open;
  /** Seconds until the coasting vessel enters the Moon's sphere of influence; null when it does not. */
  function encounterAhead(f: ManeuverPanelFlight): number | null {
    const enter = f.orbit && followEncounter(f.orbit)?.enter;
    return enter == null ? null : enter - f.universalTime;
  }
  const moonAhead = (f: ManeuverPanelFlight) => f.orbit && followEncounter(f.orbit)?.body;
  /** Starts from the buttons: the plan of the vessel, or the next one where that is done or was taken out. */
  function begin(all: boolean): string {
    const f = getState().flight;
    if (f && more(f) && (!f.maneuver || f.maneuver.complete)) {
      if (all) {
        const refused = goOn(f, false);
        update();
        return refused;
      }
      const way = advanceChain(f);
      if (way.kind === 'wait')
        return aboutMoon(
          'モナカの重力圏に入ると計算し直します。入るまで待つ間も続けるのは「すべて実行」です',
          moonAhead(f)
        );
      if (way.kind !== 'next') return way.reason;
    }
    return engage(false, all);
  }
  registerAutopilot(() => {
    if (transit) {
      const f = transit,
        wait = encounterAhead(f),
        moon = moonAhead(f),
        {number, total} = planNumber(f);
      return {
        id: 'burn',
        name: '自動噴射 マニューバ ' + (number + 1) + '/' + total,
        phase: aboutMoon('モナカの重力圏に入るのを待っています', moon),
        next:
          (wait === null ? '' : aboutMoon('モナカの重力圏まで ', moon) + formatDuration(wait) + ' · ') +
          aboutMoon('入ったらモナカを回る噴射を計算し直します', moon),
        steers: true,
        stop: () => {
          stop();
          update();
        }
      };
    }
    if (!session.owner) return null;
    const clock = timing();
    return {
      id: session.turnOnly ? 'turn' : 'burn',
      name: session.turnOnly ? TURN : named(session.owner),
      ...doing(clock),
      warn: !session.lit && (!!shortage || !!session.turn || runsLow(clock)),
      // Burning, or turning the craft with the engine, it does not wait for the wheels.
      steers: !!session.turn || session.state === 'burning' || session.state === 'waiting',
      manual: session.manual,
      released: released(),
      stop: () => {
        stop();
        update();
      }
    };
  });
  registerBurnTiming(timing);
  registerThrustTurn({
    offer: turnOffer,
    start: () => {
      const offer = turnOffer();
      offered = null;
      return offer ? offer.wait || engage(true) : '向きはそろっているか、ホイールで回せます';
    }
  });
  registerBurnExecution({
    start: (all = false) => begin(all),
    stop: reason => {
      stop(reason);
      update();
    }
  });
  // The map's own plan buttons change what the burn flies: it stops before they act.
  const planning = '#capturePanel button,#returnPanel button,#departurePanel button';
  for (const type of ['input', 'click', 'change'])
    root.addEventListener(
      type,
      e => {
        const target = e.target;
        if (!(session.owner || transit) || !isControlTarget(target)) return;
        const reason = takeoverControl(target) || (target.closest?.(planning) ? 'マニューバの変更' : '');
        // Between two burns the attitude is the player's.
        if (reason && !(transit && reason === 'SAS操作'))
          preserveManualControlEdit(target, () => stop(reason));
      },
      true
    );
  window.addEventListener(
    'keydown',
    e => {
      const f = session.owner ?? transit;
      if (!f || !acceptsFlightKey(e.target, e.code)) return;
      const reason = takeoverKey(e);
      if (!reason || (transit && reason.startsWith('SAS操作'))) return;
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
    step,
    offer: (f, reason) => {
      if (!f.maneuver || f.maneuver.complete) {
        if (more(f)) paused(f, reason);
        return;
      }
      // The window takes the vessel and its plan over first: that wipes what it said before.
      update();
      ended(f, reason);
    },
    stop,
    close,
    get active() {
      return !!(session.owner || transit);
    },
    warpBudget: f => maneuverWarpBudget(session, f),
    burnWait: f =>
      session.owner !== f || !session.plan
        ? null
        : session.lit || session.state === 'burning'
          ? 'burning'
          : session.plan.onAlignment
            ? 'aligning'
            : session.plan.startTime - f.universalTime,
    get burnReady() {
      return burnReady(session);
    },
    autoWarp: f => {
      if (transit !== f || !transit) return burnPhase(session, f, WARP_LEAD);
      const wait = encounterAhead(f);
      return wait === null
        ? null
        : {
            key: 'moon',
            event: aboutMoon('モナカの重力圏まで', moonAhead(f)),
            eventIn: wait,
            // Past its edge, so that the last stretch before it is not flown at 1×.
            coast: wait + 5,
            rails: '',
            physical: wait + 5,
            hold: ''
          };
    },
    release: () =>
      transit
        ? {name: '自動噴射', owner: transit, settings: {}}
        : session.owner
          ? {
              name: session.turnOnly ? TURN : '自動噴射',
              owner: session.owner,
              settings: {...HELD, throttle: 0},
              stopAtTarget: session.previousStop ?? false
            }
          : null
  };
}
