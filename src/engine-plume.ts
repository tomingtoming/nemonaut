// Exhaust plumes of engines and RCS jets: three nested shells of revolution plus a nozzle glow, drawn
// additively in one call per plume by one shader program. The shells have no hard surface: each fragment is
// weighted by how squarely the shell faces the viewer, which reads as the depth of a glowing volume.
//  - Shape and brightness follow the ambient pressure (setPlumeAmbient): a narrow, bright pencil with shock
//    diamonds at sea level, a wide faint bell in vacuum.
//  - Every plume shares one geometry and one program; a plume owns only a small material with its own
//    power and seed. Released materials are pooled, not disposed: the renderer drops a shader program with
//    its last material and would compile it again at the next ignition.
//  - Colours are scene-referred HDR (see render-pipeline.ts): the core is far above the bloom threshold.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import {fxNoiseTexture} from './fx-noise.js';
import {FACE_RADIUS, airPath, airReach, beamGeometry, beamMaterial} from './light-beam.js';

export interface EnginePlumeDefinition {
  size: readonly number[];
  thrust?: number;
  thrustMedium?: 'independent' | 'air' | 'water';
  gimbalPivot?: readonly number[];
  isp?: number;
  ispSeaLevel?: number;
  solidMotor?: boolean;
  /** Pushes with light (light-beam.ts). */
  grains?: boolean;
  /** Exits of an engine with several chambers: [x, z, radius] in the part's frame. */
  nozzles?: readonly (readonly [number, number, number])[];
  /** Exits that stand anywhere and lean outwards: [x, y, z, radius, angle from the axis (rad)]. */
  cantedNozzles?: readonly (readonly [number, number, number, number, number])[];
}
export type PlumeKind = 'kerosene' | 'hydrogen' | 'solid' | 'jet' | 'rcs' | 'light';
interface PlumeLook {
  core: readonly [number, number, number];
  mantle: readonly [number, number, number];
  outer: readonly [number, number, number];
  /** Shock diamonds along the plume at sea level, and how strongly they show (0–1). */
  diamonds: number;
  shock: number;
  /** Least expansion (0 sea level … 1 vacuum): cold-gas jets spread even in air. */
  spread: number;
  /** Length in nozzle diameters at full thrust. */
  length: number;
  /** Colour of the light the plume casts. */
  light: readonly [number, number, number];
  /** Strength of the glow around the nozzle exit (a jet's flame sits inside its pipe: little). */
  glow: number;
  /** How much brighter the mantle and the mixing layer burn in air (0: as in vacuum): a flame as wide as its nozzle. */
  fill?: number;
}
const LOOKS: Record<PlumeKind, PlumeLook> = {
  kerosene: {
    core: [3.2, 2.5, 1.5],
    mantle: [2.6, 0.8, 0.11],
    outer: [0.8, 0.2, 0.04],
    diamonds: 5,
    shock: 1,
    spread: 0,
    length: 7,
    light: [1, 0.62, 0.3],
    glow: 1,
    fill: 1
  },
  hydrogen: {
    core: [2.6, 3.1, 4.4],
    mantle: [0.7, 1.05, 2.4],
    outer: [0.35, 0.2, 0.34],
    diamonds: 6,
    shock: 1,
    spread: 0,
    length: 6,
    light: [0.7, 0.8, 1],
    glow: 1
  },
  // A solid motor: burning aluminium, a brilliant orange-white flame so dense with glowing particles that
  // it reads opaque; wider and shorter than a liquid engine's, with no shock diamonds to see.
  solid: {
    // (Three boosters' flames overlap on the screen and add up: each stays well short of white.)
    core: [4.2, 3.0, 1.5],
    mantle: [3.8, 1.75, 0.4],
    outer: [2.2, 0.85, 0.2],
    diamonds: 0,
    shock: 0,
    spread: 0.2,
    length: 5.5,
    light: [1, 0.74, 0.42],
    glow: 1.15
  },
  jet: {
    core: [1.8, 2.8, 5],
    mantle: [2.4, 1.05, 0.33],
    outer: [0.5, 0.16, 0.06],
    // Seen from behind (the usual view of an aircraft), shock cells read as a row of rings: none.
    diamonds: 0,
    shock: 0,
    spread: 0,
    length: 4,
    light: [1, 0.6, 0.4],
    glow: 0.4
  },
  rcs: {
    core: [1.5, 1.7, 2],
    mantle: [0.5, 0.6, 0.75],
    outer: [0.16, 0.2, 0.25],
    diamonds: 0,
    shock: 0,
    spread: 0.72,
    length: 6,
    light: [0.8, 0.9, 1],
    glow: 0.7
  },
  // No flame: drawn by light-beam.ts. What it casts on things about it is the red of its face.
  light: {
    core: [0, 0, 0],
    mantle: [0, 0, 0],
    outer: [0, 0, 0],
    diamonds: 0,
    shock: 0,
    spread: 0,
    length: 0,
    light: [1, 0.05, 0.015],
    glow: 0
  }
};
/** Seconds a solid motor's flame takes to die at burn-out. */
const TAIL_OFF = 1,
  /** Seconds in which any flame is there, and in which a liquid or a jet engine's goes out: small ones and great ones. */
  RISE = 0.13,
  GOES_OUT = [0.2, 0.4] as const;
