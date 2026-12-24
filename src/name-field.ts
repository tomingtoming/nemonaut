// The name of a craft, changed where it stands: a press on it (or its pencil) puts a text field in its
// place. Enter, or a press anywhere else, takes the new name, Escape leaves the old one. The game runs on
// meanwhile: the field keeps its keys (flight-keyboard.ts acceptsFlightKey) and gives the keyboard back
// when it is done. Text only ever goes in as text, never as markup.
import {setText} from './dom.js';
import {cleanName, NAME_LIMIT} from './craft-name.js';
import {plainName} from './player-name.js';

export interface NameField {
  readonly element: HTMLElement;
  /** What it shows, as often as wanted: the vessel's id and name, and what stands around the name. */
  show(id: string, name: string, before?: string, after?: string): void;
  /** Its place goes away: what was typed so far counts. */
  leave(): void;
}
/** `keepFocus`: in a dialog the focus stays on the name; in flight the keyboard goes back to the craft. */
export function nameField(
  rename: (id: string, name: string) => void,
  {keepFocus = false}: {keepFocus?: boolean} = {}
): NameField {
  const element = document.createElement('span'),
    button = document.createElement('button'),
    lead = document.createElement('span'),
    text = document.createElement('span'),
    tail = document.createElement('span'),
    pencil = document.createElement('i'),
    input = document.createElement('input');
  element.className = 'nameField';
  // It lies in menus that close at a choice: this is none.
  element.dataset.stay = '';
  button.type = 'button';
  button.className = 'nameShown';
  text.className = 'nameText';
  pencil.className = 'pencil';
  button.append(lead, text, tail, pencil);
  input.type = 'text';
  input.maxLength = NAME_LIMIT;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.enterKeyHint = 'done';
  input.hidden = true;
  input.setAttribute('aria-label', '機体の名前');
  input.title = 'Enterで決定 · Escで取り消し';
  // Escape in flight is answered before it gets here: the field then goes back to defaultValue (keyboard-return.ts).
  input.dataset.revert = '';
  element.append(button, input);
  let shown = {id: '', name: ''},
    /** The craft whose name is being typed. */
    editing: string | null = null;
  const label = (name: string) => {
    const words = name + ' · 名前を変える';
    if (button.dataset.name === name) return;
    button.dataset.name = name;
    button.title = words;
    button.setAttribute('aria-label', words);
  };
  const outside = (e: PointerEvent) => {
    if (e.target !== input) finish(true);
  };
  /** In a list that scrolls the on-screen keyboard may come up over the field. */
  const uncover = () => {
    const view = window.visualViewport;
    if (view && input.getBoundingClientRect().bottom > view.offsetTop + view.height)
      input.scrollIntoView({block: 'center'});
  };
  const finish = (take: boolean) => {
    const id = editing;
    if (id === null) return;
    editing = null;
    document.removeEventListener('pointerdown', outside, true);
    window.visualViewport?.removeEventListener('resize', uncover);
    const before = input.defaultValue,
      name = take ? cleanName(input.value, before) : before,
      focused = document.activeElement === input;
    input.hidden = true;
    button.hidden = false;
    if (keepFocus && focused) button.focus();
    // Compared with what stood in the field: in English that is the name as it is shown.
    if (name !== before) rename(id, name);
  };
  button.onclick = () => {
    editing = shown.id;
    input.value = input.defaultValue = plainName(text.textContent);
    button.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
    document.addEventListener('pointerdown', outside, true);
    window.visualViewport?.addEventListener('resize', uncover);
  };
  // Another window or tab takes the focus only for a while: the field then stays the active element.
  input.addEventListener('blur', () => document.activeElement !== input && finish(true));
  input.addEventListener('keydown', e => {
    // The Enter and Escape of a Japanese input method belong to it.
    if (e.isComposing) return;
    const take = e.code === 'Enter' || e.code === 'NumpadEnter' || e.key === 'Enter';
    if (!take && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    finish(take);
    if (!keepFocus) input.blur();
  });
  return {
    element,
    show(id, name, before = '', after = '') {
      if (editing !== null && editing !== id) finish(true);
      shown = {id, name};
      setText(lead, before);
      setText(text, name);
      setText(tail, after);
      label(name);
    },
    leave: () => finish(true)
  };
}
