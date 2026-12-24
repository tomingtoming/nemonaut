// Workshop painting: a panel with the pictures of the designed liveries, three colours, the finish, the places of
// the design's lines and the lettering. Everything shows on the craft while a slider or a colour is on the move;
// letting go makes one undoable edit. The livery belongs to the whole craft; a single part (with its symmetry
// group) can be given one of its own. No import-time side effects: workshop-select.ts calls wirePaint().
import {paintCraft, paintParts} from './paint.js';
import {craftLivery, craftKind, measureFrame, unpainted} from './livery-frame.js';
import {
  cleanLettering,
  lettersOf,
  readLivery,
  liveryCode,
  LIVERY_FINISHES,
  NAME_LENGTH,
  NUMBER_LENGTH,
  type Livery,
  type LiveryFinish
} from './livery-plan.js';
import {LIVERY_SCHEMES, lettered, liveryScheme, schemeLivery} from './livery-schemes.js';
import {drawLiveryPicture} from './livery-picture.js';
import {previewLivery} from './workshop-livery.js';
import {symmetryTargets} from './symmetry.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {$, notify, errorMessage} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';
import {playerName} from './player-name.js';

const FINISH_NAMES: Record<LiveryFinish, string> = {
    gloss: '艶あり',
    satin: '半艶',
    matt: '艶消し',
    metal: '金属地'
  },
  COLOR_NAMES = {base: '主色', second: '第二色', accent: '差し色'} as const,
  COLORS = ['base', 'second', 'accent'] as const;
interface PaintTool {
  panel: HTMLElement;
  open: HTMLButtonElement;
  /** The part whose own paint is edited; null: the craft's. */
  part: string | null;
  update(): void;
}
let tool: PaintTool | null = null;

