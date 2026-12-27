// Taking a craft apart in the hall and putting it together again: a half laid aside from any part on, either way, and put
// back with one press; a part exchanged for another of its kind. The functions here are what the menus and the keys call; the
// drags are in workshop-place.ts, the rules in craft-apart.ts and craft-exchange.ts. No import-time side effects.
import * as T from 'three';
import type {FlightPart} from './core.js';
import {descendants} from './core.js';
import {
  halfFrom,
  putBack,
  stackNeighbours,
  takeOff,
  takeOffSet,
  type AsidePiece,
  type Half
} from './craft-apart.js';
import {choicesFor, exchange, exchangeWords, type Choice} from './craft-exchange.js';
import {restage, restageWords} from './craft-restage.js';
import {partPicture, shapePicture} from './card-pictures.js';
import {spec} from './catalog.js';
import {SHAPE_CARDS} from './shape-cards.js';
import {partName} from './shape-names.js';
import type {PlacedPart} from './symmetry-placement.js';
import {symmetryTargets, transformSymmetryFrames} from './symmetry.js';
import {symmetrySet, withSetMode} from './symmetry-number.js';
import {objects, sceneCore} from './scene.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';
import {cutCount} from './goes-along.js';
import {aimSymmetry} from './symmetry-field.js';
import {carryBranch} from './workshop-place.js';
import {keepInView} from './workshop-view.js';

const idle = (): boolean => !state.flight && !state.atCenter;
/** 「中型タンク」, 「中型タンク ほか3」: a piece by its cabin, or by the part it hangs from. */
export function pieceName({rootId, parts}: AsidePiece): string {
  const root = parts.find(p => spec(p).control) ?? parts.find(p => p.id === rootId) ?? parts[0];
  return partName(root) + (parts.length > 1 ? ' ほか' + (parts.length - 1) : '');
}
/** Which of a set Ctrl+C and Ctrl+X have taken, both the same: 「 · 対称の組ごと（4組で8部品）」. */
function setWords(id: string, count: number): string {
  if (count > 1)
    return ' · 対称の組ごと（' + count + '組で' + count * descendants(state.parts, id).size + '部品）';
  return symmetryTargets(state.parts, id).length > 1 ? ' · 対称のうち、この1つだけ' : '';
}
/** What Ctrl+C says. */
export const copyWords = (id: string): string =>
  '写しを取りました' + setWords(id, cutCount(id)) + ' · Ctrl+V で手に取ります';
