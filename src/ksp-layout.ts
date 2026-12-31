import {
  stageFuelLevels,
  separationFuelLevels,
  type StageFuelLevel,
  type SeparationFuelLevel
} from './stage-fuel.js';
import {stagePerformance, type ResourcePart, type StagePerformance} from './resources.js';
import {bodyAir} from './planet.js';
import {formatDuration} from './orbit-plan.js';
import type {EarlyFire} from './craft-restage.js';
import {stageIcons, stagePlan, type StagePart} from './staging.js';
import {wireStageIcon} from './stage-drag.js';
import {spec} from './catalog.js';
import {partName} from './shape-names.js';
import {autopilotStatus} from './autopilot-status.js';
import {steeringName} from './attitude-state.js';
import {steering} from './steered-attitude.js';
import {worldTarget} from './world-target.js';
import {maneuverOverdue} from './maneuver-node.js';
import {chuteName, type ParachuteState} from './recovery.js';
import {element, closest, setText, setTitle, signatureChanged} from './dom.js';
import {stageActionCaption, stagePartEditor} from './stage-part-editor.js';
export type StackPart = ResourcePart & StagePart;
export interface StackFlight {
  fuel: ReadonlyMap<string, number>;
  stage: number;
  throttle?: number;
  chutes: ReadonlyMap<string, ParachuteState>;
  /** Floating: a chute that is down lies on the water. */
  afloat?: boolean;
  active: ReadonlySet<string>;
  thermal?: ReadonlyMap<string, {ablator?: number}> | null;
  orbit?: {altitude: number; body: {atmosphereTop: number}} | null;
}
export interface StageStackOptions {
  flight?: StackFlight | null;
  onSelect: (id: string) => void;
  onPreview?: ((stage: number) => void) | null;
  previewStage?: number | null;
  /** Workshop: the selected part; its row offers to move it (with its symmetric copies) one stage. */
  selected?: string | null;
  onStagePart?: ((ids: readonly string[], stage: number) => void) | null;
  /** Workshop: an icon dropped between two stages: its parts get a new stage of that number. */
  onStageInsert?: ((ids: readonly string[], at: number) => void) | null;
  /** Ignitions that would burn into a stage still hanging under them, and what puts them right. */
  early?: readonly EarlyFire[];
  /** Stages that cut an engine loose on the press that lights it. */
  cuts?: readonly {stage: number}[];
  onStageRepair?: (() => void) | null;
}
export interface SasDirectionFlight {
  maneuver?: import('./maneuver-node.js').ManeuverNodeRecord | null;
  universalTime?: number;
  dockingPorts?: unknown;
  navigationTarget?: unknown;
  sas: boolean;
  sasMode: string;
  /** false: flown as an aircraft. */
  rocketAxes?: boolean;
  orbit?: {altitude: number; body: {atmosphereTop?: number}} | null;
}
/** The SAS directions that mean something to an aircraft in the air; the orbital ones are put away for it. */
const AIRCRAFT_MODES: readonly string[] = ['hold', 'prograde', 'retrograde'];
const lastStages = new WeakMap<Element, number>();
interface StageGauge {
  row: HTMLElement;
  gauge: HTMLElement;
  meter: HTMLMeterElement;
  value: HTMLElement;
  /** Flight: Δv, and TWR with burn time, of a stage with engines. */
  figures?: {deltaV: HTMLElement; thrust: HTMLElement};
}
const stageGauges = new WeakMap<Element, Map<number, StageGauge>>();
/** Seconds of full thrust in a stage's propellant (its Δv and mass give the exhaust speed). */
export function stageBurnTime(p: Pick<StagePerformance, 'thrust' | 'mass' | 'fuel' | 'dv'>): number {
  const ratio = Math.log(p.mass / Math.max(1, p.mass - p.fuel));
  return ratio > 0 ? (p.fuel * (p.dv / ratio)) / p.thrust : 0;
}
/**
 * The figures of the staging list in flight, as in the workshop but with the fuel that is left: vacuum Δv of
 * each stage and of all together, burn time at full thrust, and TWR (against 9.81 m/s²) — of the burning
 * stage in the air it is in, of the later ones in vacuum. While the lit stage burns, its time is that at the
 * throttle of this moment. Null Δv: no rocket engine left.
 */
