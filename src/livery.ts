// The material of generated skins, for the module that makes their models (part-visuals.ts), and the names the
// building lanes use of the livery. Data: livery-plan.ts; designs: livery-schemes.ts; the craft's measures:
// livery-frame.ts; uniforms and shader: livery-look.ts, skin-material.ts; dressing a placed part: dress.ts.
import type * as T from 'three';
import {mainRenderQuality} from './scene.js';
import {LiveryLook} from './livery-look.js';
import {skinMaterial} from './dress.js';
import {LIVERY_SCHEMES, schemeLivery} from './livery-schemes.js';
import type {SkinRole} from './shape-mesh.js';

export type {Livery, LiveryColor, LiveryFrame, LiveryMark, LiveryZone} from './livery-plan.js';
export {liveryLook} from './livery-look.js';
let plain: LiveryLook | null = null;
/** White paint without design or lettering: a skin that belongs to no craft yet (a ghost, a card). */
function plainLook(): LiveryLook {
  if (!plain) {
    const scheme = LIVERY_SCHEMES[0];
    plain = new LiveryLook(
      {...schemeLivery(scheme), number: ''},
      {
        axis: 'up',
        origin: [0, 0, 0],
        length: 10,
        width: 1,
        height: 1,
        top: 1,
        span: 1,
        nose: 1,
        split: 0,
        tail: 9,
        bottom: -1,
        finA: 0,
        finH: 0,
        finChord: 0,
        wingA: 0,
        wingS: 0,
        wingChord: 0
      }
    );
    plain.uniforms.zoneCount.value = plain.uniforms.markCount.value = 0;
  }
  return plain;
}
/**
 * The material of a piece of skin before it is dressed: the same instance for every role (the material reads the
 * `tone` zone), so that all pieces of a part can be one mesh.
 */
export function liveryMaterial(_role: SkinRole): T.Material {
  return skinMaterial(plainLook(), mainRenderQuality().tier);
}
