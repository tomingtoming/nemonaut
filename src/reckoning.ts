// How far each craft goes when it is shot, as a worker has judged it (shot-worker.ts): one answer for the hall, the flight and
// the card. Asked for with the craft as it stands; a craft asked for later takes the place of the one before. While something
// is drawn by hand the worker stands still, and on a phone it rests half as long as it works: the pictures come first.
import type {FlightPart} from './core.js';
import type {Better, Verdict} from './shot-judge.js';
import type {BearsAnswer, BearsAsk, ShotAnswer, ShotAsk, ShotMessage} from './shot-worker.js';

export interface Reckoned {
  verdict: Verdict | null;
  /** Changes that carry it farther, most first; null: not asked for, or not known yet. */
  better: Better[] | null;
  /** Nothing more is to come. */
  done: boolean;
}
const KEPT = 12,
  known = new Map<string, Reckoned>(),
  listeners: (() => void)[] = [];
/** What a craft is to the air: its paint is nothing to it. */
export const keyOf = (parts: readonly FlightPart[]): string =>
  JSON.stringify(parts.map(p => [p.type, p.shape, p.p, p.r, p.stage, p.parent, p.attachment]));
export const onReckoned = (then: () => void): void => void listeners.push(then);
export const reckoned = (parts: readonly FlightPart[]): Reckoned | null => known.get(keyOf(parts)) ?? null;
type Job =
  | {ask: ShotAsk; key: string; better: boolean}
  /** A question between: it goes before the other, which is begun anew after it. */
  | {ask: BearsAsk; then: (first: number) => void};
let worker: Worker | null = null,
  ready = false,
  asked: Extract<Job, {key: string}> | null = null,
  between: Extract<Job, {then: unknown}> | null = null,
  waiting = 0,
  /** The craft that is asked about in a moment. */
  soon = '',
  count = 0,
  held = false;
const post = (message: ShotMessage): void => worker?.postMessage(message),
  pace = (): void => {
    if (ready) post({rest: held, share: document.body.classList.contains('touch') ? 0.5 : 0.1});
  },
  give = (): void => {
    const job = between ?? asked;
    if (ready && job) post({ask: job.ask});
  };
/** A finger or the mouse is down on the picture: a part is drawn, a tank stretched, the view turned. */
function watchHands(): void {
  const hold = (on: boolean) => () => {
    if (held === on) return;
    held = on;
    pace();
  };
  addEventListener(
    'pointerdown',
    e => {
      if (e.target instanceof HTMLCanvasElement) hold(true)();
    },
    true
  );
  for (const end of ['pointerup', 'pointercancel', 'blur']) addEventListener(end, hold(false), true);
}
function start(): boolean {
  if (worker) return true;
  try {
    worker = new Worker(new URL('./shot-worker.js', import.meta.url), {type: 'module'});
  } catch {
    return false;
  }
  watchHands();
  const failed = () => {
    const open = between;
    worker = asked = between = null;
    ready = false;
    open?.then(0);
  };
  worker.onerror = failed;
  worker.onmessage = ({data}: MessageEvent<ShotAnswer | BearsAnswer | 'ready'>) => {
    if (data === 'ready') {
      ready = true;
      pace();
      give();
    } else if ('bears' in data) {
      if (between?.ask.id !== data.id) return;
      const {then} = between;
      between = null;
      give();
      then(data.bears);
    } else if (asked?.ask.id === data.id) {
      const {key} = asked;
      known.delete(key);
      known.set(key, {verdict: data.verdict, better: data.better, done: data.done});
      for (const old of [...known.keys()].slice(0, Math.max(0, known.size - KEPT))) known.delete(old);
      if (data.done) asked = null;
      for (const then of listeners) then();
    }
  };
  return true;
}
/** `better`: with what a change of the craft would give, for one who wants it to go farther (than so many metres). */
export function reckon(parts: readonly FlightPart[], better: {than: number} | null = null): void {
  const key = keyOf(parts),
    has = known.get(key);
  if (asked?.key === key && (asked.better || !better)) return;
  if (has?.done && (has.better || !better)) return;
  clearTimeout(waiting);
  soon = key;
  // (A drag makes many crafts: the one that stands is judged.)
  waiting = window.setTimeout(
    () => {
      soon = '';
      if (!start()) return;
      const judged = known.get(key);
      asked = {
        ask: {
          id: ++count,
          parts: structuredClone([...parts]),
          better,
          ...(judged?.verdict && !judged.verdict.rough && {known: judged.verdict})
        },
        key,
        better: !!better
      };
      if (!between) give();
    },
    better ? 0 : 500
  );
}
/** Which of these crafts is the first that bears to be laid over by hand (-1: none); where nobody can say it, the first. */
export function firstThatBears(tried: FlightPart[][], then: (first: number) => void): void {
  if (!tried.length || !start()) {
    then(tried.length ? 0 : -1);
    return;
  }
  between = {ask: {id: ++count, tried: structuredClone(tried)}, then};
  give();
}
export const reckoning = (parts: readonly FlightPart[]): boolean => {
  const key = keyOf(parts);
  return asked?.key === key || soon === key;
};
