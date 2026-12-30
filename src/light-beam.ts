// What one sees of a drive that pushes with light (catalog.ts lightDrive). Space shows nothing of the beam: it leaves a face that
// glows deep red where the grains on its wheels let go of their light, brightest to whoever stands right behind it. In air it
// is a column of glaring gas, and where it comes to the ground that glares too. One mesh, one call; engine-plume.ts places and drives it as it does a flame.
import * as T from 'three';
import {ADDED_LIGHT} from './glow-blend.js';
import {AIR_TAKES, SPREAD} from './light-burns.js';

/** The wheels' lattice and size (m), as the model has them (assets-source/generate_hero_light.py). */
export const WHEEL_PITCH = 0.475,
  WHEEL_RIM = 0.2;
/** Radius (m) of the face that glows. */
export const FACE_RADIUS = 1.2;
/** The farthest (m) it is drawn: in thin air it glares fainter and farther. */
const FARTHEST = 20000,
  /** The ground is drawn lit up to here (m): beyond, it is no plane. */
  GROUND_LIT = 60000;
/** The way (m) after which air of this pressure (Pa) has taken all but a third of it. */
export const airPath = (pressure: number): number =>
  Math.min(1e9, 1 / (AIR_TAKES * 1.225 * Math.max(1e-9, pressure / 101325)));
/** How far (m) the glaring air is drawn. */
export const airReach = (pressure: number): number => Math.min(FARTHEST, 3 * airPath(pressure));