export function flightStageFigures(
  parts: readonly StackPart[],
  flight: StackFlight
): {total: number | null; stages: Map<number, {dv: number | null; twr: number; time: number | null}>} {
  const thermal = flight.thermal ?? null,
    rockets = new Map(
      stagePerformance(parts, flight.fuel, thermal, {rocketOnly: true}).map(p => [p.stage, p])
    ),
    pressure = flight.orbit ? bodyAir(flight.orbit.body, flight.orbit.altitude).pressure : 0,
    stages = new Map(
      stagePerformance(parts, flight.fuel, thermal).map(p => {
        const rocket = rockets.get(p.stage),
          lit = p.stage <= Math.max(0, flight.stage),
          air = lit ? Math.min(1, pressure / 101325) : 0,
          // A solid motor takes no throttle.
          throttled = lit && !parts.some(q => spec(q).solidMotor && flight.active.has(q.id)),
          share = (throttled && flight.throttle) || 1;
        return [
          p.stage,
          {
            dv: rocket ? rocket.dv : null,
            twr: p.twr + (p.seaTwr - p.twr) * air,
            time: rocket ? stageBurnTime(rocket) / share : null
          }
        ] as const;
      })
    );
  return {
    total: rockets.size ? [...rockets.values()].reduce((sum, p) => sum + p.dv, 0) : null,
    stages
  };
}
/** From this Δv (m/s) on it is told in km/s: seven digits have no room. */
const FAR = 1e6,
  deltaVText = (dv: number): string =>
    Math.round(dv < FAR ? dv : dv / 1000).toLocaleString('en-US') + (dv < FAR ? ' m/s' : ' km/s');