/** How long the flame of an engine of this thrust (N) takes to go out (s): what is in its chamber and pipes burns off. */
export const goesOutIn = (thrust: number): number =>
  T.MathUtils.lerp(...GOES_OUT, T.MathUtils.clamp(Math.log10(Math.max(1, thrust) / 5e3) / 2.3, 0, 1));
/** What share of a flame there is `since` seconds after its engine stopped, 1 to 0, and all gone at `whole`. */
export const afterBurn = (since: number, whole: number): number =>
  since < 0 || since >= whole ? 0 : (1 - since / whole) ** 2;
/** The effect clock (s) as last given to setPlumeAmbient, unwrapped. */
let clock = 0,
  /** How far (m) the air glares behind a drive that pushes with light. */
  beamLength = 1;
/** Sea-level pressure (Pa) the expansion is measured against. */
const SEA_LEVEL_PRESSURE = 101325;
const ambient = {
  uTime: {value: 0},
  uVacuum: {value: 0},
  uGain: {value: 1},
  uAirPath: {value: 1e9},
  uGround: {value: new T.Vector4(0, 1, 0, 1e9)}
};
/** The ground under the plumes in scene coordinates (a point and the up direction), or none. */
const ground = {point: new T.Vector3(), up: new T.Vector3(0, 1, 0), present: false};
let groundFrame = -1;
const viewPoint = new T.Vector3(),
  viewUp = new T.Vector3();
/**
 * Puts the ground plane into view space for the camera a plume is about to be drawn with, once per
 * rendered frame: scene coordinates are planet sized, so the plane is transformed here in doubles and the
 * shader only ever sees camera-relative numbers.
 */
function placeGround(renderer: T.WebGLRenderer, _scene: T.Scene, camera: T.Camera): void {
  if (groundFrame === renderer.info.render.frame) return;
  groundFrame = renderer.info.render.frame;
  if (!ground.present) {
    ambient.uGround.value.set(0, 1, 0, 1e9);
    return;
  }
  viewPoint.copy(ground.point).applyMatrix4(camera.matrixWorldInverse);
  viewUp.copy(ground.up).transformDirection(camera.matrixWorldInverse);
  ambient.uGround.value.set(viewUp.x, viewUp.y, viewUp.z, -viewUp.dot(viewPoint));
}
/** 0 at sea level … 1 in vacuum, for an ambient pressure in Pa. */
export function plumeExpansion(pressure: number): number {
  return 1 - Math.min(1, Math.max(0, pressure / SEA_LEVEL_PRESSURE)) ** 0.35;
}
/**
 * Sets what every plume shares this frame: the effect clock (s), the ambient pressure (Pa) and the ground
 * the exhaust splashes on (a point on it and the up direction, in scene coordinates), if there is one near.
 */
export function setPlumeAmbient(
  time: number,
  pressure: number,
  groundPoint?: T.Vector3,
  up?: T.Vector3
): void {
  clock = time;
  ambient.uTime.value = time % 512;
  ambient.uVacuum.value = plumeExpansion(pressure);
  ambient.uAirPath.value = airPath(pressure);
  beamLength = airReach(pressure);
  ground.present = !!groundPoint && !!up;
  if (groundPoint && up) {
    ground.point.copy(groundPoint);
    ground.up.copy(up);
  }
}

