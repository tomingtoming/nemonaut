// Which keys are the hall's while something on the page has the focus: what one types into keeps them, a slider or a tick that
// was only touched gives back all but those it moves with. Pure but for the element it is asked about.
type Field = {tagName?: string; type?: string; readOnly?: boolean};
type Key = {code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean};
const TICKS = ['checkbox', 'radio', 'color', 'button', 'file'],
  MOVES = /^(Arrow|Page|Home|End)/;
/** `typing`: something is typed there that has not been taken yet. */
export function keyIsFree(field: Field | null, key: Key, typing: boolean): boolean {
  const tag = field?.tagName;
  if (!tag || !['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return true;
  const command = key.ctrlKey || key.metaKey;
  // Saving, opening and the way back are the craft's from anywhere, as long as no word is half typed.
  if (command && ['KeyS', 'KeyO'].includes(key.code)) return true;
  if (tag === 'TEXTAREA') return false;
  if (command && ['KeyZ', 'KeyY'].includes(key.code)) return !typing;
  if (tag === 'SELECT' || command) return false;
  if (field?.type === 'range') return !MOVES.test(key.code);
  return TICKS.includes(field?.type ?? '') && !['Space', 'Enter'].includes(key.code) && !MOVES.test(key.code);
}
export function freeForHall(e: KeyboardEvent, unfinished: EventTarget | null): boolean {
  const {target} = e,
    field =
      target instanceof HTMLInputElement
        ? {tagName: 'INPUT', type: target.type}
        : target instanceof Element
          ? {tagName: target.tagName}
          : null;
  return keyIsFree(field, e, unfinished === target);
}
/** The key that deletes, by the word on it: on a Mac it is the one that erases backwards. */
export const deleteKey = (platform = globalThis.navigator?.platform ?? ''): string =>
  /Mac|iPhone|iPad/.test(platform) ? '⌫' : 'Delete';
/** Whether a key deletes a part: a Mac's keyboard has only the one that a PC erases text with. */
export const erases = (code: string): boolean => code === 'Delete' || code === 'Backspace';
/**
 * What such a key takes: a section of a body only while its outline is drawn and the pointer is on it, else the part that is
 * chosen, whatever mark the pointer happens to stand on. 'ask': nothing is chosen.
 */
export const eraseWhat = (now: {
  outline: boolean;
  onSection: boolean;
  chosen: boolean;
}): 'section' | 'part' | 'ask' => (now.outline && now.onSection ? 'section' : now.chosen ? 'part' : 'ask');
