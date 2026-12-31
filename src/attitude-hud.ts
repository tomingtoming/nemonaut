// The electricity cell of the altimeter strip, the SAS and rotation rows under the SAS switch, and the state
// colour of the SAS buttons. What they say is worked out in attitude-state.ts. Mounted by ui-chrome.ts,
// refreshed with the other instruments (flight-hud.ts). No import-time side effects.
import {
  batteryRateText,
  inAirAsAircraft,
  readAttitude,
  sasDirectionName,
  sasFails,
  sasStateText,
  steeredStateText,
  steeringName,
  steeringShort,
  STILL_TURNING,
  type AttitudeReading
} from './attitude-state.js';
import {powerTrouble} from './autopilot-power.js';
import {autopilotStatus, registerAutopilotTrouble} from './autopilot-status.js';
import {state as app} from './app-state.js';
import type {Flight} from './core.js';
import {element, setText, setTitle} from './dom.js';
import {pitchKeys, yawKeys, rollKeys, keyAxis} from './flight-keyboard.js';
import {keys} from './flight-shared.js';
import {formatDistance} from './orbit-readout.js';
import {relativeState} from './relative-navigation.js';
import type {SpeedMode} from './speed-frame.js';
import {sasTurnTips} from './sas-turn-tips.js';
import {steering as steeringOf} from './steered-attitude.js';
import {worldReading} from './world-target.js';
import {playerName} from './player-name.js';
interface View {
  cell: HTMLElement;
  label: HTMLElement;
  stored: HTMLElement;
  capacity: HTMLElement;
  fill: HTMLElement;
  rows: HTMLElement;
  sas: HTMLElement;
  state: HTMLElement;
  rate: HTMLElement;
  target: HTMLElement;
  distance: HTMLElement;
  command: HTMLElement;
  switch: HTMLButtonElement;
  console: HTMLElement;
}
let view: View | null = null;
export function mountAttitudeHud(): void {
  const cell = document.createElement('div'),
    label = document.createElement('small'),
    stored = document.createElement('strong'),
    capacity = document.createElement('span'),
    gauge = document.createElement('i'),
    fill = document.createElement('i'),
    rows = document.createElement('div'),
    row = (name: string, title: string) => {
      const line = document.createElement('div'),
        small = document.createElement('small'),
        value = document.createElement('b');
      line.className = 'readoutRow';
      line.title = title;
      setText(small, name);
      setText(value, '—');
      line.append(small, value);
      rows.append(line);
      return [small, value] as const;
    };
  registerAutopilotTrouble(() =>
    app.flight ? powerTrouble(app.flight, document.body.classList.contains('touch')) : null
  );
  cell.id = 'powerCell';
  cell.hidden = true;
  cell.title =
    '蓄えた電力（EC）と容量。その上は増減（毎秒）か、空になるまでの時間。ホイールとSASは電力で動きます';
  stored.id = 'powerStored';
  gauge.className = 'fuelGauge';
  gauge.append(fill);
  cell.append(label, stored, capacity, gauge);
  element(document, '.hudreadings.altimeter', 'div').append(cell);
  rows.id = 'attitudeRows';
  rows.setAttribute('role', 'group');
  rows.setAttribute('aria-label', '姿勢の計器');
  const [sas, state] = row(
      'SAS',
      'SASが向けている方向と、その状態。角度はその向きとのずれ。トルク不足：この重さをSASで止めきれません'
    ),
    [, rate] = row('回転速度', '機体が回っている速さ（毎秒の角度）'),
    [target, distance] = row(
      '目標',
      '目標にした機体か天体と、そこまでの直線距離（天体は地表まで）。目標は軌道マップで選びます'
    );
  const [, command] = row(
    '指令',
    '「方位仰角」で決めた向き（H 方位・P 仰角・R ロール）。地平線を基準に、機体が進んでも保ち続けます。決めていなければ —'
  );
  element(document, '.navSwitches', 'div').append(rows);
  view = {
    cell,
    label,
    stored,
    capacity,
    fill,
    rows,
    sas,
    state,
    rate,
    target,
    distance,
    command,
    switch: element(document, '#sas', 'button'),
    console: element(document, '.navpanel', 'div')
  };
}
/** The buttons' own titles, without the line about the turn. */
const plainTitles = new WeakMap<HTMLElement, {written: string; plain: string}>();
/** Says on each direction button what the turn to it takes. A tooltip being read is left alone. */
function tellTurns(f: Flight): void {
  if (document.body.classList.contains('touch')) return;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('#sasDirections [data-mode]')].filter(
      b => !b.hidden && b.dataset.mode !== 'hold' && !b.matches(':hover')
    ),
    tips = sasTurnTips(
      f,
      buttons.map(b => b.dataset.steers ?? b.dataset.mode ?? '')
    );
  for (const [i, b] of buttons.entries()) {
    const known = plainTitles.get(b),
      plain = known?.written === b.title ? known.plain : b.title,
      written = plain + (tips[i] && !b.disabled ? '\n' + tips[i] : '');
    if (b.title !== written) b.title = written;
    plainTitles.set(b, {written, plain});
  }
}
const steering = () => !!(keyAxis(keys, pitchKeys) || keyAxis(keys, yawKeys) || keyAxis(keys, rollKeys));
/** Reads the vessel and refreshes the cell and the rows. `shown`: the speed the readout and the ball show. */
export function updateAttitudeHud(f: Flight, shown: SpeedMode): AttitudeReading {
  const reading = readAttitude(f, {
    manual: steering(),
    rails: Number(element(document, '#warp', 'select').value) > 50
  });
  if (!view) return reading;
  const {battery} = reading,
    failing = sasFails(reading) || reading.runsOut;
  if (view.cell.hidden !== !battery) view.cell.hidden = !battery;
  if (battery) {
    setText(view.label, '電力 ' + batteryRateText(battery));
    setText(view.stored, battery.stored.toFixed(battery.stored < 9.95 ? 1 : 0));
    setText(view.capacity, '/ ' + battery.capacity + ' EC');
    view.fill.style.transform =
      'scaleX(' + (battery.capacity ? battery.stored / battery.capacity : 0).toFixed(3) + ')';
    view.cell.classList.toggle('low', battery.low);
    view.cell.classList.toggle('empty', battery.empty);
  }
  const aircraft = inAirAsAircraft(f);
  if (view.rows.hidden !== aircraft) view.rows.hidden = aircraft;
  const kept = steeringOf(f),
    guided = autopilotStatus() !== null;
  setText(
    view.sas,
    !f.sas
      ? 'SAS'
      : 'SAS ' +
          (kept?.mode === 'surface'
            ? '数値'
            : kept
              ? steeringName(kept)
              : sasDirectionName(f.sasMode, shown, f.navigationFrame))
  );
  setText(view.state, kept && !guided ? steeredStateText(f, reading) : sasStateText(reading, guided));
  setText(view.command, kept ? steeringShort(kept) : '—');
  setText(view.rate, reading.rate.toFixed(1) + '°/s');
  const relative = relativeState(f, f.navigationTarget),
    world = relative ? null : worldReading(f);
  setText(
    view.target,
    relative
      ? '目標 ' + (playerName(f.navigationTarget?.vesselName) || '名称未設定')
      : world
        ? '目標 ' + world.world.name
        : '目標'
  );
  setText(view.distance, relative || world ? formatDistance((relative ?? world)?.distance ?? 0) : '—');
  // Pushed by the air it still holds: green within a few degrees, amber when it is losing.
  view.state.className =
    failing || reading.losing || (reading.pushed && (reading.error ?? 0) > 15 && !autopilotStatus())
      ? 'warn'
      : reading.sas === 'holding' ||
          (reading.pushed && (reading.error ?? 0) <= 5 && reading.noseRate < STILL_TURNING)
        ? 'ok'
        : '';
  tellTurns(f);
  view.switch.classList.toggle('failing', failing);
  view.console.classList.toggle('sasFailing', failing);
  setTitle(
    view.switch,
    reading.sas === 'power'
      ? 'SASは入っていますが、ホイールを回す電力がありません（T：入 / 切）'
      : reading.sas === 'weak'
        ? 'SASは入っていますが、この重さを止めるにはトルクが足りません（T：入 / 切）'
        : 'SAS（姿勢保持）の入 / 切（T）'
  );
  return reading;
}
