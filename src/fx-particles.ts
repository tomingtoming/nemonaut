// GPU particles for smoke, fire and sparks: one instanced draw call over a ring buffer. A particle is written
// once at birth (position, velocity, sizes, colours); the vertex shader moves, grows and fades it in closed
// form from its age, so nothing is simulated per frame on the CPU and the motion does not depend on the
// frame rate. The clock is advanced by the caller with simulated time: a paused flight freezes the cloud.
//  - Blending is premultiplied alpha: one material draws occluding smoke (albedo lit by sun, sky and the
//    engine light) and additive fire (the `glow` colour, HDR), and a particle can cool from one into the other.
//  - Positions are stored relative to `origin`, which drifts with the air and is rebased near the emitter,
//    because scene coordinates are planet sized (600 km) and float32 attributes would jitter there.
//  - The pipeline has no scene depth to read, so particles are faded against the ground analytically: a
//    plane (local horizon at ground level) below which they do not sink and near which they turn transparent.
import * as T from 'three';
import {fxNoiseTexture} from './fx-noise.js';
import {VIEW_DEPTH_GLSL, depthRange} from './scene-depth.js';

/** Floats per particle in the interleaved instance buffer. */
const STRIDE = 24;
/** Rebase the clock before float32 seconds lose the milliseconds. */
const CLOCK_LIMIT = 2048;

/** Birth state of one particle. Callers reuse one object; every field is read at spawn(). */
export interface ParticleSpawn {
  /** Scene position (m). */
  position: T.Vector3;
  /** Velocity relative to the air (m/s), decaying with `drag` (1/s). */
  velocity: T.Vector3;
  drag: number;
  /** Radius at birth and at the end of life (m), life in seconds. */
  size: number;
  endSize: number;
  life: number;
  /** Smoke albedo and peak opacity (0: purely additive). */
  color: readonly [number, number, number];
  opacity: number;
  /** Emitted colour at birth (linear HDR), fading at `cooling` (1/s). */
  glow: readonly [number, number, number];
  cooling: number;
  /** Streak length limit in radii for motion-blurred sparks (0: round puff). */
  stretch: number;
  /** Rise speed (m/s) along the local up. */
  buoyancy: number;
}
export function particleSpawn(): ParticleSpawn {
  return {
    position: new T.Vector3(),
    velocity: new T.Vector3(),
    drag: 1,
    size: 1,
    endSize: 2,
    life: 1,
    color: [1, 1, 1],
    opacity: 1,
    glow: [0, 0, 0],
    cooling: 0,
    stretch: 0,
    buoyancy: 0
  };
}

