// Re-entry visuals driven by the thermal model's readings: the glowing shock layer around the vessel and the
// glow of hot parts. Nothing here feeds back into the flight.
//  - The layer is one additive draw call: a thin shell close before whatever part of the vessel meets the air
//    (shockShape), a fainter one just outside it, both running round the shoulder into a wake. Its outline is worked
//    out from the parts for the attitude of the moment; across the flow it is an ellipse.
//  - Part models share their materials, so a hot part gets its own clones with an emissive ramp while it
//    glows and the shared ones back when it has cooled.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import {fxNoiseTexture} from './fx-noise.js';

/** Rows of the shell before the shoulder, and in the wake; places round it. */
const CAP = 20,
  WAKE = 26,
  SEGMENTS = 56,
  ANGLES = 14;
/** What the air meets: the outline of the shell (metres before the centre, metres from the axis) and its axes. */
export interface ShockShape {
  /** CAP + 1 pairs from the axis to the shoulder: along the flow (upstream positive) and across it. */
  readonly outline: Float32Array;
  /** The two directions across the flow, their half widths against `radius`, and how far the axis lies aside. */
  readonly first: T.Vector3;
  readonly second: T.Vector3;
  wide: [number, number];
  aside: [number, number];
  /** How far the face leans: metres further upstream for each metre along the two directions. */
  lean: [number, number];
  radius: number;
  front: number;
  back: number;
}
export const shockShape = (): ShockShape => ({
  outline: new Float32Array((CAP + 1) * 2),
  first: new T.Vector3(1, 0, 0),
  second: new T.Vector3(0, 0, 1),
  wide: [1, 1],
  aside: [0, 0],
  lean: [0, 0],
  radius: 1,
  front: 1,
  back: 1
});
/** How far the layer stands off, against the vessel's radius. */
const STANDOFF = 0.1;
const shoulders = Array.from({length: ANGLES}, () => [0, 0]);
/**
 * Fits the shell to points of the hull (`points`, relative to `centre`, in the vessel's frame) for air that comes from
 * `direction` (unit, the same frame). It is the hull's convex outline, pushed outward: flat before a flat shield,
 * pointed before a nose, and never far from either.
 */
