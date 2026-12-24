// The window 「自動投入」 on the Moon: the target orbit with the heading it is started in, what the way up takes
// and leaves for the way home before the start, and the readout of the flying ascent. The window itself, the
// start and the stop belong to orbital-ascent-panel.ts.
import type {AscentSession} from './ascent-session.js';
import {autoWarpToggle} from './auto-warp-ui.js';
import {readoutRows} from './autopilot-rows.js';
import {RELEASED, autopilotStatus} from './autopilot-status.js';
import {MOON} from './bodies.js';
import {named} from './body-names.js';
import {bodyUp} from './celestial.js';
import {centerOfMass} from './center-of-mass.js';
import type {Flight} from './core.js';
import {setText} from './dom.js';
import {headingPlane} from './homeward-window.js';
import {
  fromGround,
  meantOrbit,
  onMoon,
  planLunarLaunch,
  wayHome,
  type PlannedLaunch,
  type WayHome
} from './lunar-launch.js';
import {LunarLaunchPilot} from './lunar-launch-pilot.js';
import {launchReadout, launchWarning, plannedRows, startNote} from './lunar-launch-readout.js';
import {lunarLaunchSettings, setLunarLaunch, type LunarLaunchSettings} from './lunar-launch-settings.js';
export interface LunarLaunchView {
  update(): void;
}
export interface LunarLaunchDoor {
  session: AscentSession;
  /** Why the target cannot be changed in flight. */
  locked: string;
  start(): void;
  stop(): void;
  /** What the start or the end had to say; '' when nothing. */
  message(): string;
  clear(): void;
}
/** Milliseconds between two looks at a craft that moves. */
const LOOK_EVERY = 4000;
interface Look {
  plan: PlannedLaunch | null;
  home: WayHome | null;
  refusal: string;
}
const AUTOMATIC =
    '母星へ帰る噴射が小さくなる軌道面を選びます：赤道に近く、モナカが進む向きをなるべく含む面。赤道の近くからなら東向きの赤道軌道です',
  APPLIED =
    'いまの傾斜角は、帰りやすい傾きを自動で選んだ値です。軌道傾斜角か発射方位を変えると、このボタンで元に戻せます';
