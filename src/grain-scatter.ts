// Grains out of a tank that was knocked open, and that nobody lights: a cloud of dark red sparks that drifts apart. One call.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import type {RenderTier} from './render-quality.js';

const COUNT: Record<RenderTier, number> = {low: 140, medium: 300, high: 700};
/** Seconds until the last of them is lost to the eye. */
export const SCATTER_LASTS = 45;
/** How far (m) a grain that left with 1 m/s has come: on and on in space, soon held by air of this density against home's. */
export const scatterWay = (age: number, thick: number): number => {
  const drag = 1.6 * Math.min(2, Math.sqrt(Math.max(0, thick)));
  return drag > 0.02 ? (1 - Math.exp(-drag * age)) / drag : age;
};
const vertexShader = /* glsl */ `
attribute vec3 way;
attribute float seed;
uniform float uWay;
uniform float uFall;
uniform vec3 uUp;
uniform float uPixels;
uniform float uLeft;
varying float vLight;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec3 at = position + way * uWay - uUp * uFall * (.5 + seed);
  vec4 mv = modelViewMatrix * vec4(at, 1.);
  gl_Position = projectionMatrix * mv;
  // A few centimetres of grains together; never less than a pixel and a half, and fainter then.
  float size = uPixels * (.03 + .05 * seed) / max(.1, -mv.z), least = 1.6;
  gl_PointSize = clamp(size, least, 22.);
  vLight = min(1., .25 + size / least) * (.35 + 1.3 * seed * seed) * smoothstep(0., .25, uLeft - .6 * seed);
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */ `
uniform float uGain;
varying float vLight;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float r = length(gl_PointCoord - .5) * 2.;
  gl_FragColor = vec4(vec3(1.5, .035, .01) * vLight * uGain * (1. - smoothstep(.2, 1., r)), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export class GrainScatter {
  readonly points: T.Points<T.BufferGeometry, T.ShaderMaterial>;
  private age = Infinity;
  private fallen = 0;
  /** Opened in this very frame, at the place it has at its end. */
  private opened = false;
  private readonly velocity = new T.Vector3();
  constructor(tier: RenderTier) {
    const count = COUNT[tier],
      at = new Float32Array(count * 3),
      way = new Float32Array(count * 3),
      seed = new Float32Array(count),
      v = new T.Vector3();
    for (let i = 0; i < count; i++) {
      v.randomDirection().multiplyScalar(0.9 * Math.cbrt(Math.random()));
      v.toArray(at, 3 * i);
      // Most go slowly, a few fast.
      v.randomDirection().multiplyScalar(0.4 + 5 * Math.random() ** 2.5);
      v.toArray(way, 3 * i);
      seed[i] = Math.random();
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(at, 3));
    geometry.setAttribute('way', new T.BufferAttribute(way, 3));
    geometry.setAttribute('seed', new T.BufferAttribute(seed, 1));
    this.points = new T.Points(
      geometry,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        ...ADDED_LIGHT,
        uniforms: {
          uWay: {value: 0},
          uFall: {value: 0},
          uUp: {value: new T.Vector3(0, 1, 0)},
          uPixels: {value: 1000},
          uLeft: {value: 1},
          uGain: {value: 1}
        },
        vertexShader,
        fragmentShader
      })
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    this.points.visible = false;
  }
  /** A tank has been knocked open here. (Another one while they still fly: the newer is shown.) */
  open(at: T.Vector3, velocity: T.Vector3): void {
    this.points.position.copy(at);
    this.velocity.copy(velocity);
    this.age = this.fallen = 0;
    this.opened = true;
  }
  /** `pull`: gravity there (m/s²), towards `-up`; `air`: how the air goes; `thick` against home's at the sea. */
  update(
    step: number,
    {
      up,
      pull,
      air,
      thick,
      pixels,
      gain
    }: {
      up: T.Vector3;
      pull: number;
      air: T.Vector3;
      thick: number;
      pixels: number;
      gain: number;
    }
  ): void {
    const dt = this.opened ? 0 : step;
    this.opened = false;
    this.age += dt;
    this.points.visible = this.age < SCATTER_LASTS;
    if (!this.points.visible) return;
    // In space they fall as the craft does; air takes them along, and they sink in it like embers.
    const held = 1 - Math.exp(-2 * Math.min(1, 6 * Math.sqrt(thick)) * dt);
    this.velocity.addScaledVector(up, -pull * dt * (thick > 1e-4 ? 0 : 1)).lerp(air, held);
    this.points.position.addScaledVector(this.velocity, dt);
    this.fallen += dt * Math.min(2.5, 25 * thick);
    const u = this.points.material.uniforms;
    u.uWay.value = scatterWay(this.age, thick);
    u.uFall.value = this.fallen;
    u.uUp.value.copy(up);
    u.uPixels.value = pixels;
    u.uLeft.value = 1 - this.age / SCATTER_LASTS;
    u.uGain.value = gain;
  }
  clear(): void {
    this.age = Infinity;
    this.points.visible = false;
  }
}
