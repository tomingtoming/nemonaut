// Workshop undo: snapshots of the design (parts, name, bay, environment) with an undo and a redo stack of 60 steps. A
// step is an idea, not a key press: going on with the same thing on the same part within a while is one step. Each has
// its name (craft-change.ts), and the list beside the arrows goes back several at once. Calls up into app.ts through
// app-hooks. No import-time side effects.
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {craftChange, oneIdea, type CraftChange} from './craft-change.js';
import {$, notify} from './ui-common.js';
import {metrics} from './metrics.js';
interface Step {
  raw: string;
  /** When the change that follows this state was made. */
  at: number;
}
const history: Step[] = [],
  future: Step[] = [],
  MOST = 60,
  /** Pause (ms) after which the same thing on the same part is a new idea. */
  PAUSE = 12000,
  LISTED = 10;
export function snapshot() {
  return JSON.stringify({
    parts: state.parts,
    aside: state.aside,
    name: $('#craftName', 'input').value,
    bay: state.bayMode,
    environment: $('#environment', 'select').value
  });
}
function restoreWorkshopSnapshot(raw: string) {
  const draft = JSON.parse(raw);
  hooks.cancelPlacement();
  state.parts = draft.parts;
  state.aside = draft.aside;
  $('#craftName', 'input').value = draft.name;
  hooks.setBay(draft.bay);
  $('#environment', 'select').value = draft.environment;
  hooks.rebuild();
}
const changes = new WeakMap<Step, {to: string; change: CraftChange}>();
/** What was done from a step to the state after it. */
function changeOf(step: Step, to: string): CraftChange {
  const known = changes.get(step);
  if (known?.to === to) return known.change;
  const change = craftChange(JSON.parse(step.raw), JSON.parse(to));
  changes.set(step, {to, change});
  return change;
}
/** Makes one step of the last two where they are one idea. `now`: the state after them. */
function join(now: string) {
  const [first, second] = history.slice(-2);
  if (!first || !second || second.at - first.at > PAUSE) return;
  if (!oneIdea(changeOf(first, second.raw), changeOf(second, now))) return;
  history.pop();
  first.at = second.at;
  // Tried and taken back: nothing is left of the idea.
  if (changeOf(first, now).kind === 'none') history.pop();
}
/** To be called before a change: the design as it is now can be come back to. */
export function checkpoint() {
  const raw = snapshot();
  join(raw);
  if (history.at(-1)?.raw === raw) history.pop();
  history.push({raw, at: performance.now()});
  if (history.length > MOST) history.shift();
  future.length = 0;
  metrics.edit();
  listener();
}
export function undo(steps = 1) {
  if (state.flight) return;
  let now = snapshot(),
    said = '';
  join(now);
  for (let i = 0; i < steps; i++) {
    const last = history.pop();
    if (!last) break;
    said = changeOf(last, now).text;
    future.push({raw: now, at: last.at});
    now = last.raw;
  }
  if (!said) return;
  restoreWorkshopSnapshot(now);
  notify(steps > 1 ? '「' + said + '」の前まで戻しました' : '元に戻しました：' + said);
  listener();
}
export function redo() {
  const next = future.pop();
  if (next === undefined || state.flight) return;
  const now = snapshot();
  history.push({raw: now, at: next.at});
  restoreWorkshopSnapshot(next.raw);
  notify('やり直しました：' + craftChange(JSON.parse(now), JSON.parse(next.raw)).text);
  listener();
}
/** What can be undone, the last first. */
export function undoList(): string[] {
  let now = snapshot();
  join(now);
  const found: string[] = [];
  for (const step of [...history].reverse().slice(0, LISTED)) {
    found.push(changeOf(step, now).text);
    now = step.raw;
  }
  return found;
}
let listener: () => void = () => {};
/** The arrows of the hall and the list beside them. */
export function mountUndoList(): void {
  const back = $('#undo', 'button'),
    forth = $('#redo', 'button'),
    open = document.createElement('button'),
    list = document.createElement('div');
  open.type = 'button';
  open.id = 'undoOpen';
  // (The words show in the menu of a phone, where the arrow alone would say nothing.)
  open.innerHTML = '<i>▾</i><span>したことの一覧</span>';
  open.title = 'したことの一覧：押したところの前まで、まとめて戻します';
  open.setAttribute('aria-label', 'したことの一覧');
  open.setAttribute('aria-expanded', 'false');
  list.id = 'undoList';
  const show = (on: boolean) => {
    list.classList.toggle('open', on);
    open.setAttribute('aria-expanded', String(on));
    if (!on) return;
    // Under the arrows; on a phone, whose menu it was opened from, across the screen.
    const at = back.getBoundingClientRect();
    Object.assign(list.style, {
      left: Math.max(8, Math.min(at.left, innerWidth - 268)) + 'px',
      top: at.bottom + 8 + 'px'
    });
    const texts = undoList();
    list.replaceChildren(
      ...(texts.length ? texts : ['まだ何もしていません']).map((text, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.disabled = !texts.length;
        b.onclick = () => {
          show(false);
          undo(i + 1);
        };
        return b;
      })
    );
  };
  open.onclick = () => {
    show(!list.classList.contains('open'));
    open.blur();
  };
  document.addEventListener('pointerdown', e => {
    if (e.target instanceof Node && !list.contains(e.target) && !open.contains(e.target)) show(false);
  });
  forth.after(open);
  document.body.append(list);
  listener = () => {
    back.disabled = !history.length;
    forth.disabled = !future.length;
    show(false);
  };
  listener();
}
