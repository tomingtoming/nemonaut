// The trip to another world under light, for the player: one button on the goal line of a craft that carries the drive,
// once a world is chosen on the map. A press says how long it takes, how fast it gets and what it burns, or in one line why
// not; then the pilot (light-pilot.ts) flies. A key of the flight takes the craft back, and 再開 gives it over again from
// wherever it is by then. (Lane F.)
import {holdAttitude, HELD} from './attitude-hold.js';
import {noteAutopilotStart, noteAutopilotStop, registerAutopilot} from './autopilot-status.js';
import {SETTLED_RATE, type AutoWarpPhase} from './auto-warp.js';
import {bodyState} from './celestial.js';
import {askChoice} from './choice-dialog.js';
import type {Flight} from './core.js';
import {acceptsFlightKey} from './flight-keyboard.js';
import {canControl} from './fleet.js';
import {setPlansAside} from './landing-plans.js';
import {pushesWithLight} from './light-drive.js';
import {wayTo} from './light-goal.js';
import {worldTarget} from './world-target.js';
import {lightLabel, type LightWay} from './target-way.js';
import {LightPilot, NOT_LIT, OTHERS_LIT, type LightPhase, type LightTrip} from './light-pilot.js';
import {isControlTarget, preserveManualControlEdit} from './manual-control-edit.js';
import {untilText} from './map-rows.js';
import {takeoverControl, takeoverKey} from './pilot-takeover.js';
import {PRIMARY, type OrbitingBody} from './bodies.js';
import type {PilotRelease} from './pilot-release.js';
import {errorMessage, notify} from './ui-common.js';
import {setText} from './dom.js';

