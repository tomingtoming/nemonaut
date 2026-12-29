// Beside an empty floor: what one can build and what to begin with. One press puts the first part there, and from then on a
// single line proposes what could come next, by what is on the craft (first-craft.ts), with the part marked in the library
// and its place on the craft. Where it has nothing more to propose it says what the hall foresees for the craft, if
// anything, with one thing that would help (foresight.ts), or else that one can set out at any time, and steps back: whether
// a craft is done is the player's to say. It is put away with one press, and the 「?」 over the tool bar calls it again. The
// same line says what has happened to a craft that was carried over from the other hall. No import-time side effects.
import * as T from 'three';
import {storageKey} from './app-id.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import type {FlightPart} from './core.js';
import {findings, lookedAt, type Finding} from './craft-findings.js';
import {airOffer, airPending, cureAir, straighten} from './craft-will.js';
import {nameAsked, wantsName} from './after-flight.js';
import {settle, type Settled} from './plane-ails.js';
import {spec} from './catalog.js';
import {reckoned} from './reckoning.js';
import {betterWords} from './far-words.js';
import {
  betterOffer,
  foresee,
  GOING,
  mayBe,
  missingSide,
  settledOffer,
  settles,
  tellsAhead,
  type Foresight,
  type Offer
} from './foresight.js';
import {forgetLesson, lessonFinding, lessonFor, wasPressed, type Lesson} from './flight-lesson.js';
import {lendToCopy} from './symmetry-field.js';
import {partPicture, shapePicture} from './card-pictures.js';
import {aim as aimOf, offerAgain} from './aims.js';
import {afterDistance} from './flight-bests.js';
import {builtFor, stoodFor, type Hall} from './craft-turn.js';
import {KINDS, hallOf, kindOf, nextPart, opensBelow, type Kind, type NextPart} from './first-craft.js';
import {showing} from './hall-light.js';
import {toScreen} from './handle-layer.js';
import {sceneCore} from './scene.js';
import {$, notify} from './ui-common.js';
import {beginPlacement, FIRST_HEIGHT, markPlace, pickUp, placeFirst} from './workshop-place.js';
import {checkpoint, formerBack} from './workshop-undo.js';
import {keepShelf, openShelf, setBay} from './workshop-toolbar.js';
import {frameCraft, frameWithRoom} from './workshop-view.js';
import {partRowShown} from './part-row.js';
import {freeView} from './workshop-free-view.js';
import {painting} from './workshop-paint.js';

const KEPT = storageKey('first-build'),
  NAMES: Readonly<Record<Kind, readonly [string, string]>> = {
    rocket: ['ロケット', 'カプセルから下へ'],
    plane: ['飛行機', '操縦席からうしろへ'],
    car: ['自動車', '車体に車輪を付ける'],
    ship: ['船', '船体の上に積む']
  },
  /** A craft of so few parts is only just begun: it is stood up or laid down at once. */
  FEW = 2,
  /** How long (ms) the last word stands, that one may set out. */
  FREE = 15000;
/** A place on the craft for what was offered and is in the hand. */
interface Aim {
  at: T.Vector3 | null;
  out: T.Vector3 | null;
  both: boolean;
}
/** 'off': put away, until it is called again. */
let will: 'on' | 'off' = 'on',
  /** What the player has said he builds, or what it looks like. */
  kind: Kind | null = null,
  /** What he chose to build, though he has taken away what it was begun with and begins with a part of his own. */
  meant: Kind | null = null,
  asked = false,
  /** The craft on the floor was begun here from nothing. */
  own = false,
  choice: HTMLElement | null = null,
  line: HTMLElement | null = null,
  mark: HTMLElement | null = null,
  former: HTMLElement | null = null,
  seen = '',
  shelf = '',
  last: {bay: string; parts: readonly FlightPart[]} | null = null,
  told: {parts: readonly FlightPart[]; text: string; label: string; run: () => void} | null = null,
  next: {parts: readonly FlightPart[]; kind: Kind; part: NextPart | null} | null = null,
  carried = '',
  aim: Aim | null = null,
  /** The hall's foresight that stands in the line, and the craft it was worked out for. */
  ahead: {
    found: Finding;
    id: string;
    parts: readonly FlightPart[];
    says: Foresight;
    left: number;
    settled: boolean;
  } | null = null,
  /** What the last flight has shown, and the craft it is said beside. */
  taught: {lesson: Lesson; parts: readonly FlightPart[]; offer: Offer | null; wish: string} | null = null,
  /** When it was said that one can set out; 0: not yet, for this craft. */
  freeAt = 0;
