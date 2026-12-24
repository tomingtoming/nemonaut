// The first-timer's rocket: Skylark, which goes to the edge of space and comes home (Space lights the engine, Space again
// lets the pod go, Space once more arms the parachute).
import {preset, type Part} from './catalog.js';
import {BEGINNER_EXAMPLE, examples} from './examples.js';
export const BEGINNER_NAME = examples[BEGINNER_EXAMPLE][0];
export const beginnerRocket = (): Part[] => preset(BEGINNER_EXAMPLE);
/** Whether `parts` are still the craft a new player starts with, part for part. */
export function isStarterCraft(parts: readonly Part[]): boolean {
  const starter = beginnerRocket();
  return (
    parts.length === starter.length &&
    parts.every(
      (p, i) =>
        p.type === starter[i].type &&
        p.stage === starter[i].stage &&
        (p.paint ?? '') === (starter[i].paint ?? '') &&
        JSON.stringify(p.shape) === JSON.stringify(starter[i].shape) &&
        p.p.every((v, axis) => Math.abs(v - starter[i].p[axis]) < 1e-6) &&
        p.r.every((v, axis) => Math.abs(v - starter[i].r[axis]) < 1e-6)
    )
  );
}
