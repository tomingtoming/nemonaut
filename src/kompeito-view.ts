// What is seen of the thread of glowing grains (kompeito-band.ts): from anywhere near Oboro a hair of light, inside it single
// grains that drift past, and those that stick to the craft. Made when it first comes into sight; from far off nothing is
// drawn and nothing reckoned.
import * as T from 'three';
import {OBORO} from './bodies.js';
import {bodyState} from './celestial.js';
import type {Flight, FlightPart} from './core.js';
import {readFlown} from './flown.js';
import {ADDED_LIGHT} from './glow-blend.js';
import {CLOUD} from './cloud-air.js';
import {bandFrame, halfWidth, LINE, placeInBand} from './kompeito-band.js';
import type {RenderTier} from './render-quality.js';

/** Beyond this distance (m) from Oboro the thread is no more than the sky has room for: from home it is never seen. */
export const SEEN_FROM = 3e8;
const GRAINS: Record<RenderTier, number> = {low: 400, medium: 800, high: 1400},
  SWARM: Record<RenderTier, number> = {low: 700, medium: 1600, high: 3000},
  /** Length of the piece of the thread whose grains are drawn, in half widths. */
  SWARM_LONG = 9,
  /** The box of grains round the eye (m), and how fast they pass at the most (m/s): at the craft's true speed none was seen. */
  ROOM = 110,
  DRIFT = 7,
  /** How bright: a hair that one finds who looks. */
  THREAD = 0.036,
  /** Real seconds between two looks for what sticks to the craft. */
  LOOK = 0.5;
const TINT = /* glsl */ `
vec3 grainTint(float h) {
  return h < .4 ? vec3(1., .42, .66) : h < .62 ? vec3(1., .74, .42) : h < .8 ? vec3(.6, 1., .82) : vec3(.86, .74, 1.);
}`;
/** How much of it is seen by an eye so high (m) over Oboro's ball: nothing under the top of the cloud and in the haze on it. */
export const overCloud = (height: number): number =>
  T.MathUtils.smoothstep(height, CLOUD.top + 500, CLOUD.top + 12000);
interface View {
  group: T.Group;
  thread: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  grains: T.Points<T.BufferGeometry, T.ShaderMaterial>;
  swarm: T.Points<T.BufferGeometry, T.ShaderMaterial>;
}
interface Stuck {
  points: T.Points<T.BufferGeometry, T.ShaderMaterial>;
  key: string;
}
let view: View | null = null,
  stuck: Stuck | null = null,
  looked = 0;
const frame = new T.Matrix4(),
  eye = new T.Vector3(),
  drift = new T.Vector3(),
  along = new T.Vector3(),
  offset = new T.Vector3();

const added = (uniforms: Record<string, T.IUniform>, vertexShader: string, fragmentShader: string) =>
  new T.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    ...ADDED_LIGHT,
    depthWrite: false,
    depthTest: true,
    side: T.DoubleSide
  });
