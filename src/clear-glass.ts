// Glass one sees through: a canopy over a cockpit that is modelled. A part model asks for it by the material name
// `Canopy glass` (part-materials.ts). It lets some 70 % of what is behind it through, tinted; what it reflects is as
// bright as on any glass: only its body is thin, not its shine. Drawn after the opaque parts, back faces first.
import * as T from 'three';
import {limited} from './specular-filter.js';

/** Share of the light behind it that comes through, looking straight on. */
const THROUGH = 0.7;
export class ClearGlass extends T.MeshPhysicalMaterial {
  constructor(name = 'Canopy glass', side: T.Side = T.FrontSide) {
    super({
      name,
      side,
      color: new T.Color(0.02, 0.028, 0.03),
      roughness: 0.03,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.35,
      transparent: true,
      opacity: 1 - THROUGH,
      depthWrite: false
    });
  }
  onBeforeCompile(shader: T.WebGLProgramParametersWithUniforms) {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      {
        // Thicker to a slanting look; the reflection stands in front of it all, undimmed.
        float facing = saturate(dot(normal, normalize(vViewPosition)));
        float body = 1.0 - pow(1.0 - clamp(diffuseColor.a, 0.0, 1.0), 1.0 / max(facing, 0.25));
        vec3 shine = max(outgoingLight - totalDiffuse, 0.0);
        // (Lane B: a lamp of the hall mirrored in it is no brighter than on any other surface.)
        ${limited('shine')}
        float glare = clamp(max(shine.r, max(shine.g, shine.b)), 0.0, 1.0);
        diffuseColor.a = clamp(body + glare, 0.0, 1.0);
        outgoingLight = (totalDiffuse * body + shine) / max(diffuseColor.a, 0.02);
      }
      #include <opaque_fragment>`
    );
  }
  customProgramCacheKey() {
    return 'clear-glass';
  }
}