/** What was put away or turned down: it is not said again of this craft. */
const away = new Set<string>(),
  /** The parts of the guide that he does not want on it. */
  turnedDown = new Set<string>();
/** What was done to the craft on offer last; taken back, it was not wanted. */
let done: {before: string; ids: string[]} | null = null,
  /** The search for the changes that settle most at once (plane-ails.ts), for one craft. */
  search: {
    parts: readonly FlightPart[];
    run: Generator<void, Settled | null>;
    /** undefined: still looking. */
    found: Settled | null | undefined;
  } | null = null;
/** How long (ms) of a picture the search may take. */
const SLICE = 5;
function settledFor(parts: readonly FlightPart[]): Settled | null | undefined {
  if (search?.parts !== parts) search = {parts, run: settle(parts), found: undefined};
  for (const from = performance.now(); search.found === undefined && performance.now() - from < SLICE;) {
    const step = search.run.next();
    if (step.done) search.found = step.value;
  }
  return search.found;
}
const craftText = (parts: readonly FlightPart[]): string =>
  JSON.stringify(parts.map(p => [p.id, p.p, p.shape]));
function remember(now: typeof will): void {
  will = now;
  try {
    localStorage.setItem(KEPT, now);
  } catch {
    // Kept for this visit.
  }
}
const button = (label: string, run: () => void, name = ''): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (name) b.className = name;
  b.onclick = () => {
    b.blur();
    run();
  };
  return b;
};
const closer = (run: () => void, word = ''): HTMLButtonElement => {
  const title = word ? 'この部品は付けない（つぎへ）' : 'しまう（「?」でまた出せます）',
    b = button(word || '×', run, 'putAway');
  if (word) b.classList.add('word');
  b.title = title;
  b.setAttribute('aria-label', title);
  return b;
};
/** The first part, on the floor at once. */
function begin(of: Kind): void {
  kind = meant = of;
  asked = own = true;
  if (will === 'off') remember('on');
  if (state.bayMode !== hallOf(of)) setBay(hallOf(of));
  const first = nextPart(of, []);
  if (!first) return;
  placeFirst(first, first.card);
  frameWithRoom();
}
function choiceBox(): HTMLElement {
  if (choice) return choice;
  const made = document.createElement('section'),
    head = document.createElement('h2'),
    list = document.createElement('div'),
    note = document.createElement('p');
  made.id = 'firstChoice';
  made.hidden = true;
  head.textContent = 'なにを作りますか';
  for (const of of KINDS) {
    const first = nextPart(of, []),
      b = button('', () => begin(of)),
      image = document.createElement('img'),
      name = document.createElement('b'),
      how = document.createElement('small');
    if (!first) continue;
    b.dataset.kind = of;
    image.src = first.shape ? shapePicture(first.card) : partPicture(first.type);
    image.alt = '';
    [name.textContent, how.textContent] = NAMES[of];
    b.append(image, name, how);
    list.append(b);
  }
  note.textContent = '一覧から好きな部品を選んで始めることもできます';
  former = button('前の機体に戻る', () => formerBack()?.(), 'former');
  made.append(
    head,
    closer(() => remember('off')),
    list,
    note,
    former
  );
  sceneCore().viewport.append(made);
  return (choice = made);
}
function lineBox(): HTMLElement {
  if (line) return line;
  line = document.createElement('section');
  line.id = 'firstLine';
  line.setAttribute('role', 'status');
  sceneCore().viewport.append(line);
  return line;
}
function markBox(): HTMLElement {
  if (mark) return mark;
  mark = document.createElement('div');
  mark.id = 'firstMark';
  mark.setAttribute('aria-hidden', 'true');
  sceneCore().viewport.append(mark);
  return mark;
}
/** The part of the step in the hand, with as many copies as belong round the craft. */
function take(part: NextPart): void {
  beginPlacement(part, null, false, part.card);
  lendCopies(part);
}
/** Lent to the part in the hand: the number the player has set for himself comes back after it. */
const lendCopies = ({copies}: NextPart): void =>
  lendToCopy(copies === '1' ? null : {rootId: '', mode: copies, axis: 'vessel'});