function threadMesh(): View['thread'] {
  const place: number[] = [],
    way: number[] = [],
    across: number[] = [],
    index: number[] = [];
  for (const [i, [x, y]] of LINE.entries()) {
    const [ax, ay] = LINE[Math.max(0, i - 1)],
      [bx, by] = LINE[Math.min(LINE.length - 1, i + 1)],
      long = Math.hypot(bx - ax, by - ay),
      half = halfWidth(Math.hypot(x, y) - OBORO.radius);
    for (const side of [-1, 1]) {
      place.push(x, y, 0);
      way.push((bx - ax) / long, (by - ay) / long);
      across.push(side, half, i / (LINE.length - 1));
    }
    if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(place, 3));
  geometry.setAttribute('way', new T.Float32BufferAttribute(way, 2));
  geometry.setAttribute('across', new T.Float32BufferAttribute(across, 3));
  geometry.setIndex(index);
  const mesh = new T.Mesh(
    geometry,
    added(
      {
        axes: {value: new T.Matrix3()},
        origin: {value: new T.Vector3()},
        pixel: {value: 0.001},
        gain: {value: THREAD},
        reach: {value: 2e7},
        clock: {value: 0}
      },
      /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 way;
attribute vec3 across;
uniform mat3 axes;
uniform vec3 origin;
uniform float pixel, reach;
varying vec3 vAcross;
varying float vShine;
void main() {
  // From the eye, in the world's axes: numbers a float can hold.
  vec3 p = axes * position + origin, t = axes * vec3(way, 0.);
  // (As wide as grains stick to a craft: kompeito-watch.ts.)
  float far_ = max(length(p), 1.), half_ = .95 * across.y, wide = max(half_, 1.4 * far_ * pixel);
  vec3 side = cross(t, p / far_);
  float seen = length(side);
  side /= max(seen, 1e-4);
  // As many grains pass through every section: wide it is thin. From inside there is no thread, only grains.
  // The nearer the denser, up to its edge; within there are only grains (swarmPoints).
  float at_ = far_ / across.y;
  vShine = (half_ / wide) * min(1.6, sqrt(1.2e5 / half_)) * (1. + 1.6 * (1. - smoothstep(2., 24., at_)))
    * smoothstep(.5, 1.5, at_) * smoothstep(.03, .3, seen) * min(1. / max(seen, .25), 1.8);
  vAcross = vec3(across.x, across.z, half_ / wide);
  vec3 q = p + side * across.x * wide;
  // Farther than the camera draws: nearer on the same line of sight.
  q *= min(1., reach / length(q));
  vec4 mvPosition = vec4(mat3(viewMatrix) * q, 1.);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`,
      /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float gain, clock;
varying vec3 vAcross;
varying float vShine;
float strand(float v, float u, float at, float turns) { float d = v - .72 * sin(turns * u + at) * (.6 + .4 * sin(3.1 * turns * u + 2. * at)); return exp(-90. * d * d); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.55); }
// Clumps, each of its own size and light: one behind the other along a hair, a drift of them where it is wide.
float clumps(vec2 p) {
  vec2 cell = floor(p), f = fract(p) - .5 - .55 * (vec2(hash(cell), hash(cell + 7.3)) - .5);
  float wide = .06 + .2 * hash(cell + 3.7) * hash(cell + 9.1);
  float light = hash(cell + 1.9);
  return light * light * 1.6 * exp(-dot(f, f) / (wide * wide));
}
void main() {
  #include <logdepthbuf_fragment>
  float v = vAcross.x, u = vAcross.y, near = smoothstep(.2, 1., vAcross.z),
    core = exp(-4.5 * v * v * v * v) - .0111,
    strands = strand(v, u, 0., 23.) + .8 * strand(v, u, 2.1, 31.) + .7 * strand(v, u, 4.4, 17.) + .6 * strand(v, u, 5.3, 41.);
  // No line of one light, however far off: clumps a few pixels wide, which wander along it toward the planet.
  vec2 often = vec2(log2(1. / (13. * max(fwidth(u), 1e-7))), max(log2(2. / (13. * max(fwidth(v), 1e-5))), 0.)),
    fine = exp2(floor(often)), part = fract(often);
  float w = v * .5 + .5, on = clock * .1;
  float lumps = mix(
    mix(clumps(vec2(u * fine.x + on, w * fine.y)), clumps(vec2(u * fine.x * 2. + on, w * fine.y)), part.x),
    mix(clumps(vec2(u * fine.x + on, w * fine.y * 2.)), clumps(vec2(u * fine.x * 2. + on, w * fine.y * 2.)), part.x),
    part.y);
  // It loses itself over the clouds and toward the Sun.
  float ends = smoothstep(0., .07, u) * (1. - smoothstep(.62, 1., u));
  vec3 tint = mix(vec3(1., .36, .62), vec3(1., .72, .86), min(1., lumps));
  gl_FragColor = vec4(tint * gain * vShine * ends * core * mix(1., .28 + 1.1 * strands, near) * mix(3.2 + 4.5 * lumps, .26 + 3.4 * lumps, near), 1.);
}`
    )
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -998;
  return mesh;
}
function grainPoints(count: number): View['grains'] {
  const place = new Float32Array(3 * count).map(() => Math.random()),
    kind = new Float32Array(2 * count).map(() => Math.random()),
    geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(place, 3));
  geometry.setAttribute('kind', new T.BufferAttribute(kind, 2));
  const points = new T.Points(
    geometry,
    added(
      {
        offset: {value: offset},
        thick: {value: 0},
        pixel: {value: 0.001}
      },
      /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 kind;
uniform vec3 offset;
uniform float thick, pixel;
varying vec4 vGrain;
${TINT}
void main() {
  vec3 p = (fract(position + offset) - .5) * ${ROOM.toFixed(1)};
  float far_ = length(p), size = .05 + .13 * kind.x * kind.x * kind.x, wide = size / (far_ * pixel);
  vec4 mvPosition = vec4(mat3(viewMatrix) * p, 1.);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(5. * wide, 2.2, 42.);
  float shown = step(kind.y, thick) * smoothstep(${(ROOM / 2).toFixed(1)}, ${(ROOM / 4).toFixed(1)}, far_) * smoothstep(.6, 2.5, far_);
  vGrain = vec4(grainTint(fract(kind.y * 17.3)), shown * min(1.3, 1.6 * wide + .4));
  #include <logdepthbuf_vertex>
}`,
      GRAIN_FRAGMENT
    )
  );
  points.frustumCulled = false;
  return points;
}
/**
 * The grains of the piece of the thread the eye is near, each where it is in it: from outside a cloud of points that grows out of
 * the hair as one comes up to it, from inside the whole sky full.
 */
function swarmPoints(count: number): View['swarm'] {
  const place = new Float32Array(3 * count),
    kind = new Float32Array(2 * count).map(() => Math.random());
  for (let i = 0; i < count; i++) {
    const turn = 2 * Math.PI * Math.random(),
      out = 0.46 * Math.sqrt(-2 * Math.log(1 - 0.94 * Math.random()));
    place.set([out * Math.cos(turn), out * Math.sin(turn), Math.random()], 3 * i);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(place, 3));
  geometry.setAttribute('kind', new T.BufferAttribute(kind, 2));
  const points = new T.Points(
    geometry,
    added(
      {
        middle: {value: new T.Vector3()},
        axis: {value: new T.Vector3(0, 0, 1)},
        half_: {value: 3e5},
        along: {value: 0},
        shown: {value: 0},
        reach: {value: 2e7},
        clock: {value: 0}
      },
      /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 kind;
uniform vec3 middle, axis;
uniform float half_, along, shown, reach, clock;
varying vec4 vGrain;
${TINT}
void main() {
  vec3 side = normalize(cross(axis, abs(axis.y) < .8 ? vec3(0., 1., 0.) : vec3(1., 0., 0.))), up = cross(side, axis);
  float on = fract(position.z - along) - .5;
  vec3 p = middle + half_ * (side * position.x + up * position.y + axis * (on * ${SWARM_LONG.toFixed(1)}));
  float far_ = length(p);
  p *= min(1., reach / far_);
  vec4 mvPosition = vec4(mat3(viewMatrix) * p, 1.);
  gl_Position = projectionMatrix * mvPosition;
  float large = kind.x * kind.x * kind.x;
  gl_PointSize = 3. + 5. * large;
  float twinkle = .7 + .3 * sin(clock * (.5 + 1.5 * kind.y) + 50. * kind.x);
  vGrain = vec4(grainTint(fract(kind.y * 17.3)), shown * twinkle * (.8 + 1.2 * large) * smoothstep(.5, .3, abs(on)));
  #include <logdepthbuf_vertex>
}`,
      GRAIN_FRAGMENT
    )
  );
  points.frustumCulled = false;
  return points;
}
/** A small bright body in a wide, faint glow. */
const GRAIN_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec4 vGrain;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(gl_PointCoord - .5) * 2.;
  if (r > 1. || vGrain.w < .004) discard;
  float glow = exp(-26. * r * r) * 2.4 + .16 * pow(1. - r, 2.);
  gl_FragColor = vec4(mix(vGrain.rgb, vec3(1.), .45 * exp(-40. * r * r)) * glow * vGrain.w, 1.);
}`;
/** Points on the skin of a part, in its own axes. */
function onSkin(o: T.Object3D, count: number, random: () => number): T.Vector3[] {
  o.updateWorldMatrix(true, true);
  const back = o.matrixWorld.clone().invert(),
    m = new T.Matrix4(),
    corners = [new T.Vector3(), new T.Vector3(), new T.Vector3()],
    found: T.Vector3[] = [],
    meshes: T.Mesh[] = [];
  o.traverse(mesh => {
    if (mesh instanceof T.Mesh && mesh.geometry.getAttribute('position')) meshes.push(mesh);
  });
  if (!meshes.length) return found;
  for (let tries = 0; found.length < count && tries < 30 * count; tries++) {
    const mesh = meshes[Math.floor(random() * meshes.length)],
      geometry: T.BufferGeometry = mesh.geometry,
      at = geometry.getAttribute('position'),
      {index} = geometry,
      i = 3 * Math.floor((random() * (index ? index.count : at.count)) / 3);
    m.multiplyMatrices(back, mesh.matrixWorld);
    corners.forEach((c, k) => c.fromBufferAttribute(at, index ? index.getX(i + k) : i + k).applyMatrix4(m));
    const [a, b, c] = corners,
      size = b.clone().sub(a).cross(c.clone().sub(a)).length();
    // Large faces take more of them; and none sits deep inside.
    if (size < 0.4 * random() * random()) continue;
    const [u, v] = [random(), random()].map((t, k) => (k ? t : Math.sqrt(t)));
    found.push(
      a
        .clone()
        .multiplyScalar(1 - u)
        .addScaledVector(b, u * (1 - v))
        .addScaledVector(c, u * v)
    );
  }
  return found;
}
function stuckPoints(parts: readonly FlightPart[], objectOf: (id: string) => T.Object3D | undefined) {
  const place: number[] = [],
    kind: number[] = [];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const p of parts) {
    const grains = readFlown(p.paint)?.grains ?? 0,
      o = grains && objectOf(p.id);
    if (!o) continue;
    o.updateMatrix();
    for (const at of onSkin(o, Math.min(26, 3 + 2 * grains), random)) {
      place.push(...at.applyMatrix4(o.matrix).toArray());
      kind.push(random(), random());
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(place, 3));
  geometry.setAttribute('kind', new T.Float32BufferAttribute(kind, 2));
  const points = new T.Points(
    geometry,
    added(
      {pixel: {value: 0.001}, clock: {value: 0}},
      /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 kind;
uniform float pixel, clock;
varying vec4 vGrain;
${TINT}
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
  float far_ = length(mvPosition.xyz), wide = (.02 + .03 * kind.x) / (far_ * pixel);
  // A finger's breadth toward the eye: half of a grain is in the skin.
  mvPosition.xyz *= 1. - min(.04 / far_, .5);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(5. * wide, 1.8, 40.);
  vGrain = vec4(grainTint(fract(kind.y * 17.3)), min(1., wide + .15) * (.75 + .25 * sin(clock * (.6 + kind.x) + 40. * kind.y)));
  #include <logdepthbuf_vertex>
}`,
      GRAIN_FRAGMENT
    )
  );
  points.frustumCulled = false;
  return points;
}
function free(o: {geometry: T.BufferGeometry; material: T.Material} & T.Object3D) {
  o.removeFromParent();
  o.geometry.dispose();
  o.material.dispose();
}
/** Takes all of it out of the scene, when a flight ends. */
export function releaseBand(): void {
  if (view) {
    view.group.removeFromParent();
    free(view.thread);
    free(view.grains);
    free(view.swarm);
  }
  if (stuck) free(stuck.points);
  view = stuck = null;
}
/**
 * Call once a frame with the flown craft; `dt`: real seconds, 0 while the flight stands still. `craft`: what its objects
 * hang on.
 */