const NAME = '光子ドライブの自動飛行';
/** No faster by itself: a trip is seen going by. By hand all levels are open. */
const FASTEST = 1000;
/** How long (ms) a trip that was looked over stands. */
const LOOKED = 1000;
const PHASES: Record<LightPhase, readonly [doing: string, then: string]> = {
  waiting: ['道が開くのを待っています', '点火まで'],
  aiming: ['向きを合わせています', '点火まで'],
  pushing: ['加速中', '折り返しまで'],
  turning: ['うしろ向きになっています', '減速まで'],
  braking: ['減速中', '到着まで'],
  done: ['', '']
};
export interface LightPanel {
  /** What the goal line says while it flies; null otherwise. */
  progress(): string | null;
  /** The button for the goal line. */
  readonly button: HTMLButtonElement;
  /**
   * With the other instruments; whether the button shows. `to`: where the way to the target or home leads (target-way.ts);
   * undefined: the target itself, where the line has another matter.
   */
  update(f: Flight, to?: OrbitingBody | null): boolean;
  /** About how long a trip there would take, or why it cannot begin. */
  look(f: Flight, to: OrbitingBody): LightWay;
  /** As the button: the question before it leaves. */
  ask(to: OrbitingBody): void;
  step(f: Flight): void;
  stop(reason?: string): void;
  readonly active: boolean;
  /** It turns the craft: every step is the flight's own until it is done. */
  readonly turning: boolean;
  warpBudget(f: Flight): number;
  autoWarp(): AutoWarpPhase | null;
  release(): PilotRelease | null;
}
export function mountLightPanel(
  root: Document,
  current: () => Flight | null,
  {sync, claim}: {sync(): void; claim(): void}
): LightPanel {
  const button = root.createElement('button'),
    pilot = new LightPilot();
  button.id = 'lightGo';
  button.type = 'button';
  button.hidden = true;
  const flying = (): Flight | null => (pilot.owner && pilot.owner === current() ? pilot.owner : null),
    where = (f: Flight): OrbitingBody | null => {
      const goal = worldTarget(f);
      return goal && f.orbit && f.parts.some(pushesWithLight) && canControl(f) && !f.crashed
        ? wayTo(goal, f.orbit.bodyId)
        : null;
    },
    /** '' or why it does not start. */
    begin = (f: Flight, to: OrbitingBody): string => {
      if (f !== current()) return '機体が替わりました';
      try {
        pilot.look(f, to);
        claim();
        setPlansAside(f);
        pilot.start(f, to);
        noteAutopilotStart();
        return '';
      } catch (e) {
        return errorMessage(e);
      } finally {
        sync();
      }
    },
    ended = (f: Flight, to: OrbitingBody | null, reason: string, done: boolean) => {
      holdAttitude(f);
      noteAutopilotStop(NAME, reason, {
        done,
        ...(!done &&
          to && {
            resume: () => begin(f, to),
            resumable: () => current() === f && !f.crashed && f.orbit?.bodyId !== to.id
          })
      });
      sync();
    },
    stop = (reason = '停止ボタン') => {
      const f = pilot.owner,
        {goal} = pilot;
      if (!f) return;
      pilot.stop(reason);
      if (reason && f === current()) ended(f, goal, reason, false);
    };
  /** Where the button goes now. */
  let bound: OrbitingBody | null = null,
    known: {f: Flight; to: OrbitingBody; stage: number; at: number; way: LightWay} | null = null;
  button.onclick = () => {
    button.blur();
    if (bound) ask(bound);
  };
  const look = (f: Flight, to: OrbitingBody): LightWay => {
    const now = performance.now();
    if (known?.f === f && known.to === to && known.stage === f.stage && now - known.at < LOOKED)
      return known.way;
    let way: LightWay;
    try {
      way = {to, takes: new LightPilot().glance(f, to), why: '', stage: null};
    } catch (e) {
      const why = errorMessage(e);
      way = {to, takes: null, why, stage: why === NOT_LIT ? 'light' : why === OTHERS_LIT ? 'drop' : null};
    }
    known = {f, to, stage: f.stage, at: now, way};
    return way;
  };
  const ask = (to: OrbitingBody) => {
    const f = current();
    if (!f) return;
    let trip: LightTrip;
    try {
      trip = new LightPilot().look(f, to);
    } catch (e) {
      notify(errorMessage(e), 'warn');
      return;
    }
    askChoice(
      to.id === PRIMARY.id ? 'ラムネへ、光子ドライブで帰る' : to.name + 'まで、光子ドライブで',
      [
        '着くまで ' + untilText(trip.takes) + '（点火まで ' + untilText(trip.wait) + '）',
        '最高速度 ' +
          Math.round(trip.fastest / 1000) +
          ' km/s · コンペイトウ ' +
          trip.grains.toFixed(1) +
          ' kg',
        '加速し、中ほどで向きを変え、減速して周回軌道に入ります。スロットルや操縦キーで、いつでも自分の操縦にもどります。'
      ],
      [
        {
          label: '出発',
          primary: true,
          run: () => {
            const why = begin(f, to);
            if (why) notify(why, 'warn');
          }
        },
        {label: 'やめる'}
      ]
    );
  };
  const phase = (): [string, string, number] => {
    const f = pilot.owner,
      [doing, then] = PHASES[pilot.phase],
      left = !f
        ? NaN
        : pilot.phase === 'braking' || (pilot.phase === 'turning' && pilot.mending)
          ? pilot.arrivesIn
          : pilot.budget + (pilot.phase === 'waiting' ? pilot.aims : 0);
    return [pilot.mending ? '減速中' : doing, pilot.mending ? '到着まで' : then, left];
  };
  registerAutopilot(() => {
    if (!flying()) return null;
    const [doing, then, left] = phase();
    return {
      id: 'light',
      name: NAME,
      phase: doing,
      next: then + ' ' + untilText(left),
      // Under thrust it turns nothing.
      steers: pilot.phase === 'pushing' || pilot.phase === 'braking',
      stop: () => stop()
    };
  });
  for (const type of ['input', 'click', 'change'])
    root.addEventListener(
      type,
      e => {
        const {target} = e;
        if (!flying() || !isControlTarget(target)) return;
        const reason = takeoverControl(target);
        if (reason) preserveManualControlEdit(target, () => stop(reason));
      },
      true
    );
  window.addEventListener(
    'keydown',
    e => {
      const f = flying();
      if (!f || !acceptsFlightKey(e.target, e.code)) return;
      const reason = takeoverKey(e, false);
      if (!reason) return;
      stop(reason);
      if (e.code === 'KeyX' || e.code === 'KeyZ') {
        f.throttle = e.code === 'KeyZ' ? 1 : 0;
        sync();
      }
    },
    true
  );
  return {
    button,
    look,
    ask,
    progress() {
      const f = flying(),
        {goal} = pilot;
      if (!f || !goal) return null;
      const speed = f.vel.distanceTo(bodyState(goal, f.universalTime).velocity) / 1000;
      return (
        goal.name +
        'へ飛行中 · 着くまで ' +
        untilText(pilot.arrivesIn) +
        ' · ' +
        speed.toFixed(speed < 10 ? 1 : 0) +
        ' km/s'
      );
    },
    update(f, asked) {
      if (pilot.owner && pilot.owner !== current()) pilot.stop();
      const to = pilot.owner ? null : asked === undefined ? where(f) : asked;
      bound = to;
      if (button.hidden !== !to) button.hidden = !to;
      if (to) setText(button, lightLabel(to));
      return !!to;
    },
    step(f) {
      if (flying() !== f) return;
      const {goal, phase: was} = pilot;
      pilot.step(f);
      if (!pilot.owner) {
        const done = pilot.message === '到着しました';
        ended(f, goal, pilot.message, done);
        notify((done && goal ? goal.name + ' · ' : '') + pilot.message, done ? undefined : 'warn');
      } else if (pilot.phase !== was) sync();
    },
    stop,
    get active() {
      return !!flying();
    },
    get turning() {
      return !!flying() && (pilot.phase === 'aiming' || pilot.phase === 'turning');
    },
    warpBudget: f => (flying() === f ? pilot.budget : Infinity),
    autoWarp: () => {
      const f = flying();
      if (!f) return null;
      const [, event, eventIn] = phase(),
        turns = pilot.phase === 'aiming' || pilot.phase === 'turning';
      return {
        ...{key: 'light-' + pilot.phase, event, eventIn, hold: '', most: FASTEST},
        ...{coast: pilot.budget, physical: pilot.budget},
        rails: turns || f.omega.length() > SETTLED_RATE ? '姿勢合わせ中' : ''
      };
    },
    release: () => {
      const f = flying();
      return f ? {name: NAME, owner: f, settings: {...HELD, throttle: 0}} : null;
    }
  };
}