function showFlightFigures(
  parts: readonly StackPart[],
  flight: StackFlight,
  gauges: ReadonlyMap<number, StageGauge>
): void {
  const {total, stages} = flightStageFigures(parts, flight);
  for (const [stage, {figures}] of gauges) {
    if (!figures) continue;
    const p = stages.get(stage);
    setText(figures.deltaV, 'Δv ' + (p?.dv == null ? '— m/s' : deltaVText(p.dv)));
    setText(
      figures.thrust,
      'TWR ' +
        (p ? p.twr.toFixed(2) : '—') +
        ' · ' +
        (p?.time == null ? '—' : p.time < 36000 ? formatDuration(p.time) : Math.floor(p.time / 3600) + '時間')
    );
  }
  const sum = document.getElementById('stageTotal');
  if (sum) setText(sum, total === null ? '—' : deltaVText(total));
}
function chuteWord(flight: StackFlight, id: string): string {
  const status = flight.chutes.get(id)?.status;
  return status ? chuteName(status, !!flight.afloat) : '';
}
/** Everything the staging lists show in flight except the fuel amounts, which are updated in place. */
export function stagingSignature(parts: readonly StackPart[], flight: StackFlight): string {
  return JSON.stringify([
    flight.stage,
    parts.map(p => [
      p.id,
      p.type,
      p.stage,
      !!p.parent,
      chuteWord(flight, p.id),
      p.fuelCrossfeed === true && !!spec(p).decoupler,
      p.fuelEnabled !== false
    ])
  ]);
}
function showStageFuel(
  {row, gauge, meter, value}: StageGauge,
  fuel: StageFuelLevel,
  flight: StackFlight | null | undefined
): void {
  meter.max = Math.max(1, fuel.capacity);
  meter.value = fuel.remaining;
  setText(value, fuel.capacity ? Math.round((fuel.remaining / fuel.capacity) * 100) + '%' : '燃料なし');
  setTitle(
    gauge,
    '使用可能燃料 ' +
      Math.round(fuel.remaining) +
      ' / ' +
      fuel.capacity +
      ' kg' +
      (fuel.unfed ? ' · 燃料なし ' + fuel.unfed + '基' : '')
  );
  gauge.classList.toggle('empty', fuel.remaining <= 0);
  row.classList.toggle(
    'engaged',
    !!flight && fuel.remaining > 0 && fuel.engines.some(id => flight.active.has(id))
  );
}
// A separation stage that discards crossfeeding tanks shows their content: empty means the stage is due.
function showSeparationFuel(
  {row, gauge, meter, value}: StageGauge,
  fuel: SeparationFuelLevel,
  flight: StackFlight | null | undefined
): void {
  const empty = fuel.remaining < 0.001;
  meter.max = Math.max(1, fuel.capacity);
  meter.value = fuel.remaining;
  setText(value, fuel.capacity ? Math.round((fuel.remaining / fuel.capacity) * 100) + '%' : '0%');
  setTitle(
    gauge,
    '切り離すタンクの燃料 ' +
      Math.round(fuel.remaining) +
      ' / ' +
      fuel.capacity +
      ' kg' +
      (empty ? ' · 空 · 分離できます' : ' · 外側から先に消費')
  );
  gauge.classList.toggle('empty', empty);
  row.classList.toggle('separationDue', !!flight && empty);
}
export function renderStageStack(
  host: Element,
  parts: readonly StackPart[],
  {
    flight,
    onSelect,
    onPreview,
    previewStage = null,
    selected = null,
    onStagePart = null,
    onStageInsert = null,
    early = [],
    cuts = [],
    onStageRepair = null
  }: StageStackOptions
): void {
  const fuelLevels = stageFuelLevels(parts, flight?.fuel),
    separationLevels = separationFuelLevels(parts, flight?.fuel);
  // Flight refreshes this on a timer: the rows are rebuilt only when the staging changes, and the fuel
  // gauges are updated on the existing rows. The workshop renders on edits and always rebuilds.
  const shown = stageGauges.get(host);
  if (!signatureChanged(host, flight ? stagingSignature(parts, flight) : '') && flight && shown) {
    for (const [stage, gauge] of shown) {
      const fuel = fuelLevels.get(stage),
        separation = separationLevels.get(stage);
      if (fuel) showStageFuel(gauge, fuel, flight);
      else if (separation) showSeparationFuel(gauge, separation, flight);
    }
    showFlightFigures(parts, flight, shown);
    return;
  }
  host.replaceChildren();
  const gauges = new Map<number, StageGauge>();
  stageGauges.set(host, gauges);
  const performance = new Map((flight ? [] : stagePerformance(parts)).map(p => [p.stage, p])),
    // Δv is shown for rocket stages only (air-breathing engines count no oxidizer).
    rockets = new Map(
      (flight ? [] : stagePerformance(parts, undefined, null, {rocketOnly: true})).map(p => [p.stage, p.dv])
    );
  for (const slot of stagePlan(parts).reverse()) {
    const row = document.createElement('section');
    row.className = 'stageStackRow';
    row.dataset.stage = String(slot.stage);
    row.classList.toggle('next', !!flight && slot.stage === flight.stage + 1);
    row.classList.toggle('spent', !!flight && slot.stage <= flight.stage);
    row.classList.toggle('bare', !slot.actions.length);
    const label = document.createElement(!flight && onPreview ? 'button' : 'b');
    label.textContent = String(slot.stage).padStart(2, '0');
    if (!flight && onPreview) {
      label.className = 'stagePreview';
      label.title = '段 ' + slot.stage + ' の分離後機体・重心・推力線を表示／解除';
      label.setAttribute('aria-label', label.title);
      label.setAttribute('aria-pressed', String(previewStage === slot.stage));
      label.onclick = () => onPreview(slot.stage);
      // Its number is the handle of the whole stage.
      const all = slot.actions.map(action => action.id);
      if (all.length && host instanceof HTMLElement && onStageInsert && onStagePart) {
        label.title += ' · ドラッグで段ごと動かす';
        wireStageIcon(label, host, at => {
          if ('between' in at) onStageInsert(all, at.between);
          else if (at.into !== slot.stage) onStagePart(all, at.into);
        });
      }
    }
    row.append(label);
    if (flight) {
      // Which stage burns and which one Space fires next, in words: the outline alone was read wrongly.
      const tag = document.createElement('small');
      tag.className = 'stageTag';
      label.append(tag);
      const chutes = slot.actions.map(a => (a.kind === 'chute' ? flight.chutes.get(a.id)?.status : 'stowed')),
        waits = chutes.length > 0 && chutes.every(s => s === 'armed'),
        used = chutes.length > 0 && !waits && chutes.every(s => s !== undefined && s !== 'stowed');
      // A parachute armed or opened with its own key (H) has had its turn, whatever stage it stands in.
      if (waits || used) row.classList.remove('next');
      row.classList.toggle('chuteDone', waits || used);
      tag.textContent = waits
        ? '待機中'
        : used
          ? '使用済'
          : slot.stage === flight.stage + 1
            ? '次'
            : '使用中';
    }
    const icons = document.createElement('div');
    icons.className = 'stageStackIcons';
    // In the workshop a symmetric set that acts together is one icon with its number.
    for (const {action, ids} of flight
      ? slot.actions.map(action => ({action, ids: [action.id]}))
      : stageIcons(slot.actions, parts)) {
      const p = parts.find(p => p.id === action.id),
        button = document.createElement('button');
      if (!p) throw Error('段の部品が見つかりません: ' + action.id);
      const chute = action.kind === 'chute' && flight ? flight.chutes.get(p.id)?.status : null;
      if (chute) {
        button.dataset.chute = chute;
        row.classList.toggle(
          'chuteActive',
          row.classList.contains('chuteActive') || ['armed', 'reefed', 'open'].includes(chute)
        );
      }
      const name =
        (chute ? 'パラシュート ' + chuteName(chute, !!flight?.afloat) : action.label) +
        ' · ' +
        (parts.indexOf(p) + 1) +
        '. ' +
        partName(p) +
        (ids.length > 1 ? ' ×' + ids.length : '');
      button.title = flight ? name : name + ' · ドラッグでほかの段へ';
      button.setAttribute('aria-label', name);
      button.disabled = !!flight;
      button.innerHTML = {
        engine:
          '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 5-2 3 4 8H6l4-8-2-3z"/><path d="M9 21v2m3-2v2m3-2v2"/></svg>',
        separate: '<svg viewBox="0 0 24 24"><path d="M4 7h16v3H4zm0 7h16v3H4z"/></svg>',
        chute: '<svg viewBox="0 0 24 24"><path d="M3 10a9 9 0 0 1 18 0zM3 10l9 11 9-11M12 10v11"/></svg>'
      }[action.kind];
      // The icon says what it does: 点火 / 分離 / 傘 (stage-part-editor.ts).
      button.append(stageActionCaption(action.kind));
      if (ids.length > 1) {
        const count = document.createElement('b');
        count.className = 'stageCount';
        count.textContent = '×' + ids.length;
        button.append(count);
      }
      if (!flight && host instanceof HTMLElement && onStagePart && onStageInsert)
        wireStageIcon(button, host, at => {
          if ('between' in at) onStageInsert(ids, at.between);
          else if (at.into !== slot.stage) onStagePart([p.id], at.into);
        });
      if (!flight && selected !== null && ids.includes(selected)) button.setAttribute('aria-pressed', 'true');
      button.onclick = () => onSelect(p.id);
      icons.append(button);
    }
    if (!slot.actions.length) {
      const empty = document.createElement('span');
      empty.textContent = '—';
      icons.append(empty);
    }
    row.append(icons);
    const fuel = fuelLevels.get(slot.stage),
      separation = separationLevels.get(slot.stage);
    if (fuel || separation) {
      const gauge = document.createElement('div');
      gauge.className = 'stageFuel';
      const meter = document.createElement('meter');
      meter.min = 0;
      meter.setAttribute(
        'aria-label',
        '段 ' + slot.stage + (fuel ? ' の使用可能燃料' : ' で切り離すタンクの燃料')
      );
      const value = document.createElement('span'),
        shownGauge: StageGauge = {row, gauge, meter, value};
      if (fuel) showStageFuel(shownGauge, fuel, flight);
      else if (separation) showSeparationFuel(shownGauge, separation, flight);
      gauges.set(slot.stage, shownGauge);
      gauge.append(meter, value);
      row.append(gauge);
      if (flight && fuel) {
        const readout = document.createElement('div'),
          figures = {deltaV: document.createElement('span'), thrust: document.createElement('span')};
        readout.className = 'stagePerformance';
        readout.title =
          '残りの燃料での参考値。Δvは真空・損失なし、TWRは母星地表重力9.81 m/s²基準（使用中の段はいまの気圧、先の段は真空）、時間は燃えつきるまで（使用中の段はいまの推力、ほかは全推力）。';
        readout.append(figures.deltaV, figures.thrust);
        row.append(readout);
        shownGauge.figures = figures;
      }
    }
    const perf = performance.get(slot.stage);
    if (perf) {
      const readout = document.createElement('div');
      readout.className = 'stagePerformance';
      readout.setAttribute('aria-label', '段 ' + slot.stage + ' の参考性能');
      readout.title =
        '設定した搭載燃料で順番に燃焼・分離した参考値。重力・空気抵抗の損失は含みません。Δvは真空、TWRは母星地表重力9.81 m/s²基準。地＝海面推力、空＝真空推力。';
      const dv = rockets.get(slot.stage);
      for (const text of [
        ...(dv === undefined ? [] : ['Δv ' + (dv < FAR ? Math.round(dv) + ' m/s' : deltaVText(dv))]),
        Math.abs(perf.seaTwr - perf.twr) > 0.01
          ? 'TWR 地' + perf.seaTwr.toFixed(2) + ' / 空' + perf.twr.toFixed(2)
          : 'TWR ' + perf.twr.toFixed(2)
      ]) {
        const item = document.createElement('span');
        item.textContent = text;
        readout.append(item);
      }
      row.append(readout);
    }
    const fire = early.find(f => f.engines.some(id => slot.actions.some(a => a.id === id)));
    if (fire && onStageRepair) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'stageRepair';
      b.textContent = '⚠ 下の段を付けたまま点火 · 段 ' + String(fire.stage).padStart(2, '0') + ' に変える';
      b.title = '上のエンジンを、下の段を切り離すときに点火するようにします';
      b.onclick = onStageRepair;
      row.append(b);
    }
    const cut = cuts.find(h => h.stage === slot.stage);
    if (cut && onStageRepair) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'stageRepair';
      b.textContent = '⚠ 点火したとたんに切り離します · 分離をあとの段へ';
      b.title =
        'エンジンに火がつくのと同時に、そのエンジンごと離れてしまいます。押すと、切り離しを1つあとの段にします';
      b.onclick = onStageRepair;
      row.append(b);
    }
    const picked = !flight && onStagePart ? slot.actions.find(a => a.id === selected) : undefined;
    if (picked && onStagePart)
      row.append(stagePartEditor(parts, picked.id, slot.stage, onStagePart, onStageInsert));
    host.append(row);
  }
  if (flight) showFlightFigures(parts, flight, gauges);
  if (flight && lastStages.get(host) !== flight.stage) {
    host.scrollTop = host.scrollHeight;
    lastStages.set(host, flight.stage);
  }
  if (!flight) lastStages.delete(host);
}
export function mountKspLayout(): void {
  const hud = element(document, '#flightHud', 'div'),
    nav = element(document, '.navpanel', 'div'),
    readings = element(document, '.hudreadings', 'div');
  const speed = closest(element(document, '#speed', 'strong'), 'div', 'div');
  speed.classList.add('navSpeed');
  nav.prepend(speed);
  element(document, '#navball', 'canvas').width = 180;
  element(document, '#navball', 'canvas').height = 180;
  nav.append(element(document, '.throttle', 'div'));
  const switches = document.createElement('div');
  switches.className = 'navSwitches';
  switches.append(
    element(document, '#sas', 'button'),
    element(document, '#brake', 'button'),
    element(document, '#gear', 'button'),
    element(document, '#flaps', 'button'),
    element(document, '#spoilers', 'button'),
    element(document, '#stabilizerTrim', 'output'),
    element(document, '#precisionControl', 'button'),
    closest(element(document, '#rcsEnabled', 'input'), 'label', 'label')
  );
  nav.append(switches);
  const modes = document.createElement('div');
  modes.id = 'sasDirections';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'SAS向け先');
  const select = element(document, '#sasMode', 'select');
  closest(select, 'label', 'label').hidden = true;
  for (const [mode, label] of [
    ['hold', '保持'],
    ['prograde', '順行'],
    ['retrograde', '逆行'],
    ['radial', '天頂'],
    ['antiradial', '天底'],
    ['normal', '軌道＋'],
    ['antinormal', '軌道−'],
    ['maneuver', '噴射'],
    ['target', '目標'],
    ['relativeRetrograde', '相対逆行'],
    ['dock', 'ポート']
  ]) {
    const b = document.createElement('button');
    b.dataset.mode = mode;
    b.textContent = label;
    b.title = element(select, 'option[value="' + mode + '"]', 'option').textContent;
    b.setAttribute('aria-label', 'SAS ' + b.title);
    b.onclick = () => {
      select.value = mode;
      select.dispatchEvent(new Event('change', {bubbles: true}));
      b.blur();
    };
    modes.append(b);
  }
  // The door to the attitude by numbers (attitude-window.ts), and MechJeb's AUTO: lit while an autopilot has
  // the attitude, when none of the directions is the player's.
  const auto = document.createElement('button');
  auto.type = 'button';
  auto.id = 'sasAuto';
  modes.append(auto);
  nav.append(modes);
  readings.classList.add('altimeter');
  element(closest(element(document, '#alt', 'strong'), 'div', 'div'), ':scope > small', 'small').textContent =
    '高度';
  element(
    closest(element(document, '#vspeed', 'strong'), 'div', 'div'),
    ':scope > small',
    'small'
  ).textContent = '昇降率';
  const dock = document.createElement('div');
  dock.id = 'stageDock';
  const stack = document.createElement('div');
  stack.id = 'stageStack';
  const total = document.createElement('div'),
    totalValue = document.createElement('b');
  total.className = 'stageTotal';
  total.innerHTML = '<small>残りΔv</small>';
  total.title = '残っている全部の段を使い切ったときの速度変化の合計（真空・損失なしの参考値）';
  totalValue.id = 'stageTotal';
  totalValue.textContent = '—';
  total.append(totalValue);
  const burning = document.createElement('small');
  burning.id = 'stageBurning';
  burning.hidden = true;
  dock.append(stack, total, element(document, '#stage', 'button'), burning);
  document.body.append(dock);
  const systems = document.createElement('details');
  systems.id = 'flightSystems';
  const summary = document.createElement('summary');
  summary.textContent = '機器';
  systems.append(summary, element(document, '.flightbottom', 'div'));
  hud.append(systems);
  hud.append(element(document, '#practiceNotice', 'span'));
  const warpLabel = closest(element(document, '#warp', 'select'), 'label', 'label'),
    warpText = warpLabel.firstChild;
  if (!warpText) throw Error('時間倍率の表示文字が見つかりません');
  warpText.textContent = 'WARP ';
  const menu = document.createElement('details');
  menu.id = 'flightMenu';
  const menuLabel = document.createElement('summary');
  menuLabel.textContent = '飛行';
  menu.append(menuLabel, element(document, '.hudtop', 'div'));
  hud.append(menu);
}

