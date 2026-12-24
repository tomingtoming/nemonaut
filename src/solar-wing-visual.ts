// The model of a solar wing (generate_hero_fittings.py solar()): its yoke and panels are nodes, each on its hinge. They
// are hung on one another here and turned as far as the wing is open (solar-wings.ts).
import * as T from 'three';
import type {Flight} from './core.js';
import {SOLAR_TRAVEL_TIME, foldsUp, isFolded, wingAngles, type SolarPart} from './solar-wings.js';

interface Wing {
  type: string;
  yoke: T.Object3D;
  panels: T.Object3D[];
}
const wings = new WeakMap<T.Object3D, Wing>();
/** Hangs the panels of a cloned model on each other and poses it as the part stands. */
export function makeSolarWing(model: T.Object3D, p: SolarPart) {
  if (!foldsUp(p.type)) return;
  const yoke = model.getObjectByName('SolarYoke'),
    panels: T.Object3D[] = [];
  for (let i = 0; ; i++) {
    const panel = model.getObjectByName('SolarPanel' + i);
    if (!panel) break;
    panels.push(panel);
  }
  if (!yoke || !panels.length) throw Error('太陽翼のモデルが壊れています: ' + p.type);
  // From the tip inwards: each position is still that in the model when it is taken.
  for (let i = panels.length - 1; i >= 0; i--) {
    const on = i ? panels[i - 1] : yoke;
    panels[i].position.sub(on.position);
    on.add(panels[i]);
  }
  wings.set(model, {type: p.type, yoke, panels});
  poseSolarWing(model, isFolded(p) ? 0 : 1);
}
/** Turns the pieces of a wing: `open` 0 folded … 1 spread. */
export function poseSolarWing(model: T.Object3D, open: number) {
  const wing = wings.get(model);
  if (!wing) return;
  const angles = wingAngles(wing.type, open);
  wing.yoke.rotation.y = angles.yoke;
  for (const [i, panel] of wing.panels.entries()) panel.rotation.y = angles.panels[i];
}
/** Moves the wing drawn in `o` toward its part's state on the flight's own clock; seen first, it stands there at once. */
export function updateSolarVisual(o: T.Object3D | undefined, f: Pick<Flight, 'universalTime'>, p: SolarPart) {
  const model: unknown = o?.userData.solarWing;
  if (!o || !(model instanceof T.Object3D)) return;
  const target = isFolded(p) ? 0 : 1,
    last: unknown = o.userData.solarTime,
    at: unknown = o.userData.solarPosition;
  let now = target;
  if (typeof last === 'number' && typeof at === 'number') {
    const step = Math.max(0, f.universalTime - last) / SOLAR_TRAVEL_TIME;
    now = Math.abs(target - at) <= step ? target : at + Math.sign(target - at) * step;
  }
  o.userData.solarTime = f.universalTime;
  if (now === at) return;
  o.userData.solarPosition = now;
  poseSolarWing(model, now);
}
