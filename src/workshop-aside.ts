// Pieces taken off the craft and laid aside in the hall: see-through, in no figure, flight or save, there to
// be picked up again. They are part of the undo steps (workshop-undo.ts). No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {disposeGhost, ghostOf, partModels} from './part-ghost.js';
import {sceneCore} from './scene.js';

let root: T.Group | null = null;
function asideRoot(): T.Group {
  if (!root) {
    root = new T.Group();
    sceneCore().scene.add(root);
  }
  return root;
}
/** Draws the pieces laid aside anew (after every rebuild of the craft). */
export function renderAside(): void {
  const group = asideRoot();
  for (const piece of [...group.children]) disposeGhost(piece);
  for (const branch of state.aside) {
    const piece = ghostOf(partModels(branch.parts), 0.5);
    // On the floor, wherever that has gone since the piece was laid down.
    piece.position.y += state.workshopFloor + 0.2 - new T.Box3().setFromObject(piece).min.y;
    group.add(piece);
  }
}
/** The pieces stay on the floor when that goes down (m) for a moment. */
export function lowerAside(by: number): void {
  if (root) root.position.y = -by;
}
/** Hides one piece (it is in the hand) or shows all; everything in flight. */
export function showAside(shown: boolean, except = -1): void {
  if (!root) return;
  root.visible = shown;
  for (const [i, piece] of root.children.entries()) piece.visible = i !== except;
}
/** The piece laid aside that a ray meets first, and how far away. */
export function hitAside(ray: T.Raycaster): {index: number; distance: number} | null {
  if (!root?.visible) return null;
  for (const hit of ray.intersectObjects(root.children, true)) {
    let o: T.Object3D | null = hit.object;
    while (o && o.parent !== root) o = o.parent;
    if (o?.visible) return {index: root.children.indexOf(o), distance: hit.distance};
  }
  return null;
}
