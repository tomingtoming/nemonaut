// What is under the pointer in the workshop. Apart from workshop-place.ts, so that the paint panel's marks can ask too.
import * as T from 'three';
import {state} from './app-state.js';
import {objects, sceneCore} from './scene.js';

export const raycaster = new T.Raycaster();
const mouse = new T.Vector2();
export function pointer(e: {clientX: number; clientY: number}) {
  const {canvas, camera} = sceneCore();
  const r = canvas.getBoundingClientRect();
  mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, (-(e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
}
/** The nearest part under the pointer; `outside` skips faces seen from behind (the inside of a hollow part). */
export function hitPart(outside = false, ray = raycaster) {
  const hits = ray.intersectObjects(
    [...objects.values()].filter(o => !state.movingBranch?.ids.has(o.userData.partId)),
    true
  );
  for (const h of hits) {
    if (
      outside &&
      h.face &&
      h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(ray.ray.direction) > 0
    )
      continue;
    let o: T.Object3D | null = h.object;
    while (o && !o.userData.partId) o = o.parent;
    if (o) return {...h, id: o.userData.partId, root: o};
  }
  return null;
}
/** Every part on a line through the craft, the nearest first, by the faces that look toward its start. */
export function partsAlong(from: T.Vector3, way: T.Vector3): {id: string; point: T.Vector3}[] {
  const found: {id: string; point: T.Vector3}[] = [];
  for (const h of new T.Raycaster(from, way).intersectObjects([...objects.values()], true)) {
    if (!h.face || h.face.normal.clone().transformDirection(h.object.matrixWorld).dot(way) > 0) continue;
    let o: T.Object3D | null = h.object;
    while (o && !o.userData.partId) o = o.parent;
    if (o) found.push({id: String(o.userData.partId), point: h.point});
  }
  return found;
}
