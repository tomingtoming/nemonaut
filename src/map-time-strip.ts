// The strip at the map's top left: time warp with its stepper, pause, what the warp is doing, and the
// clocks, altitude and speed the flight screen shows, and what a burn started here draws on: stage, fuel,
// electricity, Δv left, rate of climb — the map covers all of them. The warp list, its status line, the pause button
// and the staging list of the flight screen stay the only owners: the strip presses and repeats them, at
// once when they change.
import {element, setText, setTitle} from './dom.js';
import {altitudeText, clockText} from './map-rows.js';
import {autoWarpToggle} from './auto-warp-ui.js';
import {onInstrumentTick} from './instrument-tick.js';
import {batteryRateText, type BatteryReading} from './attitude-state.js';
import {showStepper, stepWarp} from './warp-gate.js';

export interface MapStripReadings {
  time: number;
  altitude: number;
  speed: number;
  /** Rate of climb, m/s. */
  vertical: number;
  /** The stage that burns and its propellant (stage-fuel.ts); null without engines. */
  stage: {stage: number; capacity: number; remaining: number; outer: number | null} | null;
  /** The store of electricity, as the flight screen reads it; null for a craft that uses none. */
  battery: BatteryReading | null;
}
export interface MapTimeStrip {
  update(readings: MapStripReadings): void;
}
export function mountMapTimeStrip(overlay: HTMLElement): MapTimeStrip {
  const warp = element(document, '#warp', 'select'),
    warpStatus = element(document, '#warpStatus', 'small'),
    clock = element(document, '#universalTimeValue', 'span');
  const strip = document.createElement('div'),
    controls = document.createElement('div'),
    title = document.createElement('span'),
    slower = document.createElement('button'),
    rate = document.createElement('output'),
    faster = document.createElement('button'),
    pause = document.createElement('button'),
    status = document.createElement('small'),
    cells = document.createElement('div');
  strip.className = 'mapTimeStrip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', '時刻と時間倍率');
  controls.className = 'mapWarp';
  title.textContent = 'WARP';
  slower.type = faster.type = pause.type = 'button';
  slower.textContent = '‹';
  slower.title = '時間倍率を下げる ,';
  slower.setAttribute('aria-label', '時間倍率を下げる');
  faster.textContent = '›';
  faster.title = '時間倍率を上げる .';
  faster.setAttribute('aria-label', '時間倍率を上げる');
  pause.className = 'mapPause';
  status.setAttribute('role', 'status');
  controls.append(title, slower, rate, faster, autoWarpToggle(document, '自動'), pause);
  // A line of its own, the width of the strip: what it says ends with what to do.
  status.className = 'mapWarpStatus';
  cells.className = 'mapClocks';
  const cell = (label: string, tip: string) => {
    const box = document.createElement('div'),
      name = document.createElement('small'),
      value = document.createElement('b');
    name.textContent = label;
    box.title = tip;
    value.textContent = '—';
    box.append(name, value);
    cells.append(box);
    return value;
  };
  const universal = cell('共通時刻', '宇宙の共通時刻（UT）'),
    mission = cell('飛行時間', '出発からの時間（T+）'),
    altitude = cell('高度', '現在の天体の基準面からの高度'),
    speed = cell('軌道速度', '現在の天体に対する軌道速度');
  const craft = document.createElement('div');
  // (`full`: none of its cells is hidden. Asked in the style sheet, every change of any page element cost a new style of all.)
  craft.className = 'mapCraft full';
  const inline = (label: string, tip: string) => {
    const box = document.createElement('div'),
      name = document.createElement('small'),
      value = document.createElement('b');
    name.textContent = label;
    box.title = tip;
    value.textContent = '—';
    box.append(name, value);
    craft.append(box);
    return value;
  };
  const stage = inline('段', '使用中の段（まだ点火していなければ次に点火する段）'),
    fuel = inline('燃料', ''),
    charge = inline('電力', ''),
    deltaV = inline('残りΔv', '残っている全部の段の速度変化の合計（真空・損失なしの参考値）'),
    vertical = inline('昇降率', '高度の変わる速さ。＋は上昇');
  strip.append(controls, status, cells, craft);
  overlay.append(strip);
  // The pause button is made after the map (flight-pause.ts); it is looked up when it is needed.
  const flightPause = () => document.getElementById('flightPause'),
    paused = () => flightPause()?.getAttribute('aria-pressed') === 'true';
  slower.onclick = () => {
    stepWarp(warp, 'Comma');
    slower.blur();
  };
  faster.onclick = () => {
    stepWarp(warp, 'Period');
    faster.blur();
  };
  pause.onclick = () => {
    flightPause()?.click();
    pause.blur();
  };
  const refresh = () => {
    if (overlay.hidden) return;
    const stopped = paused(),
      factor = Number(warp.value);
    setText(rate, stopped ? '一時停止' : factor + '×');
    const state = stopped ? 'paused' : factor > 1 ? 'fast' : '';
    if (strip.dataset.state !== state) strip.dataset.state = state;
    showStepper(warp, slower, faster);
    setText(pause, stopped ? '▶' : 'Ⅱ');
    const press = stopped ? '飛行を再開 P' : '飛行を一時停止 P';
    if (pause.title !== press) {
      pause.title = press;
      pause.setAttribute('aria-label', press);
    }
    const text = warpStatus.textContent;
    setText(status, text);
    setTitle(status, text);
  };
  warp.addEventListener('change', refresh);
  // Written by the frame loop, the autopilots and the pause: followed as they happen.
  new MutationObserver(refresh).observe(warpStatus, {childList: true, characterData: true, subtree: true});
  new MutationObserver(refresh).observe(overlay, {attributes: true, attributeFilter: ['hidden']});
  onInstrumentTick(refresh);
  // On a phone the view chips and the panel chips wrap to as many rows as the language needs: the strip and
  // the autopilot's bar stand under the first, the throttle buttons above the second (style.css).
  const header = element(overlay, '.mapHeader', 'div'),
    chips = element(overlay, '.mapReadings', 'div'),
    place = () => {
      const page = document.documentElement.style;
      if (overlay.hidden) return;
      page.setProperty('--map-head', header.getBoundingClientRect().bottom + 'px');
      page.setProperty('--map-strip', strip.offsetHeight + 'px');
      if (!document.body.classList.contains('sheet-open'))
        page.setProperty('--map-chips', innerHeight - chips.getBoundingClientRect().top + 'px');
      page.setProperty('--map-throttle', element(overlay, '#mapThrottle', 'div').offsetHeight + 'px');
    },
    placing = new ResizeObserver(place);
  for (const part of [header, strip, chips, element(overlay, '#mapThrottle', 'div')]) placing.observe(part);
  // The autopilot's bar is made after the map; a sheet in portrait ends under it.
  let pilotFound = false;
  onInstrumentTick(() => {
    const pilot = pilotFound ? null : document.getElementById('autopilotBar');
    if (!pilot) return;
    pilotFound = true;
    new ResizeObserver(() =>
      document.documentElement.style.setProperty('--map-pilot', pilot.offsetHeight + 'px')
    ).observe(pilot);
  });
  return {
    update(readings) {
      refresh();
      setText(universal, clock.textContent.replace(/^UT\s*/, ''));
      setText(mission, clockText(readings.time));
      setText(altitude, altitudeText(readings.altitude));
      setText(speed, readings.speed.toFixed(readings.speed < 100 ? 1 : 0) + ' m/s');
      const burning = readings.stage;
      setText(stage, burning ? String(burning.stage) : '—');
      if (fuel.parentElement)
        setTitle(
          fuel.parentElement,
          burning?.outer == null
            ? 'その段のエンジンにつながる燃料の残り'
            : 'つぎの段で切り離す外側のタンクの燃料。エンジンはここから先に使います'
        );
      setText(fuel, burning?.capacity ? Math.round((burning.remaining / burning.capacity) * 100) + '%' : '—');
      const {battery} = readings,
        cell = charge.parentElement;
      if (cell) {
        // The clocks of the phone and the climb keep their places: the line only loses its middle cell.
        cell.hidden = !battery;
        craft.classList.toggle('full', !!battery);
        cell.dataset.tone = battery?.empty ? 'danger' : battery?.low ? 'warn' : '';
        setTitle(
          cell,
          battery ? '蓄えた電力。容量 ' + battery.capacity + ' EC · ' + batteryRateText(battery) : ''
        );
      }
      if (battery) setText(charge, battery.stored.toFixed(battery.stored < 9.95 ? 1 : 0) + ' EC');
      // The sum under the staging list: one figure, computed once.
      setText(deltaV, document.getElementById('stageTotal')?.textContent || '—');
      const climb = readings.vertical;
      setText(
        vertical,
        (climb >= 0.05 ? '+' : climb <= -0.05 ? '−' : '') +
          Math.abs(climb).toFixed(Math.abs(climb) < 100 ? 1 : 0) +
          ' m/s'
      );
    }
  };
}
