// The paint of loaded part models in a craft's livery: the part's own material (part-materials.ts) with the
// livery laid under its detail. It adds its GLSL behind the markers the base class leaves in the shader, so the
// recipes and the detail of part-materials.ts may change without it.
import type * as T from 'three';
import {PartMaterial} from './part-materials.js';
import type {PaintRole} from './paint.js';
import {LIVERY_UNIFORMS, type LiveryLook} from './livery-look.js';
import {GRAZING, PAINT_FRAGMENT_PARS, PAINT_VERTEX, PAINT_VERTEX_PARS} from './skin-material.js';

const LIVERY_PAINT = /* glsl */ `
float partCoat = 1.0;
{
  Paint paint = liveryPaint(vPaint.xyz, vPaint.w, int(vPaintInfo.x + 0.5) & 15, 1.0);
  if (liveryWet >= 0.0) {
    // (As the skin beside it, skin-material.ts.)
    paint.color = mix(paint.color, vec3(0.05, 0.055, 0.026), (0.3 + 0.55 * liveryWear) * smoothstep(0.0, 0.03, liveryWet) * exp(-liveryWet / 0.2));
    paint.coat = vec4(0.86, 0.0, 0.0, 0.0);
  }
  float soot = paintSoot(vPaint.xyz, 0.5) * mix(0.35, 1.5, liveryWear);
  diffuseColor.rgb *= mix(paint.color, vec3(0.02, 0.018, 0.016), clamp(soot, 0.0, 0.75));
  roughnessFactor = mix(paint.coat.x, 0.9, soot * 0.7);
  metalnessFactor = paint.coat.y * (1.0 - 0.7 * soot);
  partCoat = paint.coat.z * (1.0 - soot);
}
`;
/** A part's body paint: the whole design by the place in the craft. Its mesh must be hung in paint space (dress.ts). */
export class LiveryPartMaterial extends PartMaterial {
  look: LiveryLook | null = null;
  onBeforeCompile(shader: T.WebGLProgramParametersWithUniforms) {
    super.onBeforeCompile(shader);
    if (!this.look) return;
    Object.assign(shader.uniforms, this.look.uniforms);
    const after = (source: string, marker: string, code: string) => {
      if (!source.includes(marker)) throw Error('塗装を入れる場所がありません: ' + marker);
      return source.replace(marker, marker + '\n' + code);
    };
    shader.vertexShader = after(shader.vertexShader, '#include <batching_pars_vertex>', PAINT_VERTEX_PARS);
    shader.vertexShader = after(shader.vertexShader, '#include <begin_vertex>', PAINT_VERTEX);
    shader.fragmentShader = after(
      shader.fragmentShader,
      '#include <common>',
      PAINT_FRAGMENT_PARS + LIVERY_UNIFORMS
    );
    // Before the part's own detail, which darkens seams and dulls worn edges on whatever paint there is.
    shader.fragmentShader = after(shader.fragmentShader, '#include <normal_fragment_maps>', LIVERY_PAINT);
    shader.fragmentShader = after(
      shader.fragmentShader,
      '#include <lights_physical_fragment>',
      '#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= partCoat;\n#endif' + GRAZING
    );
  }
  customProgramCacheKey() {
    return super.customProgramCacheKey() + '-livery';
  }
  copy(source: T.MeshPhysicalMaterial) {
    super.copy(source);
    if (source instanceof LiveryPartMaterial) this.look = source.look;
    return this;
  }
}
/**
 * A shared part material as a livery wears it. `as` is the role it plays there: `body` shows the whole design;
 * `accent` and `trim` take the colour and the coat of that slot; foil stays foil.
 */
export function liveryVariant(base: PartMaterial, look: LiveryLook, as: PaintRole): PartMaterial {
  if (as === 'body') {
    const material = new LiveryPartMaterial();
    material.copy(base);
    material.look = look;
    // The colour is the design's; the material's own only tints it (a wreck is darker).
    material.color.setRGB(1, 1, 1);
    if (base.clearcoat) material.clearcoat = 1;
    return material;
  }
  const material = base.clone();
  if (as === 'foil') return material;
  const slot = as === 'accent' ? 2 : 1,
    coat = look.uniforms.liveryCoat.value[slot];
  material.color.setRGB(...look.uniforms.liveryColor.value[slot].toArray());
  material.roughness = coat.x;
  material.metalness = coat.y;
  if (base.clearcoat) material.clearcoat = coat.z;
  return material;
}
