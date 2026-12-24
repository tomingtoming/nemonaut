// The green strip on the craft where the wheel in the hand may stand (gear-zone.ts), seen from any side: a pair of
// blocks for the main gear, one on the middle for the nose wheel, with a line at the best place. It shows while a wheel is
// carried or selected, and when the player asks why the craft sits on its tail. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {spec, type Part} from './catalog.js';
import type {FlightPart} from './core.js';
import {gearZone, type GearZone} from './gear-zone.js';
import {sceneCore} from './scene.js';
import {showing} from './hall-light.js';
import type {Shaped} from './shape.js';

let kept: {parts: readonly FlightPart[]; type: string; without: string; zone: GearZone | null} | null = null;
/** The strip for a wheel, worked out once for a craft; `without`: parts that are in the hand themselves. */
export function zoneOf(held: Shaped, without: ReadonlySet<string> = new Set()): GearZone | null {
  if (state.bayMode !== 'sph' || !spec(held).wheel) return null;
  const left = [...without].join();
  if (kept?.parts !== state.parts || kept.type !== held.type || kept.without !== left)
    kept = {
      parts: state.parts,
      type: held.type,
      without: left,
      zone: gearZone(
        held,
        state.parts.filter(p => !without.has(p.id))
      )
    };
  return kept.zone;
}
/** Asked for by the figures of the hall: the strip of the main gear, for a while. */
let asked = 0;
export function showGearStrip(): void {
  asked = performance.now() + 9000;
}
const withFellows = (p: Part) =>
  new Set(
    state.parts
      .filter(q => q === p || (p.symmetryGroup && q.symmetryGroup === p.symmetryGroup))
      .map(q => q.id)
  );
function current(now: number): GearZone | null {
  if (state.flight || state.atCenter || showing()) return null;
  if (state.placing) {
    const root = state.movingBranch
      ? state.parts.find(p => p.id === state.movingBranch?.id)
      : {type: state.placing, shape: undefined};
    return root && spec(root).wheel ? zoneOf(root, state.movingBranch?.ids) : null;
  }
  const chosen = state.parts.find(p => p.id === state.selected);
  if (chosen && spec(chosen).wheel) return zoneOf(chosen, withFellows(chosen));
  if (now > asked) return null;
  // The rearmost pair, wherever it stands now: the others are what steers.
  const wheels = state.parts.filter(p => spec(p).wheel).sort((a, b) => a.p[2] - b.p[2]),
    main = wheels.find(p => !/^gearNose/.test(p.type)) ?? wheels[0];
  return main ? zoneOf(main, withFellows(main)) : null;
}
const LOOK = {transparent: true, depthTest: false, depthWrite: false, fog: false} as const,
  fill = new T.MeshBasicMaterial({...LOOK, color: '#3fdc84', opacity: 0.2}),
  line = new T.MeshBasicMaterial({...LOOK, color: '#6dffae', opacity: 0.55}),
  edge = new T.LineBasicMaterial({...LOOK, color: '#6dffae', opacity: 0.85});
let group: T.Group | null = null,
  drawn: GearZone | null = null;
export const gearStrip = (): T.Object3D | null => group;
function draw(zone: GearZone) {
  if (group) {
    group.traverse(o => {
      if (o instanceof T.Mesh || o instanceof T.LineSegments) o.geometry.dispose();
    });
    group.removeFromParent();
  }
  group = new T.Group();
  group.name = 'gear-strip';
  const box = new T.Box3().setFromObject(sceneCore().craftRoot),
    half = Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
    long = zone.front - zone.rear,
    // (From the ground to where the legs are fixed.)
    high = Math.max(0.3, zone.top + 0.12 - zone.ground),
    wide = zone.role === 'nose' ? 0.3 : Math.max(0.5, Math.min(half - zone.aside, 0.35 * half));
  for (const side of zone.role === 'nose' ? [0] : [1, -1]) {
    const x = side * (zone.aside + wide / 2),
      block = new T.BoxGeometry(wide, high, long),
      slab = new T.Mesh(block, fill),
      rim = new T.LineSegments(new T.EdgesGeometry(block), edge),
      best = new T.Mesh(new T.BoxGeometry(wide, high, 0.03), line);
    for (const o of [slab, rim]) o.position.set(x, zone.ground + high / 2, (zone.rear + zone.front) / 2);
    best.position.set(x, zone.ground + high / 2, zone.best);
    slab.renderOrder = 16;
    rim.renderOrder = best.renderOrder = 17;
    group.add(slab, rim, best);
  }
  sceneCore().scene.add(group);
}
/** Every frame of the workshop. */
export function updateGearStrip(now: number): void {
  const zone = current(now);
  if (zone !== drawn) {
    drawn = zone;
    if (zone) draw(zone);
  }
  if (group) group.visible = !!zone;
}
