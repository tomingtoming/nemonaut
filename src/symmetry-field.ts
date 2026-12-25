// The number of a symmetric set in the craft panel, and what the key X says: it sets the number for the next part only.
// No import-time side effects.
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, errorMessage, notify} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';
import {SET_MODES, symmetrySet, withSetMode} from './symmetry-number.js';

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
    if (!mode || state.flight || state.atCenter) return;
    try {
      const next = withSetMode(state.parts, id, mode, state.bayMode);
      checkpoint();
      state.parts = next.parts;
      state.selected = next.selected;
      hooks.rebuild();
      notify('対称の数を ' + next.count + ' にしました');
    } catch (e) {
      select.value = set.mode;
      notify(errorMessage(e));
    }
  };
  label.append('対称の数', select);
  return label;
}
/** After the key X in the hall. */
export function sayNextNumber(): void {
  const select = $('#symmetry', 'select');
  if (select.disabled) {
    notify('動かしている間は、対称の数を変えられません。置いてから「機体」の「対称の数」で変えます');
    return;
  }
  // With a part in the hand the copies show it.
  if (state.placing) return;
  const {selected} = state,
    placed = selected && state.parts.some(p => p.id === selected);
  notify(
    'つぎに置く部品の対称：' +
      (select.selectedOptions[0]?.textContent ?? '') +
      (placed && symmetrySet(state.parts, selected, state.bayMode)
        ? '。いま選んでいる部品の数は「機体」の「対称の数」で変えます'
        : '')
  );
}