const showing = () => !!tool && !tool.panel.hidden && !state.flight && !state.atCenter;
const partOf = (id: string | null) => state.parts.find(p => p.id === id) ?? null;
/** The livery the panel stands for: the chosen part's, or the craft's. */
function current(): Livery {
  const part = partOf(tool?.part ?? null),
    own = part ? readLivery(part.paint) : null;
  return own?.own ? own.livery : (craftLivery(state.parts)?.livery ?? unpainted(state.parts));
}
/** Puts a livery on the craft, or on the chosen part and its symmetry group (null: back to the craft's). */
function commit(livery: Livery | null) {
  if (state.flight || state.atCenter || !state.parts.length) return;
  try {
    const id = tool?.part ?? null,
      next =
        id && partOf(id)
          ? paintParts(
              state.parts,
              new Set(symmetryTargets(state.parts, id, state.linkSymmetry).map(p => p.id)),
              livery
            )
          : livery
            ? paintCraft(state.parts, livery)
            : state.parts;
    // Nothing to do: do not spend an undo step on it.
    if (next.every((p, i) => p.paint === state.parts[i].paint)) return;
    checkpoint();
    state.parts = next;
    hooks.rebuild();
  } catch (e) {
    notify(errorMessage(e));
  }
  tool?.update();
}
/** Whether the paint panel is open on single parts: a press on a part then chooses it and does not lift it. */
export const painting = (): boolean => !!tool && showing() && tool.part !== null;
/** While painting() a click on a part chooses it. Returns whether the click was taken. */
export function paintClick(id: string | null): boolean {
  if (!tool || !painting()) return false;
  if (id !== null) {
    tool.part = id;
    tool.update();
  }
  return true;
}
/** Opens the panel on one part. */
export function openPaint(id: string) {
  if (!tool || state.flight) return;
  tool.part = id;
  if (tool.panel.hidden) tool.open.click();
  tool.update();
}
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
};
/** Adds the paint tool to the workshop toolbar: a button that opens the panel above it. */
export function wirePaint() {
  const toolbar = $('#toolbar', 'div'),
    open = make('button', '', '塗装'),
    panel = make('div'),
    scope = make('div', 'paintScope'),
    whole = make('button', '', '機体全体'),
    single = make('button', '', '部品ごと'),
    subject = make('small', 'paintSubject'),
    back = make('button', 'paintBack', '機体の塗装に戻す'),
    body = make('div', 'paintBody'),
    schemes = make('div', 'paintSchemes'),
    others = make('button', 'paintOthers', 'ほかの機種のデザインも見る'),
    colors = make('div', 'paintColors'),
    reset = make('button', 'paintReset', '見本の色に戻す'),
    finishes = make('div', 'paintFinish'),
    places = make('div', 'paintPlaces'),
    letters = make('div', 'paintLetters');
  open.type = whole.type = single.type = back.type = reset.type = others.type = 'button';
  open.id = 'paintTool';
  open.setAttribute('aria-expanded', 'false');
  panel.id = 'paintPanel';
  panel.hidden = true;
  scope.setAttribute('role', 'group');
  scope.setAttribute('aria-label', '塗る範囲');
  scope.append(whole, single);
  schemes.setAttribute('role', 'group');
  schemes.setAttribute('aria-label', '塗装のデザイン');
  finishes.setAttribute('role', 'group');
  finishes.setAttribute('aria-label', '仕上げ');
  const cards = new Map<string, {button: HTMLButtonElement; canvas: HTMLCanvasElement; drawn: string}>();
  for (const s of LIVERY_SCHEMES) {
    const button = make('button', 'paintScheme'),
      canvas = make('canvas');
    canvas.width = 208;
    canvas.height = 92;
    button.type = 'button';
    button.append(canvas, make('span', '', s.name));
    button.onclick = () => {
      const was = current();
      // Name, number and what is lettered stay; colours, finish and lines are the design's.
      commit({
        ...schemeLivery(s, was.name),
        shows: was.shows,
        number: was.number && was.number !== liveryScheme(was.scheme).number ? was.number : s.number
      });
    };
    cards.set(s.id, {button, canvas, drawn: ''});
    schemes.append(button);
  }
  const preview = (livery: Livery) => {
    if (!tool?.part) previewLivery(livery);
  };
  const pickers = new Map<(typeof COLORS)[number], HTMLInputElement>();
  for (const key of COLORS) {
    const label = make('label'),
      input = make('input');
    input.type = 'color';
    input.oninput = () => preview({...current(), [key]: parseInt(input.value.slice(1), 16)});
    input.onchange = () => commit({...current(), [key]: parseInt(input.value.slice(1), 16)});
    label.append(input, make('span', '', COLOR_NAMES[key]));
    pickers.set(key, input);
    colors.append(label);
  }
  reset.onclick = () => {
    const [base, second, accent] = liveryScheme(current().scheme).colors;
    commit({...current(), base, second, accent});
  };
  const finishButtons = new Map<LiveryFinish, HTMLButtonElement>();
  for (const f of LIVERY_FINISHES) {
    const button = make('button', '', FINISH_NAMES[f]);
    button.type = 'button';
    button.onclick = () => commit({...current(), finish: f});
    finishButtons.set(f, button);
    finishes.append(button);
  }
  const sliders = [0, 1, 2].map(i => {
    const label = make('label'),
      text = make('span'),
      input = make('input'),
      moved = (): Livery => {
        const l = current(),
          at = [...l.places];
        at[i] = Number(input.value) / 100;
        return {...l, places: [at[0], at[1], at[2]]};
      };
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.oninput = () => preview(moved());
    input.onchange = () => commit(moved());
    label.append(text, input);
    places.append(label);
    return {label, text, input};
  });
  const mark = (key: 'name' | 'number' | 'emblem', title: string, length: number) => {
    const row = make('div'),
      label = make('label'),
      shown = make('input'),
      text = make('input');
    shown.type = 'checkbox';
    shown.onchange = () => {
      const l = current();
      commit({...l, shows: {...l.shows, [key]: shown.checked}});
    };
    label.append(shown, make('span', '', title));
    row.append(label);
    if (key !== 'emblem') {
      text.type = 'text';
      text.maxLength = length;
      text.setAttribute('aria-label', title);
      text.autocomplete = 'off';
      text.spellcheck = false;
      const written = (): Livery => ({...current(), [key]: cleanLettering(text.value, length).trimEnd()});
      let waiting = 0;
      text.oninput = () => {
        clearTimeout(waiting);
        waiting = window.setTimeout(() => preview(written()), 180);
      };
      text.onchange = () => {
        clearTimeout(waiting);
        commit(written());
      };
      text.addEventListener('keydown', e => {
        // The letters typed here are not the workshop's shortcuts.
        e.stopPropagation();
        if (e.key === 'Enter') text.blur();
      });
      row.append(text);
    }
    letters.append(row);
    return {row, shown, text};
  };
  const marks = {
    name: mark('name', '機名', NAME_LENGTH),
    number: mark('number', '番号', NUMBER_LENGTH),
    emblem: mark('emblem', '宇宙機関の旗', 0)
  };
  body.append(schemes, others, colors, reset, finishes, places, letters);
  panel.append(scope, subject, back, body);
  let all = false;
  others.onclick = () => {
    all = true;
    update();
  };
  function update() {
    if (!tool || panel.hidden) return;
    const part = partOf(tool.part);
    // A part that is gone leaves the panel on the craft's parts, none chosen.
    if (tool.part !== null && !part)
      tool.part = state.selected && partOf(state.selected) ? state.selected : '';
    const one = partOf(tool.part),
      alone = tool.part !== null,
      l = current(),
      s = liveryScheme(l.scheme),
      kind = state.parts.length ? craftKind(state.parts) : 'rocket',
      code = liveryCode({...l, name: '', number: ''});
    whole.setAttribute('aria-pressed', String(!alone));
    single.setAttribute('aria-pressed', String(alone));
    subject.hidden = !alone || !!one;
    subject.textContent = document.body.classList.contains('touch')
      ? '塗る部品をタップしてください'
      : '塗る部品をクリックしてください';
    back.hidden = !(one && readLivery(one.paint)?.own);
    body.hidden = alone && !one;
    if (body.hidden) return;
    others.hidden = all;
    for (const scheme of LIVERY_SCHEMES) {
      const card = cards.get(scheme.id);
      if (!card) continue;
      const chosen = scheme === s,
        look = chosen ? code : scheme.id;
      card.button.setAttribute('aria-pressed', String(chosen));
      // Designs for this kind of craft come first, the others on demand.
      card.button.hidden = !all && !chosen && scheme.kind !== kind;
      if (card.button.hidden) continue;
      card.button.style.order = scheme.kind === kind ? '0' : '1';
      if (card.drawn !== look) {
        drawLiveryPicture(card.canvas, chosen ? l : schemeLivery(scheme));
        card.drawn = look;
      }
    }
    for (const [key, input] of pickers) input.value = '#' + l[key].toString(16).padStart(6, '0');
    reset.hidden = COLORS.every((key, i) => l[key] === s.colors[i]);
    for (const [f, button] of finishButtons) button.setAttribute('aria-pressed', String(f === l.finish));
    sliders.forEach(({label, text, input}, i) => {
      label.hidden = i >= s.lines.length;
      text.textContent = s.lines[i] ?? '';
      input.value = String(Math.round(l.places[i] * 100));
    });
    letters.hidden = alone || !state.parts.length;
    if (letters.hidden) return;
    marks.name.text.placeholder = playerName(lettersOf($('#craftName', 'input').value)) || '機名なし';
    const carries = new Set(s.plan(measureFrame(state.parts), l.places).marks.map(m => m.what));
    for (const key of ['name', 'number', 'emblem'] as const) {
      marks[key].row.hidden = !carries.has(key);
      marks[key].shown.checked = l.shows[key];
      if (key === 'emblem') continue;
      marks[key].text.disabled = !l.shows[key];
      if (document.activeElement !== marks[key].text)
        marks[key].text.value =
          key === 'number' ? lettered(l, lettersOf($('#craftName', 'input').value)).number : l[key];
    }
  }
  tool = {panel, open, part: null, update};
  whole.onclick = () => {
    if (tool) tool.part = null;
    update();
  };
  single.onclick = () => {
    if (tool) tool.part = state.selected && partOf(state.selected) ? state.selected : '';
    update();
  };
  back.onclick = () => commit(null);
  open.onclick = () => {
    if (state.flight) return;
    panel.hidden = !panel.hidden;
    open.classList.toggle('active', !panel.hidden);
    open.setAttribute('aria-expanded', String(!panel.hidden));
    update();
  };
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) open.click();
  });
  toolbar.append(open);
  toolbar.after(panel);
}
/** Brings the panel up to date with the craft (undo, another craft, a part placed). */
export function updatePaint() {
  if (showing()) tool?.update();
}
