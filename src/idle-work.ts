// Background work between frames: thumbnails, textures and whatever else is prepared ahead of its first
// use. One queue for all of it, so that two jobs never share a frame; each turn is a few milliseconds
// long (a job works in steps of a millisecond or so for as long as `left()` is positive; one whose
// steps cannot be that short takes one step a turn); nothing runs while the player's hands are on the
// controls (a button held, a pointer moving, a wheel, a key) or while a holder says so (flight, a change
// of screen).
// No import-time side effects and no imports: the texture painters use it, and the node tests load those.

/** One turn of a job: do a little, return true when everything is done. `left()` is the time still free. */
export type IdleJob = (left: () => number) => boolean;

// The longest one turn runs for. Where the browser has little or no idle time to give (frames that already
// take about as long as the screen's interval) a longer turn is taken every STARVED_EVERY_MS all the same:
// every other frame is then some milliseconds later, which nobody sees in a view that stands still (a moving
// one has the player's hand on it, and the work waits), and the work ends in half a minute, not never.
const SLICE_MS = 8,
  STARVED_MS = 16,
  STARVED_EVERY_MS = 30,
  /** How long after the last input the player counts as busy. */
  QUIET_MS = 400;
const jobs: IdleJob[] = [],
  slots: ((left: () => number) => void)[] = [],
  holds: (() => boolean)[] = [];
let armed = false,
  listening = false,
  pointersDown = 0,
  lastTurn = -Infinity,
  lastInput = -Infinity;

/** Whether background work can be scheduled here at all (a page; not the node tests). */
const available = (): boolean => typeof document !== 'undefined' && typeof addEventListener === 'function';

function listen(): void {
  if (listening) return;
  listening = true;
  const touched = (): void => void (lastInput = performance.now()),
    options = {passive: true, capture: true};
  addEventListener(
    'pointerdown',
    () => {
      pointersDown++;
      touched();
    },
    options
  );
  for (const type of ['pointerup', 'pointercancel'])
    addEventListener(
      type,
      () => {
        pointersDown = Math.max(0, pointersDown - 1);
        touched();
      },
      options
    );
  // A release that never arrives (the pointer left the window, the tab was switched) must not hold forever.
  addEventListener('blur', () => (pointersDown = 0), options);
  for (const type of ['pointermove', 'wheel', 'keydown', 'input', 'touchmove'])
    addEventListener(type, touched, options);
}
let spent = 0;
/** What the turns have taken of the page's thread in all, ms. */
export const idleSpent = (): number => spent;
/** Milliseconds since the player last did something; 0 with a button or a finger down. */
export const sinceInput = (): number => (pointersDown > 0 ? 0 : performance.now() - lastInput);
/** True while the player is using the controls or a holder asks for the frames. */
function held(): boolean {
  return pointersDown > 0 || performance.now() - lastInput < QUIET_MS || holds.some(hold => hold());
}
function turn(deadline?: IdleDeadline): void {
  armed = false;
  if (held()) {
    armed = true;
    setTimeout(turn, 200);
    return;
  }
  // The idle time the browser offers, or the longer turn where it has offered next to none for a while.
  const start = performance.now(),
    starved = !deadline || deadline.didTimeout || start - lastTurn >= STARVED_EVERY_MS,
    free = starved ? STARVED_MS : Math.min(SLICE_MS, deadline.timeRemaining()),
    left = (): number => free - (performance.now() - start);
  lastTurn = start;
  // Awaiting callers go first, each going on in the microtask after it is answered; their steps are short
  // (they mostly wait), and the queued jobs get the second half of the turn at the least.
  const serve = (): void => {
    const slot = left() > (jobs.length ? free / 2 : 0) ? slots.shift() : undefined;
    if (slot) {
      slot(left);
      queueMicrotask(serve);
    } else {
      work(left);
      spent += performance.now() - start;
      arm();
    }
  };
  serve();
}
function work(left: () => number): void {
  while (jobs.length && left() > 0) {
    if (jobs[0](left)) {
      jobs.shift();
      continue;
    }
    // Out of time, or waiting for something: in that case another job starts the next turn.
    const waiting = left() > 0 ? jobs.shift() : undefined;
    if (waiting) jobs.push(waiting);
    break;
  }
}
function arm(): void {
  if (armed || (!jobs.length && !slots.length)) return;
  armed = true;
  if (typeof requestIdleCallback === 'function') requestIdleCallback(turn, {timeout: STARVED_EVERY_MS});
  else setTimeout(turn, 50);
}
/**
 * Queues a job behind those already waiting, or before them (`first`: what the player is looking at). Returns false where there is no background to run it in
 * (the node tests): the caller's first use then does the work, as it does when a job has not finished.
 */
export function idleWork(job: IdleJob, first = false): boolean {
  if (!available()) return false;
  listen();
  if (first) jobs.unshift(job);
  else jobs.push(job);
  arm();
  return true;
}
/**
 * Resolves at the start of a free turn with the time it has; the queued jobs get the rest of that turn. For work that has to wait for something between its steps (an image being encoded).
 */
export function idleTurn(): Promise<() => number> {
  if (!available()) return Promise.resolve(() => 0);
  listen();
  return new Promise(resolve => {
    slots.push(resolve);
    arm();
  });
}
/** While `busy()` is true no background work runs (asked before every turn). */
export function holdIdleWork(busy: () => boolean): void {
  holds.push(busy);
}
