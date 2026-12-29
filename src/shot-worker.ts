// Module worker that judges shots (shot-judge.ts): seconds of the game's own physics, away from the picture. Bundled by
// tools/build.mjs as the other workers are.
import type {FlightPart} from './core.js';
import {loadPhysics} from './physics.js';
import {bears, improve, judge, type Better, type Verdict} from './shot-judge.js';

/** `better`: what a change would give is wanted as well, beside how far it went (m). */
export interface ShotAsk {
  id: number;
  parts: FlightPart[];
  better: {than: number} | null;
  /** Judged before, when only that was asked. */
  known?: Verdict | null;
}
/** Told as it becomes known; `done` with the last. */
export interface ShotAnswer {
  id: number;
  verdict: Verdict | null;
  better: Better[] | null;
  done: boolean;
}
/** Which of these crafts is the first that bears to be laid over; -1: none does. */
export interface BearsAsk {
  id: number;
  tried: FlightPart[][];
}
export interface BearsAnswer {
  id: number;
  bears: number;
}
export type ShotMessage =
  | {ask: ShotAsk | BearsAsk}
  /** It stands still while something is drawn by hand, and takes this many times as long a rest as it has worked. */
  | {rest: boolean; share: number};
export function* answering(
  {id, parts, better, known}: ShotAsk,
  tell: (a: ShotAnswer) => void
): Generator<void, void> {
  let said = '';
  const say = (a: ShotAnswer) => {
      const text = JSON.stringify([a.verdict, a.better?.length, a.done]);
      if (text !== said) tell(a);
      said = text;
    },
    own = known ? null : judge(parts);
  let step = own?.next();
  while (own && step && !step.done) {
    if (step.value) say({id, verdict: step.value, better: null, done: false});
    yield;
    step = own.next();
  }
  const verdict = known ?? (step?.done ? step.value : null);
  if (!verdict || !better) {
    say({id, verdict, better: null, done: true});
    return;
  }
  say({id, verdict, better: null, done: false});
  const more = improve(parts, Math.max(better.than, verdict.best?.range ?? 0), !!verdict.limit);
  let next = more.next();
  while (!next.done) {
    say({id, verdict, better: next.value, done: false});
    yield;
    next = more.next();
  }
  say({id, verdict, better: next.value, done: true});
}
export function* bearing({id, tried}: BearsAsk, tell: (a: BearsAnswer) => void): Generator<void, void> {
  for (const [i, parts] of tried.entries())
    if (yield* bears(parts)) {
      tell({id, bears: i});
      return;
    }
  tell({id, bears: -1});
}
if (typeof globalThis.postMessage === 'function') {
  await loadPhysics(new URL('./engine/orbital_engine.wasm', import.meta.url));
  let work: Generator<void, void> | null = null,
    resting = false,
    share = 0,
    running = false;
  // A second of a flight at a time, so that a word from the page is heard between two of them.
  const run = () => {
    if (!work || resting) {
      running = false;
      return;
    }
    running = true;
    const from = performance.now();
    try {
      if (work.next().done) work = null;
    } catch (error) {
      work = null;
      console.warn('A shot could not be judged', error);
    }
    setTimeout(run, (performance.now() - from) * share);
  };
  globalThis.onmessage = ({data}: MessageEvent<ShotMessage>) => {
    if ('ask' in data)
      work =
        'parts' in data.ask
          ? answering(data.ask, a => globalThis.postMessage(a))
          : bearing(data.ask, a => globalThis.postMessage(a));
    else ({rest: resting, share} = data);
    if (!running) run();
  };
  globalThis.postMessage('ready');
}
