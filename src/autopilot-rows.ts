// The readout of an autopilot window: what it is doing, what comes next, and labelled numbers that stay
// in place (a value that does not apply shows —). Written into the same elements at every refresh.
import {setText} from './dom.js';
export interface ReadoutRows {
  readonly element: HTMLDivElement;
  set(phase: string, next: string, rows: readonly (readonly [label: string, value: string])[]): void;
}
export function readoutRows(root: Document): ReadoutRows {
  const element = root.createElement('div'),
    state = root.createElement('p'),
    phase = root.createElement('b'),
    next = root.createElement('span'),
    list = root.createElement('dl');
  element.className = 'apReadout';
  state.append(phase, next);
  element.append(state, list);
  const values: HTMLElement[] = [],
    labels: HTMLElement[] = [];
  return {
    element,
    set(doing, then, rows) {
      setText(phase, doing);
      setText(next, then);
      for (let i = values.length; i < rows.length; i++) {
        labels[i] = root.createElement('dt');
        values[i] = root.createElement('dd');
        list.append(labels[i], values[i]);
      }
      for (const [i, cell] of values.entries()) labels[i].hidden = cell.hidden = i >= rows.length;
      for (const [i, [label, value]] of rows.entries()) {
        setText(labels[i], label);
        setText(values[i], value);
      }
    }
  };
}
