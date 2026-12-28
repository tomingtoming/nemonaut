// The four things one wants with a chosen part, in words beside it: move, turn, shape, delete. For whoever does not know the
// keys yet; it stands under the part, never on it, and is away while anything is being done. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {shapeStep} from './build-steps.js';
import {draggingCraft} from './craft-drag.js';
import {deleteLabel} from './goes-along.js';
import {deleteKey} from './hall-keys.js';
import {handleSpots} from './handle-layer.js';
import {showing} from './hall-light.js';
import {outlining} from './outline-handles.js';
import {objects, sceneCore, editorMarkers} from './scene.js';
import {editingShape} from './shape-edit.js';
import {painting} from './workshop-paint.js';
import {deleteSelected, setMode} from './workshop-select.js';
import {sliding} from './workshop-slide.js';
import {recentView} from './workshop-free-view.js';
import {setText} from './dom.js';

let row: HTMLElement | null = null,
  erase: HTMLElement | null = null,
  pressed = false,
  /** The part that was chosen by a tap, not the one that has just been put on. */
  tapped: string | null = null,
  aimed = false;
export const partRowShown = (): boolean => !!row && !row.hidden;
const modes = new Map<'translate' | 'rotate', HTMLButtonElement>();
function make(): HTMLElement {
  if (row) return row;
  const made = document.createElement('div'),
    add = (word: string, key: string, title: string, run: () => void) => {
      const b = document.createElement('button'),
        name = document.createElement('span'),
        cap = document.createElement('kbd');
      b.type = 'button';
      b.title = title;
      name.textContent = word;
      cap.textContent = key;
      b.append(name, cap);
      b.onclick = () => {
        b.blur();
        run();
      };
      made.append(b);
      return b;
    },
    mode = (to: 'translate' | 'rotate') => () => setMode(state.mode === to ? 'select' : to);
  made.id = 'partRow';
  made.setAttribute('role', 'group');
  made.setAttribute('aria-label', '選んだ部品');
  modes.set(
    'translate',
    add('動かす', '2', '矢印を引いて動かします。部品をじかにつかんでも動きます', mode('translate'))
  );
  modes.set('rotate', add('回す', '3', '輪を引いて回します', mode('rotate')));
  add('形', '4', '長さや太さを変えます', shapeStep);
  const last = add('消す', deleteKey(), '付いている部品ごと消します（Ctrl+Z で戻せます）', () =>
    deleteSelected()
  );
  last.classList.add('danger');
  erase = last.querySelector('span');
  const {viewport, canvas} = sceneCore();
  viewport.append(made);
  // While the view is turned or something is pulled it would trail behind.
  canvas.addEventListener(
    'pointerdown',
    () => {
      pressed = true;
      aimed = !state.placing;
    },
    true
  );
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(
      type,
      () => {
        if (pressed && aimed) setTimeout(() => (tapped = state.selected));
        pressed = false;
      },
      true
    );
  return (row = made);
}
const box = new T.Box3(),
  corner = new T.Vector3();
interface Extent {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
/** What a part covers of the picture (px from its corner). */
function extentOf(object: T.Object3D): Extent {
  const {camera, canvas} = sceneCore(),
    e = {left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity};
  box.setFromObject(object);
  for (let i = 0; i < 8; i++) {
    corner
      .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      .project(camera);
    const x = ((corner.x + 1) / 2) * canvas.clientWidth,
      y = ((1 - corner.y) / 2) * canvas.clientHeight;
    e.left = Math.min(e.left, x);
    e.right = Math.max(e.right, x);
    e.top = Math.min(e.top, y);
    e.bottom = Math.max(e.bottom, y);
  }
  return e;
}
/** Where the chosen part is on the screen, for a message that is not to lie on it; null while none is looked at. */
export function chosenExtent(): Extent | null {
  const object =
    state.selected === null || state.flight || state.atCenter ? null : objects.get(state.selected);
  if (!object) return null;
  const e = extentOf(object),
    r = sceneCore().canvas.getBoundingClientRect();
  return {left: e.left + r.left, right: e.right + r.left, top: e.top + r.top, bottom: e.bottom + r.top};
}
/** Every frame of the hall. */
export function updatePartRow(): void {
  const id = state.selected,
    object = id === null ? undefined : objects.get(id);
  if (!object && !row) return;
  const bar = make(),
    away =
      !object ||
      !!state.flight ||
      state.atCenter ||
      !!state.placing ||
      showing() ||
      painting() ||
      outlining() ||
      editingShape() ||
      sliding() ||
      draggingCraft() ||
      pressed ||
      editorMarkers().gizmo.dragging ||
      !!document.querySelector('#designPartWindows .floatingWindow,.stepOffer,#modal[open]') ||
      document.body.classList.contains('sheet-open') ||
      !!document.querySelector('body.touch :is(#toolbarMore.open,#appMenu:not([hidden]))') ||
      (document.body.classList.contains('touch') && id !== tapped);
  if (bar.hidden !== away) bar.hidden = away;
  if (away || !object || id === null) return;
  for (const [mode, b] of modes) {
    const on = String(state.mode === mode);
    if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
  }
  if (erase) setText(erase, deleteLabel(id).replace('削除', '消す'));
  if (document.body.classList.contains('touch')) {
    bar.style.transform = '';
    return;
  }
  const {canvas} = sceneCore(),
    {left, right, top, bottom: tools} = recentView(),
    [w, h] = [canvas.clientWidth, canvas.clientHeight],
    // (Over the four steps and the line that says what comes next, too.)
    foot = canvas.getBoundingClientRect().bottom,
    bottom = [...document.querySelectorAll('#buildSteps,#firstLine:not([hidden])')]
      .map(e => e.getBoundingClientRect())
      .reduce((most, r) => (r.height ? Math.max(most, foot - r.top) : most), tools);
  const {left: from, right: to, bottom: low} = extentOf(object);
  const wide = bar.offsetWidth,
    high = bar.offsetHeight,
    under = low + 26 + high < h - bottom - 8,
    // Under the part; where there is no room, beside it.
    // (Never on an arrow or a dot that one could pull.)
    spots = handleSpots(),
    x = under ? (from + to) / 2 - wide / 2 : to + 40 + wide < w - right ? to + 40 : from - 40 - wide,
    y = under ? low + 26 : h - bottom - high - 8;
  const fromLeft = T.MathUtils.clamp(x, left + 8, Math.max(left + 8, w - right - wide - 8)),
    on = (at: number) =>
      spots.filter(
        p => p.x > fromLeft - 16 && p.x < fromLeft + wide + 16 && p.y > at - 16 && p.y < at + high + 16
      );
  let level = Math.max(top, y);
  for (let i = 0; i < 4 && on(level).length; i++) {
    const lower = Math.max(...on(level).map(p => p.y)) + 24;
    if (lower + high > h - bottom - 8) {
      level = Math.max(top, Math.min(...on(level).map(p => p.y)) - 24 - high);
      break;
    }
    level = lower;
  }
  bar.style.transform = `translate(${Math.round(fromLeft)}px,${Math.round(level)}px)`;
}
