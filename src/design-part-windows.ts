import {paintPalette} from './workshop-paint.js';
import {DEFAULT_PAINT} from './paint.js';
import {referenceSelect} from './reference-select.js';
import {PARTS} from './catalog.js';
import {partSettings, type SettablePart} from './part-settings.js';
import {symmetryTargets} from './symmetry.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {closest} from './dom.js';
import {operationGroups} from './action-groups.js';
import {mountGroupRows, showGroupRow, type GroupRowControl} from './action-group-rows.js';
export interface DesignPartWindowRow {
  input: HTMLInputElement;
  state: HTMLElement;
  value: HTMLSpanElement;
}
export interface DesignPartWindow extends FloatingWindow {
  reference?: HTMLSelectElement;
  rows: Map<string, DesignPartWindowRow>;
  groups: Map<string, GroupRowControl>;
  link: HTMLInputElement;
}
export type DesignPartChange = (id: string, key: string, value: boolean | number, linked: boolean) => void;
export type DesignGroupChange = (
  id: string,
  operation: string,
  group: number | null,
  linked: boolean
) => void;
/** Painting from the window: the scheme a part is in, and painting it (with its symmetry group when linked). */
export type DesignPaint = {
  current(id: string): string | undefined;
  apply(id: string, scheme: string, linked: boolean): void;
};
export interface DesignPartWindows {
  open(id: string, x: number, y: number): void;
  update(): void;
  clear(): void;
  /** Closes the window opened last; false when there is none. */
  closeLast(): boolean;
}
/** What the window does with the part itself. */
export interface DesignPartAction {
  label: string;
  title: string;
  danger?: boolean;
  run(id: string): void;
}
export function mountDesignPartWindows(
  getParts: () => SettablePart[] | null | undefined,
  change: DesignPartChange,
  highlight: (id: string | null) => void = () => {},
  assign: DesignGroupChange = () => {},
  paint: DesignPaint | null = null,
  actions: readonly DesignPartAction[] = []
): DesignPartWindows {
  const host = document.createElement('div');
  host.id = 'designPartWindows';
  document.body.append(host);
  const windows = new Map<string, DesignPartWindow>();
  const close = (id: string): void => {
    windows.get(id)?.remove();
    windows.delete(id);
    highlight(null);
  };
  function clear() {
    for (const id of windows.keys()) close(id);
  }
  function update() {
    const parts = getParts();
    if (!parts) {
      clear();
      return;
    }
    for (const [id, w] of windows) {
      const p = parts.find(p => p.id === id);
      if (!p) {
        close(id);
        continue;
      }
      if (w.reference) w.reference.value = String(p.referenceDirection ?? -1);
      const group = symmetryTargets(parts, id),
        targets = symmetryTargets(parts, id, w.link.checked);
      closest(w.link, 'label', 'label').hidden = group.length < 2;
      for (const s of partSettings(p)) {
        const row = w.rows.get(s.key);
        if (!row) continue;
        const mixed = targets.some(q => partSettings(q).find(a => a.key === s.key)?.value !== s.value);
        row.state.textContent = mixed ? '混在' : '';
        if (s.type === 'boolean') {
          row.input.checked = s.value;
          row.input.indeterminate = mixed;
        } else {
          row.input.value = String(s.value * s.max);
          row.value.textContent =
            (s.unit === '°' ? Number(row.input.value).toFixed(1) : Math.round(Number(row.input.value))) +
            s.unit;
        }
      }
      for (const [operation, row] of w.groups) {
        const groups = operationGroups(p, operation);
        showGroupRow(
          row,
          groups,
          targets.some(q => operationGroups(q, operation).join() !== groups.join())
        );
      }
    }
  }
  function open(id: string, x: number, y: number): void {
    const parts = getParts(),
      p = parts?.find(p => p.id === id);
    if (!parts || !p) return;
    const existing = windows.get(id);
    if (existing) {
      existing.front();
      return;
    }
    for (const [other, w] of windows) if (!w.pinned) close(other);
    const w: DesignPartWindow = Object.assign(
      floatingWindow(host, {
        title: PARTS[p.type].name + ' · ' + (parts.indexOf(p) + 1),
        x: x + 12,
        y: y + 12,
        onClose: () => close(id)
      }),
      {
        rows: new Map<string, DesignPartWindowRow>(),
        groups: new Map<string, GroupRowControl>(),
        link: document.createElement('input')
      }
    );
    windows.set(id, w);
    if (actions.length) {
      const row = document.createElement('div');
      row.className = 'partActions';
      for (const {label, title, danger, run} of actions) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.title = title;
        b.classList.toggle('danger', !!danger);
        b.onclick = () => {
          if (!w.pinned) close(id);
          run(id);
        };
        row.append(b);
      }
      w.content.append(row);
    }
    if (PARTS[p.type].commandFrame)
      w.reference = referenceSelect(w.content, value => {
        change(id, 'referenceDirection', value, false);
        update();
      });
    w.element.onpointerenter = () => highlight(id);
    w.element.onpointerleave = () => highlight(null);
    const link = document.createElement('label');
    w.link.type = 'checkbox';
    w.link.checked = true;
    link.append('対称配置に適用', w.link);
    w.content.append(link);
    w.link.onchange = update;
    for (const s of partSettings(p)) {
      const label = document.createElement('label'),
        input = document.createElement('input'),
        state = document.createElement('small'),
        value = document.createElement('span');
      input.setAttribute('aria-label', s.label);
      const name = document.createElement('span');
      name.append(s.label, state);
      label.append(name);
      if (s.type === 'boolean') input.type = 'checkbox';
      else {
        label.className = 'partThrustLimit';
        input.type = 'range';
        input.min = '0';
        input.max = String(s.max);
        input.step = String(s.step);
        label.append(value);
        input.oninput = () => {
          value.textContent = Number(input.value).toFixed(s.unit === '°' ? 1 : 0) + s.unit;
        };
      }
      label.append(input);
      w.content.append(label);
      w.rows.set(s.key, {input, state, value});
      input.onchange = () => {
        change(id, s.key, s.type === 'boolean' ? input.checked : Number(input.value) / s.max, w.link.checked);
        update();
      };
    }
    if (paint) {
      const palette = paintPalette(scheme => {
        paint.apply(id, scheme, w.link.checked);
        palette.setCurrent(paint.current(id) ?? null);
      });
      palette.setCurrent(paint.current(id) ?? DEFAULT_PAINT);
      w.content.append(palette.element);
    }
    w.groups = mountGroupRows(w.content, p.type, (operation, group) => {
      assign(id, operation, group, w.link.checked);
      update();
    });
    if (!w.rows.size && !w.reference && !w.groups.size && !paint && !actions.length) {
      const text = document.createElement('output');
      text.textContent = '設定なし';
      w.content.append(text);
    }
    update();
    w.clamp();
  }
  const closeLast = () => {
    const last = [...windows.keys()].at(-1);
    if (last === undefined) return false;
    close(last);
    return true;
  };
  return {open, update, clear, closeLast};
}