/** Free floor (m) between the craft and what is laid beside it. */
const GAP = 0.7;
/** Moves a piece clear of the craft and of what lies there, to the right as one looks. */
function beside(piece: AsidePiece, stays: readonly FlightPart[]): void {
  const {camera} = sceneCore(),
    right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).setY(0),
    boxOf = (parts: readonly FlightPart[]) => {
      const box = new T.Box3();
      for (const p of parts) {
        const half = new T.Vector3(...spec(p).size).multiplyScalar(0.5),
          turn = new T.Matrix4().makeRotationFromEuler(new T.Euler(...p.r)),
          at = new T.Vector3(...p.p),
          own = new T.Box3(half.clone().negate(), half).applyMatrix4(turn).translate(at);
        box.union(own);
      }
      return box;
    };
  // Along the hall's own axes: beside a craft that lies, not in front of its nose.
  right.set(Math.abs(right.x) >= Math.abs(right.z) ? Math.sign(right.x) || 1 : 0, 0, 0);
  if (!right.x) right.set(1, 0, 0);
  const own = boxOf(piece.parts),
    others = [stays, ...state.aside.map(b => b.parts)].map(boxOf),
    side = Math.sign(right.x);
  let by = 0;
  // Past everything that stands in the way there, one after another.
  for (const other of others
    .filter(o => !o.isEmpty() && o.max.z > own.min.z - GAP && o.min.z < own.max.z + GAP)
    .sort((a, b) => side * (a.min.x - b.min.x))) {
    const need = side > 0 ? other.max.x + GAP - own.min.x : own.max.x - (other.min.x - GAP);
    by = Math.max(by, need);
  }
  const motion = new T.Matrix4().makeTranslation(side * by, 0, 0);
  for (const p of piece.parts) p.p = [p.p[0] + side * by, p.p[1], p.p[2]];
  transformSymmetryFrames(piece.parts, motion);
}
/** The two ways a craft can be opened at a part, as far as there are: for a menu. */
export interface Opening {
  to: 1 | -1;
  half: Half;
  label: string;
  title: string;
}
const WAYS = {
  above: ['ここから上を脇へ', 'ここで外して、上の側をわきに置く'],
  below: ['ここから下を脇へ', 'ここで外して、下の側をわきに置く'],
  ahead: ['ここから前を脇へ', 'ここで外して、前の側をわきに置く'],
  behind: ['ここからうしろを脇へ', 'ここで外して、うしろの側をわきに置く']
} as const;
export function openingsAt(id: string): Opening[] {
  if (!idle()) return [];
  return ([1, -1] as const).flatMap((to): Opening[] => {
    const half = halfFrom(state.parts, id, to);
    if (!half) return [];
    const [label, title] = WAYS[half.upright ? (to > 0 ? 'above' : 'below') : to > 0 ? 'ahead' : 'behind'];
    return [
      {
        to,
        half,
        label: `${label} · ${half.ids.size}`,
        title: `${title}（${half.ids.size} 部品 · 「もどす」で同じ所へ）`
      }
    ];
  });
}
/** Lays parts aside that hold together; `joint` null: a part of the skin with all that is on it. */
function lay(ids: ReadonlySet<string>, id: string, joint: Half['joint'] | null, whole = false): boolean {
  try {
    const count = whole ? cutCount(id) : 1,
      words = whole ? setWords(id, count) : '',
      {stays, piece} =
        count > 1
          ? takeOffSet(state.parts, id, joint, symmetrySet(state.parts, id, state.bayMode))
          : takeOff(state.parts, ids, joint, id);
    beside(piece, stays);
    hooks.cancelPlacement();
    checkpoint();
    state.parts = stays;
    state.aside = [...state.aside, piece];
    state.selected = null;
    hooks.rebuild();
    notify(
      `「${pieceName(piece)}」をわきに置きました（重さ・出発・保存には入りません）` +
        words +
        (piece.home ? ' · 「もどす」で同じ所へ' : '')
    );
    return true;
  } catch (e) {
    notify(errorMessage(e));
    return false;
  }
}
/** 「ここから上（下）を脇へ」: the half from a part on, whichever side the first part of the craft is on. */
export function putAside(id: string, to: 1 | -1): boolean {
  const half = idle() ? halfFrom(state.parts, id, to) : null;
  if (!half) {
    if (idle()) notify('ここには、分けられるつなぎ目がありません');
    return false;
  }
  return lay(half.ids, id, half.joint);
}
/** A part with everything that hangs on it, as Ctrl+X takes it; of the first part, what is on its far side stays. */
export function setAside(id: string): boolean {
  if (!idle()) return false;
  const p = state.parts.find(q => q.id === id);
  if (!p) return false;
  if (p.parent) {
    const ids = descendants(state.parts, id),
      joint = stackNeighbours(state.parts, id).find(n => n.joint.child === id)?.joint ?? null;
    return lay(ids, id, joint, true);
  }
  const [half] = openingsAt(id).sort((a, b) => a.half.ids.size - b.half.ids.size);
  if (half) return lay(half.half.ids, id, half.half.joint);
  notify('ほかの部品が付いていないので、外すものがありません');
  return false;
}
/** One of a set that is back where the others could not stand any more: they are made anew beside it. */
function inNumber(joined: ReturnType<typeof putBack>, {set, home, others}: AsidePiece) {
  if (!joined || !set || !home || others?.parts.every(o => joined.parts.some(p => p.id === o.id)))
    return joined;
  try {
    return {...joined, parts: withSetMode(joined.parts, home.own, set.mode, state.bayMode).parts};
  } catch {
    return joined;
  }
}
/** Puts a piece back where it came from; where that is gone, it is taken into the hand. */
export function bringBack(index = state.aside.length - 1): boolean {
  const piece = state.aside[index];
  if (!idle() || !piece) return false;
  try {
    const joined = inNumber(putBack(state.parts, piece), piece);
    if (!joined) {
      carryBranch(piece, index);
      notify('もとの所が見つからないので、手に取りました。付けたい端に近づけてください');
      return false;
    }
    // (The craft that it was, part for part, has the order of stages that it had.)
    const whole = joined.parts.map(p => p.id).join() === piece.home?.order.join(),
      {parts, moved} = whole
        ? {parts: joined.parts, moved: []}
        : restage(joined.parts, [state.parts, piece.parts]);
    hooks.cancelPlacement();
    checkpoint();
    state.parts = parts;
    state.aside = state.aside.filter((_, i) => i !== index);
    state.selected = piece.home?.own ?? piece.rootId;
    aimSymmetry(state.selected);
    hooks.rebuild();
    keepInView(parts.map(p => p.id));
    notify(`「${pieceName(piece)}」をもどしました` + restageWords(moved));
    return true;
  } catch (e) {
    notify(errorMessage(e));
    return false;
  }
}
/** What could take the place of a part. */
export const exchangesFor = (id: string): Choice[] => (idle() ? choicesFor(state.parts, id) : []);
/** Exchanges a part (and its counterparts) where it stands. */
export function exchangeFor(id: string, held: PlacedPart, linked = state.linkSymmetry): boolean {
  if (!idle()) return false;
  const old = state.parts.find(p => p.id === id);
  if (!old) return false;
  try {
    const made = exchange(state.parts, id, held, {linked});
    hooks.cancelPlacement();
    checkpoint();
    state.parts = made.parts;
    state.selected = id;
    hooks.rebuild();
    notify(exchangeWords(old, held, made.ids.length, made.size));
    return true;
  } catch (e) {
    notify(errorMessage(e));
    return false;
  }
}

