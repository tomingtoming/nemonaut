// Workshop painting: the palette of fixed schemes (a swatch grid, used by the toolbar's paint tool and by
// the design part window), applying a scheme to a part, its symmetry group, its branch or the whole craft
// as one undoable edit, and the paint tool that paints the parts clicked while its panel is open.
// No import-time side effects: workshop-select.ts calls wirePaint().
import {descendants} from './core.js';
import {DEFAULT_PAINT, PAINT_SCHEMES, paintParts, paintScheme} from './paint.js';
import {symmetryTargets} from './symmetry.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, notify, errorMessage} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';
export type PaintScope = 'part' | 'symmetry' | 'branch' | 'craft';
const SCOPES: [PaintScope, string][] = [
  ['part', '部品'],
  ['symmetry', '対称配置'],
  ['branch', '付いている部品も'],
  ['craft', '機体全体']
];
const tool: {scheme: string; scope: PaintScope; panel: HTMLElement | null} = {
  scheme: DEFAULT_PAINT,
  scope: 'symmetry',
  panel: null
};
/** Paints the part `id` and what `scope` adds to it in a scheme; one undo step. */
export function applyPaint(id: string | null, scheme: string, scope: PaintScope) {
  if (state.flight || state.atCenter) return;
  try {
    const part = state.parts.find(p => p.id === id);
    if (scope !== 'craft' && (id === null || !part)) throw Error('部品が選択されていません');
    const ids =
      scope === 'craft' || id === null
        ? new Set(state.parts.map(p => p.id))
        : scope === 'branch'
          ? descendants(state.parts, id)
          : new Set(symmetryTargets(state.parts, id, scope === 'symmetry').map(p => p.id));
    const wanted = paintScheme(scheme).id;
    // Nothing to do: do not spend an undo step on it.
    if (state.parts.every(p => !ids.has(p.id) || paintScheme(p.paint).id === wanted)) return;
    const next = paintParts(state.parts, ids, scheme);
    checkpoint();
    state.parts = next;
    hooks.rebuild();
  } catch (e) {
    notify(errorMessage(e));
  }
}
/**
 * A swatch grid of every scheme. `pick` is called with the chosen scheme; setCurrent marks the scheme in
 * effect (null: mixed). Each swatch is a button, so the grid works from the keyboard and by touch.
 */
export function paintPalette(pick: (scheme: string) => void): {
  element: HTMLElement;
  setCurrent(scheme: string | null): void;
} {
  const element = document.createElement('div'),
    buttons = new Map<string, HTMLButtonElement>();
  element.className = 'paintPalette';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', '塗装');
  for (const scheme of PAINT_SCHEMES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = scheme.name;
    button.setAttribute('aria-label', scheme.name);
    button.setAttribute('aria-pressed', 'false');
    button.style.setProperty('--body', scheme.swatch[0]);
    button.style.setProperty('--accent', scheme.swatch[1]);
    button.onclick = () => pick(scheme.id);
    buttons.set(scheme.id, button);
    element.append(button);
  }
  return {
    element,
    setCurrent(scheme) {
      const current = scheme === null ? null : paintScheme(scheme).id;
      for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === current));
    }
  };
}
/** Whether the paint tool is open. */
export const painting = (): boolean => !!tool.panel && !tool.panel.hidden && !state.flight;
/** The paint tool is open: a click on a part paints it. Returns whether the click was taken. */
export function paintClick(id: string | null): boolean {
  if (!painting()) return false;
  if (id !== null) applyPaint(id, tool.scheme, tool.scope);
  return true;
}
/**
 * The scheme a part placed now starts in: while the paint panel is open, the scheme chosen in it (the
 * player is visibly painting); otherwise none, the default.
 */
export function newPartPaint(): string | undefined {
  if (!tool.panel || tool.panel.hidden) return undefined;
  const id = paintScheme(tool.scheme).id;
  return id === DEFAULT_PAINT ? undefined : id;
}
/** Adds the paint tool to the workshop toolbar: a button that opens the palette panel above it. */
export function wirePaint() {
  const toolbar = $('#toolbar', 'div'),
    open = document.createElement('button'),
    panel = document.createElement('div'),
    name = document.createElement('strong'),
    scope = document.createElement('select'),
    scopeLabel = document.createElement('label'),
    whole = document.createElement('button'),
    hint = document.createElement('small');
  open.type = 'button';
  open.id = 'paintTool';
  open.textContent = '塗装';
  open.setAttribute('aria-expanded', 'false');
  panel.id = 'paintPanel';
  panel.hidden = true;
  const palette = paintPalette(scheme => {
    tool.scheme = scheme;
    show();
  });
  for (const [value, label] of SCOPES.slice(0, 3)) scope.add(new Option(label, value));
  scope.value = tool.scope;
  scope.onchange = () => {
    const chosen = SCOPES.find(([value]) => value === scope.value);
    if (chosen) tool.scope = chosen[0];
  };
  scopeLabel.append('塗る範囲', scope);
  whole.type = 'button';
  whole.textContent = '機体全体に塗る';
  whole.onclick = () => applyPaint(null, tool.scheme, 'craft');
  hint.textContent = document.body.classList.contains('touch')
    ? '配色を選び、機体の部品をタップして塗ります'
    : '配色を選び、機体の部品をクリックして塗ります';
  panel.append(name, palette.element, scopeLabel, whole, hint);
  function show() {
    name.textContent = paintScheme(tool.scheme).name;
    palette.setCurrent(tool.scheme);
  }
  open.onclick = () => {
    if (state.flight) return;
    panel.hidden = !panel.hidden;
    open.classList.toggle('active', !panel.hidden);
    open.setAttribute('aria-expanded', String(!panel.hidden));
    show();
  };
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) open.click();
  });
  toolbar.append(open);
  toolbar.after(panel);
  tool.panel = panel;
}