export function fitShock(
  shape: ShockShape,
  points: readonly T.Vector3[],
  centre: T.Vector3,
  direction: T.Vector3
): void {
  const {first, second, outline} = shape;
  // Across the flow: along the vessel's length where it lies athwart, else along its own x.
  first.set(0, 1, 0).addScaledVector(direction, -direction.y);
  if (first.lengthSq() < 0.12) first.set(1, 0, 0).addScaledVector(direction, -direction.x);
  first.normalize();
  second.crossVectors(first, direction);
  let front = -Infinity,
    back = -Infinity;
  const low = [Infinity, Infinity],
    high = [-Infinity, -Infinity],
    c = centre.dot(direction),
    c1 = centre.dot(first),
    c2 = centre.dot(second);
  for (const p of points) {
    const along = p.dot(direction) - c,
      x = p.dot(first) - c1,
      y = p.dot(second) - c2;
    front = Math.max(front, along);
    back = Math.max(back, -along);
    low[0] = Math.min(low[0], x);
    high[0] = Math.max(high[0], x);
    low[1] = Math.min(low[1], y);
    high[1] = Math.max(high[1], y);
  }
  const half = [Math.max(0.15, (high[0] - low[0]) / 2), Math.max(0.15, (high[1] - low[1]) / 2)];
  shape.aside = [(high[0] + low[0]) / 2, (high[1] + low[1]) / 2];
  // (An ellipse as wide and as high as the hull leaves its corners outside: most of the way out to those too.)
  let corner = 1;
  for (const p of points)
    corner = Math.max(
      corner,
      Math.hypot(
        (p.dot(first) - c1 - shape.aside[0]) / half[0],
        (p.dot(second) - c2 - shape.aside[1]) / half[1]
      )
    );
  for (const i of [0, 1]) half[i] *= 1 + 0.6 * (corner - 1);
  const radius = Math.sqrt(half[0] * half[1]);
  shape.wide = [half[0] / radius, half[1] / radius];
  shape.radius = radius;
  shape.front = front;
  shape.back = back;
  // How the face leans: how far the hull reaches upstream on either side of its middle.
  const lean = (axis: T.Vector3, i: 0 | 1): number => {
    const most = [-Infinity, -Infinity],
      at = [0, 0];
    for (const p of points) {
      const x = p.dot(axis) - (i ? c2 : c1) - shape.aside[i],
        side = x > 0.55 * half[i] ? 1 : x < -0.55 * half[i] ? 0 : -1,
        along = p.dot(direction) - c;
      if (side >= 0 && along > most[side]) {
        most[side] = along;
        at[side] = x;
      }
    }
    const slope = (most[1] - most[0]) / Math.max(0.1, at[1] - at[0]);
    return Number.isFinite(slope) ? T.MathUtils.clamp(slope, -1.5, 1.5) : 0;
  };
  shape.lean = [lean(first, 0), lean(second, 1)];
  // The hull's outermost place for every direction from straight ahead to straight aside.
  const best = Array.from(shoulders, () => -Infinity);
  let ahead = -Infinity;
  for (const p of points) {
    const x = p.dot(first) - c1 - shape.aside[0],
      y = p.dot(second) - c2 - shape.aside[1],
      along = p.dot(direction) - c - shape.lean[0] * x - shape.lean[1] * y,
      across = radius * Math.min(1, Math.hypot(x / half[0], y / half[1]));
    ahead = Math.max(ahead, along);
    for (let k = 0; k < ANGLES; k++) {
      const a = ((k + 0.5) / ANGLES) * (Math.PI / 2),
        reach = along * Math.cos(a) + across * Math.sin(a);
      if (reach > best[k]) {
        best[k] = reach;
        shoulders[k][0] = along;
        shoulders[k][1] = across;
      }
    }
  }
  const off = STANDOFF * radius + 0.05,
    flat = shoulders[0][1],
    nodes: [number, number][] = [[ahead + off, 0]];
  shoulders.forEach(([along, across], k) => {
    const a = ((k + 0.5) / ANGLES) * (Math.PI / 2);
    nodes.push([along + off * Math.cos(a), Math.max(nodes[k][1], across + off * Math.sin(a))]);
  });
  // Laid out again in even steps, and bulged a little before a flat face.
  let total = 0;
  const run = nodes.map(
    (n, k) => (total += k ? Math.hypot(n[0] - nodes[k - 1][0], n[1] - nodes[k - 1][1]) : 0)
  );
  for (let i = 0, k = 1; i <= CAP; i++) {
    const at = (i / CAP) * total;
    while (k < nodes.length - 1 && run[k] < at) k++;
    const share = T.MathUtils.clamp((at - run[k - 1]) / Math.max(1e-6, run[k] - run[k - 1]), 0, 1),
      along = T.MathUtils.lerp(nodes[k - 1][0], nodes[k][0], share),
      across = T.MathUtils.lerp(nodes[k - 1][1], nodes[k][1], share);
    outline[i * 2] = along + 0.26 * flat * Math.max(0, 1 - (across / Math.max(0.05, flat)) ** 2);
    outline[i * 2 + 1] = across;
  }
}