/** Changes the words of a SAS button and leaves the navball mark in it (flight-readouts.ts) alone. */
export function sasLabel(button: HTMLButtonElement, text: string): void {
  const words = [...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
  if (words) words.nodeValue = text;
  else button.append(text);
}
export function updateSasDirections(f: SasDirectionFlight): void {
  const pilot = autopilotStatus();
  const aircraft =
    f.rocketAxes === false && (f.orbit?.altitude ?? 0) < (f.orbit?.body.atmosphereTop ?? 70000);
  const kept = pilot ? null : steering(f),
    world = worldTarget(f);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#sasDirections [data-mode]')) {
    const m = b.dataset.mode;
    // An aircraft keeps the three that work in the air (and whichever is on); the rest come back above the atmosphere.
    const put = aircraft && !AIRCRAFT_MODES.includes(m ?? '') && f.sasMode !== m;
    if (b.hidden !== put) b.hidden = put;
    b.disabled =
      m === 'maneuver'
        ? !f.maneuver || (f.maneuver.complete && f.sasMode !== m)
        : m === 'dock'
          ? !f.dockingPorts
          : m === 'target'
            ? !f.navigationTarget && !world
            : m === 'relativeRetrograde'
              ? !f.navigationTarget
              : false;
    const steers = m === 'target' && world ? 'towards' : b.dataset.steers;
    b.setAttribute(
      'aria-pressed',
      String(!pilot && f.sas && (kept ? kept.mode === steers : f.sasMode === m && !steers))
    );
    if (m === 'maneuver') {
      // A plan whose time has passed is not one to burn: the button says so instead of just lighting up.
      const overdue = String(maneuverOverdue(f.maneuver, f.universalTime ?? 0));
      if (b.dataset.overdue !== overdue) {
        b.dataset.overdue = overdue;
        sasLabel(b, overdue === 'true' ? '噴射 ⚠' : '噴射');
        b.title =
          overdue === 'true'
            ? '予定噴射：予定時刻を過ぎています。マップで時刻を変更してください'
            : '予定噴射';
      }
    }
  }
  const auto = document.getElementById('sasAuto');
  if (auto instanceof HTMLButtonElement) {
    // (To a world the button 「目標」 of the grid stands for it.)
    const own = kept?.mode === 'towards' ? null : kept;
    sasLabel(
      auto,
      pilot
        ? pilot.manual
          ? '手動'
          : '自動'
        : own && own.mode !== 'surface'
          ? steeringName(own)
          : '方位仰角'
    );
    auto.classList.toggle('on', !!pilot && !pilot.manual);
    auto.setAttribute('aria-pressed', String(!!own));
    setTitle(
      auto,
      pilot
        ? '自動操縦が姿勢を制御しています。ほかの向きを選ぶと自動操縦を停止します'
        : '方位・仰角・ロールを数字で決めて保つ窓を開く（MechJebのSURF）'
    );
  }
}
