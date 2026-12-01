// Re-entry visuals driven by the thermal model's readings: a plasma sheath around the vessel (a hot shell
// hugging the windward side and a fainter bow shock, both streaming into a wake behind it) and the glow of
// hot parts. Nothing here feeds back into the flight.
//  - The sheath is one additive draw call: two shells of revolution about the airflow, shaped in the vertex
//    shader around the vessel's extent, brightest where a shell is seen edge-on (a thin glowing layer).
//  - Part models share their materials, so a hot part gets its own clones with an emissive ramp while it
//    glows and the shared ones back when it has cooled.
import * as T from 'three';
import {fxNoiseTexture} from './fx-noise.js';

const vertexShader = /* glsl */ `
attribute float shell;
uniform float uBody;   // fraction of the length the vessel itself takes
uniform float uTime;
varying float vAlong;
varying float vShell;
varying float vFacing;
varying vec2 vUv;
#include <common>
#include <logdepthbuf_pars_vertex>
float radius(float t, float s) {
  float nose = sqrt(clamp((t - .012 * (1. - s)) / (.55 * uBody), 0., 1.));
  float hull = 1.0 * nose * mix(1., .5, smoothstep(uBody, 1., t));
  float shock = 1.2 * sqrt(t / (.55 * uBody));
  return mix(hull, shock, s);
}
void main() {
  float t = -position.y;
  float r = radius(t, shell), slope = (radius(t + .01, shell) - r) / .01;
  r *= 1. + .02 * sin(t * 37. - uTime * 23.);
  vec4 mv = modelViewMatrix * vec4(position.x * r, position.y, position.z * r, 1.);
  vec3 normal = normalize(normalMatrix * vec3(position.x, slope, position.z));
  vFacing = abs(dot(normal, normalize(mv.xyz)));
  vAlong = t;
  vShell = shell;
  vUv = uv;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */ `
uniform sampler2D uNoise;
uniform float uBody;
uniform float uTime;
uniform float uHeat;
uniform float uGain;
uniform float uFast;   // 0 slow, orange entry … 1 fast, blue-white entry
varying float vAlong;
varying float vShell;
varying float vFacing;
varying vec2 vUv;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  // Multisampling extrapolates varyings past a triangle's edge.
  float t = clamp(vAlong, 0., 1.);
  // Streamers: long streaks torn back along the flow, mostly dark between them.
  float coarse = texture2D(uNoise, vec2(vUv.x * 6., t * .7 - uTime * 3.)).r;
  float fine = texture2D(uNoise, vec2(vUv.x * 17. + .37, t * 1.3 - uTime * 7.)).g;
  float streak = coarse * fine * 2.4;
  streak *= streak;
  // A thin glowing layer is brightest where the view grazes it.
  float graze = 1. - clamp(vFacing, 0., 1.), limb = graze * graze;
  float body = smoothstep(0., uBody, t);
  vec3 color;
  if (vShell < .5) {
    vec3 hot = mix(vec3(7., 3.3, 1.4), vec3(5., 6., 9.), uFast);
    vec3 warm = mix(vec3(5., 1.5, .3), vec3(4., 2., 3.2), uFast);
    vec3 ember = mix(vec3(2.4, .45, .1), vec3(1.6, .6, 1.3), uFast);
    float nose = exp(-t / (.22 * uBody));
    float wake = 1. - smoothstep(.1, .85, t);
    color = mix(mix(hot, warm, smoothstep(0., .8, body)), ember, smoothstep(uBody, uBody + .5 * (1. - uBody), t));
    color *= nose * (.05 + 1.3 * limb) * (.75 + .5 * streak) + wake * wake * streak * streak * (.05 + .38 * graze);
  } else {
    vec3 shock = mix(vec3(4., 1.7, .8), vec3(2.4, 3., 4.6), uFast);
    color = shock * exp(-t / (.3 * uBody)) * limb * limb * (.7 + .6 * streak) * (1. - smoothstep(.5 * uBody, 1.4 * uBody, t));
  }
  color *= 1. - smoothstep(.6, 1., t);
  gl_FragColor = vec4(color * uHeat * uGain * (.92 + .08 * sin(uTime * 61.)), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RINGS = 40,
  SEGMENTS = 56;
const Y = new T.Vector3(0, 1, 0);
export class ReentrySheath {
  readonly mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  private readonly uniforms = {
    uNoise: {value: fxNoiseTexture()},
    uBody: {value: 0.3},
    uTime: {value: 0},
    uHeat: {value: 0},
    uGain: {value: 1},
    uFast: {value: 0}
  };
  constructor() {
    const positions: number[] = [],
      uvs: number[] = [],
      shells: number[] = [],
      indices: number[] = [];
    for (let shell = 0; shell < 2; shell++) {
      const base = positions.length / 3;
      for (let ring = 0; ring <= RINGS; ring++) {
        // Rings crowd toward the nose, where the profile curves.
        const t = (ring / RINGS) ** 2.2;
        for (let segment = 0; segment <= SEGMENTS; segment++) {
          const angle = (segment / SEGMENTS) * Math.PI * 2;
          positions.push(Math.cos(angle), -t, Math.sin(angle));
          uvs.push(segment / SEGMENTS, t);
          shells.push(shell);
        }
      }
      for (let ring = 0; ring < RINGS; ring++)
        for (let segment = 0; segment < SEGMENTS; segment++) {
          const a = base + ring * (SEGMENTS + 1) + segment,
            b = a + SEGMENTS + 1;
          indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('shell', new T.Float32BufferAttribute(shells, 1));
    geometry.setIndex(indices);
    this.mesh = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        // Only the far half of each shell: the plasma wraps behind the vessel, which stays solid in front
        // of it (the near half, added over the hull, made fins look translucent).
        side: T.BackSide,
        blending: T.AdditiveBlending
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }
  /**
   * Wraps the sheath around a vessel: `center` (scene) is a point on the axis through the vessel,
   * `direction` the unit velocity relative to the air, `front`/`back` how far the vessel reaches up- and
   * downstream of the centre and `radius` across the flow (m). `heat` is 0–1, `speed` in m/s.
   */
  update(
    center: T.Vector3,
    direction: T.Vector3,
    front: number,
    back: number,
    radius: number,
    heat: number,
    speed: number,
    time: number,
    gain = 1
  ): void {
    this.mesh.visible = heat > 0.01;
    if (!this.mesh.visible) return;
    const standoff = 0.22 * radius + 0.15,
      body = front + back + standoff,
      length = body + radius * (4 + 6 * heat);
    this.mesh.position.copy(center).addScaledVector(direction, front + standoff);
    this.mesh.quaternion.setFromUnitVectors(Y, direction);
    this.mesh.scale.set(radius, length, radius);
    this.uniforms.uBody.value = body / length;
    this.uniforms.uTime.value = time % 512;
    this.uniforms.uHeat.value = heat;
    this.uniforms.uGain.value = gain;
    this.uniforms.uFast.value = T.MathUtils.smoothstep(speed, 3500, 7500);
  }
  hide(): void {
    this.mesh.visible = false;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Visible heat of a surface: 0 below a dull red, 1 at white heat, for a temperature in K. */
export function incandescence(temperature: number): number {
  return T.MathUtils.clamp((temperature - 750) / 950, 0, 1);
}
/** Emitted colour (linear HDR) of a surface at incandescence `level` (0–1). */
export function incandescentColor(level: number, target: T.Color): T.Color {
  const power = 0.25 + 5.5 * level * level;
  return target.setRGB(power, power * (0.16 + 0.6 * level), power * (0.02 + 0.45 * level * level));
}

type GlowEntry = {mesh: T.Mesh; original: T.Material | T.Material[]; hot: T.MeshStandardMaterial[]};
const glowing = new Map<T.Object3D, GlowEntry[]>();
const scratch = new T.Color();
function dropGlow(object: T.Object3D, restore: boolean): void {
  const entries = glowing.get(object);
  if (!entries) return;
  for (const e of entries) {
    if (restore) e.mesh.material = e.original;
    for (const m of e.hot) m.dispose();
  }
  glowing.delete(object);
}
/**
 * Makes a part's object glow at incandescence `level` (0–1), or gives it its shared materials back at 0.
 * A wreck (tinted by failure-visuals, which replaced the materials) keeps its tint and stops glowing.
 */
export function setPartGlow(object: T.Object3D, level: number): void {
  if (object.userData.wreckTinted) {
    dropGlow(object, false);
    return;
  }
  if (level < 0.02) {
    dropGlow(object, true);
    return;
  }
  let entries = glowing.get(object);
  if (!entries) {
    entries = [];
    object.traverse(o => {
      if (!(o instanceof T.Mesh) || !o.userData.sharedAsset) return;
      const original: T.Material | T.Material[] = o.material,
        hot: T.MeshStandardMaterial[] = [],
        clone = (m: T.Material) => {
          if (!(m instanceof T.MeshStandardMaterial)) return m;
          const copy = m.clone();
          copy.emissiveMap = null;
          hot.push(copy);
          return copy;
        };
      o.material = Array.isArray(original) ? original.map(clone) : clone(original);
      if (hot.length) entries?.push({mesh: o, original, hot});
      else o.material = original;
    });
    glowing.set(object, entries);
  }
  incandescentColor(level, scratch);
  for (const e of entries)
    for (const m of e.hot) {
      m.emissive.copy(scratch);
      m.emissiveIntensity = 1;
    }
}
/** Ends every glow (the craft's objects are about to be rebuilt or the flight is over). */
export function clearPartGlow(): void {
  for (const object of [...glowing.keys()]) dropGlow(object, !object.userData.wreckTinted);
}