const vertexShader = /* glsl */ `
attribute float shell;
uniform vec2 uOutline[${CAP + 1}];
uniform float uRadius;
uniform vec2 uLean;     // the shell's slope upstream along its two axes
uniform float uWake;    // length of the wake (m)
uniform float uTime;
varying float vRow;     // 0 before the face … 1 at the shoulder … 2 at the end of the wake
varying float vShell;
varying float vFacing;
varying vec2 vUv;
varying vec2 vFace;     // place on the face, in radii
varying float vWind;    // how squarely it meets the air
#include <common>
#include <logdepthbuf_pars_vertex>
// (metres upstream, metres from the axis) of row q.
vec2 place(float q) {
  if (q <= 1.) {
    float i = clamp(q, 0., 1.) * ${CAP.toFixed(1)}, k = min(floor(i), ${(CAP - 1).toFixed(1)});
    return mix(uOutline[int(k)], uOutline[int(k) + 1], i - k);
  }
  // Behind the shoulder: on past the hull, then drawing in.
  float t = q - 1.;
  vec2 s = uOutline[${CAP}];
  return vec2(s.x - t * uWake, s.y * mix(1. + .5 * t * (1. - t), .62, smoothstep(.1, 1., t)));
}
void main() {
  float q = position.y;
  vec2 p = place(q), ahead = place(q + .02), behind = place(max(0., q - .02));
  vec2 tangent = normalize(ahead - behind + vec2(-1e-5, 1e-5)), outward = vec2(tangent.y, -tangent.x);
  // The outer shell stands off a little more, and more so toward the shoulder and past it.
  p += outward * shell * uRadius * (.05 + .13 * min(q, 1.5));
  p.y *= 1. + .02 * sin(q * 19. - uTime * 23.) * smoothstep(.6, 1.2, q);
  p.y = max(p.y, 0.);
  vec2 across = position.xz * p.y;
  vec4 mv = modelViewMatrix * vec4(across.x, p.x + dot(uLean, across), across.y, 1.);
  vec3 out3 = normalize(vec3(position.xz * outward.y - uLean * outward.x, outward.x).xzy);
  vec3 normal = normalize(normalMatrix * out3);
  vWind = out3.y;
  vFacing = abs(dot(normal, normalize(mv.xyz)));
  vRow = q;
  vShell = shell;
  vUv = uv;
  vFace = position.xz * p.y / uRadius;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
uniform float uHeat;
uniform float uGain;
uniform float uFast;   // 0 slow, orange entry … 1 fast, blue-white entry
varying float vRow;
varying float vShell;
varying float vFacing;
varying vec2 vUv;
varying vec2 vFace;
varying float vWind;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  // Multisampling extrapolates varyings past a triangle's edge.
  float q = clamp(vRow, 0., 2.), t = max(q - 1., 0.), facing = clamp(vFacing, 0., 1.);
  // Streamers: long streaks torn back along the flow from the shoulder on, mostly dark between them. (Before the
  // face there are none: drawn on to the axis they met in a point there.)
  float coarse = texture2D(uNoise, vec2(vUv.x * 6., t * 1.1 - uTime * 3.)).r;
  float fine = texture2D(uNoise, vec2(vUv.x * 17. + .37, t * 2.1 - uTime * 7.)).g;
  float streak = coarse * fine * 2.4;
  streak *= streak;
  float torn = smoothstep(.8, 1.1, q);
  // The layer before the face boils a little.
  float boil = texture2D(uNoise, vFace * .45 + vec2(uTime * .9, -uTime * .7)).r;
  // A thin glowing layer is brightest where the view grazes it.
  // (Its very outline is soft: gas ends in no edge.)
  float graze = 1. - facing, limb = graze * graze * smoothstep(0., .34, facing) * 1.7;
  vec3 hot = mix(vec3(7., 3.3, 1.4), vec3(5., 6., 9.), uFast);
  vec3 warm = mix(vec3(5., 1.5, .3), vec3(4., 2., 3.2), uFast);
  vec3 ember = mix(vec3(2.4, .45, .1), vec3(1.6, .6, 1.3), uFast);
  // (The more squarely the air is met the hotter it is: before a flat face, not along a slender flank.)
  float wind = mix(.35, 1., smoothstep(.1, .8, vWind));
  float shoulder = exp(-pow((q - .98) / .16, 2.)), cap = 1. - smoothstep(.85, 1.2, q);
  vec3 color;
  if (vShell < .5) {
    vec3 face = (warm * .16 + mix(hot, warm, .5) * (gl_FrontFacing ? .5 : 1.1) * limb) * (.7 + .6 * boil) * (cap + .8 * shoulder) * wind;
    float left = 1. - smoothstep(.02, .95, t);
    vec3 wake = mix(warm, ember, smoothstep(0., .45, t)) * left * left * streak * (.12 + .75 * graze) * smoothstep(0., .2, facing) * torn;
    color = face + wake;
  } else {
    vec3 shock = mix(vec3(4., 1.7, .8), vec3(2.4, 3., 4.6), uFast);
    color = shock * facing * facing * graze * (.5 + .5 * boil) * (1. - smoothstep(.55, 1.4, q));
  }
  // The near half of what has passed the shoulder would lie over the hull, which stays solid there.
  if (gl_FrontFacing) color *= (1. - smoothstep(.8, 1.08, q)) * smoothstep(.45, .95, vWind) * mix(1., .4, limb);
  color *= 1. - smoothstep(.65, 1., t);
  gl_FragColor = vec4(color * uHeat * uGain * (.92 + .08 * sin(uTime * 61.)), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class ReentrySheath {
  readonly mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  private readonly outline = Array.from({length: CAP + 1}, () => new T.Vector2());
  private readonly axes = new T.Matrix4();
  private readonly uniforms = {
    uNoise: {value: fxNoiseTexture()},
    uOutline: {value: this.outline},
    uRadius: {value: 1},
    uLean: {value: new T.Vector2()},
    uWake: {value: 5},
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
      for (let row = 0; row <= CAP + WAKE; row++) {
        const q = row <= CAP ? row / CAP : 1 + ((row - CAP) / WAKE) ** 1.5;
        for (let segment = 0; segment <= SEGMENTS; segment++) {
          const angle = (segment / SEGMENTS) * Math.PI * 2;
          positions.push(Math.cos(angle), q, Math.sin(angle));
          uvs.push(segment / SEGMENTS, q);
          shells.push(shell);
        }
      }
      for (let row = 0; row < CAP + WAKE; row++)
        for (let segment = 0; segment < SEGMENTS; segment++) {
          const a = base + row * (SEGMENTS + 1) + segment,
            b = a + SEGMENTS + 1;
          indices.push(a, a + 1, b, a + 1, b + 1, b);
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
        side: T.DoubleSide,
        forceSinglePass: true,
        ...ADDED_LIGHT
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }
  /**
   * Lays the layer about a vessel: `centre` (scene) is the point `shape` was fitted about and `attitude` the vessel's.
   * `heat` is 0–1, `speed` in m/s.
   */
  update(
    centre: T.Vector3,
    attitude: T.Quaternion,
    shape: ShockShape,
    heat: number,
    speed: number,
    time: number,
    gain = 1
  ): void {
    this.mesh.visible = heat > 0.01;
    if (!this.mesh.visible) return;
    const {first, second, wide, aside, radius} = shape,
      upstream = scratchAxis.crossVectors(second, first);
    this.axes.makeBasis(first, upstream, second);
    this.mesh.quaternion.setFromRotationMatrix(this.axes).premultiply(attitude);
    this.mesh.position
      .copy(first)
      .multiplyScalar(aside[0])
      .addScaledVector(second, aside[1])
      .applyQuaternion(attitude)
      .add(centre);
    this.mesh.scale.set(wide[0], 1, wide[1]);
    this.outline.forEach((at, i) => at.set(shape.outline[i * 2], shape.outline[i * 2 + 1]));
    const u = this.uniforms;
    u.uRadius.value = radius;
    u.uLean.value.set(shape.lean[0] * wide[0], shape.lean[1] * wide[1]);
    u.uWake.value = shape.outline[CAP * 2] + shape.back + radius * (5 + 7 * heat);
    u.uTime.value = time % 512;
    u.uHeat.value = heat;
    u.uGain.value = gain;
    u.uFast.value = T.MathUtils.smoothstep(speed, 3500, 7500);
    glare.amount = heat;
    glare.from.copy(upstream).applyQuaternion(attitude);
    glare.color.setRGB(1, 0.42, 0.16).lerp(FAST_GLARE, u.uFast.value);
  }
  hide(): void {
    this.mesh.visible = false;
    glare.amount = 0;
  }
  dispose(): void {
    this.hide();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
const scratchAxis = new T.Vector3(),
  FAST_GLARE = new T.Color(0.75, 0.85, 1);
/** The light of the glowing layer on the vessel (flight-lighting.ts): where it comes from, its colour, 0–1. */
export const glare = {amount: 0, from: new T.Vector3(0, 1, 0), color: new T.Color()};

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
