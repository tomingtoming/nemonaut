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
import {stagePerformance} from './resources.js';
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
import {ascentPhase, type AutoWarpPhase} from './auto-warp.js';
import type {AscentWait} from './warp-refusal.js';
import {autoWarpToggle} from './auto-warp-ui.js';

/** Why the target cannot be typed over while the ascent flies to it. */
const LOCKED = '飛行中は変えられません。停止してから変更し、「再開」で続けます';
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
}
export interface OrbitalAscentPanel {
  update(): void;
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
  /** The coast automatic time warp may skip (auto-warp.ts); null in every other phase. */
  autoWarp(): AutoWarpPhase | null;
  /** While flying: the settings its stop restores, for a flight record that does not resume it. */
  release(): PilotRelease | null;
}
export function mountOrbitalAscent(
  root: Document,
  getState: () => OrbitalAscentState,
  {claim, sync, onRemoved}: OrbitalAscentHooks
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
    readout: ReadoutRows | null = null,
    noteUntil = 0;
  const close = () => {
    panel?.remove();
    panel = null;
    shown = null;
    readout = null;
  };
  /** The ascent gave the vessel back: say why, in the window until the next start and on the indicator. */
  const ended = (f: OrbitalAscentFlight, reason: string, done = false) => {
    const o = f.orbit;
    message = done
      ? '目標軌道に到達 · 遠点 ' +
        formatAltitude(o?.apoapsis ?? NaN) +
        ' / 近点 ' +
        formatAltitude(o?.periapsis ?? NaN) +
        '（目標 ' +
        formatAltitude(orbitalAscentSettings(f.orbitalAscentSettings ?? {}).altitude) +
        '）'
      : '停止：' + reason + ' · 「投入開始」で今の状態から再開';
    noteAutopilotStop(
      '自動投入',
      done ? '目標軌道に到達' : reason,
      done
        ? {done}
        : {
            resume: () => engage(f, f.orbitalAscentSettings ?? {}),
            resumable: () => getState().flight === f && !f.crashed
          }
    );
  };
  const stop = (reason = '停止ボタン') => {
    const f = session.owner;
    if (!f) return;
    session.stop('cancelled', reason);
    if (reason) ended(f, reason);
    else message = '待機';
    sync();
  };
  /** Starts the ascent from the state the vessel is in; returns '' or why it does not. */
  const engage = (f: OrbitalAscentFlight, target: {altitude?: number; inclination?: number}): string => {
    try {
      const settings = orbitalAscentSettings(target);
      session.start(f, settings);
      metrics.autopilot('ascent');
      f.orbitalAscentSettings = settings;
      keepAscentTarget(settings);
      claim();
      noteAutopilotStart();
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
  function render(f: OrbitalAscentFlight) {
    if (!panel) throw Error('自動投入の窓がありません');
    const content = panel.content;
    content.replaceChildren();
    shown = f;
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
        inclination: Number(inputs.inclination.value)
      });
    };
    for (const input of Object.values(inputs))
      input.onchange = () => {
        try {
          f.orbitalAscentSettings = read();
          keepAscentTarget(f.orbitalAscentSettings);
          message = '待機';
        } catch (e) {
          message = e instanceof Error ? e.message : String(e);
        }
        update();
      };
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
    content.append(start, halt, autoWarpToggle(root), readout.element, status);
  }
  function update() {
    const {flight: f, atCenter} = getState();
    if (session.owner && (session.owner !== f || atCenter)) stop('機体の切り替え');
    if (bound !== f) {
      bound = f;
      message = '待機';
    }
    button.hidden = !f || atCenter || !hasVacuumEngine(f.parts);
    if (button.hidden || !f) {
      close();
      return;
    }
    button.textContent = session.pilot ? '自動投入 · ' + session.pilot.phase : '自動投入';
    // Around another body the numbers are that body's: what an ascent reached at home is over.
    const away = !!f.orbit && f.orbit.bodyId !== 'planet' ? f.orbit : null;
    if (away && !session.owner && !message.startsWith('停止')) message = '待機';
    if (!panel) return;
    if (shown !== f) render(f);
    const flying = !!session.owner,
      told = flying ? autopilotStatus() : null,
      {phase, next, rows} = ascentReadout(
        session.pilot,
        f,
        orbitalAscentSettings(f.orbitalAscentSettings ?? lastAscentTarget()).altitude
      ),
      stages = stagePerformance(f.parts, f.fuel, f.thermal, {rocketOnly: true}),
      current = stages.filter(s => s.stage <= Math.max(f.stage, 0)).at(-1),
      speed = (dv: number) => Math.round(dv).toLocaleString('en-US') + ' m/s';
    readout?.set(
      flying && session.manual ? '手動操縦中' : told?.warn ? told.phase : phase,
      session.manual && flying ? RELEASED : told?.warn ? told.next : next,
      [
        ...(away
          ? ([
              ['いま回っている天体', away.body.name],
              ['遠点', away.energy < 0 ? formatAltitude(away.apoapsis) : 'なし（脱出）'],
              ['近点', formatAltitude(away.periapsis)]
            ] as const)
          : rows),
        [
          'Δv 残り この段 / 全段',
          (current ? speed(current.dv) : '—') + ' / ' + speed(stages.reduce((s, p) => s + p.dv, 0))
        ]
      ]
    );
    if (flying && message && f.universalTime > noteUntil) message = '';
    setText(
      element(panel.content, 'output', 'output'),
      away && message === '待機' ? '自動投入は母星の地上から母星を回る軌道へ飛ぶ自動操縦です' : message
    );
    const [start, halt] = elements(panel.content, ':scope > button', 'button');
    start.disabled = flying;
    halt.disabled = !flying;
    for (const input of elements(panel.content, ':scope > label input[type=number]', 'input')) {
      input.disabled = flying;
      input.title = flying ? LOCKED : '';
    }
    element(panel.content, '.apLocked', 'small').hidden = !flying;
  }
  function step(f: OrbitalAscentFlight, dt: number, manual = false) {
    if (!session.owner) return;
    const ids = new Set(f.parts.map(p => p.id)),
      was = session.owner,
      stage = f.stage,
      sas = f.sas;
    session.step(f, dt, manual);
    for (const id of ids) if (!f.parts.some(p => p.id === id)) onRemoved(id);
    if (!session.owner) ended(was, session.message, session.state === 'complete');
    if (stage !== f.stage || sas !== f.sas || !session.owner) sync();
  }
  button.onclick = () => {
    if (panel) {
      panel.front();
      return;
    }
    panel = floatingWindow(root.body, {title: '自動投入', x: innerWidth - 330, y: 150, onClose: close});
    panel.element.classList.add('ascentWindow');
    render(getState().flight ?? missing('自動投入の対象機体'));
    update();
  };
  // The burn at the apoapsis, for the rows beside the navball: the numbers of the window above.
  let burnOf: unknown = null,
    burnMost = 0;
  registerAscentBurn(() => {
    const f = session.owner,
      pilot = session.pilot;
    if (!f || !pilot) return null;
    const n = insertionNumbers(f, pilot.burnAcceleration),
      due = pilot.insertion !== 'raise';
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
  registerAutopilot(() => {
    const f = session.owner;
    if (!f || !session.pilot) return null;
    const {phase, next} = ascentReadout(session.pilot, f, session.pilot.altitude);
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
  for (const type of ['input', 'click', 'change'])
    root.addEventListener(
      type,
      e => {
        const target = e.target;
        if (!session.owner || !isControlTarget(target)) return;
        const reason = takeoverControl(target);
        if (reason) preserveManualControlEdit(target, () => stop(reason));
      },
      true
    );
  window.addEventListener(
    'keydown',
    e => {
      const f = session.owner;
      if (!f || !acceptsFlightKey(e.target, e.code)) return;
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
    step,
    offer: (f, reason) => {
      bound = f;
      ended(f, reason);
    },
    stop,
    close,
    get active() {
      return !!session.owner;
    },
    get warpWait() {
      return !session.owner ? null : ascentPhase(session.pilot) ? 'coast' : 'powered';
    },
    autoWarp: () => (session.owner ? ascentPhase(session.pilot) : null),
    release: () =>
      session.owner ? {name: '自動投入', owner: session.owner, settings: {...HELD, throttle: 0}} : null
  };
}