/** What was offered, done. */
function accept(offer: Offer): void {
  switch (offer.kind) {
    case 'part':
      take(offer.part);
      aim = {at: offer.part.at, out: offer.part.out, both: offer.part.copies === 'mirror'};
      return;
    case 'move':
      pickUp(offer.id, false);
      aim = state.placing ? {at: offer.at, out: offer.out, both: false} : null;
      return;
    case 'call':
      if (offer.what === 'fins') cureAir();
      else straighten();
      return;
    case 'change': {
      const made = offer.make();
      if (!made) {
        notify('ここでは、うまく変えられませんでした');
        return;
      }
      const settled = search?.found?.parts === made ? search.found : null;
      done = {
        before: craftText(state.parts),
        ids: [...(ahead ? [ahead.id] : []), ...findings().flatMap(f => (tellsAhead(f) ? [f.id ?? ''] : []))]
      };
      // (What is left even so has been said with it.)
      for (const {id} of settled?.left ?? []) away.add(id);
      checkpoint();
      state.parts = made;
      hooks.rebuild();
      notify(offer.words + '：変えました（Ctrl+Z で戻せます）');
    }
  }
}
/** The craft stood up or laid down for the hall it is in. */
function turnFor(hall: Hall): void {
  checkpoint();
  const next = stoodFor(state.parts, hall, FIRST_HEIGHT[hall]);
  state.parts = next;
  hooks.rebuild();
  look();
}
const look = (): void => (state.parts.length <= FEW ? frameWithRoom : frameCraft)();
/** The player has gone over to the other hall with a craft on the bench. */
function carriedOver(hall: Hall): void {
  const from = builtFor(state.parts);
  if (!from || from === hall) return;
  const up = hall === 'vab',
    turn = () => {
      turnFor(hall);
      notify(up ? '機体を立てました（Ctrl+Z で戻せます）' : '機体を寝かせました（Ctrl+Z で戻せます）');
      if (up && opensBelow(state.parts))
        told = {parts: state.parts, text: '下にも積めます', label: '', run: () => {}};
    };
  if (state.parts.length <= FEW) {
    const before = state.parts;
    turn();
    told = {
      parts: state.parts,
      text: up
        ? 'ここは立てて組む所なので、機体を立てました。下にも積めます'
        : 'ここは寝かせて組む所なので、機体を寝かせました',
      label: up ? '寝かせたまま' : '立てたまま',
      run: () => {
        checkpoint();
        state.parts = structuredClone([...before]);
        hooks.rebuild();
        look();
      }
    };
  } else
    told = {
      parts: state.parts,
      text: up
        ? 'この機体は寝かせて組んであります。ここでは立てて組みます'
        : 'この機体は立てて組んであります。ここでは寝かせて組みます',
      label: up ? '立てる' : '寝かせる',
      run: turn
    };
}
/** Whether what stands there now is another craft, not the same one a step on: a sample, a saved design. */
const another = (was: readonly FlightPart[], now: readonly FlightPart[]): boolean =>
  now.length > 0 &&
  (was.length ? !now.some(p => was.some(q => q.id === p.id)) : now.length > 1 && now.some(p => p.parent));
/** Something has been opened that needs the place. */
const covered = (): boolean =>
    document.getElementById('paintPanel')?.hidden === false ||
    (touch() && !!document.querySelector('#toolbarMore.open,#appMenu:not([hidden])')),
  here = (): boolean => !state.flight && !state.atCenter && !showing() && !painting() && !covered();