export function showBand(
  f: Flight,
  dt: number,
  {scene, camera, craft}: {scene: T.Scene; camera: T.PerspectiveCamera; craft: T.Object3D},
  objectOf: (id: string) => T.Object3D | undefined,
  tier: RenderTier,
  /** Height of the picture in its own pixels. */
  height: number
): void {
  const time = f.universalTime,
    pixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, height);
  // What sticks to it goes with the craft wherever it is.
  looked += dt;
  if (looked > LOOK || !stuck) {
    looked = 0;
    const key = f.parts
      .map(p => (p.paint?.startsWith('^') ? p.id + (readFlown(p.paint)?.grains ?? 0) : ''))
      .join('');
    const any = f.parts.some(p => (readFlown(p.paint)?.grains ?? 0) > 0),
      whole = key + f.parts.length;
    if (stuck && (!any || stuck.key !== whole)) {
      free(stuck.points);
      stuck = null;
    }
    if (any && !stuck) {
      stuck = {points: stuckPoints(f.parts, objectOf), key: whole};
      scene.add(stuck.points);
    }
  }
  if (stuck) {
    stuck.points.position.copy(craft.position);
    stuck.points.quaternion.copy(craft.quaternion);
    stuck.points.material.uniforms.pixel.value = pixel;
    stuck.points.material.uniforms.clock.value += dt;
  }
  const at = bodyState(OBORO, time);
  eye.copy(camera.position).sub(at.position);
  const far = eye.length(),
    clear = overCloud(far - OBORO.radius);
  if (far > SEEN_FROM || !clear) {
    if (view) view.group.visible = false;
    return;
  }
  if (!view) {
    view = {
      group: new T.Group(),
      thread: threadMesh(),
      grains: grainPoints(GRAINS[tier]),
      swarm: swarmPoints(SWARM[tier])
    };
    view.group.name = 'band';
    view.group.add(view.thread, view.swarm, view.grains);
    scene.add(view.group);
  }
  view.group.visible = true;
  bandFrame(time, frame);
  const {uniforms} = view.thread.material;
  uniforms.axes.value.setFromMatrix4(frame);
  uniforms.origin.value.copy(eye).negate();
  uniforms.pixel.value = pixel;
  uniforms.reach.value = 0.45 * camera.far;
  // (Without the room of a high-range picture faint light needs more to be seen.)
  uniforms.gain.value =
    THREAD *
    clear *
    (tier === 'low' ? 2.4 : 1) *
    (1 - T.MathUtils.smoothstep(far, 0.4 * SEEN_FROM, SEEN_FROM));
  uniforms.clock.value = (uniforms.clock.value + dt) % 4096;
  const {off, half, foot, way} = placeInBand(eye, frame),
    near = off / half,
    // (Some last ones drift about the thread itself.)
    thick = Math.max(
      1 - T.MathUtils.smoothstep(near, 0.35, 1.1),
      0.05 * (1 - T.MathUtils.smoothstep(near, 2.2, 3.5))
    ),
    cloud = view.swarm.material.uniforms;
  view.swarm.visible = near < 11;
  if (view.swarm.visible) {
    cloud.middle.value.copy(foot).sub(eye);
    cloud.axis.value.copy(way);
    cloud.half_.value = half;
    // Each grain stays where it is while the eye moves along.
    cloud.along.value = (foot.length() / (half * SWARM_LONG)) % 1;
    cloud.shown.value = (tier === 'low' ? 1 : 0.8) * clear * (1 - T.MathUtils.smoothstep(near, 4, 11));
    cloud.reach.value = 0.4 * camera.far;
    cloud.clock.value = uniforms.clock.value;
  }
  view.grains.visible = thick > 0.002;
  if (!view.grains.visible) return;
  // They fall along the thread toward the planet, out of the Sun.
  along.copy(eye).normalize().multiplyScalar(-60);
  drift.copy(f.vel).sub(at.velocity).sub(along);
  drift.setLength(DRIFT * (1 - Math.exp(-drift.length() / 40)));
  offset.addScaledVector(drift, -dt / ROOM);
  for (const axis of ['x', 'y', 'z'] as const) offset[axis] -= Math.floor(offset[axis]);
  view.grains.material.uniforms.thick.value = thick;
  view.grains.material.uniforms.pixel.value = pixel;
}
