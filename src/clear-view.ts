// The hall steps aside for the craft: where a column, a beam, a window or a piece of equipment stands between
// the camera and the craft, its pixels over the craft dissolve, with a soft edge around it. What stands right
// before the lens dissolves whole. Everything else beside and behind the craft stays, so the hall does not change while the view is inside it.
import {Box3, Sphere, Vector4, type Camera, type Material} from 'three';
/** The craft in the camera's own axes: its middle and its radius; radius 0 clears nothing. */
export type ClearView = {value: Vector4};
export const clearView = (): ClearView => ({value: new Vector4(0, 0, -1, 0)});
const sphere = new Sphere();
export function lookAtCraft(view: ClearView, bounds: Box3, camera: Camera): void {
  if (bounds.isEmpty()) {
    view.value.w = 0;
    return;
  }
  bounds.getBoundingSphere(sphere);
  sphere.center.applyMatrix4(camera.matrixWorldInverse);
  view.value.set(sphere.center.x, sphere.center.y, sphere.center.z, sphere.radius);
}
const VERTEX = '#include <project_vertex>\nvClear = mvPosition.xyz;',
  FRAGMENT = /* glsl */ `
  if (clearCraft.w > 0.0) {
    // How far along the way to the craft this is (1: beside its middle), and how far off that line, as the
    // eye sees it: 1 at the craft's outline.
    float clearFar = length(clearCraft.xyz),
      clearAlong = dot(vClear, clearCraft.xyz) / (clearFar * clearFar),
      clearOff = length(vClear - clearCraft.xyz * clearAlong) / (clearCraft.w * max(clearAlong, 1e-3)),
      clearNear = 1.0 - clamp(clearCraft.w / clearFar, 0.0, 0.9),
      clearAway = (1.0 - smoothstep(0.92 * clearNear, clearNear, clearAlong)) * (1.0 - smoothstep(1.0, 1.35, clearOff)),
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
    shader.uniforms.clearCraft = view;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClear;')
      .replace('#include <project_vertex>', VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClear;\nuniform vec4 clearCraft;')
      .replace('#include <logdepthbuf_fragment>', '#include <logdepthbuf_fragment>' + FRAGMENT);
  };
  material.customProgramCacheKey = () => key + '|clear-view';
  return material;
}
