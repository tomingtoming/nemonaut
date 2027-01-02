// While the outline of a row of bodies is drawn, the rest of the craft fades: wings, tanks and engines before it hid the
// very edge that is pulled. The parts themselves are put away and see-through copies stand in their places.
import type * as T from 'three';
import {state} from './app-state.js';
import {modelsHere} from './asset-loader.js';
import {outlineRow} from './outline-handles.js';
import {disposeGhost, ghostOf, partModels} from './part-ghost.js';
import {objects, sceneCore} from './scene.js';
import {editingShape} from './shape-edit.js';

const SEEN = 0.2;
let faded: {parts: unknown; row: string; ghost: T.Object3D; ids: string[]} | null = null;

function restore() {
  if (!faded) return;
  disposeGhost(faded.ghost);
  for (const id of faded.ids) {
    const o = objects.get(id);
    if (o) o.visible = true;
  }
  faded = null;
}
/** Every frame of the workshop. */
export function fadeRest(): void {
  const row = state.flight || state.atCenter ? null : outlineRow();
  if (!row) {
    restore();
    return;
  }
  // (Made anew when models that were still on their way have come.)
  const key = row.join() + (modelsHere(state.parts) ? '' : ' late');
  // (A pull under way gives new parts at every step: the copies go along with them until it is done.)
  if (!faded || faded.row !== key || (faded.parts !== state.parts && !editingShape())) {
    restore();
    const rest = state.parts.filter(p => !row.includes(p.id));
    faded = {
      parts: state.parts,
      row: key,
      ghost: ghostOf(partModels(rest), SEEN),
      ids: rest.map(p => p.id)
    };
    sceneCore().scene.add(faded.ghost);
  }
  for (const [i, id] of faded.ids.entries()) {
    const o = objects.get(id),
      copy = faded.ghost.children[i];
    if (!o || !copy) continue;
    o.visible = false;
    copy.position.copy(o.position);
    copy.quaternion.copy(o.quaternion);
  }
}
