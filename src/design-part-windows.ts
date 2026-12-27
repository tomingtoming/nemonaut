import {referenceSelect} from './reference-select.js';
import {spec} from './catalog.js';
import {partName} from './shape-names.js';
import {partSettings, type SettablePart} from './part-settings.js';
import {symmetryTargets} from './symmetry.js';
import type {PosePanel} from './part-pose.js';
import type {ApartPanel} from './workshop-apart.js';
import type {ShapePanel} from './shape-panel.js';
import {floatingWindow, type FloatingWindow} from './floating-window.js';
import {closest} from './dom.js';
import {operationGroups, partOperations} from './action-groups.js';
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
  shape?: ShapePanel;
  pose?: PosePanel;
  twins: HTMLElement;
  actions: HTMLElement;
  apart?: ApartPanel;
  /** The rows of the settings, and what they were made for. */
  settings: HTMLElement;
  kind: string;
}
export type DesignPartChange = (id: string, key: string, value: boolean | number, linked: boolean) => void;
export type DesignGroupChange = (
  id: string,
  operation: string,
  group: number | null,
  linked: boolean
) => void;
/** Opens the paint panel on a part. */
export type DesignPaint = (id: string) => void;
export interface DesignPartWindows {
  open(id: string, x: number, y: number): void;
  update(): void;
  clear(): void;
  /** The part whose window was opened last; null when none is open. */
  last(): string | null;
  /** Another part is chosen: the window that is not pinned shows that one, at the same place; with none it closes. */
  follow(id: string | null): void;
  /** Closes the window opened last; false when there is none. */
  closeLast(): boolean;
}
/** What the window does with the part itself. */
export interface DesignPartAction {
  label: string | ((id: string) => string);
  title: string;
  danger?: boolean;
  /** Only for these parts. */
  only?: (id: string) => boolean;
  /** The window stays open after it. */
  stays?: boolean;
  run(id: string): void;
}
export function mountDesignPartWindows(
  getParts: () => SettablePart[] | null | undefined,
  change: DesignPartChange,
  highlight: (id: string | null) => void = () => {},
  assign: DesignGroupChange = () => {},
  paint: DesignPaint | null = null,
  actions: readonly DesignPartAction[] = [],
  /** The sliders of a part that has a shape of its own (shape-panel.ts). */
  shape: ((id: string, linked: () => boolean) => ShapePanel) | null = null,
  /** Where it stands and how it is turned (part-pose.ts). */
  pose: ((id: string, linked: () => boolean) => PosePanel) | null = null,
  /** What is offered where the two sides have come to differ (symmetry-field.ts). */
  twins: (id: string) => HTMLElement | null = () => null,
  /** Exchanging it, and opening the craft there (workshop-apart.ts). */
  apart: ((id: string, linked: () => boolean) => ApartPanel) | null = null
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
      const twin = w.link.checked && group.length > 1 ? twins(id) : null;
      if (w.twins.textContent !== (twin?.textContent ?? '')) w.twins.replaceChildren(...(twin ? [twin] : []));
      fillActions(id, w);
      w.shape?.update();
      w.pose?.update();
      w.apart?.update();
      if (w.kind !== kindOf(p)) fillSettings(id, w, p);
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
  /** What a part can be set to depends on what it holds now: a change of its content changes these rows. */
  const kindOf = (p: SettablePart) =>
    [partName(p), ...partSettings(p).map(s => s.key), ...partOperations(p).map(o => o.id)].join();
  function fillSettings(id: string, w: DesignPartWindow, p: SettablePart): void {
    w.kind = kindOf(p);
    const title = w.element.querySelector('header b'),
      parts = getParts() ?? [];
    if (title) title.textContent = partName(p) + ' · ' + (parts.findIndex(q => q.id === id) + 1);
    w.settings.replaceChildren();
    w.rows.clear();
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
      w.settings.append(label);
      w.rows.set(s.key, {input, state, value});
      input.onchange = () => {
        change(id, s.key, s.type === 'boolean' ? input.checked : Number(input.value) / s.max, w.link.checked);
        update();
      };
    }
    if (paint) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'paintPart';
      button.textContent = 'この部品を塗る';
      button.onclick = () => paint(id);
      w.settings.append(button);
    }
    w.groups = mountGroupRows(w.settings, p, (operation, group) => {
      assign(id, operation, group, w.link.checked);
      update();
    });
    if (!w.rows.size && !w.reference && !w.groups.size && !paint && !actions.length) {
      const text = document.createElement('output');
      text.textContent = '設定なし';
      w.settings.append(text);
    }
  }
  /** Its buttons say how many parts they take: with every change of the craft they say it anew. */
  function fillActions(id: string, w: DesignPartWindow): void {
    const now = actions
        .filter(({only}) => !only || only(id))
        .map(a => ({...a, text: typeof a.label === 'string' ? a.label : a.label(id)})),
      said = now.map(a => a.text).join('|');
    if (w.actions.dataset.said === said) return;
    w.actions.dataset.said = said;
    w.actions.replaceChildren(
      ...now.map(({text, title, danger, stays, run}) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.title = title;
        b.classList.toggle('danger', !!danger);
        b.onclick = () => {
          if (!w.pinned && !stays) close(id);
          run(id);
        };
        return b;
      })
    );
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
        title: partName(p) + ' · ' + (parts.indexOf(p) + 1),
        // The sliders of a shape are used while looking at the part: beside the view, not over the part.
        x: p.shape ? innerWidth - 350 : x + 12,
        y: p.shape ? 112 : y + 12,
        onClose: () => close(id)
      }),
      {
        rows: new Map<string, DesignPartWindowRow>(),
        groups: new Map<string, GroupRowControl>(),
        link: document.createElement('input'),
        twins: document.createElement('div'),
        actions: document.createElement('div'),
        settings: document.createElement('div'),
        kind: ''
      }
    );
    windows.set(id, w);
    if (actions.length) {
      w.actions.className = 'partActions';
      w.content.append(w.actions);
    }
    if (apart) {
      w.apart = apart(id, () => w.link.checked);
      w.content.append(w.apart.element);
    }
    if (spec(p).commandFrame)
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
    w.content.append(link, w.twins);
    if (shape && p.shape) {
      w.shape = shape(id, () => w.link.checked);
      w.content.append(w.shape.element);
      w.element.classList.add('shapeWindow');
    }
    // Beside the craft, not over it: the view makes room (workshop-centre.ts). A pinned one stays where it is.
    if (![...windows.values()].some(other => other.element.classList.contains('docked')))
      w.element.classList.add('docked');
    if (pose) {
      w.pose = pose(id, () => w.link.checked);
      w.content.append(w.pose.element);
    }
    w.link.onchange = update;
    w.settings.className = 'partSettings';
    w.content.append(w.settings);
    fillSettings(id, w, p);
    update();
    w.clamp();
  }
  const follow = (id: string | null) => {
    for (const [other, w] of windows) {
      if (other === id || w.pinned) continue;
      const {left, top} = w.element.getBoundingClientRect();
      close(other);
      if (id === null || windows.has(id)) continue;
      open(id, left - 12, top - 12);
      const next = windows.get(id);
      if (!next) continue;
      Object.assign(next.element.style, {left: left + 'px', top: top + 'px'});
      next.clamp();
    }
  };
  const closeLast = () => {
    const last = [...windows.keys()].at(-1);
    if (last === undefined) return false;
    close(last);
    return true;
  };
  return {open, update, clear, follow, last: () => [...windows.keys()].at(-1) ?? null, closeLast};
}