const vertexShader = /* glsl */ `
attribute float shell;
uniform float uTime;
uniform float uVacuum;
uniform float uSpread;
uniform float uSeed;
uniform float uDiamonds;
uniform float uShock;
uniform vec4 uGround;  // ground plane in view space: unit normal, distance
varying float vAlong;
varying float vShell;
varying float vFacing;
varying float vSplash;
varying float vRun;
varying vec2 vUv;
#include <common>
#include <logdepthbuf_pars_vertex>
float radius(float t, float s, float vacuum) {
  float exit = mix(.5, 1., s * .5);
  // In air: a column as wide as the nozzle. The core narrows to a point, the mantle keeps its width and
  // swells and necks with the shock cells, the mixing layer around it widens all the way down.
  float cells = uDiamonds > 0. ? cos(6.2832 * (t * uDiamonds - .18)) * exp(-2.4 * t) : 0.;
  float air = mix(.62, 1., s * .5) * mix(1., mix(.3, 1.6, s * .5), t) * (1. + .11 * uShock * min(s, 1.) * cells);
  float bell = exit * (1. + (2.2 + 2.6 * s) * (1. - exp(-2.6 * t)));
  return mix(air, bell, vacuum);
}
void main() {
  float vacuum = max(uVacuum, uSpread);
  vShell = shell;
  vUv = uv;
  vSplash = vRun = 0.;
  vec4 mv;
  if (shell < 2.5) {
    float t = -position.y;
    float r = radius(t, shell, vacuum), slope = (radius(t + .02, shell, vacuum) - r) / .02;
    float sway = .05 * t * sin(t * 11. - uTime * 31. + uSeed * 6.2832);
    vec3 p = vec3(position.x * r + sway, position.y, position.z * r);
    mv = modelViewMatrix * vec4(p, 1.);
    vec3 normal = normalize(normalMatrix * vec3(position.x, slope, position.z));
    vFacing = abs(dot(normal, normalize(mv.xyz)));
    vAlong = t;
    // Exhaust that would pass through the ground is turned outward along it: the part of the plume below
    // the plane lies down on the ground, as far from where the axis lands as it would have gone deep.
    float depth = -(dot(mv.xyz, uGround.xyz) + uGround.w);
    if (depth > 0.) {
      vec3 centre = (modelViewMatrix * vec4(0., position.y, 0., 1.)).xyz;
      vec3 out3 = mv.xyz - centre;
      out3 -= uGround.xyz * dot(out3, uGround.xyz);
      float spread = length(out3);
      // (Without air nothing holds it together or lifts it: it runs off wide and flat, and is soon too thin to see.)
      mv.xyz += uGround.xyz * (depth + .04 + mix(.22, .03, vacuum) * spread) + (spread > 1e-4 ? out3 / spread : vec3(0.)) * depth * mix(1.1, 1.9, vacuum);
      vSplash = min(1., depth * mix(3., .7, vacuum));
      vRun = depth / (length(modelMatrix[0].xyz) * 5.);
      vFacing = mix(vFacing, .8, vSplash);
    }
  } else {
    // Nozzle glow: a quad facing the viewer, sized by the nozzle's world radius.
    mv = modelViewMatrix * vec4(0., -.04, 0., 1.);
    float wide = length(modelMatrix[0].xyz) * (3.2 + 2.5 * vacuum);
    mv.xy += uv * wide;
    // (How far it is above the ground: it fades before it meets it, or the ground would cut it off in a line.)
    vRun = (dot(mv.xyz, uGround.xyz) + uGround.w) / wide;
    vFacing = 1.;
    vAlong = 0.;
  }
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
uniform float uVacuum;
uniform float uSpread;
uniform float uSeed;
uniform float uPower;
uniform float uShare;
uniform float uGain;
uniform float uDiamonds;
uniform float uShock;
uniform float uGlow;
uniform float uFill;
uniform vec3 uCore;
uniform vec3 uMantle;
uniform vec3 uOuter;
varying float vAlong;
varying float vShell;
varying float vFacing;
varying float vSplash;
varying float vRun;
varying vec2 vUv;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  // Multisampling extrapolates varyings past a triangle's edge: clamp what goes into pow().
  float vacuum = max(uVacuum, uSpread), power = (.3 + .7 * uPower) * uShare, facing = clamp(vFacing, 0., 1.);
  float flicker = (.9 + .1 * sin(uTime * 53. + uSeed * 40.)) * (.94 + .06 * sin(uTime * 19.7 + uSeed * 11.));
  vec3 color;
  if (vShell > 2.5) {
    float r = length(vUv);
    color = mix(uMantle, uCore, .35) * pow(max(0., 1. - r), 3.) * .55 * mix(1., .45, vacuum) * uGlow * smoothstep(0., .4, vRun);
  } else {
    float t = clamp(vAlong, 0., 1.);
    // Streaks running down the plume, faster in the core.
    vec2 n = texture2D(uNoise, vec2(vUv.x * 2. + uSeed, t * (1.2 + vShell * .5) - uTime * (4.5 - vShell))).rg;
    float streak = .55 + .9 * n.r * (.6 + .8 * n.g);
    // Flame lying on the ground: torn into tongues, no shock pattern.
    float splash = clamp(vSplash, 0., 1.);
    if (splash > 0.) {
      // Along the ground the gas runs outward in rays, not in rings: fine across the flow, long along it.
      vec2 m = texture2D(uNoise, vec2(vUv.x * 7. + uSeed, t * .5 - uTime * 1.9)).rg;
      streak = mix(streak, 2.6 * uGain * m.r * m.g * (.35 + m.r), splash);
    }
    // What lands still burns: the flame does not fade out on its way down as it does in free air.
    float tail = mix(1. - smoothstep(mix(.72, .3, vacuum), 1., t), 1., .4 * splash * (1. - vacuum));
    tail *= mix(1., exp(-2.6 * max(vRun, 0.)), vacuum);
    float thin = mix(1., .22, vacuum);
    // A shell seen edge-on is its outline. In air that rim is the flame's edge; in vacuum, where the shells
    // are wide apart, it would draw each of them as a hard band, so there they fade toward their rims.
    float soft = 1. + .75 * vacuum;
    float cell = t * uDiamonds - .18;
    if (vShell < .5) {
      float along = mix(pow(1. - t, 1.6), exp(-7. * t), vacuum);
      // Shock diamonds: bright cells in a dimmer core, so they show instead of drowning in it.
      float diamond = pow(.5 + .5 * cos(6.2832 * cell), 4.) * exp(-2.0 * t) * (1. - vacuum) * (1. - vacuum) * (1. - splash) * uShock;
      float lull = mix(1., .34, (1. - vacuum) * (1. - splash) * uShock);
      color = uCore * (along * lull * mix(.4 + .35 * streak, streak, splash) + diamond * 3.) * pow(facing, 1.4 * soft);
      color *= mix(1., .55, vacuum);
    } else if (vShell < 1.5) {
      float along = mix(pow(1. - t, 1.1), exp(-3.2 * t), vacuum);
      float diamond = pow(.5 + .5 * cos(6.2832 * cell), 3.) * exp(-2.6 * t) * (1. - vacuum) * (1. - splash) * uShock;
      color = uMantle * (along * streak + diamond * .6) * pow(facing, 1.1 * soft) * thin * (1. + .15 * uFill * (1. - vacuum));
    } else {
      float along = smoothstep(0., .12, t) * mix(1. - t, exp(-2.2 * t), vacuum);
      // The mixing layer in air: ragged, torn further the further down, and brighter than a thin vacuum
      // shell. Thin exhaust in vacuum glows pale, not sooty.
      float torn = mix(streak * streak, 1.8 * streak * streak * smoothstep(.15, .8, n.g + .3 * (1. - t)), (1. - vacuum) * (1. - splash));
      color = mix(uOuter * (1. + .6 * (1. - vacuum)), vec3(dot(uOuter, vec3(.6))) * vec3(.8, .9, 1.2), vacuum * .7) * along * torn * pow(facing, .9 * soft) * thin * (1. + .6 * uFill * (1. - vacuum));
    }
    // The softer rims take light out of the wide vacuum bell: given back, so its shape stays as bright.
    color *= tail * (1. + .55 * vacuum);
  }
  // Where the jet lands it is hottest: a white disc under the nozzle, cooling outward along the ground.
  float landed = clamp(vSplash, 0., 1.);
  color *= 1. + (2.2 * smoothstep(0., .12, landed) * (1. - landed) * (1. - landed) + .3 * landed) * uGain * uGain * (1. - .9 * vacuum);
  // Dither: the shells' smooth gradients band in the float target without it.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  color *= .94 + .12 * grain;
  gl_FragColor = vec4(color * power * flicker * uGain, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RINGS = 24,
  SEGMENTS = 20;
let sharedGeometry: T.BufferGeometry | null = null;
/**
 * Unit plume: three shells of radius 1 from y = 0 (nozzle exit) down to y = -1 and the glow quad. The
 * vertex shader gives the shells their profile, so the bounds are set by hand and meshes are not culled.
 */
function plumeGeometry(): T.BufferGeometry {
  if (sharedGeometry) return sharedGeometry;
  const positions: number[] = [],
    uvs: number[] = [],
    shells: number[] = [],
    indices: number[] = [];
  for (let shell = 0; shell < 3; shell++) {
    const base = positions.length / 3;
    for (let ring = 0; ring <= RINGS; ring++) {
      const t = (ring / RINGS) ** 1.4;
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
  const quad = positions.length / 3;
  for (const [x, y] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ]) {
    positions.push(0, 0, 0);
    uvs.push(x, y);
    shells.push(3);
  }
  indices.push(quad, quad + 1, quad + 2, quad, quad + 2, quad + 3);
  sharedGeometry = new T.BufferGeometry();
  sharedGeometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  sharedGeometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  sharedGeometry.setAttribute('shell', new T.Float32BufferAttribute(shells, 1));
  sharedGeometry.setIndex(indices);
  sharedGeometry.boundingSphere = new T.Sphere(new T.Vector3(0, -0.5, 0), 8);
  return sharedGeometry;
}
export type PlumeMesh = T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
const spareMaterials = new Set<T.ShaderMaterial>(),
  spareBeams: T.ShaderMaterial[] = [];
function plumeMaterial(kind: PlumeKind): T.ShaderMaterial {
  const look = LOOKS[kind];
  let material: T.ShaderMaterial | null = null;
  for (const spare of spareMaterials) {
    spareMaterials.delete(spare);
    material = spare;
    break;
  }
  material ??= new T.ShaderMaterial({
    uniforms: {
      uTime: ambient.uTime,
      uVacuum: ambient.uVacuum,
      uNoise: {value: fxNoiseTexture()},
      uPower: {value: 1},
      uShare: {value: 1},
      uSeed: {value: 0},
      uSpread: {value: 0},
      uGround: ambient.uGround,
      uGain: ambient.uGain,
      uDiamonds: {value: 0},
      uShock: {value: 0},
      uGlow: {value: 1},
      uFill: {value: 0},
      uCore: {value: new T.Vector3()},
      uMantle: {value: new T.Vector3()},
      uOuter: {value: new T.Vector3()}
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    ...ADDED_LIGHT
  });
  const u = material.uniforms;
  u.uPower.value = u.uShare.value = 1;
  u.uSeed.value = Math.random();
  u.uSpread.value = look.spread;
  u.uDiamonds.value = look.diamonds;
  u.uShock.value = look.shock;
  u.uGlow.value = look.glow;
  u.uFill.value = look.fill ?? 0;
  u.uCore.value.fromArray(look.core);
  u.uMantle.value.fromArray(look.mantle);
  u.uOuter.value.fromArray(look.outer);
  return material;
}
/**
 * A plume mesh along -Y from its origin (the nozzle exit) with exit radius `radius` and length `length`
 * (m) at full power.
 */
export function createPlume(kind: PlumeKind, radius: number, length: number): PlumeMesh {
  const mesh =
    kind === 'light'
      ? new T.Mesh(beamGeometry(), spareBeams.pop() ?? beamMaterial(ambient, fxNoiseTexture()))
      : new T.Mesh(plumeGeometry(), plumeMaterial(kind));
  mesh.scale.set(radius, length, radius);
  mesh.onBeforeRender = placeGround;
  mesh.userData.plume = kind;
  mesh.userData.plumeLength = length;
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = false;
  return mesh;
}
/**
 * Sets a plume's strength (0–1): brightness in the shader, with the visibility left to the caller. A throttled flame
 * is still a bright one; `share` below 1 makes it weaker than any throttle does, down to nothing.
 */
export function setPlumePower(mesh: PlumeMesh, power: number, share = 1): void {
  mesh.material.uniforms.uPower.value = power;
  mesh.material.uniforms.uShare.value = share;
}
/** The share of its full thrust a plume's flame and light stand for just now (0–1). */
export function plumePower(mesh: PlumeMesh): number {
  const {uPower, uShare} = mesh.material.uniforms,
    power: unknown = uPower.value,
    share: unknown = uShare.value;
  return typeof power === 'number' && typeof share === 'number' ? power * share : 0;
}
/** True for the meshes createPlume made. */
export function isPlume(o: T.Object3D): o is PlumeMesh {
  return (
    typeof o.userData.plume === 'string' && o instanceof T.Mesh && o.material instanceof T.ShaderMaterial
  );
}
/** Returns a plume's material to the pool when its mesh leaves the scene. The geometry is shared. */
export function releasePlume(mesh: PlumeMesh): void {
  if (mesh.userData.plume === 'light') spareBeams.push(mesh.material);
  else spareMaterials.add(mesh.material);
}
function gimbalPivotY(d: EnginePlumeDefinition): number {
  if (!d.gimbalPivot) throw Error('ジンバル支点が定義されていません');
  return d.gimbalPivot[1];
}
/** The look of an engine's exhaust: jets breathe air; engines that only work in vacuum burn hydrogen blue. */
export function enginePlumeKind(d: EnginePlumeDefinition): PlumeKind {
  if (d.grains) return 'light';
  if (d.thrustMedium === 'air') return 'jet';
  if (d.solidMotor) return 'solid';
  return d.isp && d.ispSeaLevel && d.ispSeaLevel < 0.5 * d.isp ? 'hydrogen' : 'kerosene';
}
/**
 * Brightness of every plume: 1 where bloom carries the glow. Without bloom (the `low` tier) the additive
 * layers sum in display space and clip to flat white, so they are drawn dimmer there.
 */
export function setPlumeGain(gain: number): void {
  ambient.uGain.value = gain;
}
export function plumeLight(mesh: T.Object3D): readonly [number, number, number] {
  const kind: unknown = mesh.userData.plume;
  return kind === 'hydrogen' || kind === 'solid' || kind === 'jet' || kind === 'rcs' || kind === 'light'
    ? LOOKS[kind].light
    : LOOKS.kerosene.light;
}
/** One plume per canted exit, of an escape tower's motor: the others ride on the first, each in its own direction. */
function cantedPlume(
  definition: EnginePlumeDefinition,
  exits: readonly (readonly [number, number, number, number, number])[]
): PlumeMesh {
  const kind = enginePlumeKind(definition),
    [[, , , exit]] = exits,
    radius = exit * 0.87,
    mesh = createPlume(kind, radius, LOOKS[kind].length * exit * 2.4),
    placed = exits.map(([x, y, z, , angle]) =>
      new T.Matrix4().compose(
        new T.Vector3(x, y, z),
        new T.Quaternion().setFromAxisAngle(new T.Vector3(-z, 0, x).normalize(), angle),
        mesh.scale
      )
    ),
    back = placed[0].clone().invert();
  placed[0].decompose(mesh.position, mesh.quaternion, mesh.scale);
  for (const place of placed.slice(1)) {
    const twin = new T.Mesh(mesh.geometry, mesh.material);
    twin.onBeforeRender = placeGround;
    twin.userData.plume = kind;
    twin.frustumCulled = false;
    twin.renderOrder = 5;
    twin.matrixAutoUpdate = false;
    twin.matrix.multiplyMatrices(back, place);
    mesh.add(twin);
  }
  mesh.userData.nominalThrust = definition.thrust;
  return mesh;
}
// Keep the nozzle exit fixed while scaling the plume along its exhaust axis.
export function createEnginePlume(definition: EnginePlumeDefinition, gimballed = false): PlumeMesh {
  if (definition.cantedNozzles) return cantedPlume(definition, definition.cantedNozzles);
  if (definition.grains) {
    const beam = createPlume('light', FACE_RADIUS, 1);
    // (Just before the face, whose wheels it lights.)
    beam.position.y = -definition.size[1] / 2 - 0.003;
    beam.userData.nominalThrust = definition.thrust;
    return beam;
  }
  const diameter = definition.size[0] / 1.25,
    kind = enginePlumeKind(definition),
    [first, ...others] = definition.nozzles ?? [],
    radius = first ? first[2] * 0.87 : (kind === 'solid' ? 0.46 : 0.36) * diameter,
    mesh = createPlume(kind, radius, LOOKS[kind].length * diameter);
  if (first) mesh.position.set(first[0], 0, first[1]);
  for (const [x, z] of others) {
    // The other chambers burn as the first does: its material, its size, beside it (in units of its radius).
    const twin = new T.Mesh(mesh.geometry, mesh.material);
    twin.onBeforeRender = placeGround;
    twin.userData.plume = kind;
    twin.frustumCulled = false;
    twin.renderOrder = 5;
    twin.position.set((x - first[0]) / radius, 0, (z - first[1]) / radius);
    mesh.add(twin);
  }
  mesh.position.y = -definition.size[1] / 2 - (gimballed ? gimbalPivotY(definition) : 0);
  mesh.userData.nominalThrust = definition.thrust;
  return mesh;
}

// Use delivered thrust, including fuel starvation, atmospheric loss and thrust limits.
export function updateEnginePlume(mesh: PlumeMesh, thrust: number, crashed: boolean): void {
  const ratio = Math.min(1, Math.max(0, thrust / (mesh.userData.nominalThrust || 1))),
    length: unknown = mesh.userData.plumeLength;
  let power = ratio,
    share = 1,
    visible = thrust > 1 && !crashed;
  const data = mesh.userData,
    burnt = typeof data.burnPower === 'number' ? data.burnPower : 0;
  if (visible) {
    // (From nothing, or from what was left of the flame: it never steps down as it is lit again.)
    if (typeof data.litAt !== 'number')
      data.litAt = clock - RISE * Math.sqrt(typeof data.left === 'number' ? data.left : 0);
    share = T.MathUtils.clamp((clock - data.litAt) / RISE, 0.1, 1) ** 2;
    data.burnPower = ratio;
    data.burnShare = share;
    data.burnEnd = undefined;
  } else {
    data.litAt = undefined;
    if (!crashed && burnt > 0) {
      // Tail-off: a solid motor does not cut out, the last grain sputters for a second; the others go out quickly.
      const solid = data.plume === 'solid',
        nominal: unknown = data.nominalThrust,
        whole = solid ? TAIL_OFF : goesOutIn(typeof nominal === 'number' ? nominal : 0),
        since = clock - (typeof data.burnEnd === 'number' ? data.burnEnd : (data.burnEnd = clock));
      if (since >= 0 && since < whole) {
        const left = 1 - since / whole;
        power =
          burnt *
          (solid
            ? left *
              left *
              (1 - 0.45 * Math.min(1, since / 0.12) * (1 - Math.sin(since * 61) * Math.sin(since * 23)))
            : 1);
        share = solid
          ? 1
          : afterBurn(since, whole) * (typeof data.burnShare === 'number' ? data.burnShare : 1);
        visible = power * share > 0.002;
      }
    }
  }
  data.left = visible ? share : 0;
  mesh.visible = visible;
  mesh.scale.y =
    data.plume === 'light'
      ? beamLength
      : (typeof length === 'number' ? length : 1) * (0.4 + 0.6 * power * share);
  setPlumePower(mesh, power, share);
}
/** Seconds since a solid motor's plume burnt out, or null while it burns or before it was lit. */
export function plumeBurnout(mesh: T.Object3D): number | null {
  const end: unknown = mesh.userData.burnEnd;
  return mesh.userData.plume === 'solid' && typeof end === 'number' && clock >= end ? clock - end : null;
}
