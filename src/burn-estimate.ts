// How long a burn takes that outlasts the lit stage: thrust, mass and Δv of every stage it runs through,
// each following when the one before is dry. For the automatic ascent's circularisation (its ignition time
// and its readouts) and for the burn time of a plan beside the navball. Pure.
import {stagePerformance, type ResourcePart} from './resources.js';
export interface BurnStage {
  /** Δv left in the stage (m/s), its acceleration at full thrust now (m/s²) and its exhaust speed (m/s). */
  dv: number;
  acceleration: number;
  exhaust: number;
}
/** The rocket stages a burn can still run through, the lit one first. */
export function burnStages(f: {
  parts: readonly ResourcePart[];
  fuel: ReadonlyMap<string, number>;
  thermal?: ReadonlyMap<string, {ablator?: number}> | null;
}): BurnStage[] {
  return stagePerformance(f.parts, f.fuel, f.thermal ?? null, {rocketOnly: true})
    .filter(s => s.dv > 0 && s.fuel > 0)
    .map(s => ({
      dv: s.dv,
      acceleration: s.thrust / s.mass,
      exhaust: s.dv / Math.log(s.mass / Math.max(1, s.mass - s.fuel))
    }));
}
/** Seconds at full thrust for `dv` through the stages; null when they do not hold it. */
export function stagedBurnTime(stages: readonly BurnStage[], dv: number): number | null {
  let left = dv,
    time = 0;
  for (const s of stages) {
    const part = Math.min(left, s.dv);
    time += (s.exhaust / s.acceleration) * (1 - Math.exp(-part / s.exhaust));
    left -= part;
    if (left <= 1e-6) return time;
  }
  return null;
}
/** The throttle law of a guided burn: at most `limit` m/s², over `constant` seconds easing off to `floor` m/s². */
export interface BurnLaw {
  limit: number;
  floor: number;
  constant: number;
}
export interface GuidedBurn {
  /** Seconds from the ignition to the cut-off. */
  duration: number;
  /** Seconds from the ignition to the middle of the impulse: that is what belongs on the apsis. */
  centre: number;
}
const STEP = 0.1,
  LONGEST = 1200;
/** A guided burn of `dv` flown ahead through the stages; null when they do not hold it. */
export function guidedBurn(stages: readonly BurnStage[], dv: number, law: BurnLaw): GuidedBurn | null {
  let left = dv,
    time = 0,
    moment = 0,
    index = 0,
    spent = 0;
  while (left > 1e-6 && time < LONGEST) {
    const s = stages[index];
    if (!s) return null;
    const full = Math.min(law.limit, s.acceleration * Math.exp(spent / s.exhaust)),
      a = Math.min(full, Math.max(Math.min(law.floor, full), left / law.constant)),
      part = Math.min(a * STEP, left, s.dv - spent),
      dt = part / a;
    moment += part * (time + dt / 2);
    time += dt;
    left -= part;
    spent += part;
    if (s.dv - spent < 1e-6) {
      index++;
      spent = 0;
    }
  }
  return left > 1e-6 ? null : {duration: time, centre: dv > 0 ? moment / dv : 0};
}
