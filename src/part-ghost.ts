// See-through copies of parts: what is carried, its symmetric counterparts, and what lies aside. The copies
// share the parts' geometry; their materials are their own and are disposed with them.
import * as T from 'three';
import {placeBranch, type PartBranch} from './assembly-branch.js';
import {dressPart, followPaint, undress, type Dresser} from './dress.js';
import {partModel} from './part-visuals.js';
import {standingDresser, lonelyDresser} from './workshop-livery.js';
import {part} from './catalog.js';
import {disposeMaterial} from './ui-common.js';

/**
 * Turns a part's visual into its ghost: see-through copies of its materials, no shadow, and the paint it will have
 * where it is held.
 */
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
  const craft = standingDresser();
  if (craft) followPaint(visual, craft);
  return visual;
}
export function disposeGhost(ghost: T.Object3D): void {
  ghost.removeFromParent();
  undress(ghost);
  ghost.traverse(m => {
    if (m instanceof T.Mesh) disposeMaterial(m.material);
  });
}
/** The model of a new part in the hand, in the livery it will have where it is held. */
export function carriedModel({type, shape}: Pick<PartBranch['parts'][number], 'type' | 'shape'>): T.Object3D {
  const held = {...part(type), shape},
    model = partModel(held),
    craft = standingDresser() ?? lonelyDresser(held);
  dressPart(model, held, craft);
  return model;
}
/**
 * The models of parts at their own poses, in the livery of the craft on the stand. `painted`: the same parts where
 * they are painted, when that is elsewhere.
 */
export function partModels(
  parts: readonly PartBranch['parts'][number][],
  painted = parts,
  craft: Dresser | null = standingDresser()
): T.Group {
  const group = new T.Group();
  for (const [i, p] of parts.entries()) {
    const model = partModel(p);
    if (craft) dressPart(model, painted[i], craft);
    model.position.fromArray(p.p);
    model.rotation.set(...p.r);
    group.add(model);
  }
  return group;
}
/** A sub-assembly about the datum of its root. */
export const branchModel = (branch: PartBranch): T.Group =>
  partModels(placeBranch([], branch, {position: [0, 0, 0], rotation: [0, 0, 0]}).parts);
