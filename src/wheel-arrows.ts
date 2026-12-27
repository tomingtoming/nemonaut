// Where each wheel points with A held, as arrows on the floor of the hall: while a wheel is chosen, while front and back
// turn the same way (in orange), and when the figures are asked about it. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {spec} from './catalog.js';
import {sceneCore} from './scene.js';
import {showing} from './hall-light.js';
import {crabWheels, readyToDrive, steerAngle, wayAhead} from './wheel-steer.js';

const COLORS = {steers: '#5fd9ee', crab: '#ffa62e', straight: '#9fb3bb'} as const;
let group: T.Group | null = null,
  drawn = '';
export const wheelArrows = (): T.Object3D | null => group;
function clear(): void {
  group?.traverse(o => {
    if (o instanceof T.Line || o instanceof T.Mesh) {
      o.geometry.dispose();
      if (o.material instanceof T.Material) o.material.dispose();
    }
  });
  group?.removeFromParent();
  group = null;
}
/** One frame: draws them anew only where something has changed. */
export function updateWheelArrows(): void {
  const quiet = !!state.flight || state.atCenter || showing() || !!state.placing,
    wheels = quiet ? [] : readyToDrive(state.parts).filter(p => spec(p).wheel),
    steers = wheels.some(p => spec(p).steer),
    chosen = wheels.some(p => p.id === state.selected),
    crab = steers ? crabWheels(state.parts) : [],
    key =
      steers && (chosen || crab.length)
        ? JSON.stringify([
            wheels.map(p => [p.p, steerAngle(p)]),
            crab,
            state.workshopFloor,
            wayAhead(state.parts)
          ])
        : '';
  if (key === drawn) return;
  drawn = key;
  clear();
  if (!key) return;
  group = new T.Group();
  group.name = 'wheel-arrows';
  const ahead = wayAhead(state.parts);
  for (const p of wheels) {
    const angle = steerAngle(p),
      [, high] = spec(p).size,
      // (A turn to the left is a positive one seen from above.)
      way = ahead.clone().applyAxisAngle(new T.Vector3(0, 1, 0), angle),
      long = Math.max(0.7, 1.1 * high),
      arrow = new T.ArrowHelper(
        way,
        new T.Vector3(p.p[0], p.p[1] - high / 2 + 0.03, p.p[2]).addScaledVector(way, high / 2),
        long,
        crab.includes(p.id) ? COLORS.crab : angle ? COLORS.steers : COLORS.straight,
        0.36 * long,
        0.24 * long
      );
    arrow.traverse(o => {
      if ((o instanceof T.Line || o instanceof T.Mesh) && o.material instanceof T.Material)
        Object.assign(o.material, {depthTest: false, transparent: true, fog: false});
      o.renderOrder = 21;
    });
    group.add(arrow);
  }
  sceneCore().scene.add(group);
}