const vertexShader = /* glsl */ `
attribute vec4 aStart;   // xyz at birth relative to the origin, w birth time
attribute vec4 aMotion;  // xyz velocity relative to the air, w drag
attribute vec4 aShape;   // start radius, end radius, life, random
attribute vec4 aColor;   // albedo, opacity
attribute vec4 aGlow;    // emitted colour, cooling rate
attribute vec4 aExtra;   // stretch, buoyancy
uniform float uTime;
uniform vec4 uGround;    // local up, height of the origin above the ground
uniform vec3 uViewerVelocity;
uniform vec3 uLampPosition;
uniform vec3 uLampColor;
varying vec2 vDisc;
varying vec2 vNormal;
varying vec3 vNoise;    // noise coordinates, age in seconds
varying vec4 vColor;
varying vec3 vGlow;
varying vec3 vLamp;
varying vec3 vLampDirection;
varying vec2 vSoft;    // distance along the view axis, distance over which to fade into what is behind
varying vec3 vGround;  // height above the ground, height over which to fade, age 0–1
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  float age = uTime - aStart.w, t = age / aShape.z;
  if (age < 0. || t >= 1.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  float k = max(aMotion.w, 1e-3), slowed = exp(-k * age);
  vec3 p = aStart.xyz + aMotion.xyz * ((1. - slowed) / k) + uGround.xyz * (aExtra.y * age);
  // Every puff differs: its own size, and a slow wander that breaks rows of puffs into a ragged column.
  float seed = aShape.w, vary = fract(seed * 7.713);
  float size = mix(aShape.x, aShape.y, sqrt(t)) * (aExtra.x > 0. ? 1. : .72 + .56 * vary);
  if (aExtra.x <= 0.) {
    vec3 wander = vec3(sin(seed * 41. + age * 1.3), sin(seed * 73. + age * 1.7), cos(seed * 23. + age * 1.1));
    p += wander * size * .3 * smoothstep(0., .5, t);
  }
  float height = dot(p, uGround.xyz) + uGround.w;
  float lift = max(0., size * .4 - height) * step(-200., height);
  p += uGround.xyz * lift;
  height += lift;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vec2 offset;
  if (aExtra.x > 0.) {
    // Motion blur: a streak along the velocity seen by the viewer, as long as one exposure covers.
    vec2 d = (modelViewMatrix * vec4(aMotion.xyz * slowed - uViewerVelocity, 0.)).xy;
    float speed = length(d);
    d = speed > 1e-4 ? d / speed : vec2(1., 0.);
    offset = d * position.x * size * (1. + min(aExtra.x, speed * .02 / size)) + vec2(-d.y, d.x) * position.y * size;
  } else {
    float a = aShape.w * 6.2832 + age * (aShape.w - .5) * .7, c = cos(a), s = sin(a);
    offset = mat2(c, s, -s, c) * position.xy * size;
  }
  mv.xy += offset;
  // A puff the viewer is inside would cover the screen for nothing: fade it out and drop it.
  float near = smoothstep(size * 1.5, size * 5., -mv.z);
  if (near <= 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  float fade = smoothstep(0., min(.1 * aShape.z, .1), age) * (1. - t) * near * (.65 + .7 * fract(seed * 3.371));
  vDisc = position.xy;
  vNormal = offset / size;
  vNoise = vec3(position.xy * .23 + vec2(seed * 7.31, seed * 3.17), age);
  vColor = vec4(aColor.rgb, aColor.a * fade);
  vGlow = aGlow.rgb * exp(-aGlow.w * age) * fade;
  vec3 toLamp = uLampPosition - p;
  // The flame lights the smoke next to it, not the whole column: faster than inverse square.
  float reach = dot(toLamp, toLamp);
  vLamp = uLampColor / (4. + reach + .2 * reach * reach);
  vLampDirection = (viewMatrix * vec4(normalize(toLamp + 1e-4), 0.)).xyz;
  vGround = vec3(height + dot(offset, (viewMatrix * vec4(uGround.xyz, 0.)).xy), size * .7, t);
  vSoft = vec2(-mv.z, size * .6);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uSunDirection;  // view space
uniform vec3 uSun;
uniform vec3 uAmbient;
varying vec2 vDisc;
varying vec2 vNormal;
varying vec3 vNoise;
varying vec4 vColor;
varying vec3 vGlow;
varying vec3 vLamp;
varying vec3 vLampDirection;
varying vec2 vSoft;
varying vec3 vGround;
uniform sampler2D uDepth;
uniform float uDepthOn;
${VIEW_DEPTH_GLSL}#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float r2 = dot(vDisc, vDisc);
  if (r2 >= 1.) discard;
  // Churning detail: two layers of noise sliding against each other, the second warped by the first, so
  // the puff's shape keeps changing as it ages instead of being a fixed stamp.
  float age = vNoise.z;
  vec2 base = texture2D(uNoise, vNoise.xy + vec2(0., age * .03)).rg;
  vec2 detail = texture2D(uNoise, vNoise.xy * 2.3 + (base - .5) * .22 - vec2(age * .05, age * .02)).rg;
  vec2 n = vec2(base.r * .62 + detail.g * .38, base.g * .5 + detail.r * .5);
  float body = max(0., 1. - r2);
  // The puff erodes from its thin parts inward as it ages: billows first, wisps at the end.
  float erode = mix(.08, .5, vGround.z);
  float billow = smoothstep(.3, .7, n.r);
  float density = smoothstep(erode, erode + .45, body * sqrt(body) * (.08 + 2.2 * billow * (.4 + n.g)) + .55 * body * body);
  density *= smoothstep(0., vGround.y, vGround.x);
  // Soft against whatever opaque is behind (last frame's depth), where the pipeline offers it.
  if (uDepthOn > .5) {
    float behind = viewDepth(texture2D(uDepth, gl_FragCoord.xy / vec2(textureSize(uDepth, 0))).x);
    density *= clamp((behind - vSoft.x) / vSoft.y, 0., 1.);
  }
  float alpha = clamp(vColor.a * density, 0., 1.);
  // A lumpy sphere: the disc's normal bent by the noise, so light models the billows.
  vec3 normal = normalize(vec3(vNormal + (n - .5) * 1.3, sqrt(body) * .8 + .3));
  float facing = dot(normal, uSunDirection);
  // Self-shadow: the side away from the sun falls to sky light, more so where the puff is thick.
  float lit = smoothstep(-.7, .85, facing);
  // Thin edges let the sun through when it is behind the puff.
  float rim = (1. - density) * (1. - density) * max(0., -uSunDirection.z) * .9;
  float lamp = dot(normal, vLampDirection) * .6 + .4;
  vec3 light = uAmbient * (.85 + .15 * normal.y) + uSun * (.42 + .58 * lit + rim) + vLamp * max(lamp, .05);
  gl_FragColor = vec4(vColor.rgb * light * alpha + max(vGlow, 0.) * density, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class FxParticles {
  readonly capacity: number;
  readonly mesh: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>;
  /** Scene position the particle coordinates are relative to. */
  readonly origin = new T.Vector3();
  private readonly data: Float32Array;
  private readonly buffer: T.InstancedInterleavedBuffer;
  private next = 0;
  private time = 0;
  /** Clock time at which the last living particle dies. */
  private lastDeath = 0;
  private dirtyFrom = -1;
  private dirtyCount = 0;
  private readonly depth: {value: T.Texture | null} = {value: null};
  private readonly uniforms = {
    uTime: {value: 0},
    uGround: {value: new T.Vector4(0, 1, 0, 1e9)},
    uViewerVelocity: {value: new T.Vector3()},
    uLampPosition: {value: new T.Vector3()},
    uLampColor: {value: new T.Color(0, 0, 0)},
    uSunDirection: {value: new T.Vector3(0, 1, 0)},
    uSun: {value: new T.Color(1, 1, 1)},
    uAmbient: {value: new T.Color(0.3, 0.3, 0.3)},
    uNoise: {value: fxNoiseTexture()},
    uDepth: this.depth,
    uDepthOn: {value: 0},
    depthRange: {value: new T.Vector3()}
  };
  constructor(capacity: number) {
    this.capacity = capacity;
    this.data = new Float32Array(capacity * STRIDE);
    // Unborn particles: a birth time no clock reaches.
    for (let i = 0; i < capacity; i++) this.data[i * STRIDE + 3] = 1e9;
    this.buffer = new T.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(T.DynamicDrawUsage);
    const geometry = new T.InstancedBufferGeometry();
    geometry.setAttribute(
      'position',
      new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)
    );
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [index, name] of ['aStart', 'aMotion', 'aShape', 'aColor', 'aGlow', 'aExtra'].entries())
      geometry.setAttribute(name, new T.InterleavedBufferAttribute(this.buffer, 4, index * 4));
    geometry.instanceCount = capacity;
    const material = new T.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: T.CustomBlending,
      blendEquation: T.AddEquation,
      blendSrc: T.OneFactor,
      blendDst: T.OneMinusSrcAlphaFactor,
      blendSrcAlpha: T.OneFactor,
      blendDstAlpha: T.OneMinusSrcAlphaFactor
    });
    this.mesh = new T.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }
  /** Seconds on the particle clock. */
  get clock(): number {
    return this.time;
  }
  /** True while any particle is alive. */
  get active(): boolean {
    return this.time < this.lastDeath;
  }
  spawn(s: ParticleSpawn): void {
    const i = this.next,
      o = i * STRIDE,
      d = this.data;
    this.next = (i + 1) % this.capacity;
    d[o] = s.position.x - this.origin.x;
    d[o + 1] = s.position.y - this.origin.y;
    d[o + 2] = s.position.z - this.origin.z;
    d[o + 3] = this.time;
    d[o + 4] = s.velocity.x;
    d[o + 5] = s.velocity.y;
    d[o + 6] = s.velocity.z;
    d[o + 7] = s.drag;
    d[o + 8] = s.size;
    d[o + 9] = s.endSize;
    d[o + 10] = s.life;
    d[o + 11] = Math.random();
    d[o + 12] = s.color[0];
    d[o + 13] = s.color[1];
    d[o + 14] = s.color[2];
    d[o + 15] = s.opacity;
    d[o + 16] = s.glow[0];
    d[o + 17] = s.glow[1];
    d[o + 18] = s.glow[2];
    d[o + 19] = s.cooling;
    d[o + 20] = s.stretch;
    d[o + 21] = s.buoyancy;
    this.lastDeath = Math.max(this.lastDeath, this.time + s.life);
    if (this.dirtyFrom < 0) this.dirtyFrom = i;
    this.dirtyCount++;
  }
  /**
   * Advances the clock by `dt` simulated seconds and lets the origin drift with the air. `air` is the
   * velocity of the air mass (m/s, scene frame): particles come to rest in it.
   */
  advance(dt: number, air: T.Vector3): void {
    this.time += dt;
    this.origin.addScaledVector(air, dt);
    if (this.time > CLOCK_LIMIT) {
      for (let i = 0; i < this.capacity; i++) {
        const o = i * STRIDE + 3;
        if (this.data[o] < 1e8) this.data[o] -= this.time;
      }
      this.lastDeath -= this.time;
      this.time = 0;
      this.dirtyFrom = 0;
      this.dirtyCount = this.capacity;
    }
  }
  /** Moves the origin to `position` (m, scene) keeping every particle where it is. */
  rebase(position: T.Vector3): void {
    const dx = this.origin.x - position.x,
      dy = this.origin.y - position.y,
      dz = this.origin.z - position.z;
    this.origin.copy(position);
    if (!this.active) return;
    for (let i = 0; i < this.capacity; i++) {
      const o = i * STRIDE;
      this.data[o] += dx;
      this.data[o + 1] += dy;
      this.data[o + 2] += dz;
    }
    this.dirtyFrom = 0;
    this.dirtyCount = this.capacity;
  }
  /**
   * Uploads what changed and sets the frame's uniforms. `up` and `groundHeight` describe the ground plane
   * (local up, height of the origin above the ground in metres; a huge height when there is no ground);
   * `viewerVelocity` is the camera's velocity relative to the air, which sets the direction of streaks.
   */
  commit(
    camera: T.Camera,
    up: T.Vector3,
    groundHeight: number,
    viewerVelocity: T.Vector3,
    sunDirection: T.Vector3,
    sun: T.Color,
    ambient: T.Color,
    lampPosition: T.Vector3,
    lamp: T.Color,
    depth: T.Texture | null = null
  ): void {
    const u = this.uniforms;
    this.mesh.visible = this.active;
    this.mesh.position.copy(this.origin);
    if (this.dirtyCount > 0) {
      const end = this.dirtyFrom + this.dirtyCount;
      if (end <= this.capacity) this.buffer.addUpdateRange(this.dirtyFrom * STRIDE, this.dirtyCount * STRIDE);
      else if (this.dirtyCount >= this.capacity) this.buffer.addUpdateRange(0, this.capacity * STRIDE);
      else {
        this.buffer.addUpdateRange(this.dirtyFrom * STRIDE, (this.capacity - this.dirtyFrom) * STRIDE);
        this.buffer.addUpdateRange(0, (end - this.capacity) * STRIDE);
      }
      this.buffer.needsUpdate = true;
      this.dirtyFrom = -1;
      this.dirtyCount = 0;
    }
    if (!this.mesh.visible) return;
    u.uTime.value = this.time;
    u.uGround.value.set(up.x, up.y, up.z, groundHeight);
    u.uViewerVelocity.value.copy(viewerVelocity);
    u.uSunDirection.value.copy(sunDirection).transformDirection(camera.matrixWorldInverse);
    u.uSun.value.copy(sun);
    u.uAmbient.value.copy(ambient);
    u.uLampPosition.value.copy(lampPosition).sub(this.origin);
    u.uLampColor.value.copy(lamp);
    u.uDepth.value = depth;
    u.uDepthOn.value = depth ? 1 : 0;
    if (camera instanceof T.PerspectiveCamera)
      u.depthRange.value.fromArray(depthRange(camera.near, camera.far, true));
  }
  /** Kills every particle. */
  clear(): void {
    for (let i = 0; i < this.capacity; i++) this.data[i * STRIDE + 3] = 1e9;
    this.lastDeath = 0;
    this.time = 0;
    this.next = 0;
    this.dirtyFrom = 0;
    this.dirtyCount = this.capacity;
    this.mesh.visible = false;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
