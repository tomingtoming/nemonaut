// Two instruments: the weight on board (felt.ts) with a mark that stays at its highest for some seconds, and how thick the
// air is about the craft (air-scale.ts) with a mark for how hard it pushes. Built once, refreshed with every picture; a text
// is written only when it changed.
import {airReading, hectopascal, type AirReading} from './air-scale.js';
import {spec} from './catalog.js';
import {isGone} from './gone.js';
import type {Flight} from './core.js';
import {element, setText} from './dom.js';
import {felt, SETTLES} from './felt.js';
import {tetherReading} from './tether.js';

interface Gauge {
  cell: HTMLElement;
  label: HTMLElement;
  value: HTMLElement;
  unit: HTMLElement;
  fill: HTMLElement;
  mark: HTMLElement;
}
/** The end of the weight's scale (g): beyond it the figure goes on alone. */
export const FULL = 10;
/** How long (ms) the mark stays at the highest, and in what time it then comes down. */
export const STAYS = 4000,
  FALLS = 700;
/** So much (g) over what is felt now the highest is worth a word. */
const WORTH = 0.3;
/** Air that pushes less hard than this (Pa) is no word worth: 1 hPa is a fresh wind. */
const PUSHES = 1000;
let gauges: {weight: Gauge; air: Gauge} | null = null;
function gauge(id: string, unit: string, title: string): Gauge {
  const cell = document.createElement('div'),
    label = document.createElement('small'),
    value = document.createElement('strong'),
    after = document.createElement('span'),
    bar = document.createElement('i'),
    fill = document.createElement('i'),
    mark = document.createElement('b');
  cell.id = id;
  cell.className = 'gaugeCell';
  cell.title = title;
  bar.className = 'fuelGauge';
  bar.append(fill, mark);
  setText(after, unit);
  cell.append(label, value, after, bar);
  return {cell, label, value, unit: after, fill, mark};
}
export function mountGauges(): void {
  gauges = {
    weight: gauge(
      'weightCell',
      'G',
      '乗っている人が感じる重さ。地上に立っているときが1、軌道の上では0。−は、ベルトにぶら下がる向き（天井の側、または前へ）。細い線は、この数秒でいちばん大きかった値'
    ),
    air: gauge(
      'airCell',
      'hPa',
      '機体のまわりの空気の圧力。棒は、いる星の地面でいっぱい、1目もりで10分の1。細い線は風圧：機体の速さで空気が押す強さ'
    )
  };
  const host = document.createElement('div');
  host.id = 'gauges';
  host.append(gauges.weight.cell, gauges.air.cell);
  element(document, '.hudreadings.altimeter', 'div').append(host);
}
/** The mark of the highest: where it stands and since when. */
export interface Mark {
  at: number;
  since: number;
}
/** Up at once, there for STAYS, then down to what is felt now. */
export function markAfter(mark: Mark | null, peak: number, now: number): Mark {
  if (!mark || peak >= mark.at || now < mark.since) return {at: peak, since: now};
  const late = now - mark.since - STAYS;
  if (late <= 0) return mark;
  return late >= FALLS
    ? {at: peak, since: now}
    : {at: peak + (mark.at - peak) * (1 - late / FALLS), since: mark.since};
}
let mark: Mark | null = null,
  of: Flight | null = null;
const place = (share: number): string => 'translateX(' + (100 * Math.min(1, share)).toFixed(1) + '%)',
  size = (share: number): string => 'scaleX(' + Math.min(1, share).toFixed(3) + ')';
const style = (e: HTMLElement, transform: string): void => {
  if (e.style.transform !== transform) e.style.transform = transform;
};
/** A figure that is read, not a measurement: 「1.5」, 「12」. */
const inG = (g: number): string => g.toFixed(g < 9.95 ? 1 : 0);
/** `rails`: fast time that does not step the flight. `paused`: nothing goes on, the mark neither. */
export function updateGauges(f: Flight, now: number, rails: boolean): void {
  if (!gauges) return;
  const narrow = document.body.classList.contains('touch');
  const {weight, air} = gauges;
  if (isGone(f)) {
    // (Nobody is there to feel it.)
    for (const it of [weight, air]) {
      setText(it.value, '—');
      style(it.fill, size(0));
      style(it.mark, place(0));
    }
    setText(weight.label, '感じるG');
    setText(air.label, '気圧');
    return;
  }
  if (of !== f || f.time < SETTLES) mark = null;
  of = f;
  const g = felt(f, rails);
  mark = markAfter(mark, g.peak, now);
  setText(weight.value, (g.hangs && g.weight >= 0.05 ? '−' : '') + inG(g.weight));
  setText(
    weight.label,
    mark.at <= g.weight + WORTH
      ? '感じるG'
      : narrow
        ? '最大 ' + inG(mark.at)
        : '感じるG（最大 ' + inG(mark.at) + '）'
  );
  style(weight.fill, size(g.weight / FULL));
  style(weight.mark, place(mark.at / FULL));
  weight.cell.classList.toggle('hangs', g.hangs);
  const o = f.orbit,
    ship = swims(f),
    shows = !!o && !ship && breathes(f, o.altitude);
  if (weight.cell.hidden !== ship) weight.cell.hidden = ship;
  if (air.cell.hidden !== !shows) air.cell.hidden = !shows;
  if (o && shows) showAir(air, airReading(o.body, o.altitude, f.telemetry.surfaceSpeed ?? 0), narrow);
}
/** A ship on the water, or under it, has neither to look at; what has a wing that does not steer flies off it. */
const swims = (f: Flight): boolean =>
  f.afloat && !f.rocketAxes && !f.parts.some(p => spec(p).wing && !spec(p).controlAxis);
/** Whether the air is any business of this craft now: not of one that only drives or swims. */
const breathes = (f: Flight, height: number): boolean =>
  height > -2 &&
  (f.rocketAxes ||
    f.parts.some(p => spec(p).wing || spec(p).parachute) ||
    !!tetherReading(f) ||
    !(f.landed || f.telemetry.groundContact));
function showAir(air: Gauge, a: AirReading, narrow: boolean): void {
  const none = !(a.pressure > 0),
    // (A phone has no room to say what the line is.)
    pushes = !narrow && a.push >= PUSHES;
  setText(air.value, none ? '真空' : hectopascal(a.pressure));
  setText(air.unit, none ? '' : 'hPa');
  setText(air.label, pushes ? '気圧（風圧 ' + Math.round(a.push / 100) + '）' : '気圧');
  style(air.fill, size(a.share));
  style(air.mark, place(a.pushShare));
  air.mark.hidden = !pushes;
  air.cell.classList.toggle('none', none);
}
