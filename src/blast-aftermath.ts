// What the player is told and offered when glowing grains have gone off: the names of the craft that are lost, and the way
// back to about a minute before it. (Lane F; the flash and its sound are light-flash.ts.)
import {storageKey} from './app-id.js';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {
  forgetBefore,
  keepBefore,
  LooksBack,
  lostWords,
  readBefore,
  stillLost,
  type Before
} from './before-blast.js';
import {askChoice} from './choice-dialog.js';
import type {Flight} from './core.js';
import {spec} from './catalog.js';
import {fleet} from './fleet.js';
import {blastsOf, type GrainBlast} from './grain-blast.js';
import {usesGrains} from './light-drive.js';
import {playerName} from './player-name.js';
import {partsIn, restoreFlight} from './quick-save.js';
import {recordLost} from './let-go.js';
import {forgetDebrisVisuals} from './flight-visuals.js';
import {transit} from './transition-veil.js';
import {$, notify} from './ui-common.js';
import {flightRecord, persistWorkspace} from './workspace-ui.js';

const WARNED = storageKey('grains-told'),
  /** Milliseconds: the danger is told once the words of the departure have gone; the losses once the flash has been seen. */
  TELL = 7000,
  SEEN = 3500;
const looks = new LooksBack();
const seen = new WeakMap<Flight, {since: number; blasts: number}>();
/** What was lost in this visit, where the storage had no room for it or a practice keeps nothing. */
let held: {of: Flight; before: Before} | null = null;
const carriesGrains = (f: Flight): boolean =>
  fleet(f).some(v =>
    v.parts.some(p => usesGrains(p) && (spec(p).fuel ?? 0) > 0 && (v.fuel.get(p.id) ?? 0) > 0)
  );
const stored = (): Before | null => {
  try {
    return readBefore(localStorage);
  } catch {
    return null;
  }
};
/** The danger, once for good. */
function warnOnce(): void {
  try {
    if (localStorage.getItem(WARNED)) return;
    localStorage.setItem(WARNED, '1');
  } catch {
    return;
  }
  notify('コンペイトウは、熱や光で焼けるとまとめて爆発します。遠くの機体まで失われます', 'warn');
}
/** Once a frame, after its steps. */
export function followBlasts(f: Flight, now: number): void {
  const known = seen.get(f) ?? {since: now, blasts: blastsOf(f).length};
  seen.set(f, known);
  const fresh = blastsOf(f).slice(known.blasts);
  known.blasts += fresh.length;
  if (fresh.length) {
    aftermath(f, fresh);
    return;
  }
  if (f.crashed || !looks.due(f, now) || !carriesGrains(f)) return;
  looks.keep(f, now, flightRecord());
  if (now - known.since > TELL && f.started) warnOnce();
}
function aftermath(f: Flight, blasts: readonly GrainBlast[]): void {
  const lost = blasts.flatMap(b => b.lost),
    record = looks.before(f),
    names = lost.filter(l => l.craft).map(l => playerName(l.vesselName) || '名称未設定の機体');
  if (state.trackedDebris && !fleet(f).includes(state.trackedDebris)) state.trackedDebris = null;
  forgetDebrisVisuals(f);
  // (What is only broken stays in the world, and in its list.)
  for (const l of [...lost, ...blasts.flatMap(b => b.gone ?? [])]) if (l.gone) recordLost(l);
  if (!lost.length || !record) return;
  const before: Before = {
    record,
    ids: lost.map(l => l.vesselId),
    lost: names,
    others: lost.length - names.length
  };
  held = {of: f, before};
  if (!state.practiceSession)
    try {
      // Before the next save of the game.
      keepBefore(localStorage, before);
    } catch {
      // It is held for this visit.
    }
  if (!names.length) return;
  setTimeout(() => {
    if (state.flight === f && held?.of === f && !$('#modal', 'dialog').open) tell(before);
  }, SEEN);
}
const LOST = 'コンペイトウの爆発で失った機体：',
  BACK = '爆発の前にもどる',
  UNDOES = '爆発の少し前にもどると、機体はみな元どおりです。';
function tell(before: Before): void {
  askChoice(
    'コンペイトウが爆発しました',
    [LOST + lostWords(before), UNDOES],
    [{label: BACK, primary: true, run: requestBack}, {label: 'このまま進む'}]
  );
}
/** What there is to go back to: of this flight, or kept from an earlier visit. */
export function beforeBlast(): Before | null {
  const before = held && (held.of === state.flight || state.practiceSession) ? held.before : stored(),
    there = state.flight ? fleet(state.flight) : (state.parkedWorld?.vessels ?? []);
  return before && stillLost(before, there) ? before : null;
}
export function requestBack(): void {
  const before = beforeBlast();
  if (!before) return;
  void transit(
    '爆発の前へもどしています…',
    () => {
      if (state.atCenter) hooks.enterWorkshop(state.bayMode);
      if (!restoreFlight(before.record)) return;
      held = null;
      if (state.practiceSession) return;
      if (persistWorkspace()) forgetBefore(localStorage);
    },
    null,
    partsIn(before.record)
  );
}
/** The way back for the menu of a flight; null where nothing was lost. */
export const backWay = (): {label: string; about: string; run(): void} | null => {
  const before = beforeBlast();
  return before && {label: BACK, about: LOST + lostWords(before), run: requestBack};
};
/** At the space centre: the same offer, until it is taken or put away. */
export function offerBack(): void {
  const before = state.practiceSession ? null : beforeBlast();
  let box = document.getElementById('blastBack');
  if (!before) {
    box?.remove();
    return;
  }
  if (!box) {
    box = document.createElement('div');
    box.id = 'blastBack';
    $('#centerNotice', 'p').after(box);
  }
  const words = document.createElement('p'),
    back = document.createElement('button'),
    away = document.createElement('button');
  words.textContent = LOST + lostWords(before) + '。' + UNDOES + 'そのあとにした飛行は消えます。';
  back.textContent = BACK;
  back.onclick = requestBack;
  away.textContent = 'このまま進む';
  away.onclick = () => {
    forgetBefore(localStorage);
    box.remove();
  };
  box.replaceChildren(words, back, away);
}
