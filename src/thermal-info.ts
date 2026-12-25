// Thermal panel: heat-shield ablator summary and the hottest parts
// of the flight in progress. No import-time side effects.
import {partName} from './shape-names.js';
import {spec} from './catalog.js';
import type {Flight, FlightPart} from './core.js';
import {state} from './app-state.js';
import {$} from './ui-common.js';
import {element, setText} from './dom.js';
import {insideOf} from './vault.js';
function thermalState(f: Flight, id: string) {
  const heat = f.thermal.get(id);
  if (!heat) throw Error('部品の熱状態が見つかりません: ' + id);
  return heat;
}
/** What a part has before the air heats it (K): the share of its limit counts from here. */
const COOL = 290,
  /** Shares from which the heat of the air is shown: on the way down at once, on a climb only when it matters. */
  FALL_FROM = 0.05,
  CLIMB_FROM = 0.5,
  /** Once shown on the way down it stays to here, also while the craft skips up again. */
  FALL_UNTIL = 0.03;
let entering: Flight | null = null;
/**
 * How far the air has brought the hottest part toward the temperature it breaks at: 0 as it was, 1 broken;
 * null while that is no matter.
 */
export function entryHeat(f: Flight): {share: number; name: string} | null {
  const top = f.orbit?.body.atmosphereTop ?? 0;
  let share = 0,
    name = '';
  if (
    !f.crashed &&
    !f.landed &&
    (f.orbit?.altitude ?? Infinity) < top &&
    (f.telemetry.surfaceSpeed ?? 0) > 300
  )
    for (const p of f.parts) {
      const heat = f.thermal.get(p.id),
        limit = spec(p).maxTemperature || 1100,
        of = heat ? (heat.temperature - COOL) / (limit - COOL) : 0;
      if (of > share) {
        share = of;
        name = partName(p);
      }
    }
  const falling = (f.orbit?.vertical ?? 0) <= 0,
    from = entering === f ? FALL_UNTIL : falling ? FALL_FROM : CLIMB_FROM;
  if (share < from) {
    if (entering === f) entering = null;
    return null;
  }
  if (falling) entering = f;
  return {share, name};
}
let wired = false;
/** Refreshes the panel while it is open; a closed panel is brought up to date as it opens. */
export function updateThermalInfo() {
  const panel = $('#thermalPanel', 'details');
  if (!wired) {
    wired = true;
    // The click comes before the panel opens, so it opens on current values; toggle covers the rest.
    element(panel, 'summary', 'summary').addEventListener('click', render);
    panel.addEventListener('toggle', () => {
      if (panel.open) render();
    });
  }
  if (panel.open) render();
}
function render() {
  const heated = state.flight,
    current = heated ? heated.parts : state.parts,
    shields = current.filter(p => spec(p).heatShield),
    capacity = shields.reduce((n, p) => n + (spec(p).ablator ?? 0), 0),
    remaining = heated ? shields.reduce((n, p) => n + thermalState(heated, p.id).ablator, 0) : capacity,
    list = $('#thermalParts', 'div');
  setText(
    $('#thermalSummary', 'p'),
    (capacity ? '消耗材 ' + remaining.toFixed(2) + ' / ' + capacity + ' kg' : '熱シールド未搭載') +
      // The vessel's heat loop: its temperature against the 400 K limit, what goes in and what leaves.
      (heated?.heat
        ? ' · 機内 ' +
          heated.loopTemperature.toFixed(0) +
          ' / 400 K' +
          (heated.heat.state === 'ok' ? '' : heated.heat.state === 'warning' ? ' ⚠ 放熱不足' : ' ⚠ 過熱') +
          ' · 熱入力 ' +
          ((heated.heat.engines + heated.heat.sunlight + heated.heat.electrical) / 1000).toFixed(1) +
          ' kW · 放熱 ' +
          ((heated.heat.hull + heated.heat.radiators) / 1000).toFixed(1) +
          ' kW'
        : '')
  );
  if (!heated) {
    if (list.firstChild) list.replaceChildren();
    return;
  }
  const ordered = [...current].sort((a, b) => {
    const ratio = (p: FlightPart) =>
      thermalState(heated, p.id).temperature / (spec(p).maxTemperature || 1100);
    return ratio(b) - ratio(a);
  });
  // One row per part, hottest first; rows are kept and rewritten only where they change.
  const rows = list.children;
  while (rows.length > ordered.length) rows[rows.length - 1].remove();
  ordered.forEach((p, i) => {
    const heat = thermalState(heated, p.id),
      inner = spec(p).vault ? insideOf(heat) : null,
      limit = spec(p).maxTemperature || 1100,
      row = rows[i] ?? list.appendChild(document.createElement('div')),
      className = 'thermalRow' + (heat.failed ? ' failed' : heat.temperature / limit > 0.8 ? ' hot' : '');
    if (row.className !== className) row.className = className;
    setText(
      row,
      spec(p).code +
        ' · ' +
        heat.temperature.toFixed(0) +
        ' / ' +
        limit +
        ' K' +
        (inner
          ? ' · 中 ' +
            inner.core.toFixed(0) +
            ' / 400 K · 蓄冷材 ' +
            Math.round((1 - inner.melted) * 100) +
            '%'
          : '') +
        (heat.failed ? ' · 熱損傷' : heated.telemetry.thermal?.parts.get(p.id)?.shielded ? ' · 遮熱中' : '')
    );
  });
}