const NOTHING: Look = {plan: null, home: null, refusal: ''};
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export function lunarLaunchView(
  root: Document,
  content: HTMLElement,
  f: Flight,
  {session, locked, start, stop, message, clear}: LunarLaunchDoor
): LunarLaunchView {
  const moon = onMoon(f) ?? MOON,
    about = (text: string) => named(text, moon);
  let looked = {at: -Infinity, key: '', look: NOTHING},
    /** A number that makes no sense, until it is corrected. */
    wrong = '',
    /** The whole way home as it was worked out at the start, shown while the ascent flies. */
    budget = '';
  const field = (label: string, title: string, min: number, max: number, step: string) => {
      const row = root.createElement('label'),
        input = root.createElement('input');
      row.className = 'apSetting';
      row.textContent = row.title = label;
      row.title = title;
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = step;
      input.setAttribute('aria-label', label);
      row.append(input);
      content.append(row);
      return input;
    },
    body = root.createElement('small');
  body.className = 'apBody';
  body.textContent = '天体：' + moon.name + about(' · モナカの地上からモナカを回る円軌道へ');
  body.title = about(
    '母星の窓にある「詳しい設定」（動圧・加速度・迎角の上限、旋回の道すじ、段の切り離しなど）は、衛星では使いません'
  );
  content.replaceChildren(body);
  const {least, most} = moon.guide.ascent,
    altitude = field(
      '軌道高度 km',
      '円軌道の高さ。' + least / 1000 + ' kmより低い軌道は、描かれている山との余裕のため選べません',
      least / 1000,
      most / 1000,
      '1'
    ),
    inclination = field(
      '軌道傾斜角 °',
      '離陸地点の緯度より小さくはできません。90°を超えると西回り',
      0,
      180,
      '1'
    ),
    heading = field(
      '発射方位 °',
      '離陸して向かう方位（北 0・東 90・南 180・西 270）。傾斜角と連動します',
      0,
      360,
      '1'
    ),
    automatic = root.createElement('button'),
    automaticRow = root.createElement('div'),
    note = root.createElement('small'),
    go = root.createElement('button'),
    halt = root.createElement('button'),
    output = root.createElement('output'),
    readout = readoutRows(root),
    settings = () => lunarLaunchSettings(f, moon);
  automaticRow.className = 'landingButtons';
  automatic.type = 'button';
  automatic.textContent = '帰りやすい傾きにする';
  automaticRow.append(automatic);
  note.className = 'apLocked';
  go.textContent = '投入開始';
  halt.textContent = '停止';
  halt.className = 'apStop';
  output.setAttribute('role', 'status');
  content.append(automaticRow, note, go, halt, autoWarpToggle(root), readout.element, output);
  const change = (values: Partial<LunarLaunchSettings>) => {
    wrong = '';
    clear();
    try {
      setLunarLaunch(f, {...settings(), ...values});
    } catch (e) {
      wrong = words(e);
    }
    update();
  };
  altitude.onchange = () => change({altitude: Number(altitude.value || NaN) * 1000});
  inclination.onchange = () =>
    change({
      inclination: inclination.value.trim() === '' ? null : Number(inclination.value)
    });
  heading.onchange = () => {
    const at = Number(heading.value || NaN);
    if (!(at >= 0 && at <= 360)) {
      wrong = '発射方位は0〜360°で指定してください';
      update();
      return;
    }
    change(headingPlane(bodyUp(centerOfMass(f), f.universalTime, moon), at));
  };
  automatic.onclick = () => {
    change({inclination: null, south: false});
    automatic.blur();
  };
  go.onclick = () => {
    const {plan, home} = look();
    budget = plan ? startNote(plan, home) : '';
    if (!wrong) start();
    update();
  };
  halt.onclick = () => {
    stop();
    update();
  };
  const fill = (input: HTMLInputElement, text: string) => {
    if (root.activeElement !== input && input.value !== text) input.value = text;
  };
  /** What starting now would do; a craft that stands needs no second look until something changes. */
  function look(): Look {
    const now = performance.now(),
      ground = fromGround(f),
      key = [
        JSON.stringify(settings()),
        f.parts.length,
        f.stage,
        f.fuelRatio.toFixed(4),
        ground,
        Math.floor(f.universalTime / 600)
      ].join();
    if (looked.key === key && (ground || now - looked.at < LOOK_EVERY)) return looked.look;
    let found: Look;
    try {
      const plan = planLunarLaunch(f, settings());
      found = {
        plan,
        home: wayHome(plan.orbit.normal, plan.orbit.altitude, f.universalTime, moon),
        refusal: ''
      };
    } catch (e) {
      found = {plan: null, home: null, refusal: words(e)};
    }
    looked = {at: now, key, look: found};
    return found;
  }
  const number = (value: number, digits: number): string => String(Number(value.toFixed(digits)));
  function update(): void {
    const own = session.owner === f && session.pilot instanceof LunarLaunchPilot ? session.pilot : null,
      ground = fromGround(f),
      asked = settings(),
      ahead = own ? null : look(),
      told = own ? autopilotStatus() : null;
    let orbit = own ? null : (ahead?.plan?.orbit ?? null);
    if (!own && !orbit)
      try {
        orbit = meantOrbit(f, asked);
      } catch {}
    fill(altitude, number(asked.altitude / 1000, 3));
    fill(
      inclination,
      own
        ? number(own.inclination, 1)
        : asked.inclination !== null
          ? number(asked.inclination, 1)
          : orbit
            ? number(orbit.inclination, 1)
            : ''
    );
    const from = orbit?.heading ?? NaN;
    if (!own) fill(heading, Number.isFinite(from) ? number(from, 1) : '');
    for (const input of [altitude, inclination, heading]) {
      input.disabled = !!own || (input === heading && !ground);
      input.title = own ? locked : '';
    }
    automatic.disabled = !!own || asked.inclination === null;
    setText(automatic, asked.inclination === null ? '帰りやすい傾き：適用中' : '帰りやすい傾きにする');
    automatic.title = own ? locked : asked.inclination === null ? APPLIED : about(AUTOMATIC);
    setText(note, own ? locked : '');
    note.hidden = !own;
    go.disabled = !!own;
    halt.disabled = !own;
    const shown = own ? launchReadout(own, f) : null;
    readout.set(
      own
        ? session.manual
          ? '手動操縦中'
          : told?.warn
            ? told.phase
            : (shown?.phase ?? '')
        : ground
          ? about('モナカにいます')
          : '待機',
      own
        ? session.manual
          ? RELEASED
          : told?.warn
            ? told.next
            : (shown?.next ?? '')
        : wrong || (ahead?.refusal ?? ''),
      shown?.rows ?? plannedRows(ahead?.plan ?? null, ahead?.home ?? null)
    );
    setText(
      output,
      (own && budget) || message() || (ahead?.plan && !wrong ? launchWarning(ahead.plan, ahead.home) : '')
    );
  }
  return {update};
}
