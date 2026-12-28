// Workshop undo: every craft in the hall has a history of its own (undo-history.ts), of snapshots of the design (parts,
// name, bay, environment). Opening another craft or an empty hall lays the one before aside with its history, and
// 「前の機体に戻る」 brings both back: Ctrl+Z never leaves the craft. Each step has its name (craft-change.ts), and the list
// beside the arrows goes back several at once. Calls up into app.ts through app-hooks. No import-time side effects.
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {UndoHistory} from './undo-history.js';
import {playerName} from './player-name.js';
import {$, notify, offerInToast} from './ui-common.js';
import {metrics} from './metrics.js';
interface Former {
  raw: string;
  history: UndoHistory;
}
let history = new UndoHistory();
/** The craft that stood here before, the last first. */
let formers: Former[] = [];
const FORMERS = 8,
  LISTED = 10;
export function snapshot() {
  return snapshotAs($('#craftName', 'input').value);
}
const snapshotAs = (name: string) =>
  JSON.stringify({
    parts: state.parts,
    aside: state.aside,
    name,
    bay: state.bayMode,
    environment: $('#environment', 'select').value
  });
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
/** The slider or number that is being changed with the keyboard: its presses are one series. */
let keyed: EventTarget | null = null;
/**
 * To be called before a change: the design as it is now can be come back to. `series`: the presses of a key that go on
 * with the same thing are one step.
 */
export function checkpoint(series: unknown = null) {
  history.mark(snapshot(), performance.now(), series ?? keyed);
  metrics.edit();
  listener();
}
const inParts = (n: number) => ' · いま ' + n + '部品';
export function undo(steps = 1) {
  if (state.flight || state.atCenter) return;
  const done = history.undo(snapshot(), steps);
  if (!done) {
    notify('この機体でしたことは、もうありません');
    offerFormer();
    listener();
    return;
  }
  restoreWorkshopSnapshot(done.raw);
  notify(
    (steps > 1 ? '「' + done.text + '」の前まで戻しました' : '元に戻しました：' + done.text) +
      inParts(state.parts.length)
  );
  listener();
}
export function redo() {
  if (state.flight || state.atCenter) return;
  const done = history.redo(snapshot());
  if (!done) return;
  restoreWorkshopSnapshot(done.raw);
  notify('やり直しました：' + done.text + inParts(state.parts.length));
  listener();
}
/** To be called before another craft takes the place of this one, or the hall is emptied. */
export function layCraftAside(): void {
  if (state.parts.length || history.canUndo)
    formers = [{raw: snapshot(), history}, ...formers].slice(0, FORMERS);
  history = new UndoHistory();
  listener();
}
/** Brings back a craft that stood here before, with all that can be undone on it; the present one is laid aside for it. */
function backTo(former: Former): void {
  if (state.flight || state.atCenter) return;
  formers = formers.filter(f => f !== former);
  layCraftAside();
  ({history} = former);
  state.selected = null;
  restoreWorkshopSnapshot(former.raw);
  hooks.frame();
  notify('「' + nameOf(former) + '」に戻りました' + inParts(state.parts.length));
  offerFormer();
  listener();
}
const nameOf = ({raw}: Former): string => playerName(JSON.parse(raw).name) || '機体',
  sizeOf = ({raw}: Former): number => JSON.parse(raw).parts.length;
/** The craft of this visit that can be gone on with, history and all, the last first: for the list of saved designs. */
export const formerCraft = (): {name: string; parts: number; last: string; open: () => void}[] =>
  // (One that nothing was done to has nothing to go on with.)
  formers
    .filter(f => f.history.canUndo || f.history.canRedo)
    .map(f => ({
      name: nameOf(f),
      parts: sizeOf(f),
      last: f.history.list(f.raw, 1).at(0)?.text ?? '',
      open: () => backTo(f)
    }));
/** The way back to the craft that stood here before, or null. */
export function formerBack(): (() => void) | null {
  const [last] = formers;
  return last ? () => formers.includes(last) && backTo(last) : null;
}
/** Puts 「前の機体に戻る」 into the message that stands now, where there is such a craft. */
export function offerFormer(): void {
  const [last] = formers;
  if (last) offerInToast('前の機体に戻る', () => formers.includes(last) && backTo(last));
}
/** What can be undone, the last first, each with the number of parts it left. */
export const undoList = (): string[] =>
  history
    .list(snapshot(), LISTED)
    .map(
      ({text, before, after}) => text + ' · ' + (before === after ? after : before + ' → ' + after) + '部品'
    );
let listener: () => void = () => {};
/** A name that is typed is a step by itself: neither the change before it nor the one after takes it along. */
function wireName(): void {
  const field = $('#craftName', 'input');
  let was: string | null = null;
  field.addEventListener('focus', () => (was = field.value));
  field.addEventListener('change', () => {
    if (was === null || state.flight || state.atCenter) return;
    if (was !== field.value) {
      history.mark(snapshotAs(was), performance.now());
      listener();
    }
    was = field.value;
  });
  field.addEventListener('blur', () => (was = null));
}
/** Puts the list of what was done away; false: it was not open. */
export function closeUndoList(): boolean {
  const open = document.querySelector('#undoList.open');
  open?.classList.remove('open');
  document.getElementById('undoOpen')?.setAttribute('aria-expanded', 'false');
  return !!open;
}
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
  const row = (text: string, run: (() => void) | null) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.disabled = !run;
    b.onclick = () => {
      show(false);
      run?.();
    };
    return b;
  };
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
    const texts = undoList(),
      rows = texts.length
        ? texts.map((text, i) => row(text, () => undo(i + 1)))
        : [row('まだ何もしていません', null)];
    if (formers.length) {
      const head = document.createElement('b');
      head.textContent = '前の機体に戻る';
      list.replaceChildren(
        ...rows,
        head,
        ...formers.map(f => row(nameOf(f) + ' · ' + sizeOf(f) + '部品', () => backTo(f)))
      );
    } else list.replaceChildren(...rows);
  };
  open.onclick = () => {
    show(!list.classList.contains('open'));
    open.blur();
  };
  document.addEventListener('pointerdown', e => {
    keyed = null;
    if (e.target instanceof Node && !list.contains(e.target) && !open.contains(e.target)) show(false);
  });
  document.addEventListener(
    'keydown',
    e => {
      keyed = e.target instanceof HTMLInputElement && /^(Arrow|Page|Home|End)/.test(e.code) ? e.target : null;
    },
    true
  );
  forth.after(open);
  document.body.append(list);
  wireName();
  listener = () => {
    back.disabled = !history.canUndo;
    forth.disabled = !history.canRedo;
    show(false);
  };
  listener();
}
