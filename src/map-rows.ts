// Labelled readouts of the orbit map's panels: a two-column list (name left, value right, tabular
// figures) whose rows keep their places; a value that does not apply reads "—". Also the number formats
// those panels share. No import-time side effects.
import {setText, setTitle} from './dom.js';
import {formatDuration} from './orbit-plan.js';
import {formatAltitude} from './orbit-readout.js';

export type RowTone = '' | 'warn' | 'ok' | 'danger';
export interface MapRows {
  element: HTMLElement;
  set(key: string, value: string, tone?: RowTone, title?: string): void;
  show(key: string, shown: boolean): void;
  /** Another name for the row: the moon it is about. */
  label(key: string, name: string): void;
}
export function mapRows(specs: readonly (readonly [key: string, label: string, title?: string])[]): MapRows {
  const list = document.createElement('dl'),
    rows = new Map<string, {name: HTMLElement; value: HTMLElement}>();
  list.className = 'mapRows';
  for (const [key, label, title] of specs) {
    const name = document.createElement('dt'),
      value = document.createElement('dd');
    name.textContent = label;
    if (title) name.title = title;
    value.textContent = '—';
    value.dataset.row = key;
    list.append(name, value);
    rows.set(key, {name, value});
  }
  const row = (key: string) => {
    const found = rows.get(key);
    if (!found) throw Error('表示行が見つかりません: ' + key);
    return found;
  };
  return {
    element: list,
    set(key, value, tone = '', title = '') {
      const {value: cell} = row(key);
      setText(cell, value);
      if (cell.dataset.tone !== tone) cell.dataset.tone = tone;
      setTitle(cell, title);
    },
    label(key, name) {
      setText(row(key).name, name);
    },
    show(key, shown) {
      const {name, value} = row(key);
      if (name.hidden === shown) name.hidden = value.hidden = !shown;
    }
  };
}
/** An altitude as the instruments read it: metres below 10 km, kilometres with one decimal above. */
export function altitudeText(metres: number): string {
  if (!Number.isFinite(metres)) return '—';
  return formatAltitude(metres).join(' ');
}
/** A time to go: tenths under ten seconds, no "0分", "—" when there is none. */
export function untilText(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 59.5) return seconds.toFixed(seconds < 9.95 ? 1 : 0) + '秒';
  return formatDuration(seconds);
}
/** Mission time, h:mm:ss; a long one in days. */
export function clockText(seconds: number): string {
  if (seconds >= 48 * 3600) return formatDuration(seconds);
  const s = Math.max(0, Math.floor(seconds)),
    two = (n: number) => String(n).padStart(2, '0');
  return Math.floor(s / 3600) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60);
}
