// The one row of what follows an edit in the workshop (after-edit.ts): the figures, the verdicts, the lists.
import {AfterEdit} from './after-edit.js';
import {state} from './app-state.js';
export const follow = new AfterEdit({
  // Once a frame, when it has been given to the screen.
  next: then => void requestAnimationFrame(() => setTimeout(then)),
  now: () => performance.now(),
  away: () => !!state.flight
});
