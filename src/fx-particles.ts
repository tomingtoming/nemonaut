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
import {PUFF_GRID, fxNoiseTexture, fxPuffTextures} from './fx-noise.js';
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
  /** How eroded the puff is born (0 whole … 0.5 wisps): smoke in thin air is ragged, not faint. */
  erosion: number;
  /**
   * Above 0 it is burning gas, 1 yellow-hot: its colour follows its heat, which falls at `cooling`, first where the
   * puff is thin; then it is smoke of `color`. Below 0: a spark, drawn out to a line with a bright head.
   */
  fire: number;
  /** Seconds it has already lived when spawned (an emitter spreads a frame's puffs over the frame). */
  age: number;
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
    buoyancy: 0,
    erosion: 0,
    fire: 0,
    age: 0
  };
}

const vertexShader = /* glsl */ `
attribute vec4 aStart;   // xyz at birth relative to the origin, w birth time
attribute vec4 aMotion;  // xyz velocity relative to the air, w drag
attribute vec4 aShape;   // start radius, end radius, life, random
attribute vec4 aColor;   // albedo, opacity
attribute vec4 aGlow;    // emitted colour, cooling rate
attribute vec4 aExtra;   // stretch, buoyancy, erosion at birth, fire
uniform float uTime;
uniform vec4 uGround;    // local up, height of the origin above the ground
uniform vec3 uViewerVelocity;
uniform vec3 uLampPosition;
uniform vec3 uLampColor;
uniform float uGain;
uniform vec3 uSunDirection;  // view space
varying vec4 vPuff;     // xy in the disc (mirrored for half of the puffs; x runs on along a streak), atlas cell origin
varying float vStreak;  // length of the straight middle of a smoke streak in radii; for a round puff, minus the radius its sprite is cut to
varying vec4 vNoise;    // noise coordinates, age in seconds, heat of burning gas
varying vec4 vColor;
varying vec3 vGlow;
varying vec3 vLamp;
varying vec3 vSunDisc;   // direction to the sun in the sprite's own frame (xy in the disc, z to the viewer)
varying vec3 vLampDisc;  // direction to the flame, likewise
varying vec3 vUpDisc;    // the local up, likewise: where the sky's light comes from
varying vec2 vSoft;    // distance along the view axis, distance over which to fade into what is behind
varying vec4 vGround;  // height above the ground, height over which to fade, age 0–1, erosion at birth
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
  // Smoke differs puff by puff, heavy-tailed: most are small, a few are several times the median and
  // thinner for it, which is what makes a cloud read as billows of many scales instead of a row of balls.
  float seed = aShape.w, vary = fract(seed * 7.713), smoke = step(1e-4, aColor.a);
  float big = vary * vary * vary;
  // (A trail's puffs are near enough alike: a column, not a string of balloons.)
  float size = mix(aShape.x, aShape.y, sqrt(t)) * mix(1., aExtra.x > 0. ? .7 + .7 * vary : .75 + .9 * big, smoke);
  if (aExtra.x <= 0.) {
    // A slow wander breaks rows of puffs into a ragged column.
    vec3 wander = vec3(sin(seed * 41. + age * 1.3), sin(seed * 73. + age * 1.7), cos(seed * 23. + age * 1.1));
    p += wander * size * .3 * smoothstep(0., .5, t);
  }
  float height = dot(p, uGround.xyz) + uGround.w;
  float lift = max(0., size * .32 - height) * step(-200., height);
  p += uGround.xyz * lift;
  height += lift;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  // The sprite's own axes on the screen, and how far it reaches along the first.
  vec2 bx;
  float reach = 1., trail = 0., width = 1.;
  if (aExtra.x > 0.) {
    // Motion blur: a streak along the velocity seen by the viewer, as long as one exposure covers.
    vec2 d = (modelViewMatrix * vec4(aMotion.xyz * slowed - uViewerVelocity, 0.)).xy;
    float speed = length(d);
    bx = speed > 1e-4 ? d / speed : vec2(1., 0.);
    // (Smoke left behind at speed smears further: its streak has the gap to the next puff to close.)
    reach = 1. + min(aExtra.x, speed * mix(.02, .05, smoke) / size);
    // Smoke smears back along the trail only: forward it would reach over the vessel that left it.
    trail = smoke * (reach - 1.);
    // The streak's head is the younger end: narrower, so the column widens from the flame on.
    width = mix(1., mix(.62, 1., clamp(position.x * .5 + .5, 0., 1.)), clamp(trail, 0., 1.) * (1. - smoothstep(0., .4, t)));
  } else {
    // A slow turn, the same way for the puff's whole life.
    // (Burning gas rolls over itself, fast at first.)
    float a = seed * 6.2832 + age * (seed - .5) * .35 + step(1e-4, aExtra.w) * (seed - .5) * 2.6 * (1. - exp(-1.4 * age));
    bx = vec2(cos(a), sin(a));
  }
  vec2 by = vec2(-bx.y, bx.x);
  // Late in its life a puff is eaten back to its core while its sprite keeps growing: the sprite is cut
  // down to what is left to see (the texture keeps its scale), which is fill the frame does not pay.
  float crop = trail > 0. ? 1. : 1. - .4 * smoke * smoothstep(.55, 1., t);
  // (A streak of smoke is the disc cut in two and its halves drawn apart; a spark is the disc pulled long.)
  float along = trail > 0. ? position.x + sign(position.x) * trail + trail : position.x * reach * crop;
  vec2 offset = (bx * along + by * (position.y * width * crop)) * size;
  mv.xy += offset;
  // A puff the viewer is inside would cover the screen for nothing: fade it out and drop it.
  float near = smoothstep(size * 1.5, size * 3.4, -mv.z);
  if (near <= 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  // Born in an instant behind a fast vessel (a slow fade-in there is a gap after the flame), gently on the ground.
  float fade = (aExtra.x > 0. ? 1. : smoothstep(0., aExtra.w > 0. ? .03 : min(.12 * aShape.z, .25), age)) * (1. - t * t * mix(1., t, smoke)) * near
    * mix(1., (.75 + .5 * fract(seed * 3.371)) / (1. + (aExtra.x > 0. ? 0. : .5 * big)), smoke);
  // One of the atlas's puffs, mirrored for every other particle.
  float cell = floor(fract(seed * 13.37) * ${(PUFF_GRID * PUFF_GRID).toFixed(1)}), mirror = fract(seed * 29.17) < .5 || trail > 0. ? -1. : 1.;
  // A smoke streak is a capsule: a half puff at either end and a straight run between them (the puff
  // itself pulled out to the streak's length has its empty margin pulled out too, which is a gap, and
  // its lumps become blades).
  vStreak = trail > 0. ? 2. * trail : aExtra.w < 0. ? -2. : -crop;
  if (aExtra.w < 0.) mirror = 1.;
  vPuff = vec4(trail > 0. ? -along : position.x * mirror * crop, position.y * crop, mod(cell, ${PUFF_GRID.toFixed(1)}), floor(cell / ${PUFF_GRID.toFixed(1)})) ;
  vec2 lx = bx * mirror;
  vNoise = vec4(vec2(along, position.y * crop) * (.3 + .1 * fract(seed * 5.13)) * max(1., pow(size * .5, .55)) + vec2(seed * 7.31, seed * 3.17), age, max(0., aExtra.w) * exp(-aGlow.w * age));
  vColor = vec4(aColor.rgb, aColor.a * fade);
  vGlow = aGlow.rgb * exp(-aGlow.w * age) * fade * uGain;
  vec3 toLamp = uLampPosition - p;
  // The flame lights the smoke around it: bright beside it, a dim warm tint a few tens of metres away.
  float far = dot(toLamp, toLamp);
  // (Capped: smoke at the flame's root glows in the flame's colour, it does not clip to white.)
  vLamp = uLampColor * min(1. / (6. + .8 * far + .006 * far * far), 3.5 * uGain / max(1e-3, max(uLampColor.r, max(uLampColor.g, uLampColor.b))));
  vec3 lamp = (viewMatrix * vec4(normalize(toLamp + 1e-4), 0.)).xyz;
  vLampDisc = vec3(dot(lamp.xy, lx), dot(lamp.xy, by), lamp.z);
  vSunDisc = vec3(dot(uSunDirection.xy, lx), dot(uSunDirection.xy, by), uSunDirection.z);
  vec3 upward = (viewMatrix * vec4(uGround.xyz, 0.)).xyz;
  vUpDisc = vec3(dot(upward.xy, lx), dot(upward.xy, by), upward.z);
  vGround = vec4(height + dot(offset, upward.xy), size * .8, t, aExtra.z);
  vSoft = vec2(-mv.z, size * .8);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */ `
