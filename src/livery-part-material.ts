// The paint of loaded part models in a craft's livery: the part's own material (part-materials.ts) with the
// livery laid under its detail. It adds its GLSL behind the markers the base class leaves in the shader, so the
// recipes and the detail of part-materials.ts may change without it.
import type * as T from 'three';
import {PartMaterial} from './part-materials.js';
import type {PaintRole} from './paint.js';
import {LIVERY_UNIFORMS, type LiveryLook} from './livery-look.js';
import {GRAZING, PAINT_FRAGMENT_PARS, PAINT_VERTEX, PAINT_VERTEX_PARS} from './skin-material.js';

const POD_PARS = /* glsl */ `
varying vec3 vPartAt; // in the part's own axes
float podHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 4758.5453); }
`;
const LIVERY_PAINT = /* glsl */ `
float partCoat = 1.0;
{
  Paint paint = liveryPaint(vPaint.xyz, vPaint.w, int(vPaintInfo.x + 0.5) & 15, 1.0);
  if (liveryWet >= 0.0) {
    // (As the skin beside it, skin-material.ts.)
    paint.color = mix(paint.color, vec3(0.05, 0.055, 0.026), (0.3 + 0.55 * liveryWear) * smoothstep(0.0, 0.03, liveryWet) * exp(-liveryWet / 0.2));
    paint.coat = vec4(0.86, 0.0, 0.0, 0.0);
  }
  float around_ = length(vPartAt.xz);
  if ((int(vPaintInfo.x + 0.5) & 15) == 8 && around_ > 0.38 && craftBuild.x > 0.5 && craftBuild.x < 1.5) {
    // The cowl of an engine: skins in rows, screwed along their edges, each of its own gloss; from its joints and its latches
    // below what the engine loses is drawn aft.
    float turn_ = atan(vPartAt.x, vPartAt.z) * around_, py_ = max(fwidth(vPartAt.y), 1e-5), pt_ = max(length(fwidth(vPartAt.xz)), 1e-5);
    vec2 sheet_ = vec2(turn_ / 0.74 + 0.5, vPartAt.y / 0.66), of_ = (sheet_ - floor(sheet_ + 0.5)) * vec2(0.74, 0.66);
    float lot_ = podHash(floor(sheet_)) - 0.5, past_ = smoothstep(0.0, 0.03, liveryWear) * min(1.0, 0.3 + 1.35 * liveryWear);
    vec2 line_ = clamp((vec2(0.0025) - abs(of_)) / vec2(pt_, py_) + 0.5, 0.0, 1.0) * min(vec2(1.0), vec2(0.009) / vec2(pt_, py_));
    vec2 row_ = clamp((vec2(0.004) - abs(abs(of_) - 0.024)) / vec2(pt_, py_) + 0.5, 0.0, 1.0) * min(vec2(1.0), vec2(0.008) / vec2(pt_, py_));
    float dots_ = max(row_.x * step(0.5, fract(vPartAt.y / 0.05)), row_.y * step(0.5, fract(turn_ / 0.05)));
    float lane_ = floor(turn_ / 0.07), drip_ = step(0.7, podHash(vec2(lane_, floor(sheet_.y)))) * (1.0 - pow(abs(fract(turn_ / 0.07) - 0.5) * 2.0, 2.0)) * smoothstep(0.05, 1.0, fract(sheet_.y));
    float low_ = smoothstep(0.35, -0.7, vPaint.w);
    paint.color *= (0.9 + 0.2 * lot_ * (1.0 - liveryInk)) * (1.0 - 0.4 * max(line_.x, line_.y)) * (1.0 - 0.22 * dots_);
    paint.color *= 1.0 - past_ * (0.34 * drip_ * (0.3 + low_) + 0.16 * low_) * vec3(0.75, 0.88, 1.0);
    paint.coat.x += 0.24 * lot_ + 0.2 * past_ * drip_; paint.coat.z *= 1.0 - 0.6 * past_ * max(drip_, low_);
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
    shader.vertexShader = after(
      shader.vertexShader,
      '#include <batching_pars_vertex>',
      PAINT_VERTEX_PARS + 'varying vec3 vPartAt;\n'
    );
    shader.vertexShader = after(
      shader.vertexShader,
      '#include <begin_vertex>',
      PAINT_VERTEX + 'vPartAt = position;\n'
    );
    shader.fragmentShader = after(
      shader.fragmentShader,
      '#include <common>',
      PAINT_FRAGMENT_PARS + LIVERY_UNIFORMS + POD_PARS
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
