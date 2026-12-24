// The hall steps aside for the craft: whatever of it stands between the camera and the craft is not drawn where it
// would cover the craft, with a narrow soft edge round that. What stands right before the lens goes whole. Everything
// else beside and behind the craft stays, so the hall does not change while the view is inside it.
import {Matrix4, Vector3, type Box3, type Camera, type Material} from 'three';
/** The craft's box in the hall, and the camera's place: a box of no size clears nothing. */
export interface ClearView {
  low: {value: Vector3};
  high: {value: Vector3};
  /** From the camera's axes to the hall's. */
  eye: {value: Matrix4};
}
export const clearView = (): ClearView => ({
  low: {value: new Vector3()},
  high: {value: new Vector3()},
  eye: {value: new Matrix4()}
});
export function lookAtCraft(view: ClearView, bounds: Box3, camera: Camera): void {
  if (bounds.isEmpty()) {
    view.low.value.set(0, 0, 0);
    view.high.value.set(0, 0, 0);
    return;
  }
  view.low.value.copy(bounds.min);
  view.high.value.copy(bounds.max);
  view.eye.value.copy(camera.matrixWorld);
}
const VERTEX = '#include <project_vertex>\nvClear = mvPosition.xyz;',
  PARS = /* glsl */ `
varying vec3 vClear;
uniform vec3 clearLow, clearHigh;
uniform mat4 clearEye;
// Whether the line from the eye through this point meets the craft's box, grown by a margin, behind the point.
bool clearBefore(vec3 eye, vec3 way, float margin) {
  vec3 a = (clearLow - margin - eye) / way, b = (clearHigh + margin - eye) / way,
    near = min(a, b), far = max(a, b);
  float from = max(max(near.x, near.y), near.z), to = min(min(far.x, far.y), far.z);
  return to > 0.0 && from <= to && 1.0 < 0.5 * (max(from, 0.0) + to);
}`,
  FRAGMENT = /* glsl */ `
  if (clearHigh.y > clearLow.y) {
    vec3 eye = clearEye[3].xyz, way = mat3(clearEye) * vClear;
    way += vec3(equal(way, vec3(0.0))) * 1e-6;
    float clearAway = clearBefore(eye, way, 0.45) ? 1.0 : clearBefore(eye, way, 0.7) ? 0.5 : 0.0,
      clearFar = distance(eye, 0.5 * (clearLow + clearHigh)),
      // What stands right before the lens fills the picture wherever the craft is: it steps aside whole.
      clearLens = min(0.5 * clearFar, 9.0);
    clearAway = max(clearAway, 1.0 - smoothstep(0.75 * clearLens, clearLens, length(vClear)));
    if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < clearAway) discard;
  }`;
/** Gives a material of the hall this behaviour, over what it does already. */
export function stepsAside<M extends Material>(material: M, view: ClearView): M {
  const compile = material.onBeforeCompile,
    key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.clearLow = view.low;
    shader.uniforms.clearHigh = view.high;
    shader.uniforms.clearEye = view.eye;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClear;')
      .replace('#include <project_vertex>', VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>' + PARS)
      .replace('#include <logdepthbuf_fragment>', '#include <logdepthbuf_fragment>' + FRAGMENT);
  };
  material.customProgramCacheKey = () => key + '|clear-view';
  return material;
}