uniform sampler2D uNoise;
uniform sampler2D uPuffSides;
uniform sampler2D uPuffDepth;
uniform vec3 uSun;
uniform vec3 uAmbient;
varying vec4 vPuff;
varying float vStreak;
varying vec4 vNoise;
varying vec4 vColor;
varying vec3 vGlow;
varying vec3 vLamp;
varying vec3 vSunDisc;
varying vec3 vLampDisc;
varying vec3 vUpDisc;
varying vec2 vSoft;
varying vec4 vGround;
uniform float uGain;
uniform sampler2D uDepth;
uniform float uDepthOn;
${VIEW_DEPTH_GLSL}#include <common>
#include <logdepthbuf_pars_fragment>
// Light on the puff from direction d (in the sprite's frame): the baked views from the six axes, weighted
// by how much d points along each.
float sixWay(vec4 sides, vec4 depth, vec3 d) {
  vec3 w = d * d;
  return (d.x > 0. ? sides.r : sides.g) * w.x + (d.y > 0. ? sides.b : sides.a) * w.y + (d.z > 0. ? depth.r : depth.g) * w.z;
}
void main() {
  #include <logdepthbuf_fragment>
  vec2 disc = vec2(vPuff.x + clamp(-vPuff.x, 0., max(vStreak, 0.)), vPuff.y);
  float r2 = dot(disc, disc);
  if (vStreak < -1.5) {
    // A spark: a line that thins out behind its bright head.
    float body = smoothstep(-1., .8, disc.x), across = disc.y / mix(.18, .6, body);
    vec3 line = max(vGlow, 0.) * exp(-4. * across * across) * body * body * smoothstep(1., .82, disc.x);
    if (r2 >= 1. || line.r < .003) discard;
    gl_FragColor = vec4(line, 0.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  if (r2 >= 1. || vColor.a + vGlow.r + vGlow.g + vGlow.b < .004) discard;
  // The puff is a small baked volume (fx-noise.ts): its thickness along the view axis and the light it
  // shows from each side. A tiling noise drifting across it tears the edge finer than the bake resolves
  // and keeps the shape churning.
  float age = vNoise.z;
  vec2 uv = (clamp(disc * .5 + .5, .01, .99) + vPuff.zw) * ${(1 / PUFF_GRID).toFixed(4)};
  vec4 sides = texture2D(uPuffSides, uv), depth = texture2D(uPuffDepth, uv);
  vec4 tear = texture2D(uNoise, vNoise.xy + vec2(age * .013, age * .03));
  // Along a streak the baked lumps would run on as stripes: there the body is a plain soft column, and
  // the tearing noise alone gives it its ragged edge.
  float streak = clamp(vStreak, 0., 1.);
  float thick = mix(depth.b * (.45 + .8 * tear.a + .45 * tear.g), 1.6 * max(0., 1. - r2 - .9 * (1. - tear.a * tear.a) + .3 * (tear.g - .5)), streak);
  // Erosion: the puff does not fade as a whole, it is eaten from where it is thin; the thick core goes last.
  float erode = mix(.02 + vGround.w, .8, vGround.z * vGround.z);
  float density = 1. - exp(-3. * max(0., thick - erode));
  density *= smoothstep(0., vGround.y, vGround.x);
  // (Where the sprite was cut down, what is left of the puff runs out before the cut.)
  if (vStreak < 0.) density *= smoothstep(vStreak * vStreak, .55 * vStreak * vStreak, r2);
  // Soft against whatever opaque is behind (last frame's depth), where the pipeline offers it.
  if (uDepthOn > .5) {
    float behind = viewDepth(texture2D(uDepth, gl_FragCoord.xy / vec2(textureSize(uDepth, 0))).x);
    density *= clamp((behind - vSoft.x) / vSoft.y, 0., 1.);
  }
  float alpha = clamp(vColor.a * density, 0., 1.);
  if (alpha < .003 && vGlow.r + vGlow.g + vGlow.b < .003) discard;
  // Every puff is lit from the same directions in the world (sun, sky, flame) whichever way its sprite is
  // turned, so a bank of them has one lit side and one shadowed side.
  float lit = sixWay(sides, depth, normalize(vSunDisc));
  float sky = sixWay(sides, depth, normalize(vUpDisc));
  float lamp = sixWay(sides, depth, normalize(vLampDisc));
  if (streak > 0.) {
    // A column is round: lit across its width like a cylinder (the bake knows only its own puff).
    vec3 n = vec3(disc, sqrt(1. - r2));
    lit = mix(lit, .5 + .5 * dot(n, normalize(vSunDisc)), streak);
    sky = mix(sky, .5 + .5 * dot(n, normalize(vUpDisc)), streak);
    lamp = mix(lamp, .5 + .5 * dot(n, normalize(vLampDisc)), streak);
  }
  // A cloud lying on the ground is dark underneath.
  float low = .6 + .4 * smoothstep(0., 4., vGround.x);
  // The creases between billows are finer than the bake: the tearing noise shades them.
  float crease = .76 + .48 * tear.a;
  // Sunlit white smoke stays under the bloom's knee (a sunlit white wall is 1.5-2): its lit side is bright,
  // its shadowed side is filled by the sky and by the smoke around it, not dark.
  vec3 light = (uAmbient * (.8 + .9 * sky) + uSun * (.05 + .62 * lit * sqrt(lit))) * low * crease + vLamp * (.25 + 1.1 * lamp + .5 * (1. - density)) * crease;
  vec3 burning = vec3(0.);
  if (vNoise.w > .05) {
    // Hot where the gas is thick, dark at its edge. At first its billows are bright; as it cools soot covers them and
    // the fire is seen in the creases between. (A second, broader look at the noise breaks up the tile.)
    float cooled = smoothstep(.95, .4, vNoise.w), broad = texture2D(uNoise, vNoise.yx * .41 + .3 + age * .02).g;
    float open = mix(tear.a, 1.1 - tear.a, .85 * cooled);
    float t = vNoise.w * (.36 + .8 * depth.b * density) - .6 * (1. - open) * (1.2 - .4 * vNoise.w) + .75 * (broad - .5) - .06;
    vec3 ramp = vec3(smoothstep(.06, .5, t), .35 * smoothstep(.16, .9, t) + .2 * smoothstep(.7, 1.1, t), .03 * smoothstep(.3, .8, t) + .3 * smoothstep(.75, 1.2, t));
    burning = ramp * (.8 + 3.2 * t * t) * alpha * uGain;
  }
  gl_FragColor = vec4(vColor.rgb * light * alpha + burning + max(vGlow, 0.) * density * (.35 + 1.3 * depth.b), alpha);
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
    uGain: {value: 1},
    uSunDirection: {value: new T.Vector3(0, 1, 0)},
    uSun: {value: new T.Color(1, 1, 1)},
    uAmbient: {value: new T.Color(0.3, 0.3, 0.3)},
    uNoise: {value: fxNoiseTexture()},
    uPuffSides: {value: fxPuffTextures()[0]},
    uPuffDepth: {value: fxPuffTextures()[1]},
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
    // An octagon around the unit disc: a sixth fewer fragments than a square, for the same puff.
    const corners: number[] = [0, 0, 0],
      index: number[] = [],
      rim = 1 / Math.cos(Math.PI / 8);
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      corners.push(Math.cos(a) * rim, Math.sin(a) * rim, 0);
      index.push(0, 1 + i, 1 + ((i + 1) % 8));
    }
    geometry.setAttribute('position', new T.Float32BufferAttribute(corners, 3));
    geometry.setIndex(index);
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
    d[o + 3] = this.time - s.age;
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
    d[o + 22] = s.erosion;
    d[o + 23] = s.fire;
    this.lastDeath = Math.max(this.lastDeath, this.time - s.age + s.life);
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
   * `gain` dims what glows (fire, and the flame's light on the smoke) where no bloom carries it: drawn
   * straight to the canvas, the layers sum in display space and clip to flat white.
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
    depth: T.Texture | null = null,
    gain = 1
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
    u.uLampColor.value.copy(lamp).multiplyScalar(gain);
    u.uGain.value = gain;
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
