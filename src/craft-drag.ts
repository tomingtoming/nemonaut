// The whole craft moved by a drag on the part it hangs from, which on a craft just begun is the only one there is: up and
// down, and along the hall where it lies. Across it follows the hand and comes back to the middle, which the symmetry of
// both halls is about. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import type {FlightPart} from './core.js';
import {dragged, kept, lowest, moved} from './craft-turn.js';
import {hideGuides, showGuides} from './placement-guide.js';
import {objects, sceneCore, selectionOverlays} from './scene.js';
import {$, notify} from './ui-common.js';
import {checkpoint} from './workshop-undo.js';

let drag: {base: readonly FlightPart[]; grip: T.Vector3; plane: T.Plane; by: T.Vector3; low: number} | null =
  null;
const ray = new T.Raycaster();
export const draggingCraft = (): boolean => !!drag;
function stand(by: T.Vector3): void {
  for (const p of drag?.base ?? [])
    objects
      .get(p.id)
      ?.position.set(...p.p)
      .add(by);
  const {highlight} = selectionOverlays();
  if (highlight.visible) highlight.update();
}
export function beginCraftDrag(grip: T.Vector3): void {
  const facing = sceneCore().camera.getWorldDirection(new T.Vector3()).setY(0);
  if (facing.lengthSq() < 1e-6) facing.set(0, 0, 1);
  drag = {
    base: state.parts,
    grip: grip.clone(),
    plane: new T.Plane().setFromNormalAndCoplanarPoint(facing.normalize(), grip),
    by: new T.Vector3(),
    low: lowest(state.parts)
  };
}
export function stepCraftDrag(e: {clientX: number; clientY: number; altKey: boolean}): void {
  if (!drag) return;
  const {canvas, camera} = sceneCore(),
    r = canvas.getBoundingClientRect();
  ray.setFromCamera(
    new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2),
    camera
  );
  const at = ray.ray.intersectPlane(drag.plane, new T.Vector3());
  if (!at) return;
  const by = dragged(at.sub(drag.grip), state.bayMode, drag.low, !e.altKey && $('#snap', 'input').checked);
  drag.by.copy(by);
  stand(by);
  const from = drag.grip.clone().add(by);
  showGuides(
    [
      {
        label: words(by) || 'つかんで動かせます',
        from: from.clone().add(new T.Vector3(0, -1.2, 0)),
        to: from.add(new T.Vector3(0, 1.2, 0))
      }
    ],
    e
  );
}
function words(by: T.Vector3): string {
  const {y, z} = kept(by, state.bayMode);
  return [
    Math.abs(y) > 0.005 ? (y > 0 ? '上へ ' : '下へ ') + Math.abs(y).toFixed(2) + ' m' : '',
    Math.abs(z) > 0.005 ? (z > 0 ? '前へ ' : 'うしろへ ') + Math.abs(z).toFixed(2) + ' m' : ''
  ]
    .filter(Boolean)
    .join(' · ');
}
export function endCraftDrag(): void {
  if (!drag) return;
  const {base, by} = drag,
    way = kept(by, state.bayMode),
    aside = Math.hypot(by.x - way.x, by.z - way.z) > 0.5;
  if (state.parts !== base || way.length() < 0.005) {
    cancelCraftDrag();
    if (aside) notify('左右は、いつもまん中です。上下には動かせます');
    return;
  }
  drag = null;
  hideGuides();
  checkpoint();
  state.parts = moved(base, new T.Matrix4().makeTranslation(way));
  hooks.rebuild();
  notify('機体を動かしました：' + words(way) + (aside ? ' · 左右は、いつもまん中です' : ''));
}
/** Puts it back; false: nothing was being moved. */
export function cancelCraftDrag(): boolean {
  if (!drag) return false;
  stand(new T.Vector3());
  drag = null;
  hideGuides();
  return true;
}
