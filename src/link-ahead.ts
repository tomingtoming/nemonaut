// The one queue of programs that are linked ahead of their need, at the pace of link-pace.ts: whoever wants some made ready in idle
// moments asks here. No import-time side effects.
import {holdIdleWork, sinceInput} from './idle-work.js';
import {LinkPace} from './link-pace.js';

/** The next piece: something to begin, whose promise says that it is ready; 'wait' for later, 'done' for never again. */
export type LinkJob = () => (() => Promise<unknown>) | 'wait' | 'done';
interface Ahead {
  job: LinkJob;
  /** For the flight that is under way, not for the next screen: needed there with no veil before it. */
  aloft: boolean;
}
const jobs: Ahead[] = [],
  pace = new LinkPace(),
  /** Time (ms) a picture gives to pieces that turn out to need no program. */
  SHARE = 4,
  /** How often it is asked again (ms) while no job has anything to do. */
  ASLEEP = 500;
let running = false,
  /** How many programs there are, and whether none may be made now. */
  host: Host | null = null;
interface Host {
  /** How many programs the renderer has. */
  programs: () => number;
  /** A change of screen, a craft on its way: nothing at all now. */
  busy: () => boolean;
  /** A flight is on the screen. */
  aloft: () => boolean;
}
/** For the measured round (perf-course.ts): what is known of this driver, and whether links are still to come. */
export const linksAhead = () => ({
  made: pace.made,
  stops: pace.stops,
  blocks: pace.blocks,
  left: pace.watching || (!pace.blocks && jobs.some(j => !j.aloft))
});
export function hostLinks(on: Host): void {
  host = on;
  // While one is judged by the pictures nothing else makes them late; nor does anything ask the driver for an answer (a
  // thumbnail read back) while it links what the next picture waits for.
  holdIdleWork(() => pace.watching || on.busy());
}
export function linkAhead(job: LinkJob, {first = false, aloft = false} = {}): void {
  if (pace.blocks && !aloft) return;
  if (first) jobs.unshift({job, aloft});
  else jobs.push({job, aloft});
  if (running) return;
  running = true;
  requestAnimationFrame(frame);
}
function frame(now: number) {
  // (Where links are felt the next screen's are made behind its veil.)
  if (pace.blocks) for (let i = jobs.length; i--;) if (!jobs[i].aloft) jobs.splice(i, 1);
  if (!jobs.length && !pace.watching) {
    running = false;
    return;
  }
  if (document.hidden || host?.busy()) {
    pace.pause();
    setTimeout(() => requestAnimationFrame(frame), ASLEEP);
    return;
  }
  pace.picture(now);
  let asleep = false;
  const aloft = !!host?.aloft(),
    mine = jobs.filter(j => j.aloft === aloft);
  if (!mine.length) asleep = !pace.watching;
  else if (host && pace.may(now, sinceInput(), aloft)) {
    const until = performance.now() + SHARE;
    let waits = 0;
    while (waits < mine.length && performance.now() < until) {
      const ahead = mine[waits],
        next = ahead.job();
      if (next === 'done') {
        mine.splice(waits, 1);
        jobs.splice(jobs.indexOf(ahead), 1);
        continue;
      }
      if (next === 'wait') {
        waits++;
        continue;
      }
      const before = host.programs(),
        ready = next();
      // (Most of what is asked for is drawn with a program that is there.)
      if (host.programs() === before) continue;
      pace.begun();
      void ready.then(
        () => pace.ready(),
        () => pace.ready()
      );
      break;
    }
    asleep = !pace.watching && waits >= mine.length;
  }
  if (asleep) setTimeout(() => requestAnimationFrame(frame), ASLEEP);
  else requestAnimationFrame(frame);
}