/** What a craft that was begun with a part of his own is going to be. */
function begun(parts: readonly FlightPart[]): Kind {
  const seems = kindOf(parts, state.bayMode);
  return seems === 'plane' && meant === 'car' && !parts.some(p => spec(p).wing) ? 'car' : seems;
}
function shooter(): boolean {
  try {
    return afterDistance(aimOf(), localStorage);
  } catch {
    return false;
  }
}
function step(parts: readonly FlightPart[]): NextPart | null {
  const of = asked && kind ? kind : begun(parts);
  if (next?.parts !== parts || next.kind !== of) {
    // (For one who shoots far nothing has to come home.)
    if (of === 'rocket' && shooter()) turnedDown.add('chute');
    next = {parts, kind: of, part: nextPart(of, parts, turnedDown)};
  }
  return next.part;
}
const touch = (): boolean => document.body.classList.contains('touch');
let measuredAt = 0;
/** The part of the picture that no panel covers, for the style sheet to lay the box in; a few times a second. */
function intoRoom(box: HTMLElement): void {
  const now = performance.now();
  if (now - measuredAt < 250 && box.style.getPropertyValue('--room-l')) return;
  measuredAt = now;
  const {left, right, top, bottom} = freeView();
  for (const [name, v] of [
    ['l', left],
    ['r', right],
    ['t', top],
    ['b', bottom]
  ] as const)
    box.style.setProperty('--room-' + name, Math.round(v) + 'px');
}
/** Every frame of the hall. */
export function updateFirstBuild(): void {
  const {parts, bayMode: bay} = state;
  if (!here()) {
    if (choice) choice.hidden = true;
    if (line) line.hidden = true;
    if (mark) mark.hidden = true;
    return;
  }
  if (last && last.bay !== bay && last.parts === parts && parts.length && (bay === 'vab' || bay === 'sph'))
    carriedOver(bay);
  if (last && last.parts !== state.parts && another(last.parts, state.parts)) {
    own = asked = false;
    kind = null;
    newCraft();
  }
  if (last && last.parts !== state.parts) {
    if (done?.before === craftText(state.parts)) {
      for (const id of done.ids) away.add(id);
      done = null;
    }
    // Something that belongs to it was taken away: it is proposed again.
    if (freeAt && state.parts.length < last.parts.length && step(state.parts)) freeAt = 0;
  }
  if (last?.parts !== state.parts || last.bay !== bay) last = {bay, parts: state.parts};
  drawFirstBuild(state.parts);
  keepShelf();
}
function drawFirstBuild(parts: readonly FlightPart[]): void {
  const empty = !parts.length,
    holding = !!state.placing;
  if (empty) {
    own = true;
    if (!holding) {
      asked = false;
      kind = null;
      told = null;
      newCraft();
    }
  }
  const choosing = empty && !holding && will !== 'off';
  if (choosing || choice) {
    const box = choiceBox();
    // (The way back that the message offers stands in the box itself.)
    if (choosing && box.hidden && document.querySelector('#toast button'))
      $('#toast', 'div').classList.remove('show');
    box.hidden = !choosing;
    if (choosing) {
      intoRoom(box);
      if (former) former.hidden = !formerBack();
    }
  }
  if (told && told.parts !== parts) told = null;
  if (!holding) aim = null;
  const guiding = !empty && own && (asked || will === 'on') && !freeAt,
    part = guiding || (holding && empty) ? step(parts) : null,
    said =
      holding || empty || told
        ? null
        : (lessonSaying(parts) ??
          namingOf(parts) ??
          (own && will !== 'off' ? sayingOf(parts, guiding, part) : null)),
    // Another craft came to the floor: it was not begun here.
    key = (holding ? '' : (told?.text ?? said?.key ?? '')) + '|' + (told?.label ?? '');
  // Pressed on the card of the flight: it is done here, once the hall stands.
  if (said?.lesson && said.offer && wasPressed(true)) {
    const offer = said.fresh?.() ?? said.offer;
    window.setTimeout(() => {
      if (state.parts === parts && !state.flight) accept(offer);
    }, 400);
  }
  if (key !== seen) {
    seen = key;
    if (told && !holding) fillTold(told);
    else if (said) fill(said);
    document.body.classList.toggle('guided', !!((told && !holding) || said));
  }
  const text = !holding && (told ?? said);
  if (line) {
    // (On a phone there is room for one row: what is done with the part that was tapped comes first.)
    line.hidden = !text || (touch() && partRowShown());
    if (!line.hidden && touch()) intoRoom(line);
  }
  // The library follows only one who has asked to be led.
  const wants = part && !told ? (asked ? part.cat : '') + '|' + part.card : '';
  if (wants !== shelf) {
    shelf = wants;
    openShelf(part && wants ? part.card : null, asked && part ? part.cat : null);
  }
  followHand(part);
  pointAt(guiding ? part : null);
}
function newCraft(): void {
  away.clear();
  turnedDown.clear();
  next = null;
  ahead = done = search = null;
  freeAt = 0;
}
let tumbledFor: {lesson: Lesson; parts: readonly FlightPart[]} | null = null;
/** What the last flight has taught about this craft, until it is changed or put away. */
function lessonSaying(parts: readonly FlightPart[]): Saying | null {
  const lesson = lessonFor(parts);
  if (!lesson) return null;
  // One cause, one advice: a rocket that tumbles breaks its fins, and stouter ones would tumble with it.
  if (lesson.id === 'tumbles' || (lesson.id === 'torn' && findings().some(f => f.id === 'tumbles'))) {
    // (Whoever changes the craft himself meanwhile wants nothing done to it any more.)
    if (tumbledFor?.lesson !== lesson) tumbledFor = {lesson, parts};
    if (tumbledFor.parts !== parts) {
      forgetLesson();
      return null;
    }
    // Judged by flying it, for one who shoots: fins that neither break nor let it turn over (shot-judge.ts).
    const fins = reckoned(parts)?.better?.find(b => b.kind === 'fins');
    // (Straight up it holds: nothing is being looked for.)
    const holds = lookedAt(parts) && !findings().some(f => f.id === 'tumbles');
    if (!fins && airPending())
      return {
        lesson: true,
        key: 'lesson tumbled ' + (holds ? 'holds' : 'pending'),
        lead: '',
        text: 'さっきの飛行：' + lesson.text,
        words: [
          holds
            ? 'まっすぐ上げれば、転倒しない形です（計算）'
            : under('まっすぐ上げたいなら', '変え方を計算中…')
        ],
        offer: null,
        close: forgetLesson
      };
    const air = fins ? null : airOffer();
    return {
      lesson: true,
      key: 'lesson tumbled' + (fins ? betterWords(fins) : (air?.words ?? '')),
      lead: '',
      text: 'さっきの飛行：' + (lesson.id === 'tumbles' ? lesson.text : '途中で転倒して、翼が折れました'),
      words: fins
        ? [under('折れも転びもしないようにしたいなら', betterWords(fins))]
        : air
          ? [under('まっすぐ上げたいなら', air.words)]
          : [],
      offer: fins ? betterOffer(fins) : air && {kind: 'call', ...air, what: 'fins'},
      close: forgetLesson
    };
  }
  const look = () => foresee(lessonFinding(lesson), kindOf(state.parts, state.bayMode), state.parts),
    find = () => look().offer;
  if (taught?.lesson !== lesson) {
    const {offer, wish} = look();
    taught = {lesson, parts, offer, wish};
  }
  if (taught.parts !== parts) {
    forgetLesson();
    return null;
  }
  const {offer, wish} = taught;
  return {
    lesson: true,
    key: 'lesson' + lesson.text,
    lead: '',
    text: 'さっきの飛行：' + lesson.text,
    words: offer ? [under(wish, offer.kind === 'part' ? offer.part.text : offer.words)] : [],
    offer,
    fresh: find,
    close: forgetLesson
  };
}
/** What would serve a wish, under it: whether he has it is the player's to say. */
const under = (wish: string, help: string): string => (wish && help ? wish + ' → ' : '') + help;
interface Saying {
  key: string;
  /** It is what the last flight has taught. */
  lesson?: true;
  lead: string;
  text: string;
  /** What may happen and what would help, one under the other. */
  words: readonly string[];
  offer: Offer | null;
  /** The same for the craft as it stands when the button is pressed. */
  fresh?: () => Offer | null;
  /** A second way on, beside the offer. */
  also?: {label: string; run: () => void};
  close: () => void;
  closing?: string;
}
/** What the line says of a craft: a proposal, or that one can set out, with what the hall foresees; null: nothing. */
function sayingOf(parts: readonly FlightPart[], guiding: boolean, part: NextPart | null): Saying | null {
  const lead = 'つぎは、たとえば',
    close = () => {
      asked = own = false;
      remember('off');
    };
  if (guiding) {
    const side = missingSide(parts);
    if (side && side.kind !== 'part')
      return {
        key: 'side',
        lead,
        text: side.words,
        words: [],
        offer: side,
        fresh: () => missingSide(state.parts),
        close
      };
    if (part) {
      const [first] = parts,
        // A cockpit alone may become either.
        open = !asked && parts.length === 1 && !!spec(first).control && begun(parts) === 'plane';
      return {
        key: part.id + part.text + open,
        lead,
        text: part.text,
        words: [],
        offer: {kind: 'part', part},
        ...(open && {
          also: {
            label: '車にする',
            run: () => {
              kind = meant = 'car';
              asked = true;
            }
          }
        }),
        // (Looked up again at the press: the tank may have been drawn longer since, and its end lies elsewhere.)
        fresh: () => {
          const now = step(state.parts);
          return now && {kind: 'part', part: now};
        },
        closing: 'いらない',
        // (That one part is not wanted: the guide goes on with the next.)
        close: () => {
          turnedDown.add(part.id);
          next = null;
        }
      };
    }
    // There is all of it that a craft of its kind has: from here on it is the player's.
    freeAt = performance.now();
  } else if (step(parts)) return null;
  const of = next?.kind ?? begun(parts),
    free = !!freeAt && performance.now() - freeAt < FREE;
  look: if (lookedAt(parts)) {
    const now = findings().filter(tellsAhead),
      ids = new Set(now.map(f => f.id ?? '')),
      worst = now.find(f => !away.has(f.id ?? ''));
    if (!worst) {
      ahead = null;
      break look;
    }
    const id = worst.id ?? '',
      several = of === 'plane' && settles([worst]),
      settled = several ? settledFor(parts) : null;
    if (settled === undefined || (id === 'tumbles' && airPending())) break look;
    if (ahead?.parts !== parts || ahead.id !== id || id === 'tumbles') {
      const says = foresee(worst, of, parts),
        air = id === 'tumbles' ? airOffer() : null,
        also = now.find(f => f.id !== id && !away.has(f.id ?? '')),
        left = settled ? settled.left.length : Math.max(0, ids.size - (also ? 2 : 1));
      ahead = {
        found: worst,
        id,
        parts,
        left,
        settled: !!settled,
        says: {
          // (Two of what it may come to, the worst first; what is left of more is counted.)
          text: [says.text, ...(also ? [mayBe(also)] : [])].join(' · '),
          wish: settled ? 'まっすぐ飛ばしたいなら' : says.wish,
          offer: settled
            ? settledOffer(settled, parts)
            : air
              ? {kind: 'call', ...air, what: 'fins'}
              : says.offer
        }
      };
    }
  }
  if (!ahead && !free) return null;
  const said = ahead,
    offer = said?.says.offer ?? null,
    help = offer ? (offer.kind === 'part' ? offer.part.text : offer.words) : '',
    // (What a cure would leave, or what there is beside this.)
    rest = said?.left
      ? said.settled
        ? '（変えても、ほかに ' + said.left + ' つ）'
        : '（ほかに ' + said.left + ' つ）'
      : '',
    may = said ? GOING[of] + '：' + said.says.text : '';
  return {
    key: ['ahead', free, said?.id, of, help, rest].join(),
    lead: '',
    text: free ? 'いつでも「出発」で試せます' : may,
    words: [
      ...(free && may ? [may] : []),
      ...(help || rest ? [under(said?.says.wish ?? '', help) + rest] : [])
    ],
    offer,
    // (The craft may have changed since it was worked out: what is offered for it is looked up again.)
    fresh: () => (!said || said.parts === state.parts ? offer : foresee(said.found, of, state.parts).offer),
    close: () => {
      if (freeAt) freeAt = 1;
      for (const f of findings()) if (f.id) away.add(f.id);
      ahead = null;
    }
  };
}
/** The part that is asked for has been taken from the library itself: it comes in its number as well. */
function followHand(part: NextPart | null): void {
  const now = state.placing && !state.branchDraft && !state.movingBranch ? state.placing : '';
  if (now === carried) return;
  carried = now;
  if (now && part && asked && document.querySelector('#parts .partcard.active.nextPart')) lendCopies(part);
}
function fillTold({text, label, run}: NonNullable<typeof told>): void {
  const words = document.createElement('span');
  words.textContent = text;
  lineBox().replaceChildren(
    words,
    ...(label
      ? [
          button(label, () => {
            told = null;
            run();
          })
        ]
      : []),
    closer(() => (told = null))
  );
}
function fill({lead, text, words, offer, fresh, also, close, closing}: Saying): void {
  const box = lineBox(),
    first = document.createElement('b'),
    main = document.createElement('span');
  first.textContent = lead;
  main.textContent = text;
  for (const word of words) {
    const more = document.createElement('small');
    more.textContent = word;
    main.append(more);
  }
  box.replaceChildren(
    ...(lead ? [first] : []),
    main,
    ...(offer
      ? [
          button(
            offer.kind === 'part' ? '手に取る' : offer.label,
            () => {
              const now = fresh ? fresh() : offer;
              if (now) accept(now);
            },
            lead ? 'primary' : ''
          )
        ]
      : []),
    ...(also ? [button(also.label, also.run)] : []),
    ...(lead && state.parts.length <= FEW
      ? [button('はじめから', () => $('#newCraft', 'button').click())]
      : []),
    closer(close, closing)
  );
}
/** A craft that has come home whole and has no name yet. */
function namingOf(parts: readonly FlightPart[]): Saying | null {
  const field = $('#craftName', 'input');
  return wantsName(parts, field.value)
    ? {
        key: 'name',
        lead: '',
        text: 'ぶじに帰ってきた機体に、名前を付けませんか',
        words: [],
        offer: null,
        also: {
          label: '名前を付ける',
          run: () => {
            nameAsked();
            field.focus();
            field.select();
          }
        },
        close: nameAsked
      }
    : null;
}
/** A ring where the next part goes; with the part in the hand it says so. */
function pointAt(part: NextPart | null): void {
  const at = aim ? aim.at : part?.at,
    out = aim ? aim.out : part?.out,
    both = aim ? aim.both : part?.copies === 'mirror',
    held = !!state.placing && (!!aim || !!document.querySelector('#parts .partcard.active.nextPart'));
  markPlace(null);
  if (!at || (!state.placing && !asked)) {
    if (mark) mark.hidden = true;
    return;
  }
  const box = markBox(),
    {camera, canvas} = sceneCore(),
    // Of a pair the place on the side one looks at.
    over = both && camera.position.x < 0 ? -1 : 1,
    place = at.clone().setX(at.x * over),
    s = toScreen(place),
    inside = s.ahead && s.x > 0 && s.y > 0 && s.x < canvas.clientWidth && s.y < canvas.clientHeight;
  box.hidden = !inside || (!!state.placing && !held);
  if (!inside) return;
  if (held && out) markPlace({at: place, out: out.clone().setX(out.x * over)});
  box.dataset.say = state.placing ? 'ここへ' : '';
  box.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px)`;
}
/** The 「?」 beside the four steps: what to do next, from wherever one is. */
export function mountFirstBuild(host: HTMLElement): void {
  try {
    const kept = localStorage.getItem(KEPT);
    if (kept === 'off') will = kept;
  } catch {
    // It begins anew at every visit.
  }
  const b = button('?', () => {
    // (Called for while it is there: it is put away.)
    if (will === 'on' && own && asked && line && !line.hidden && state.parts.length) {
      asked = own = false;
      remember('off');
      return;
    }
    if (will === 'off') remember('on');
    offerAgain();
    own = asked = true;
    newCraft();
    kind = state.parts.length ? begun(state.parts) : null;
    seen = shelf = '';
  });
  // (A floor cleared on purpose begins with the question.)
  $('#newCraft', 'button').addEventListener('click', () => (meant = null), true);
  b.id = 'firstCall';
  b.title = 'なにから作るか、つぎに何を付けるかを、順に案内します。もう一度押すとしまいます';
  b.setAttribute('aria-label', '作り方の案内');
  host.append(b);
}
