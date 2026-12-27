// The number of a symmetric set, in the craft panel and in the tool bar: with a part of a set chosen the bar and the key X
// change that set, otherwise they are for the next part. And what makes the two sides alike again.
// No import-time side effects.
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';
import {SET_MODES, symmetrySet, withSetMode, type SetMode, type SymmetrySet} from './symmetry-number.js';
import {symmetryTargets} from './symmetry.js';
import {likeThis, unlikeTwins} from './symmetry-twins.js';
import type {FlightPart} from './core.js';
import type {WorkshopSymmetry} from './workshop-symmetry.js';

const NAMES: Record<(typeof SET_MODES)[number], string> = {
  1: 'なし',
  mirror: '鏡面 ×2',
  2: '軸対称 ×2',
  3: '軸対称 ×3',
  4: '軸対称 ×4',
  6: '軸対称 ×6',
  8: '軸対称 ×8'
};
/** The field for the set of a part, or null where its number cannot be changed. */
export function symmetryField(id: string): HTMLElement | null {
  const set = symmetrySet(state.parts, id, state.bayMode);
  if (!set) return null;
  const label = document.createElement('label'),
    select = document.createElement('select');
  label.className = 'field';
  select.id = 'setNumber';
  for (const mode of SET_MODES) select.add(new Option(NAMES[mode], mode, false, mode === set.mode));
  select.onchange = () => {
    const mode = SET_MODES.find(m => m === select.value);
    if (!mode) return;
    setNumber(id, mode);
  };
  label.append('対称の数', select);
  return label;
}
/** The craft with the set of a part in another number, as one step. */
function setNumber(id: string, mode: SetMode): void {
  if (state.flight || state.atCenter) return;
  try {
    const next = withSetMode(state.parts, id, mode, state.bayMode),
      before = state.parts.length;
    checkpoint();
    state.parts = next.parts;
    aimed = state.selected = next.selected;
    hooks.rebuild();
    notify('対称の数を ' + next.count + ' にしました · ' + before + ' → ' + state.parts.length + '部品');
  } catch (e) {
    notify(errorMessage(e));
  }
}
let bar: WorkshopSymmetry | null = null;
export function adoptSymmetryBar(own: WorkshopSymmetry): void {
  bar = own;
}
/**
 * The part the player has just pointed at in the hall, or put on. A part that is only still chosen, after a search or a copy
 * that was given up, is not what a press of X is about.
 */
let aimed: string | null = null;
export function aimSymmetry(id: string | null): void {
  if (aimed === id) return;
  aimed = id;
  syncSymmetryBar();
}
/**
 * What the symmetry of the tool bar acts on now: the set of the chosen part, or the next part to be put on. With a copy
 * in the hand it is lent to that (lendToCopy).
 */
export function syncSymmetryBar(): void {
  if (!bar) return;
  const id = state.selected,
    set =
      id &&
      id === aimed &&
      !state.placing &&
      !state.flight &&
      !state.atCenter &&
      state.parts.some(p => p.id === id)
        ? symmetrySet(state.parts, id, state.bayMode)
        : null;
  if (!id || !set) {
    bar.lend(null);
    return;
  }
  bar.lend({
    id,
    value: set.mode,
    axis: set.axis,
    words: '選んだ' + symmetryTargets(state.parts, set.rootId).length + '部品',
    change: value => {
      const mode = SET_MODES.find(m => m === value);
      if (mode) setNumber(id, mode);
    }
  });
}
/** A copy in the hand begins with the symmetry its original stands in; null: it stood by itself. */
export function lendToCopy(set: SymmetrySet | null): void {
  bar?.lend({value: set?.mode ?? '1', ...(set && {axis: set.axis}), words: '手の中の部品'});
}
/** X on a set that cannot go that way. */
export function sayNoNumber(reverse: boolean): void {
  notify(
    reverse
      ? 'これより減らすには、帯の数で「なし」を選ぶか、「この1つだけ削除」を使います'
      : '鏡面は左右の2つだけです。R で軸対称にすると、もっと増やせます'
  );
}
/** After the key X in the hall. */
export function sayNextNumber(): void {
  const select = $('#symmetry', 'select');
  if (select.disabled) {
    notify('動かしている間は、対称の数を変えられません。置いてから変えます');
    return;
  }
  // With a part in the hand the copies show it.
  if (state.placing) return;
  notify('次に置く部品の対称：' + (select.selectedOptions[0]?.textContent ?? ''));
}
/** Where the members of the chosen part's set have come to differ: a button that makes the others like it. */
export function twinOffer(id: string): HTMLElement | null {
  const chosen = state.parts.find(p => p.id === id),
    // A control surface goes by its wing.
    part = chosen?.shape?.kind === 'cut' ? state.parts.find(p => p.id === chosen.parent) : chosen,
    others = part ? unlikeTwins(state.parts, part.id) : [];
  if (!part || !others.length) return null;
  const box = document.createElement('div'),
    words = document.createElement('small'),
    button = document.createElement('button'),
    span = (p: FlightPart) => (p.shape?.kind === 'wing' ? p.shape.span.toFixed(2) + ' m' : ''),
    what = part.shape?.kind === 'wing' ? 'この翼' : 'この部品';
  box.className = 'twinOffer';
  words.textContent =
    '左右がそろっていません' +
    (part.shape?.kind === 'wing' ? '（こちら ' + span(part) + ' · 反対側 ' + span(others[0]) + '）' : '');
  button.type = 'button';
  button.textContent =
    others.length > 1 ? what + 'をほかの ' + others.length + ' 部品に反映' : what + 'を反対側に反映';
  button.title = '形・位置・向きを、対称の相手にも同じにします';
  button.onclick = () => {
    if (state.flight || state.atCenter) return;
    try {
      const next = likeThis(state.parts, part.id);
      checkpoint();
      state.parts = next;
      state.linkSymmetry = true;
      hooks.rebuild();
      notify('対称の相手を同じ形と位置にしました');
    } catch (e) {
      notify(errorMessage(e));
    }
  };
  box.append(words, button);
  return box;
}