export interface ApartPanel {
  element: HTMLElement;
  update(): void;
}
/** The rows of a part's window that take the craft apart there, and the list of what could stand in its place. */
export function mountApart(id: string, linked: () => boolean): ApartPanel {
  const element = document.createElement('section'),
    row = document.createElement('div'),
    list = document.createElement('div');
  element.className = 'partApart';
  row.className = 'partActions';
  list.className = 'partChoices';
  list.hidden = true;
  element.append(row, list);
  let shown: readonly FlightPart[] | null = null;
  const fill = () => {
      list.replaceChildren(
        ...exchangesFor(id).map(choice => {
          const b = document.createElement('button'),
            image = document.createElement('img'),
            name = document.createElement('b'),
            note = document.createElement('small'),
            d = spec(choice);
          b.type = 'button';
          image.src = choice.card ? shapePicture(choice.card) : partPicture(choice.type);
          image.alt = '';
          name.textContent = SHAPE_CARDS.find(c => c.id === choice.card)?.name ?? partName(choice);
          note.textContent =
            (d.thrust ? Math.round(d.thrust / 1000) + ' kN' : choice.card ? '同じ形で' : d.mass + ' kg') +
            (choice.fits ? '' : ' · ⚠ 太さが違う');
          b.title = d.desc;
          b.append(image, name, note);
          b.onclick = () => {
            exchangeFor(id, choice, linked());
          };
          return b;
        })
      );
    },
    button = (label: string, title: string, run: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.onclick = run;
      row.append(b);
      return b;
    },
    update = () => {
      if (shown === state.parts) return;
      shown = state.parts;
      row.replaceChildren();
      const choices = exchangesFor(id);
      for (const {to, label, title} of openingsAt(id)) button(label, title, () => putAside(id, to));
      if (choices.length)
        button('入れ替え…', 'つないだまま、同じ種類のほかの部品に替える', () => {
          list.hidden = !list.hidden;
          if (!list.hidden) fill();
        });
      if (!choices.length) list.hidden = true;
      else if (!list.hidden) fill();
      element.hidden = !row.childElementCount;
    };
  update();
  return {element, update};
}
/** The pieces that lie aside, each with the button that puts it back. */
export function renderAsideBar(): void {
  let bar = document.getElementById('asideBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'asideBar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'わきに置いた部品');
    $('#viewport', 'section').append(bar);
  }
  bar.hidden = !state.aside.length || !idle();
  if (bar.hidden) {
    bar.replaceChildren();
    return;
  }
  const head = document.createElement('b');
  head.textContent = 'わき';
  bar.replaceChildren(
    head,
    ...state.aside.map((piece, index) => {
      const b = document.createElement('button'),
        name = document.createElement('span'),
        word = document.createElement('b'),
        {home, others, parts} = piece;
      b.type = 'button';
      name.textContent = pieceName(piece) + (others ? ' ×' + (1 + others.parts.length / parts.length) : '');
      word.textContent = home ? 'もどす' : '手に取る';
      b.append(...(home ? ['↩ '] : []), word, ' ', name);
      b.title = home ? 'もとの所へ付けなおす' : '手に取って、付けたい所へ';
      b.onclick = () => {
        b.blur();
        if (home) bringBack(index);
        else carryBranch(piece, index);
      };
      return b;
    })
  );
}
