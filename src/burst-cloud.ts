// What grains that go off leave in air (grain-burst.ts): a ball of fire that takes minutes to climb, the cloud it draws up
// after it, a skirt of dust along the ground and the front of the blast running outwards. It stands on its world and turns with
// it, and is drawn from its age alone, so that it is right in fast time, seen from the ground and from orbit. Three calls.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import {fxNoiseTexture} from './fx-noise.js';
import type {RenderTier} from './render-quality.js';
import {CLOUD_LASTS, cloudRisen, cloudSize, fireballRadius, fireballSeconds} from './grain-burst.js';

const PUFFS: Record<RenderTier, number> = {low: 56, medium: 130, high: 240};
/** Which share of the puffs are cap and stem; the rest is the skirt. */
const CAP = 0.58,
  STEM = 0.24;
const puffVertex = /* glsl */ `
attribute vec4 place; // middle and size
attribute vec3 look;  // heat, seed, opacity
varying vec2 vAt;
varying vec3 vLook;
varying vec3 vOut;
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 uHeart;
void main() {
  vAt = uv * 2. - 1.;
  vLook = look;
  vOut = normalize((modelViewMatrix * vec4(place.xyz - uHeart, 0.)).xyz + 1e-4);
  vec4 mv = modelViewMatrix * vec4(place.xyz, 1.);
  float turn = look.y * 6.2832;
  mv.xy += mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * vAt * place.w;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const puffFragment = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uSunAt;   // towards the sun, as the eye sees it
uniform vec3 uSun;
uniform vec3 uSky;
uniform float uGain;
varying vec2 vAt;
varying vec3 vLook;
varying vec3 vOut;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float r2 = dot(vAt, vAt);
  if (r2 > 1.) discard;
  vec4 big = texture2D(uNoise, vAt * .21 + vLook.y * vec2(3.1, 7.7)), fine = texture2D(uNoise, vAt * .55 + vLook.y * vec2(5.3, 1.9));
  float lump = big.b * .65 + fine.b * .35;
  float body = smoothstep(.05, .42, (1. - r2) * (.45 + 1.1 * lump));
  if (body < .01) discard;
  float turn = vLook.y * 6.2832;
  vec2 flat_ = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * vAt;
  vec3 own = vec3(flat_, sqrt(max(0., 1. - r2)));
  vec3 normal = normalize(own * .75 + vOut + (vec3(big.r, fine.r, big.g) - .5) * .7);
  float lit = clamp(dot(normal, uSunAt) * .62 + .38, 0., 1.);
  vec3 grey = vec3(.6, .56, .52) * (.55 + .6 * lump);
  vec3 color = grey * (uSun * lit * lit + uSky);
  // The fire within shows in the creases for as long as it is hot: white, yellow, a dull red.
  float hot = vLook.x * (.45 + 1.1 * (1. - lump));
  color += uGain * mix(vec3(1.4, .16, .02), vec3(7., 3.6, 1.4), clamp(hot, 0., 1.)) * hot * hot;
  gl_FragColor = vec4(color, body * vLook.z);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const ballVertex = /* glsl */ `
varying vec3 vPlace;
varying float vRim;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vPlace = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  vRim = abs(dot(normalize(normalMatrix * normal), normalize(mv.xyz)));
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const ballFragment = /* glsl */ `
uniform sampler2D uNoise;
uniform float uHeat;
uniform float uAge;
uniform float uGain;
uniform float uFade;
varying vec3 vPlace;
varying float vRim;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec2 q = vPlace.xz * .35 + vPlace.y * vec2(.21, .13);
  float n = texture2D(uNoise, q + vec2(0., uAge * .003)).b * .6 + texture2D(uNoise, q * 2.7 - uAge * .004).b * .4;
  float h = clamp(uHeat * (1.25 - .75 * n * (1. - uHeat)), 0., 1.);
  vec3 color = h > .6 ? mix(vec3(7., 3.4, 1.), vec3(15., 13.6, 12.), (h - .6) / .4) : mix(vec3(.25, .02, .004), vec3(7., 3.4, 1.), h / .6);
  gl_FragColor = vec4(color * uGain, uFade * (gl_FrontFacing ? smoothstep(.0, .35, vRim) : .9));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const frontFragment = /* glsl */ `