type Shared = Record<'uTime' | 'uVacuum' | 'uGround' | 'uGain' | 'uAirPath', T.IUniform>;
const vertexShader = /* glsl */ `
attribute float shell;
uniform float uVacuum;
uniform float uTime;
uniform float uSeed;
uniform vec4 uGround;
varying float vShell;
varying vec3 vAt; // face: metres on it; column: angle, metres down, share of its width
varying float vFacing;
varying float vHigh;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vShell = shell;
  vec4 mv;
  vec3 normal;
  if (shell < .5) {
    vAt = vec3(position.x, 0., position.z) * ${FACE_RADIUS.toFixed(2)};
    mv = modelViewMatrix * vec4(position, 1.);
    normal = normalize(normalMatrix * vec3(0., -1., 0.));
    vFacing = dot(normal, normalize(-mv.xyz));
  } else if (shell < 2.5) {
    // (Rings close together near the face.)
    float t = position.y * position.y * position.y * position.y, down = t * length(modelMatrix[1].xyz), share = shell < 1.5 ? .5 : 1.;
    float wide = share * (${FACE_RADIUS.toFixed(2)} + ${SPREAD.toFixed(3)} * down) / ${FACE_RADIUS.toFixed(2)};
    wide *= 1. + .07 * smoothstep(0., 3., down) * sin(down * .9 - uTime * 41. + uSeed * 6.2832 + shell);
    vAt = vec3(uv.x, down, share);
    mv = modelViewMatrix * vec4(position.x * wide, -t, position.z * wide, 1.);
    normal = normalize(normalMatrix * vec3(position.x, 0., position.z));
    vFacing = abs(dot(normal, normalize(mv.xyz)));
  } else if (shell > 3.5) {
    // Where it comes to the ground: a glare that faces the eye.
    vec3 from = (modelViewMatrix * vec4(0., 0., 0., 1.)).xyz, along = -normalize((modelViewMatrix * vec4(0., 1., 0., 0.)).xyz);
    float down = (dot(from, uGround.xyz) + uGround.w) / max(1e-4, -dot(along, uGround.xyz));
    bool lands = down > 0. && down < ${GROUND_LIT.toFixed(1)} && dot(along, uGround.xyz) < -.02;
    float size = lands ? 5. * (${FACE_RADIUS.toFixed(2)} + ${SPREAD.toFixed(3)} * down) : 0.;
    mv = vec4(from + along * down, 1.);
    // (Before the unevenness of the real ground.)
    mv.xyz -= normalize(mv.xyz) * min(size * 1.4, .5 * length(mv.xyz));
    mv.xy += uv * size;
    vAt = vec3(uv, down);
    vFacing = 1.;
  } else {
    mv = modelViewMatrix * vec4(0., -.002, 0., 1.);
    float size = length(modelMatrix[0].xyz) * mix(3.4, 1.7, uVacuum);
    normal = normalize(normalMatrix * vec3(0., -1., 0.));
    vFacing = dot(normal, normalize(-mv.xyz));
    mv.xy += uv * size;
    vAt = vec3(uv, 0.);
  }
  vHigh = dot(mv.xyz, uGround.xyz) + uGround.w;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const fragmentShader = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
uniform float uVacuum;
uniform float uAirPath;
uniform float uGain;
uniform float uPower;
uniform float uShare;
uniform float uSeed;
varying float vShell;
varying vec3 vAt;
varying float vFacing;
varying float vHigh;
#include <common>
#include <logdepthbuf_pars_fragment>
// Where on its wheel a place of the face lies: radius, and how far (rad) past the lamp the wheel has carried it.
vec2 onWheel(vec2 p) {
  vec2 a = vec2(p.x - p.y * .57735, p.y * 1.1547) / ${WHEEL_PITCH.toFixed(3)};
  vec3 c = vec3(a, -a.x - a.y), n = floor(c + .5), off = abs(n - c);
  if (off.x > off.y && off.x > off.z) n.x = -n.y - n.z;
  else if (off.y > off.z) n.y = -n.x - n.z;
  if (max(abs(n.x), max(abs(n.y), abs(n.x + n.y))) > 2.5) return vec2(9., 0.);
  vec2 d = p - vec2(n.x + .5 * n.y, .866025 * n.y) * ${WHEEL_PITCH.toFixed(3)};
  return vec2(length(d), mod(-atan(d.y, d.x), 6.2832));
}
void main() {
  #include <logdepthbuf_fragment>
  float power = (.25 + .75 * uPower) * uShare, air = 1. - uVacuum;
  vec3 color = vec3(0.);
  if (vShell < .5) {
    if (vFacing <= 0.) discard;
    vec2 p = vAt.xz, w = onWheel(p);
    float px = length(fwidth(p)), fine = clamp(.03 / max(px, 1e-5) - .5, 0., 1.);
    // The lamp stands at 0; the light is out before the wiper, a sixth of a turn on. Cell after cell goes by.
    float band = smoothstep(.055, .07, w.x) * (1. - smoothstep(.185, ${WHEEL_RIM.toFixed(2)}, w.x));
    float gone = exp(-3.4 * w.y) * (1. - smoothstep(.85, 1.05, w.y)) * smoothstep(0., .03, w.y);
    float beat = .75 + .25 * sin(w.y * 12. + uTime * 37.7 * uPower + uSeed * 40.);
    float speck = .7 + .6 * texture2D(uNoise, p * 5. + uTime * .9).r;
    float grains = mix(.17, band * (gone * beat * speck * 1.9 + .05), fine);
    float edge = 1. - smoothstep(.86, 1., length(p) / ${FACE_RADIUS.toFixed(2)});
    // Straight in its way it blinds.
    float into = mix(.7, 2.6, pow(clamp(vFacing, 0., 1.), 24.));
    color = (vec3(2.6, .035, .008) * grains + vec3(5., .75, .12) * pow(band * gone, 3.) * fine + vec3(.16, .003, .001)) * edge * into;
    color += vec3(3.2, 2.6, 2.7) * air * edge;
  } else if (vShell < 2.5) {
    if (air < .01 || vHigh < 0.) discard;
    float down = vAt.y, rim = clamp(vFacing, 0., 1.), px = fwidth(down), near_ = 1. / (1. + down * .04);
    // Torn by what it has just lit, fast; from afar an even glare.
    float fine = clamp(3. / max(px, 1e-4) - .5, 0., 1.);
    vec2 n = texture2D(uNoise, vec2(vAt.x * 3. + uSeed, down * .1 - uTime * 5.)).rg,
      m = texture2D(uNoise, vec2(vAt.x * 5. - uTime * .8, down * .23 - uTime * 9.)).rg;
    float torn = mix(.55, smoothstep(.3, .75, n.r * .7 + m.g * .6), fine), left = exp(-down / uAirPath);
    color = vShell < 1.5
      ? vec3(6., 5., 5.8) * pow(rim, 1.8) * mix(.8, .35 + .9 * m.r, fine)
      : mix(vec3(2.4, .62, .1), vec3(1.9, .9, 1.9), near_) * pow(rim, .7) * torn;
    color *= air * left;
  } else if (vShell > 3.5) {
    float r = length(vAt.xy), left = mix(exp(-vAt.z / uAirPath), 1., uVacuum);
    color = (vec3(9., 6.4, 4.6) * pow(max(0., 1. - 2.2 * r), 2.) + vec3(2.6, .8, .2) * pow(max(0., 1. - r), 3.)) * left;
  } else {
    float r = length(vAt.xy);
    color = mix(vec3(.26, .005, .001), vec3(1.6, 1.25, 1.35), air) * pow(max(0., 1. - r), 3.) * mix(.35, 1., smoothstep(-.2, .7, vFacing));
  }
  color *= .95 + .05 * sin(uTime * 61. + uSeed * 9.);
  // (Without bloom each layer clips by itself: the low tier gets less of them.)
  gl_FragColor = vec4(color * power * uGain * (vShell > .5 && vShell < 2.5 ? uGain * uGain * uGain : 1.), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const AROUND = 32,
  DOWN = 28;
let geometry: T.BufferGeometry | null = null;
/** The face, two shells of glaring air below it, the glow round it and the one on the ground: radius 1, from y = 0 to -1. */
export function beamGeometry(): T.BufferGeometry {
  if (geometry) return geometry;
  const position: number[] = [],
    uv: number[] = [],
    shell: number[] = [],
    index: number[] = [],
    put = (x: number, y: number, z: number, u: number, v: number, kind: number) =>
      position.push(x, y, z) && uv.push(u, v) && shell.push(kind);
  put(0, 0, 0, 0, 0, 0);
  for (let i = 0; i <= AROUND; i++) {
    const a = (i / AROUND) * 2 * Math.PI;
    put(Math.cos(a), 0, Math.sin(a), 0, 0, 0);
    if (i) index.push(0, i, i + 1);
  }
  for (const kind of [1, 2]) {
    const base = shell.length;
    for (let k = 0; k <= DOWN; k++)
      for (let i = 0; i <= AROUND; i++) {
        const a = (i / AROUND) * 2 * Math.PI;
        put(Math.cos(a), -k / DOWN, Math.sin(a), i / AROUND, k / DOWN, kind);
      }
    for (let k = 0; k < DOWN; k++)
      for (let i = 0; i < AROUND; i++) {
        const a = base + k * (AROUND + 1) + i,
          b = a + AROUND + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
  }
  for (const kind of [3, 4]) {
    const quad = shell.length;
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1]
    ])
      put(0, 0, 0, x, y, kind);
    index.push(quad, quad + 1, quad + 2, quad, quad + 2, quad + 3);
  }
  geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('shell', new T.Float32BufferAttribute(shell, 1));
  geometry.setIndex(index);
  geometry.boundingSphere = new T.Sphere(new T.Vector3(0, -0.5, 0), 4);
  return geometry;
}
/** Its material; what all flames share comes from engine-plume.ts. */
export const beamMaterial = (shared: Shared, noise: T.Texture): T.ShaderMaterial =>
  new T.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uVacuum: shared.uVacuum,
      uGround: shared.uGround,
      uGain: shared.uGain,
      uAirPath: shared.uAirPath,
      uNoise: {value: noise},
      uPower: {value: 1},
      uShare: {value: 1},
      uSeed: {value: Math.random()}
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    ...ADDED_LIGHT
  });
