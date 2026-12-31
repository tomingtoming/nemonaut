// What the way to a target is judged by (target-way.ts), asked of the planners and the craft as it is now. No DOM.
import {satelliteById, type OrbitingBody} from './bodies.js';
import type {OrbitState} from './celestial.js';
import type {Flight} from './core.js';
import type {GuideInput} from './flight-guide.js';
import {pushesWithLight} from './light-drive.js';
import {wayTo} from './light-goal.js';
import {
  captureNeed,
  ellipseNeed,
  ellipseStep,
  homeStep,
  moonStep,
  transferDeltaV,
  tripOut,
  type MoonStep
} from './moon-mission.js';
import {passAhead} from './moon-leaving.js';
import {followReturn} from './planet-mission.js';
import type {LightWay, WayInput} from './target-way.js';
import {deltaVLeft, homeNeed} from './way-home.js';
import type {WorldReading} from './world-target.js';

/** The planner's way home, from wherever the craft is; null where the fall home needs no plan. */
function backStep(f: Flight, o: OrbitState): MoonStep | null {
  const at = satelliteById(o.bodyId),
    step = homeStep(f, o) ?? (at ? moonStep(f, o, at) : null);
  return step?.kind === 'capture' || step?.kind === 'correction' ? null : step;
}
export interface LineFacts {
  guide: GuideInput;
  reach: WayInput['reach'];
  light(f: Flight, to: OrbitingBody): LightWay | null;
  /** The world the path to which was put right in this flight already. */
  mended?: string | null;
}
function once<V>(work: () => V): () => V {
  let kept: {value: V} | null = null;
  return () => (kept ??= {value: work()}).value;
}
export const wayInput = (
  f: Flight,
  reading: WorldReading,
  o: OrbitState,
  {guide, reach, light, mended = null}: LineFacts
): WayInput => ({
  ...{world: reading.world, orbit: o, distance: reading.distance, guide, reach},
  back: once(() => backStep(f, o)),
  have: deltaVLeft(f),
  step: goal => moonStep(f, o, goal),
  ellipse: () => ellipseStep(f, o),
  needs: {
    transfer: goal => transferDeltaV(o, goal),
    capture: () => captureNeed(o),
    home: () => homeNeed(o),
    ellipse: () => ellipseNeed(o)
  },
  out: goal => tripOut(f, o, goal),
  returnFrom: (goal, time) => followReturn(goal, time, o.normal),
  pass: goal => {
    const pass = passAhead(o);
    return pass?.body.id === goal.id ? {altitude: pass.altitude, enters: pass.enter !== null} : null;
  },
  mended,
  light: world => {
    const to = f.parts.some(pushesWithLight) ? wayTo(world, o.bodyId) : null;
    return to && light(f, to);
  }
});