uniform float uStrength;
varying vec3 vPlace;
varying float vRim;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  // (Only near the ground, where the air is thick; above it runs out.)
  gl_FragColor = vec4(vec3(.85, .92, 1.) * uStrength * pow(1. - vRim, 5.) * smoothstep(-.02, .04, vPlace.y) * (1. - smoothstep(.04, .3, vPlace.y)), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
/** What the eye sees that is in the fire or in the dust under it: next to nothing, for minutes. */
const fogFragment = /* glsl */ `
uniform vec4 uFog;
void main() {
  gl_FragColor = uFog;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export interface CloudView {
  /** The cloud's foot in the scene, and up there. */
  foot: T.Vector3;
  up: T.Vector3;
  /** How high (m) over the foot it went off, and where the air of its world ends. */
  height: number;
  top: number;
  kt: number;
  /** s. */
  age: number;
  camera: T.Camera;
  sunward: T.Vector3;
  sun: T.Color;
  sky: T.Color;
  gain: number;
}
/** Evenly spread, whatever their number: a few by chance alone made a lopsided cloud. */
const EVEN = [0.61803399, 0.7548777, 0.5698403, 0.8191725];
const seedOf = (i: number, k: number): number => (0.5 + (i + 1) * EVEN[k]) % 1;
interface Puff {
  x: number;
  y: number;
  z: number;
  size: number;
  heat: number;
  seed: number;
  opacity: number;
  far: number;
}
/** Where the puffs of a cloud of this age are, in metres over its foot. */
export function puffsOf(
  count: number,
  {kt, age, height, top}: Pick<CloudView, 'kt' | 'age' | 'height' | 'top'>
): Puff[] {
  const fire = fireballRadius(kt),
    whole = cloudSize(kt, top),
    risen = cloudRisen(age),
    grown = Math.sqrt(risen),
    head = height + (Math.max(whole.height, height + fire) - height) * risen,
    wide = 0.85 * fire + Math.max(0, whole.radius - 0.85 * fire) * grown,
    hot = Math.exp(-age / (2.2 * fireballSeconds(kt))),
    // Not before the fire is no longer white, and gone at last.
    shown =
      T.MathUtils.smoothstep(age, 0.25 * fireballSeconds(kt), 1.2 * fireballSeconds(kt)) *
      (1 - T.MathUtils.smoothstep(age, 0.45 * CLOUD_LASTS, CLOUD_LASTS)),
    grounded = 1 - T.MathUtils.smoothstep(height, 0.8 * fire, 2.5 * fire),
    caps = Math.round(count * CAP),
    stems = Math.round(count * STEM);
  return Array.from({length: count}, (_, i): Puff => {
    const [a, b, c, d] = [0, 1, 2, 3].map(k => seedOf(i, k)),
      round = 2 * Math.PI * a;
    if (i < caps) {
      // A ring that rolls: up in the middle, down at the rim. It flattens where the air grows thin.
      const roll = 2 * Math.PI * b - (age / (4 + 0.05 * fire ** 0.7)) * 0.9 * Math.exp(-age / 160),
        minor = 0.42 * wide * Math.sqrt(0.25 + 0.75 * c),
        out = 0.52 * wide + minor * Math.cos(roll),
        size = wide * (0.23 + 0.17 * d);
      return {
        x: out * Math.cos(round),
        z: out * Math.sin(round),
        // (Where the air ends it can only spread.)
        y: Math.min(head + minor * Math.sin(roll) * (0.95 - 0.45 * risen), 1.02 * top - 0.9 * size),
        size,
        heat: hot * (0.6 + 0.6 * (1 - c)),
        seed: b,
        opacity: shown * 0.96,
        far: 0
      };
    }
    if (i < caps + stems) {
      const at = (i - caps + b) / stems,
        waist = 0.17 * wide * (0.75 + 1.5 * (at - 0.45) ** 2 * 2),
        out = waist * 0.6 * Math.sqrt(c),
        size = waist * (0.9 + 0.4 * d) + 0.02 * head;
      return {
        x: out * Math.cos(round),
        z: out * Math.sin(round),
        y: Math.min(head * at, 1.02 * top - size),
        size,
        heat: hot * 0.6 * at,
        seed: d,
        opacity: shown * 0.92 * Math.max(grounded, T.MathUtils.smoothstep(at, 0.35, 0.8)),
        far: 0
      };
    }
    const out = (0.9 * fire + 0.75 * wide * grown) * (0.55 + 0.45 * c);
    return {
      x: out * Math.cos(round),
      z: out * Math.sin(round),
      y: 0.05 * wide * (0.6 + b),
      size: 0.17 * wide * (0.7 + 0.6 * d),
      heat: hot * 0.35,
      seed: a,
      opacity: shown * 0.55 * grounded * (1 - 0.6 * risen),
      far: 0
    };
  });
}
export class BurstCloud {
  readonly group = new T.Group();
  private readonly puffs: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>;
  private readonly ball: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  private readonly front: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  private readonly fog: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>;
  private readonly count: number;
  constructor(tier: RenderTier) {
    const count = (this.count = PUFFS[tier]),
      quad = new T.PlaneGeometry(1, 1),
      geometry = new T.InstancedBufferGeometry(),
      soft = {transparent: true, depthWrite: false},
      noise = {value: fxNoiseTexture()};
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    geometry.setAttribute('place', new T.InstancedBufferAttribute(new Float32Array(count * 4), 4));
    geometry.setAttribute('look', new T.InstancedBufferAttribute(new Float32Array(count * 3), 3));
    this.puffs = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        ...soft,
        uniforms: {
          uNoise: noise,
          uHeart: {value: new T.Vector3()},
          uSunAt: {value: new T.Vector3(0, 1, 0)},
          uSun: {value: new T.Color()},
          uSky: {value: new T.Color()},
          uGain: {value: 1}
        },
        vertexShader: puffVertex,
        fragmentShader: puffFragment
      })
    );
    this.ball = new T.Mesh(
      new T.SphereGeometry(1, 48, 32),
      new T.ShaderMaterial({
        ...soft,
        uniforms: {
          uNoise: noise,
          uHeat: {value: 1},
          uAge: {value: 0},
          uGain: {value: 1},
          uFade: {value: 1}
        },
        side: T.DoubleSide,
        vertexShader: ballVertex,
        fragmentShader: ballFragment
      })
    );
    this.front = new T.Mesh(
      new T.SphereGeometry(1, 96, 32, 0, 2 * Math.PI, 0, 0.6 * Math.PI),
      new T.ShaderMaterial({
        ...soft,
        ...ADDED_LIGHT,
        side: T.DoubleSide,
        uniforms: {uStrength: {value: 0}},
        vertexShader: ballVertex,
        fragmentShader: frontFragment
      })
    );
    this.fog = new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        ...soft,
        depthTest: false,
        uniforms: {uFog: {value: new T.Vector4()}},
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
        fragmentShader: fogFragment
      })
    );
    this.fog.renderOrder = 9;
    this.ball.renderOrder = 3;
    this.puffs.renderOrder = 4;
    this.front.renderOrder = 5;
    this.group.add(this.puffs, this.ball, this.front, this.fog);
    for (const o of this.group.children) o.frustumCulled = false;
    this.group.visible = false;
  }
  hide(): void {
    this.group.visible = false;
  }
  /** Draws the cloud as it is at this age. */
  show(v: CloudView): void {
    this.group.visible = v.age >= 0 && v.age < CLOUD_LASTS;
    if (!this.group.visible) return;
    this.group.position.copy(v.foot);
    this.group.quaternion.setFromUnitVectors(UP, v.up);
    this.group.updateMatrixWorld(true);
    const {kt, age, height, top} = v,
      fire = fireballRadius(kt),
      burns = fireballSeconds(kt),
      eye = this.group.worldToLocal(v.camera.position.clone()),
      puffs = puffsOf(this.count, v);
    for (const p of puffs) p.far = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
    puffs.sort((a, b) => b.far - a.far);
    const {place, look} = this.puffs.geometry.attributes;
    let heart = 0;
    for (const [i, p] of puffs.entries()) {
      // (One that the eye is in would fill the picture: it goes.)
      const near = T.MathUtils.smoothstep(p.far, 0.4 * p.size, 1.3 * p.size);
      place.setXYZW(i, p.x, p.y, p.z, p.size);
      look.setXYZ(i, p.heat, p.seed, p.opacity * near);
      heart = Math.max(heart, p.y);
    }
    place.needsUpdate = look.needsUpdate = true;
    const u = this.puffs.material.uniforms;
    u.uHeart.value.set(0, 0.7 * heart, 0);
    u.uSunAt.value.copy(v.sunward).transformDirection(v.camera.matrixWorldInverse);
    u.uSun.value.copy(v.sun);
    u.uSky.value.copy(v.sky);
    u.uGain.value = v.gain;
    this.puffs.visible = age > 0.2 * burns;
    // The ball: there at once, full size in a third of its time, then it climbs and goes out in the cloud.
    const ball = this.ball.material.uniforms,
      size = cloudSize(kt, top).height,
      climbs = Math.max(0, Math.max(size, height + fire) - height) * cloudRisen(age);
    this.ball.visible = age < 2.6 * burns;
    this.ball.scale.setScalar(fire * Math.min(1, 0.25 + 0.75 * Math.cbrt((3 * age) / burns)));
    this.ball.position.set(0, height + climbs, 0);
    ball.uHeat.value = Math.exp((-0.9 * age) / burns);
    ball.uAge.value = age;
    // (From within it is no glare but a glowing fog.)
    ball.uGain.value = v.gain * (eye.distanceTo(this.ball.position) < this.ball.scale.x ? 0.05 : 1);
    ball.uFade.value = 1 - T.MathUtils.smoothstep(age, 1.1 * burns, 2.6 * burns);
    // In the fire, and then in the dust that it leaves on the ground.
    const inFire = 1 - T.MathUtils.smoothstep(eye.distanceTo(this.ball.position) / this.ball.scale.x, 0.7, 1),
      flat = Math.hypot(eye.x, eye.z) / (1.6 * fire),
      dust =
        (1 - T.MathUtils.smoothstep(flat, 0.6, 1)) *
        (1 - T.MathUtils.smoothstep(eye.y, 0.3 * fire, 0.9 * fire)) *
        (1 - T.MathUtils.smoothstep(height, 0.6 * fire, 1.5 * fire)),
      thick = Math.min(1, age / 0.6) * Math.max(inFire * ball.uFade.value, dust * Math.exp(-age / 260)),
      hot = Math.exp((-1.4 * age) / burns),
      fog: T.Vector4 = this.fog.material.uniforms.uFog.value;
    this.fog.visible = thick > 0.01;
    fog.set(
      0.5 * hot + 0.2 * (v.sky.r + 0.2 * v.sun.r),
      0.17 * hot + 0.17 * (v.sky.g + 0.2 * v.sun.g),
      0.04 * hot + 0.13 * (v.sky.b + 0.2 * v.sun.b),
      0.94 * thick
    );
    // The front goes with the sound, seen as far as it lifts the haze.
    const reach = 340 * age,
      seen = 22 * fire;
    this.front.visible = reach > 0.8 * fire && reach < seen;
    this.front.scale.setScalar(Math.max(1, reach));
    this.front.material.uniforms.uStrength.value = 0.22 * v.gain * (1 - reach / seen) ** 2;
  }
}
const UP = new T.Vector3(0, 1, 0);
