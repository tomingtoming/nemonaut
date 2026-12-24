// Gives the keyboard back to the flight: a list, checkbox or number field in the flight view, the map or
// a window over them keeps the focus after the player is done with it, and with it every key. One rule for
// every such control: a list is finished when its popup closes (a choice, Escape, a click elsewhere), a
// checkbox when it changes, a field one types in at Enter or Escape. No import-time side effects.
import {isPopupOpen} from './flight-keyboard.js';

const TOGGLES = ['checkbox', 'radio'];
type Field = HTMLInputElement | HTMLTextAreaElement;
const typedInto = (target: EventTarget | null): target is Field =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && ![...TOGGLES, 'range', 'button'].includes(target.type));

/** `active`: a flight or its map is on screen and no dialog over it. */
export function wireKeyboardReturn(active: () => boolean): void {
  // A popup that closes without a choice reports nothing: the focused list is watched while it has the focus.
  let watched: HTMLSelectElement | null = null;
  const watch = (list: HTMLSelectElement) => {
    if (watched === list) return;
    watched = list;
    let opened = false;
    const look = () => {
      if (document.activeElement !== list) {
        if (watched === list) watched = null;
        return;
      }
      const open = isPopupOpen(list);
      if (opened && !open && active()) list.blur();
      opened = open;
      requestAnimationFrame(look);
    };
    look();
  };
  document.addEventListener('focusin', e => {
    if (e.target instanceof HTMLSelectElement && active()) watch(e.target);
  });
  document.addEventListener('change', e => {
    const control = e.target;
    if (!active()) return;
    if (
      (control instanceof HTMLSelectElement && !isPopupOpen(control)) ||
      (control instanceof HTMLInputElement && TOGGLES.includes(control.type))
    )
      control.blur();
  });
  window.addEventListener(
    'keydown',
    e => {
      const control = e.target;
      if (!active() || e.isComposing || !typedInto(control)) return;
      // Leaving the field commits it, as a click elsewhere does. Escape then goes no further: it leaves the
      // field, and only the next one closes the window or the map.
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        // A name being typed (name-field.ts) is left as it was.
        if (control.dataset.revert !== undefined) control.value = control.defaultValue;
        control.blur();
      } else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && control instanceof HTMLInputElement)
        setTimeout(() => control.blur());
    },
    true
  );
}
