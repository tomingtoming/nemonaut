// See-through copies of parts: what is carried, its symmetric counterparts, and what lies aside. The copies
// share the parts' geometry; their materials are their own and are disposed with them.
import * as T from 'three';
import {placeBranch, type PartBranch} from './assembly-branch.js';
import {paintModel} from './part-materials.js';
import {cloneModel} from './part-visuals.js';
import {disposeMaterial} from './ui-common.js';

/** Turns a part's visual into its ghost: see-through copies of its materials, no shadow. */
export function ghostOf<O extends T.Object3D>(visual: O, opacity = 0.72): O {
  visual.traverse(o => {
    if (o instanceof T.Mesh) {
      const tint = (m: T.Material) => {
        m = m.clone();
        m.transparent = true;
        m.opacity = opacity;
        m.depthWrite = false;
        return m;
      };
      o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
      o.castShadow = false;
    }
  });
  return visual;
}
export function disposeGhost(ghost: T.Object3D): void {
  ghost.removeFromParent();
  ghost.traverse(m => {
    if (m instanceof T.Mesh) disposeMaterial(m.material);
  });
}
/** The models of parts, painted, at their own poses. */
export function partModels(parts: PartBranch['parts']): T.Group {
  const group = new T.Group();
  for (const p of parts) {
    const model = cloneModel(p.type);
    paintModel(model, p.paint);
    model.position.fromArray(p.p);
    model.rotation.set(...p.r);
    group.add(model);
  }
  return group;
}
/** A sub-assembly about the datum of its root. */
export const branchModel = (branch: PartBranch): T.Group =>
  partModels(placeBranch([], branch, {position: [0, 0, 0], rotation: [0, 0, 0]}).parts);
