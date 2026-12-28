// Lights parts up on the craft for a few seconds, for whatever speaks of them. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {objects, sceneCore} from './scene.js';
import {frameCraft} from './workshop-view.js';

const LIT = 4000,
  /** What a flight has cost stands longer: one looks round the craft. */
  LOST = 20000;
let boxes: {id: string; helper: T.Box3Helper}[] = [],
  following = 0,
  timer = 0;
export function clearShown(): void {
  clearTimeout(timer);
  cancelAnimationFrame(following);
  for (const {helper} of boxes) {
    helper.removeFromParent();
    helper.dispose();
  }
  boxes = [];
}
/** The frames stay on their parts while the craft is changed, and go with a part that goes. */
function follow(): void {
  boxes = boxes.filter(({id, helper}) => {
    const object = objects.get(id);
    if (object) helper.box.setFromObject(object);
    else {
      helper.removeFromParent();
      helper.dispose();
    }
    return !!object;
  });
  if (boxes.length) following = requestAnimationFrame(follow);
}
/** `lost`: broken in the last flight; in red, and for longer. */
export function showParts(ids: readonly string[], {lost = false}: {lost?: boolean} = {}): void {
  clearShown();
  if (state.flight || state.atCenter) return;
  const {scene, camera} = sceneCore();
  let away = false;
  for (const id of ids) {
    const object = objects.get(id);
    if (!object) continue;
    const box = new T.Box3().setFromObject(object),
      helper = new T.Box3Helper(box, lost ? '#ff5a4d' : '#ffb14d'),
      at = box.getCenter(new T.Vector3()).project(camera);
    if (helper.material instanceof T.Material)
      Object.assign(helper.material, {depthTest: false, transparent: true});
    helper.renderOrder = 22;
    scene.add(helper);
    boxes.push({id, helper});
    away ||= Math.abs(at.x) > 0.9 || Math.abs(at.y) > 0.9 || at.z > 1;
  }
  following = requestAnimationFrame(follow);
  if (away) frameCraft();
  timer = window.setTimeout(clearShown, lost ? LOST : LIT);
}
