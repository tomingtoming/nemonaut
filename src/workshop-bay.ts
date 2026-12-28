// Workshop bay: the assembly hall around the craft (shell, structure, lamps, door, props), the turntable
// deck, the floor and its grid, the studio lighting of the craft, and their fitting to the craft.
// No import-time side effects: app.ts calls buildWorkshopBay() where the geometry was built before.
//
// The hall is fitted to the craft (2 m or 80 m) by laying it out again, never by scaling detailed geometry:
// bays, trusses and lamps are added, props keep their real size, and the surface shaders work in bay
// space (metres), so nothing stretches. What is drawn:
//  - shell (walls, roof) and floor: three meshes sharing one shader (hallSurface) that paints concrete,
//    cladding, floor markings, lamp pools, the door's daylight and the contact darkening under the craft.
//    The walls face inward only, so a camera that orbits outside the hall looks through them.
//  - structure and props: two InstancedMeshes (boxes, cylinders) with a colour per instance.
//  - lamps, windows, door slit: one InstancedMesh of unlit HDR boxes (they bloom on the HDR tiers).
//  - daylight shafts: a few additive quads at the door.
// The hall casts no shadows: the key light's shadow map is fitted to the craft alone.
import {readyBehindVeil, shadersPending} from './shader-gate.js';
import {transitPending} from './transition-veil.js';
import {clearView, lookAtCraft, stepsAside} from './clear-view.js';
import * as T from 'three';
import {workshopLayout, workshopFrame, type WorkshopLayout} from './workshop-layout.js';
import {state} from './app-state.js';
import {sceneCore, editorMarkers, mainRenderQuality, objects, setWorkshopFog} from './scene.js';
import {surfaceNoise} from './surface-noise.js';
import {MIRRORED_LAYER, PlaceEnvironment} from './place-environment.js';
import {contentTier} from './render-quality.js';
import {shadowBias, sunPenumbra} from './flight-shadows.js';
import {StandSearch, type StandFor} from './stand-search.js';
import {layingOutCraft, standingDresser, whenLaidOut} from './workshop-livery.js';
import type {Part} from './catalog.js';
import {opensBelow} from './first-craft.js';
import {LEG, standKind, STAND_HEIGHT, type Beam} from './craft-stand.js';
import {groundPlane} from './deck-contact.js';
import {spec} from './catalog.js';
import {hallLight} from './hall-light.js';
import {buildProps, PROP_KINDS, type PropKind} from './hangar-props.js';

/** Interior of the hall in bay space: x within ±halfW, z within ±halfD, floor to `height`. */
type Hall = {
  halfW: number;
  height: number;
  halfD: number;
  /** Size of the structural module relative to the smallest hall (bay spacing 8 m × unit). */
  unit: number;
  deck: number;
  /** Height of the craft's top above the floor, in 2.5 m steps: lamps, hook and scaffolds reach for it. */
  top: number;
  sph: boolean;
};
type Instance = {matrix: T.Matrix4; color: T.Color};
type HallUniforms = {
  hallNoise: {value: T.Texture};
  hallOrigin: {value: T.Vector3};
  /** halfW, height, halfD, unit. */
  hallSize: {value: T.Vector4};
  /** Ceiling lamp spacing in x and z, their height, height of the wall lamps. */
  hallLamps: {value: T.Vector4};
  /** Deck radius, door half width, 1 in the aircraft hangar, half width of the lane to the door. */
  hallDeck: {value: T.Vector4};
  /** Footprint of the craft: centre x and z in bay space, half extents. */
  hallCraft: {value: T.Vector4};
  /** Spacing of the floor joints: the building grid's step (1 m but in the largest halls). */
  hallGrid: {value: number};
  /** Strength of the hall's own lamps and daylight (hall-light.ts). */
  hallDim: {value: number};
};
// The layout puts the floor 0.2 m under the craft's lowest point; the turntable rises to just under it, so
// the craft stands on the deck instead of hovering over it.
const FLOOR_TOP = -0.175,
  DECK_TOP = 0.19,
  /** How far the turntable reaches into the floor; air under a tyre; how high over the deck the shade of a foot lies. */
  DECK_ROOT = 0.6,
  UNDER_TYRE = 0.002,
  SHADE_OVER = 0.006,
  KEY_DIRECTION = new T.Vector3(),
  SURFACE = {floor: 0, deck: 1, shell: 2};
const HALL_VERTEX_PARS = /* glsl */ `
uniform vec3 hallOrigin;
varying vec3 vHallPos;
varying vec3 vHallNrm;
`;
const HALL_VERTEX = /* glsl */ `
vHallPos = (modelMatrix * vec4(transformed, 1.0)).xyz - hallOrigin;
vHallNrm = normalize(mat3(modelMatrix) * objectNormal);
`;
const HALL_FRAGMENT_PARS = /* glsl */ `
uniform sampler2D hallNoise;
uniform vec4 hallSize;
uniform vec4 hallLamps;
uniform vec4 hallDeck;
uniform vec4 hallCraft;
uniform float hallGrid;
uniform float hallDim;
// What is left of the mirrored hall under the craft.
float hallShade = 1.0;
uniform float hallKind;
uniform vec3 hallOrigin;
varying vec3 vHallPos;
varying vec3 vHallNrm;
// A line 'w' wide around d = 0; thinner than a pixel it is drawn a pixel wide and fainter.
float hallLine(float d, float w, float px) {
  float ww = max(w, px);
  return (1.0 - smoothstep(0.5 * ww, 0.5 * ww + px, abs(d))) * (w / ww);
}
`;
const HALL_FRAGMENT = /* glsl */ `
{
  vec3 p = vHallPos;
  float u = hallSize.w;
  float px = max(length(dFdx(p)), length(dFdy(p)));
  if (hallKind < 1.5) {
    float r = length(p.xz), R = hallDeck.x, sph = hallDeck.z;
    vec4 n1 = texture2D(hallNoise, p.xz * 0.043);
    vec4 n2 = texture2D(hallNoise, p.xz * 0.37 + 0.31);
    vec3 base;
    float rough;
    if (hallKind < 0.5) {
      // Polished concrete: cloudy tone, patches worn matt, slab joints.
      float cloud = n1.r * 0.6 + n2.a * 0.4;
      base = mix(vec3(0.066, 0.07, 0.073), vec3(0.092, 0.094, 0.093), cloud) * (0.92 + 0.16 * n2.g);
      base = mix(base, base * vec3(1.12, 1.05, 0.94), sph);
      rough = mix(0.27, 0.4, smoothstep(0.2, 0.8, n1.a)) + (n2.b - 0.5) * 0.05;
      // Slab joints on the building grid itself (same origin and step as the placement grid, which is
      // drawn over them only while a part is being placed), every fifth one a wider expansion joint.
      vec2 j = abs((fract(p.xz / hallGrid + 0.5) - 0.5) * hallGrid);
      vec2 j5 = abs((fract(p.xz / (5.0 * hallGrid) + 0.5) - 0.5) * 5.0 * hallGrid);
      float joint = max(0.55 * hallLine(min(j.x, j.y), 0.02, px), hallLine(min(j5.x, j5.y), 0.045, px));
      // Joints read near the craft, where parts are placed, and sink into the slab farther out.
      base *= 1.0 - joint * mix(0.42, 0.16, smoothstep(R + 4.0, R + 22.0, r));
      rough = mix(rough, 0.85, joint);
      // Paint, worn through in patches: hazard ring round the turntable, lane to the door, walkways
      // along the side walls.
      float wear = smoothstep(0.24, 0.46, n2.r * 0.75 + n2.b * 0.25);
      vec3 yellow = vec3(0.3, 0.17, 0.012), white = vec3(0.2, 0.205, 0.2);
      float ring = hallLine(r - (R + 0.8), 0.42, px);
      float stripes = floor(R * 6.2832 / 1.1);
      float hatch = step(0.5, fract(atan(p.z, p.x) * 0.15915 * stripes + (r - R) * 1.6));
      vec3 paint = mix(vec3(0.012), yellow, hatch);
      float mask = ring;
      float lane = step(p.z, -(R + 1.9)) * step(0.8 - hallSize.z, p.z);
      float edges = 0.0;
      float centre = hallLine(p.x, mix(0.15, 0.3, sph), px) * mix(step(0.5, fract(p.z / 3.2)), 1.0, sph);
      float laneMask = max(edges, centre) * lane;
      paint = mix(paint, mix(white, yellow, max(sph, centre)), step(mask, laneMask));
      mask = max(mask, laneMask);
      float fromWall = hallSize.x - abs(p.x);
      float walk = hallLine(fromWall - 4.2 * u, 0.12, px);
      float walkFill = step(2.4 * u, fromWall) * step(fromWall, 4.2 * u);
      base = mix(base, vec3(0.02, 0.06, 0.045), walkFill * wear * 0.6);
      paint = mix(paint, white, step(mask, walk));
      mask = max(mask, walk);
      base = mix(base, paint, mask * wear * 0.92);
      rough = mix(rough, 0.5, mask * wear);
    } else {
      // Turntable: turned steel plate with segment seams.
      float around = atan(p.z, p.x) * 0.15915;
      float brush = texture2D(hallNoise, vec2(around * 3.0, r * 2.9)).g;
      base = vec3(0.082, 0.09, 0.095) * (0.92 + 0.16 * brush) * (0.9 + 0.2 * n2.r);
      rough = 0.44 + 0.1 * (brush - 0.5) + 0.08 * n2.a;
      float seam = hallLine((fract(around * 12.0) - 0.5) * r * 0.5236, 0.02, px) * step(0.25 * R, r);
      seam = max(seam, hallLine(r - 0.25 * R, 0.02, px));
      seam = max(seam, hallLine(r - 0.62 * R, 0.02, px));
      base *= 1.0 - 0.6 * seam;
      // Worn dull: a mirror shows no shadow, and the shadow is what sets a craft on its wheels.
      metalnessFactor = 0.15;
    }
    // Light the real lamps cannot give: pools under the lamp rows, the key as a spot on the turntable,
    // daylight spilling in from the door, and the craft's contact darkening.
    vec2 phase = cos((p.xz + hallSize.xz) / hallLamps.xy * 6.2832 - 3.1416) * 0.5 + 0.5;
    float pool = pow(max(phase.x * phase.y, 0.0), 1.3);
    float contrast = clamp(1.4 * min(hallLamps.x, hallLamps.y) / hallLamps.z, 0.25, 0.85);
    float falloff = r / (R * 1.8 + 7.0);
    float spot = exp(-falloff * falloff);
    vec3 lit = mix(vec3(0.16), vec3(1.0), spot)
      * mix(vec3(1.0 - 0.6 * contrast), vec3(1.08, 1.0, 0.88) * (1.0 + 1.2 * contrast), pool);
    float dz = p.z + hallSize.z;
    float spread = mix(0.3 * u, hallDeck.y, sph) + dz * mix(0.07, 0.3, sph);
    float spill = (1.0 - smoothstep(spread * 0.5, spread * 1.5, abs(p.x)))
      * exp(-dz / (hallSize.z * mix(0.75, 1.2, sph)));
    // Lamps mirrored in the polished slab: the view ray, reflected, meets the lamp plane; each lamp is a
    // soft box there, blurred with roughness and distance, weighted by Fresnel.
    vec3 toEye = normalize(cameraPosition - hallOrigin - p);
    float climb = clamp(toEye.y, 0.02, 1.0);
    vec2 hit = p.xz - toEye.xz * (hallLamps.z / climb);
    vec2 lamp = abs((fract((hit + hallSize.xz) / hallLamps.xy) - 0.5) * hallLamps.xy);
    float blur = (0.25 + 2.2 * rough) * hallLamps.z / climb * 0.12;
    float mirrored = (1.0 - smoothstep(0.85 * u - blur, 0.85 * u + blur, lamp.x))
      * (1.0 - smoothstep(0.25 * u - blur, 0.25 * u + blur, lamp.y));
    float fresnel = 0.04 + 0.96 * pow(1.0 - climb, 5.0);
    float inside = step(abs(hit.x), hallSize.x) * step(abs(hit.y), hallSize.z);
    totalEmissiveRadiance += hallDim * vec3(6.4, 5.5, 4.1) * mirrored * fresnel * inside * min(1.0, 0.5 * u / blur) * (1.0 - rough);
    totalEmissiveRadiance += hallDim * base * (vec3(0.5, 0.72, 1.0) * spill * mix(4.2, 2.6, sph)
      + vec3(1.0, 0.86, 0.7) * pool * contrast * 1.1);
    // Contact darkening: the craft's footprint as a rounded box, soft over a quarter of its width.
    float corner = 0.6 * min(hallCraft.z, hallCraft.w);
    vec2 q = abs(p.xz - hallCraft.xy) - hallCraft.zw + corner;
    float outside = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
    float soft = 0.35 + 0.3 * min(hallCraft.z, hallCraft.w);
    float occlusion = 1.0 - smoothstep(-soft, soft, outside);
    diffuseColor.rgb = base * lit * (1.0 - 0.3 * occlusion);
    hallShade = 1.0 - 0.8 * occlusion;
    totalEmissiveRadiance *= hallShade;
    roughnessFactor = clamp(rough, 0.06, 1.0);
  } else {
    // Shell: shaded here, not by the scene's lights (the key would wash every wall evenly).
    vec3 n = vHallNrm;
    vec3 radiance;
    if (abs(n.y) > 0.5) {
      float purlin = hallLine((fract(p.z / (2.0 * u)) - 0.5) * 2.0 * u, 0.25 * u, px);
      radiance = vec3(0.003, 0.004, 0.005) * (1.0 + 1.5 * purlin);
    } else {
      bool side = abs(n.x) > 0.5;
      float t = side ? p.z : p.x;
      float halfT = side ? hallSize.z : hallSize.x;
      float spacing = side ? hallLamps.y : hallLamps.x;
      float y = p.y;
      vec4 n1 = texture2D(hallNoise, vec2(t, y) * 0.061);
      float streaks = texture2D(hallNoise, vec2(t * 0.33, y * 0.021)).g;
      // Corrugated cladding above a concrete dado.
      float rib = sin(t * 6.2832 / (0.34 * u)) * clamp(0.11 * u / px - 0.35, 0.0, 1.0);
      vec3 clad = mix(vec3(0.02, 0.034, 0.042), vec3(0.05, 0.047, 0.04), hallDeck.z);
      clad *= (1.0 + 0.24 * rib) * (0.72 + 0.56 * n1.r);
      float course = 4.6 * u;
      clad *= 1.0 - 0.5 * hallLine((fract(y / course) - 0.5) * course, 0.1 * u, px);
      vec3 concrete = vec3(0.045, 0.047, 0.048) * (0.7 + 0.6 * n1.a);
      float dado = 3.0 * u;
      vec3 base = mix(clad, concrete, 1.0 - smoothstep(dado - 0.03, dado + 0.03, y));
      base *= 0.72 + 0.56 * streaks;
      // Ambient falls off with height; every column carries a lamp that washes the wall below it.
      float ambient = mix(0.5, 0.1, smoothstep(0.0, hallSize.y * 0.8, y));
      float dt = (fract((t + halfT) / spacing + 0.5) - 0.5) * spacing;
      float below = max(hallLamps.w - y, 0.0);
      float across = dt / (0.4 * u + 0.45 * below), down = below / (3.2 * u);
      float wash = exp(-across * across) * smoothstep(-0.2 * u, 0.5 * u, hallLamps.w - y) / (1.0 + down * down);
      // Daylight from the door grazes the back wall beside it and the near ends of the side walls.
      float fromDoor = side ? p.z + hallSize.z : max(abs(p.x) - hallDeck.y, 0.0);
      float daylight = exp(-fromDoor / (mix(2.5, 6.0, hallDeck.z) * u)) * step(n.z, 0.5)
        * (1.0 - smoothstep(0.5, 1.0, y / hallSize.y));
      radiance = base * (vec3(0.6, 0.8, 1.0) * (ambient + 2.2 * daylight) + vec3(1.0, 0.72, 0.42) * wash * 3.2);
    }
    diffuseColor.rgb = vec3(0.004);
    roughnessFactor = 0.9;
    totalEmissiveRadiance += radiance * hallDim;
  }
}
`;
/** A MeshStandardMaterial drawing one kind of hall surface; all kinds share one program. */
function hallSurface(uniforms: HallUniforms, kind: number, side: T.Side): T.MeshStandardMaterial {
  const material = new T.MeshStandardMaterial({side, roughness: 0.5, metalness: 0});
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, {hallKind: {value: kind}});
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>' + HALL_VERTEX_PARS)
      .replace('#include <project_vertex>', '#include <project_vertex>' + HALL_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>' + HALL_FRAGMENT_PARS)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + HALL_FRAGMENT)
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= hallShade;
        reflectedLight.indirectSpecular *= hallShade;`
      );
  };
  material.customProgramCacheKey = () => 'hall-surface';
  // The environment's softboxes are there for the craft: on the floor they would read as a wet patch.
  material.envMapIntensity = kind === SURFACE.floor ? 0.45 : kind === SURFACE.deck ? 0.25 : 0.6;
  return material;
}
const OPENING_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vInstance;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vUv = uv;
    vInstance = vec3(1.0);
    #ifdef USE_INSTANCING_COLOR
      vInstance = instanceColor;
    #endif
    vec3 transformed = position;
    #include <project_vertex>
    #include <logdepthbuf_vertex>
  }`;
/**
 * Additive daylight shaft (its instance colour is its radiance): densest at the door (u = 0), dissolving
 * toward its far end, its top and the floor, broken up by slow noise so it reads as lit haze, not a card.
 */
function shaftMaterial(noise: T.Texture): T.ShaderMaterial {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    uniforms: {hallNoise: {value: noise}},
    vertexShader: OPENING_VERTEX,
    fragmentShader: /* glsl */ `
      uniform sampler2D hallNoise;
      varying vec2 vUv;
      varying vec3 vInstance;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float along = clamp(1.0 - vUv.x, 0.0, 1.0);
        float haze = texture2D(hallNoise, vUv * vec2(0.9, 0.6)).r;
        float beams = texture2D(hallNoise, vec2(0.37, vUv.y * 1.7 + vUv.x * 0.25)).g;
        float a = pow(along, 1.5) * smoothstep(0.0, 0.1, vUv.x) * smoothstep(0.0, 0.28, vUv.y)
          * smoothstep(1.0, 0.55, vUv.y) * (0.35 + 1.1 * haze * haze) * (0.6 + 0.8 * beams);
        // Dust motes catching the light.
        a *= 1.0 + 2.5 * smoothstep(0.93, 1.0, texture2D(hallNoise, vUv * vec2(9.0, 5.0)).b);
        gl_FragColor = vec4(vInstance * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
}
/**
 * What is seen through an opening of the hall, drawn in the opening's own quad: for a door (instance colour
 * r = 0) the apron, a far tree line and the sky from horizon haze to blue; for a clerestory window (r = 1)
 * sky behind dusty glazing bars. g is its gain, b its width over its height. Radiance stays near the bloom
 * threshold: openings glow, they do not blow out.
 */
function openingMaterial(noise: T.Texture): T.ShaderMaterial {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: {hallNoise: {value: noise}, doorLight: {value: 1}},
    vertexShader: OPENING_VERTEX,
    fragmentShader: /* glsl */ `
      uniform sampler2D hallNoise;
      uniform float doorLight;
      varying vec2 vUv;
      varying vec3 vInstance;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float aspect = vInstance.b;
        vec3 zenith = vec3(0.09, 0.26, 0.72), haze = vec3(0.66, 0.8, 0.95);
        vec3 color;
        if (vInstance.r < 0.5) {
          const float HORIZON = 0.15;
          float up = clamp((vUv.y - HORIZON) / (1.0 - HORIZON), 0.0, 1.0);
          vec3 sky = mix(haze, zenith, pow(up, 0.6));
          float cloud = texture2D(hallNoise, vec2(vUv.x * aspect * 0.3 + 0.2, up * 0.8)).r;
          sky = mix(sky, vec3(1.0), smoothstep(0.5, 0.78, cloud) * (1.0 - up) * 0.7);
          float ridge = HORIZON + 0.012 + 0.022 * texture2D(hallNoise, vec2(vUv.x * aspect * 0.6, 0.31)).g;
          vec3 apron = mix(vec3(0.3, 0.29, 0.26), vec3(0.62, 0.62, 0.6), smoothstep(0.0, HORIZON, vUv.y));
          apron *= 0.85 + 0.3 * texture2D(hallNoise, vec2(vUv.x * aspect * 1.5, vUv.y * 6.0)).a;
          color = vUv.y < HORIZON ? apron : mix(vec3(0.07, 0.1, 0.1), sky, smoothstep(ridge - 0.004, ridge + 0.004, vUv.y));
        } else {
          color = mix(haze * 0.8, zenith * 1.2, vUv.y);
          float panes = max(3.0, floor(aspect * 2.0 + 0.5));
          vec2 bar = abs(fract(vec2(vUv.x * panes, vUv.y * 2.0)) - 0.5);
          float glazing = smoothstep(0.5, 0.46, max(bar.x, bar.y * 0.4 + 0.3));
          float dust = texture2D(hallNoise, vUv * vec2(aspect, 1.0) * 0.7).r;
          color *= glazing * (0.55 + 0.6 * dust) * smoothstep(0.0, 0.5, vUv.y + 0.25);
        }
        // Darker toward the reveal: the opening has depth.
        vec2 edge = min(vUv, 1.0 - vUv) * vec2(aspect, 1.0);
        color *= 0.55 + 0.45 * smoothstep(0.0, 0.06, min(edge.x, edge.y));
        // Well under the bloom threshold: the exterior must read as a picture, not as a light.
        gl_FragColor = vec4(min(color * vInstance.g, vec3(1.3)) * (vInstance.r < 0.5 ? doorLight : 1.0), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
}
type Bay = {
  room: T.Group;
  workshopDeck: T.Group;
  floor: T.Mesh;
  shell: T.Mesh;
  grid: T.GridHelper;
  uniforms: HallUniforms;
  boxGeometry: T.BoxGeometry;
  roundGeometry: T.CylinderGeometry;
  shaftGeometry: T.PlaneGeometry;
  structureMaterial: T.MeshStandardMaterial;
  glowMaterial: T.MeshBasicMaterial;
  shaftMaterial: T.ShaderMaterial;
  openingMaterial: T.ShaderMaterial;
  propGeometries: Record<PropKind, T.BufferGeometry>;
  propMaterial: T.MeshStandardMaterial;
  /** The instanced meshes of the current layout. */
  fitted: T.InstancedMesh[];
  hallKey: string;
  /** What the craft stands on: boxes and rounds of one material, which is never cut away before the craft. */
  stand: T.Group;
  standMaterial: T.MeshStandardMaterial;
  standKey: string;
  /** The soft dark under every foot of a craft that stands on its own, and what it was drawn for. */
  prints: T.Group;
  printMaterial: T.MeshBasicMaterial;
  printKey: string;
};
let built: Bay | null = null;
/** The craft as the camera sees it, for what stands before it. */
const clear = clearView(),
  craftBounds = new T.Box3();
export function buildWorkshopBay() {
  whenLaidOut(askStand);
  const {bay} = sceneCore();
  const room = new T.Group(),
    workshopDeck = new T.Group();
  // The room's own y = 0 is the floor.
  room.position.y = FLOOR_TOP;
  const stand = new T.Group(),
    prints = new T.Group();
  bay.add(room, workshopDeck, stand, prints);
  const uniforms: HallUniforms = {
    hallNoise: {value: surfaceNoise()},
    hallOrigin: {value: new T.Vector3()},
    hallSize: {value: new T.Vector4(18, 21, 25, 1)},
    hallLamps: {value: new T.Vector4(9, 8, 18, 6)},
    hallDeck: {value: new T.Vector4(4.9, 5, 0, 3)},
    hallCraft: {value: new T.Vector4(0, 0, 1, 1)},
    hallGrid: {value: 1},
    hallDim: {value: 1}
  };
  const floor = new T.Mesh(
    new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    hallSurface(uniforms, SURFACE.floor, T.FrontSide)
  );
  floor.position.y = FLOOR_TOP;
  floor.receiveShadow = true;
  floor.renderOrder = -2;
  // The bay switch (VAB/SPH) does not pass through updateWorkshop: notice it when the floor is drawn and
  // lay the hall out again once this frame is done.
  floor.onBeforeRender = (_renderer, _scene, camera) => {
    if (!built || state.flight) return;
    lookAtCraft(clear, craftBounds, camera);
    if (built.hallKey && state.bayMode !== shownBay) {
      shownBay = state.bayMode;
      queueMicrotask(updateWorkshop);
    }
    // The placement grid shows only while it is needed; at rest the floor's joints stand in for it.
    built.grid.visible = !!state.placing || !!state.movingBranch || editorMarkers().gizmo.dragging;
    // The stand stays out of the way of the hand.
    // (The grid lies on the floor and under the craft, which the pools draw at -12 (craft-batch.ts): without the grid the
    // floor comes after the craft like the rest of the hall, and is not shaded where the craft hides it.)
    floor.renderOrder = built.grid.visible ? -21 : -2;
    built.stand.visible = !built.grid.visible && !dip;
  };
  bay.add(floor);
  const shell = new T.Mesh(
    new T.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    hallSurface(uniforms, SURFACE.shell, T.BackSide)
  );
  shell.position.y = -0.02;
  room.add(shell);
  const grid = asUnderlay(new T.GridHelper(80, 80, GRID_CENTRE, GRID_LINE), uniforms);
  bay.add(grid);
  const platform = new T.Mesh(
    // (It goes on into the floor, so that no gap opens where it leans after the wheels.)
    new T.CylinderGeometry(
      4.7,
      4.9 + (0.2 * DECK_ROOT) / (DECK_TOP - FLOOR_TOP),
      DECK_TOP - FLOOR_TOP + DECK_ROOT,
      96
    ),
    hallSurface(uniforms, SURFACE.deck, T.FrontSide)
  );
  platform.position.y = (DECK_TOP + FLOOR_TOP - DECK_ROOT) / 2;
  platform.receiveShadow = true;
  workshopDeck.add(platform);
  // The turntable's edge is a lit guide strip: bright enough to read in the dark hall, below bloom.
  const ringMaterial = new T.MeshStandardMaterial({
    color: '#3a2a12',
    emissive: '#ff9c33',
    emissiveIntensity: 1.5,
    roughness: 0.45
  });
  const ring = new T.Mesh(new T.TorusGeometry(4.65, 0.025, 6, 100), ringMaterial);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = DECK_TOP + 0.01;
  workshopDeck.add(ring);
  const tickGeometry = new T.BoxGeometry(0.08, 0.015, 0.3),
    ticks = new T.InstancedMesh(
      tickGeometry,
      new T.MeshStandardMaterial({color: '#56666b', roughness: 0.6, metalness: 0.1}),
      32
    ),
    tick = new T.Object3D();
  for (let i = 0; i < 32; i++) {
    const t = (i * Math.PI) / 16;
    tick.position.set(4.35 * Math.cos(t), DECK_TOP + 0.005, 4.35 * Math.sin(t));
    tick.rotation.y = -t + Math.PI / 2;
    tick.updateMatrix();
    ticks.setMatrixAt(i, tick.matrix);
  }
  ticks.receiveShadow = true;
  workshopDeck.add(ticks);
  built = {
    room,
    workshopDeck,
    floor,
    shell,
    grid,
    uniforms,
    boxGeometry: new T.BoxGeometry(1, 1, 1),
    roundGeometry: new T.CylinderGeometry(0.5, 0.5, 1, 14),
    shaftGeometry: new T.PlaneGeometry(1, 1),
    structureMaterial: stepsAside(new T.MeshStandardMaterial({roughness: 0.62, metalness: 0.35}), clear),
    glowMaterial: stepsAside(new T.MeshBasicMaterial(), clear),
    shaftMaterial: shaftMaterial(uniforms.hallNoise.value),
    openingMaterial: stepsAside(openingMaterial(uniforms.hallNoise.value), clear),
    propGeometries: buildProps(),
    propMaterial: stepsAside(
      new T.MeshStandardMaterial({roughness: 0.58, metalness: 0.25, vertexColors: true}),
      clear
    ),
    fitted: [],
    hallKey: '',
    stand,
    standMaterial: new T.MeshStandardMaterial({roughness: 0.55, metalness: 0.2}),
    standKey: '',
    prints,
    printMaterial: new T.MeshBasicMaterial({
      color: '#000000',
      alphaMap: footShade(),
      transparent: true,
      depthWrite: false,
      fog: false
    }),
    printKey: ''
  };
}
let shownBay = '';
// The placement grid: the interface's cyan near the craft, sinking into the joints' dark farther out.
const GRID_CENTRE = '#b9ecea',
  GRID_LINE = '#5fa9a8';
/**
 * The floor grid is drawn as an underlay: after the ground and before everything else, without writing
 * depth, so the platform and the craft always cover it. On some phone GPUs the grid lines showed through
 * the craft, although the ground, platform and craft occlude each other
 * correctly; drawing order does not depend on the lines' depth. That is also why the grid fades by colour
 * (toward the joints it lies on) and not by transparency, which would move it to the pass after the craft.
 */
function asUnderlay(grid: T.GridHelper, uniforms: HallUniforms): T.GridHelper {
  grid.position.y = -0.16;
  grid.renderOrder = -20;
  grid.visible = false;
  for (const material of Array.isArray(grid.material) ? grid.material : [grid.material]) {
    material.depthWrite = false;
    material.onBeforeCompile = (shader: T.WebGLProgramParametersWithUniforms) => {
      shader.uniforms.hallOrigin = uniforms.hallOrigin;
      shader.uniforms.hallCraft = uniforms.hallCraft;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec3 hallOrigin;\nvarying vec2 vGridPos;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvGridPos = (modelMatrix * vec4(transformed, 1.0)).xz - hallOrigin.xz;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 hallCraft;\nvarying vec2 vGridPos;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float gridReach = length(vGridPos - hallCraft.xy) / (length(hallCraft.zw) + 16.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.036, 0.04), smoothstep(0.3, 1.0, gridReach));`
        );
    };
    material.customProgramCacheKey = () => 'hall-grid';
  }
  return grid;
}
function workshopBay() {
  if (!built) throw Error('作業場がまだ作られていません');
  return built;
}
/** The hall for a layout: whole metres, so it is laid out again only when the craft outgrows it. */
function hallFor(layout: WorkshopLayout, top: number, sph: boolean): Hall {
  const [sx, sy, sz] = layout.roomScale,
    halfW = Math.ceil(18 * sx),
    height = Math.ceil(21 * sy),
    halfD = Math.ceil(25 * sz);
  return {
    halfW,
    height,
    halfD,
    unit: Math.max(1, Math.sqrt((height / 21) * (halfW / 18))) ** 0.6,
    // Half metres: the deck grows continuously while a part is dragged outward.
    deck: Math.ceil(9.8 * layout.platformScale) / 2,
    top,
    sph
  };
}
const SIGNS: PropKind[] = ['sign1', 'sign2', 'sign3', 'sign4', 'sign5', 'sign6'];
/** The room of the hall in the scene, wall to wall and floor to roof trusses. */
export function hallRoom(): T.Box3 {
  const {bay} = sceneCore(),
    {x: halfW, y: height, z: halfD, w: unit} = workshopBay().uniforms.hallSize.value;
  return new T.Box3(
    new T.Vector3(-halfW, 0, -halfD),
    new T.Vector3(halfW, height - 2.2 * unit, halfD)
  ).translate(bay.position);
}
/** Deterministic 0–1 sequence for placing props. */
function sequence(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const STEEL = new T.Color(0.018, 0.024, 0.028),
  STEEL_LIGHT = new T.Color(0.04, 0.05, 0.055),
  SAFETY = new T.Color(0.3, 0.17, 0.012),
  // Under the roof nothing shades the key light: the crane's paint is kept dark so it does not glow.
  CRANE = new T.Color(0.085, 0.048, 0.004),
  // Emitters sit a little above the bloom threshold: they glow without burning out.
  LAMP = new T.Color(6.4, 5.5, 4.1),
  SHAFT = new T.Color(0.036, 0.052, 0.07),
  SHAFT_WIDE = new T.Color(0.015, 0.02, 0.026);
/** Lays the hall's structure, lamps, door, props and shafts out for `hall` (replacing the last layout). */
function layoutHall(parts: Bay, hall: Hall) {
  const {room, uniforms} = parts,
    {halfW: W, height: H, halfD: D, unit: u, deck: R, top, sph} = hall;
  for (const mesh of parts.fitted) {
    mesh.removeFromParent();
    mesh.dispose();
  }
  parts.fitted = [];
  const boxes: Instance[] = [],
    rounds: Instance[] = [],
    glows: Instance[] = [],
    shafts: Instance[] = [],
    openings: Instance[] = [],
    props = new Map<PropKind, T.Matrix4[]>(),
    q = new T.Quaternion(),
    euler = new T.Euler();
  const put = (
    list: Instance[],
    size: T.Vector3Tuple,
    at: T.Vector3Tuple,
    color: T.Color,
    rotation: T.Vector3Tuple = [0, 0, 0]
  ) => {
    q.setFromEuler(euler.set(...rotation));
    list.push({
      matrix: new T.Matrix4().compose(new T.Vector3(...at), q, new T.Vector3(...size)),
      color
    });
  };
  const nx = Math.max(2, Math.round((2 * W) / (9 * u))),
    nz = Math.max(3, Math.round((2 * D) / (8 * u))),
    sx = (2 * W) / nx,
    sz = (2 * D) / nz,
    trussDepth = 2.2 * u,
    lampY = H - trussDepth - 0.6 * u,
    wallLampY = Math.min(6.2 * u, H * 0.4),
    walkY = wallLampY + 0.9 * u,
    doorHalf = sph ? W * 0.68 : Math.min(W * 0.55, Math.max(4.5 * u, R * 0.9 + 1.5)),
    doorH = sph ? Math.min(H * 0.66, doorHalf * 0.9) : H * 0.84;
  uniforms.hallSize.value.set(W, H, D, u);
  uniforms.hallLamps.value.set(sx, sz, lampY, wallLampY);
  uniforms.hallDeck.value.set(R, doorHalf, sph ? 1 : 0, Math.max(2.2, Math.min(doorHalf - 0.8, R * 0.7)));
  parts.shell.scale.set(2 * W, H + 0.02, 2 * D);
  parts.floor.scale.set(2 * W, 1, 2 * D);
  // Columns with a lamp each, roof trusses on the side columns, purlin lines under the roof.
  const wallLamp = (x: number, z: number, alongX: boolean) => {
    put(
      glows,
      alongX ? [0.55 * u, 0.1 * u, 0.14 * u] : [0.14 * u, 0.1 * u, 0.55 * u],
      [x, wallLampY, z],
      LAMP
    );
    put(
      boxes,
      alongX ? [0.7 * u, 0.12 * u, 0.3 * u] : [0.3 * u, 0.12 * u, 0.7 * u],
      [x, wallLampY + 0.11 * u, z],
      STEEL
    );
  };
  for (let k = 0; k <= nz; k++) {
    const z = -D + k * sz;
    for (const side of [-1, 1]) {
      put(boxes, [0.6 * u, H, 0.5 * u], [side * (W - 0.3 * u), H / 2, z], STEEL);
      wallLamp(side * (W - 0.85 * u), z, false);
    }
    put(boxes, [2 * W, 0.3 * u, 0.3 * u], [0, H - 0.2 * u, z], STEEL);
    put(boxes, [2 * W, 0.3 * u, 0.3 * u], [0, H - trussDepth, z], STEEL);
    const segments = Math.max(4, Math.round((2 * W) / trussDepth)),
      run = (2 * W) / segments,
      rise = trussDepth - 0.2 * u,
      length = Math.hypot(run, rise),
      angle = Math.atan2(rise, run);
    for (let i = 0; i < segments; i++)
      put(boxes, [length, 0.16 * u, 0.16 * u], [-W + (i + 0.5) * run, H - 0.2 * u - rise / 2, z], STEEL, [
        0,
        0,
        i % 2 ? -angle : angle
      ]);
  }
  for (let i = 1; i < nx; i++) {
    const x = -W + i * sx;
    for (const end of [-1, 1]) {
      if (end < 0 && Math.abs(x) < doorHalf + u) continue;
      put(boxes, [0.5 * u, H, 0.6 * u], [x, H / 2, end * (D - 0.3 * u)], STEEL);
      wallLamp(x, end * (D - 0.85 * u), true);
    }
  }
  for (let i = 0; i <= nx * 2; i++)
    put(boxes, [0.18 * u, 0.18 * u, 2 * D], [-W + (i * sx) / 2, H - 0.02 * u, 0], STEEL);
  // Ceiling lamps under the trusses: emitter, housing, hanger.
  for (let i = 0; i < nx; i++)
    for (let k = 0; k < nz; k++) {
      const x = -W + (i + 0.5) * sx,
        z = -D + (k + 0.5) * sz;
      put(glows, [1.7 * u, 0.07 * u, 0.5 * u], [x, lampY, z], LAMP);
      put(boxes, [1.9 * u, 0.16 * u, 0.7 * u], [x, lampY + 0.12 * u, z], STEEL);
      put(boxes, [0.06 * u, H - 0.2 * u - lampY, 0.06 * u], [x, (H - 0.2 * u + lampY) / 2, z], STEEL);
    }
  // Clerestory windows between the side columns.
  for (let k = 0; k < nz; k++)
    for (const side of [-1, 1])
      put(
        openings,
        [sz * 0.62, 1.5 * u, 1],
        [side * (W - 0.04), H * 0.78, -D + (k + 0.5) * sz],
        new T.Color(1, 0.75, (sz * 0.62) / (1.5 * u)),
        [0, (-side * Math.PI) / 2, 0]
      );
  // Catwalks with railings along the left and the back wall, the wall lamps under them.
  const railPosts = (from: T.Vector3, to: T.Vector3) => {
    const span = from.distanceTo(to),
      count = Math.max(2, Math.round(span / 2.2)),
      at = new T.Vector3();
    for (let i = 0; i <= count; i++) {
      at.lerpVectors(from, to, i / count);
      put(boxes, [0.05, 1.1, 0.05], [at.x, at.y + 0.55, at.z], SAFETY);
    }
    const mid = from.clone().add(to).multiplyScalar(0.5),
      alongX = Math.abs(to.x - from.x) > Math.abs(to.z - from.z);
    for (const y of [0.55, 1.1])
      put(boxes, alongX ? [span, 0.05, 0.05] : [0.05, 0.05, span], [mid.x, mid.y + y, mid.z], SAFETY);
  };
  const walkWide = 1.5 * Math.sqrt(u);
  put(boxes, [walkWide, 0.1, 2 * D - 0.4], [-W + 0.6 * u + walkWide / 2, walkY, 0], STEEL_LIGHT);
  railPosts(
    new T.Vector3(-W + 0.6 * u + walkWide, walkY, -D + 0.4),
    new T.Vector3(-W + 0.6 * u + walkWide, walkY, D - 0.4)
  );
  for (const side of [-1, 1]) {
    const inner = side * (doorHalf + 1.4 * u),
      outer = side * (W - 0.4);
    if (Math.abs(outer - inner) < 3) continue;
    put(
      boxes,
      [Math.abs(outer - inner), 0.1, walkWide],
      [(inner + outer) / 2, walkY, -D + 0.6 * u + walkWide / 2],
      STEEL_LIGHT
    );
    railPosts(
      new T.Vector3(inner, walkY, -D + 0.6 * u + walkWide),
      new T.Vector3(outer, walkY, -D + 0.6 * u + walkWide)
    );
  }
  // Bridge crane on rails along the side walls.
  const craneY = H - trussDepth - 1.7 * u,
    craneZ = -D * 0.42,
    trolleyX = W * 0.28;
  for (const side of [-1, 1]) {
    put(boxes, [0.35 * u, 0.45 * u, 2 * D], [side * (W - 0.95 * u), craneY - 0.75 * u, 0], STEEL_LIGHT);
    put(boxes, [2 * W - 1.8 * u, 1.1 * u, 0.45 * u], [0, craneY, craneZ + side * u], CRANE);
    put(boxes, [0.9 * u, 0.7 * u, 3.2 * u], [side * (W - 0.95 * u), craneY - 0.2 * u, craneZ], CRANE);
  }
  put(boxes, [1.5 * u, 0.7 * u, 2.6 * u], [trolleyX, craneY + 0.75 * u, craneZ], STEEL);
  const hookY = Math.min(craneY - 3 * u, top + 4);
  put(rounds, [0.09 * u, craneY - hookY, 0.09 * u], [trolleyX, (craneY + hookY) / 2, craneZ], STEEL_LIGHT);
  put(boxes, [0.5 * u, 0.6 * u, 0.35 * u], [trolleyX, hookY - 0.3 * u, craneZ], SAFETY);
  put(rounds, [0.3 * u, 0.12 * u, 0.3 * u], [trolleyX, hookY - 0.7 * u, craneZ], STEEL, [Math.PI / 2, 0, 0]);
  // Door in the back wall. VAB: two tall leaves, ajar, daylight in the slit. SPH: slid open on the apron.
  const doorZ = -D + 0.2 * u;
  for (const side of [-1, 1])
    put(
      boxes,
      [0.9 * u, doorH + 0.9 * u, 0.9 * u],
      [side * (doorHalf + 0.45 * u), (doorH + 0.9 * u) / 2, doorZ],
      STEEL_LIGHT
    );
  put(boxes, [2 * doorHalf + 1.8 * u, 0.9 * u, 0.9 * u], [0, doorH + 0.45 * u, doorZ], STEEL_LIGHT);
  if (sph) {
    put(
      openings,
      [2 * doorHalf, doorH, 1],
      [0, doorH / 2, -D + 0.03],
      new T.Color(0, 0.95, (2 * doorHalf) / doorH)
    );
    for (const side of [-1, 1])
      for (let i = 0; i < 3; i++)
        put(
          boxes,
          [doorHalf * 0.3, doorH, 0.25 * u],
          [side * (doorHalf * (0.88 + 0.07 * i)), doorH / 2, doorZ + (0.6 + 0.3 * i) * u],
          STEEL_LIGHT
        );
    for (let i = -2; i <= 2; i++)
      put(
        shafts,
        [Math.min(1.6 * D, 46 * u), doorH, 1],
        [i * doorHalf * 0.36, doorH / 2, -D + Math.min(0.8 * D, 23 * u)],
        SHAFT_WIDE,
        [0, -Math.PI / 2, 0]
      );
  } else {
    const gap = 0.42 * u,
      leaf = doorHalf - gap / 2;
    put(openings, [gap, doorH, 1], [0, doorH / 2, -D + 0.03], new T.Color(0, 1.1, gap / doorH));
    for (const side of [-1, 1]) {
      put(boxes, [leaf, doorH, 0.3 * u], [side * (gap / 2 + leaf / 2), doorH / 2, doorZ], STEEL);
      for (let y = 2.6 * u; y < doorH; y += 2.6 * u)
        put(boxes, [leaf, 0.2 * u, 0.5 * u], [side * (gap / 2 + leaf / 2), y, doorZ], STEEL_LIGHT);
    }
    const reach = Math.min(1.5 * D, 40 * u);
    for (const turn of [-0.34, -0.17, 0, 0.17, 0.34])
      put(
        shafts,
        [reach, doorH, 1],
        [(Math.sin(turn) * reach) / 2, doorH / 2, -D + (Math.cos(turn) * reach) / 2],
        SHAFT,
        [0, turn - Math.PI / 2, 0]
      );
  }
  // Equipment, at its real size whatever the hall's; a larger hall gets more of it, not bigger.
  const random = sequence(20261 + (sph ? 7 : 0)),
    drum = [
      new T.Color(0.012, 0.035, 0.085),
      new T.Color(0.14, 0.02, 0.014),
      new T.Color(0.04, 0.045, 0.045)
    ];
  /** Stands a prop on the floor; `turn` is the direction its working side (−x) faces, as an angle in xz. */
  const stand = (kind: PropKind, x: number, z: number, turn: number, y = 0) => {
    const list = props.get(kind) ?? [];
    props.set(kind, list);
    list.push(new T.Matrix4().makeRotationY(Math.PI - turn).setPosition(x, y, z));
  };
  const cones = (x: number, z: number) => {
    for (let i = 0, n = 2 + Math.floor(random() * 3); i < n; i++)
      stand('cone', x + (random() - 0.5) * 2.4, z + (random() - 0.5) * 2.4, 0);
  };
  // Round the turntable: bollards at the hazard ring, then a ring of carts, pallets, reels, a bowser, work
  // platforms and scaffold towers that reach the craft's height. The lane to the door stays clear, and
  // nothing tall stands between the opening camera and the craft.
  const laneAngle = -Math.PI / 2,
    cameraAngle = Math.atan2(1.3, 1),
    between = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const bollards = Math.max(8, Math.round((2 * Math.PI * (R + 1.5)) / 3.4));
  for (let i = 0; i < bollards; i++) {
    const a = ((i + 0.5) / bollards) * 2 * Math.PI;
    if (between(a, laneAngle) > Math.asin(Math.min(1, (uniforms.hallDeck.value.w + 0.8) / (R + 1.5))))
      stand('bollard', Math.cos(a) * (R + 1.5), Math.sin(a) * (R + 1.5), 0);
  }
  const ring = R + 3.6,
    slots = Math.min(48, Math.max(7, Math.round((2 * Math.PI * ring) / 4.4))),
    lifts = Math.min(8, Math.max(1, Math.round((top * 0.75) / 2.5)));
  for (let i = 0; i < slots; i++) {
    const a = ((i + 0.3 + 0.4 * random()) / slots) * 2 * Math.PI,
      d = ring + random() * 1.6,
      x = Math.cos(a) * d,
      z = Math.sin(a) * d,
      pick = random(),
      inward = a + Math.PI;
    if (between(a, laneAngle) < Math.asin(Math.min(1, (uniforms.hallDeck.value.w + 2.5) / ring))) continue;
    if (Math.abs(x) > W - 3 || Math.abs(z) > D - 3) continue;
    const open = between(a, cameraAngle) < 0.95;
    if (pick < 0.2) {
      stand('toolCart', x, z, inward + (random() - 0.5) * 1.2);
      if (random() < 0.5) cones(x, z);
    } else if (pick < 0.38) {
      stand('pallet', x, z, inward + (random() - 0.5));
      if (random() < 0.5)
        stand('pallet', x + Math.cos(a + 1.2) * 1.5, z + Math.sin(a + 1.2) * 1.5, inward + random());
    } else if (pick < 0.5) stand('cableReel', x, z, a + Math.PI / 2 + (random() - 0.5) * 0.6);
    else if (pick < 0.6) {
      stand('bowser', x + Math.cos(a) * 1.2, z + Math.sin(a) * 1.2, a + Math.PI / 2);
      cones(x, z);
    } else if (open) stand('toolCart', x, z, inward + (random() - 0.5) * 1.2);
    else if (pick < 0.8) stand('workPlatform', Math.cos(a) * (R + 2.4), Math.sin(a) * (R + 2.4), inward);
    else
      for (let lift = 0; lift < lifts; lift++)
        stand('scaffold', Math.cos(a) * (R + 2.2), Math.sin(a) * (R + 2.2), inward + Math.PI / 2, lift * 2.5);
  }
  // Along the left and the back wall: crate stacks on pallets, drums, gas bottles, benches, carts.
  const along = (x: number, z: number, alongX: boolean) => {
    const kind = Math.floor(random() * 6),
      step = (d: number): [number, number] => (alongX ? [x + d, z] : [x, z + d]),
      out = alongX ? Math.PI / 2 : 0;
    if (kind === 0) {
      for (let i = 0, n = 2 + Math.floor(random() * 3); i < n; i++) {
        const [cx, cz] = step(i * 1.5);
        stand('pallet', cx, cz, out + (random() - 0.5) * 0.3 + (random() < 0.5 ? Math.PI / 2 : 0));
      }
    } else if (kind === 1) {
      const color = drum[Math.floor(random() * 3)];
      for (let i = 0, n = 3 + Math.floor(random() * 4); i < n; i++) {
        const [cx, cz] = step((i >> 1) * 0.66);
        put(
          rounds,
          [0.58, 0.9, 0.58],
          [cx + (alongX ? 0 : (i & 1) * 0.64), 0.45, cz + (alongX ? (i & 1) * 0.64 : 0)],
          color
        );
        put(
          rounds,
          [0.6, 0.03, 0.6],
          [cx + (alongX ? 0 : (i & 1) * 0.64), 0.62, cz + (alongX ? (i & 1) * 0.64 : 0)],
          STEEL
        );
      }
    } else if (kind === 2) {
      const [cx, cz] = step(0.4);
      // Its back board (local −z) to the wall.
      stand('workbench', cx, cz, alongX ? Math.PI : Math.PI / 2);
    } else if (kind === 3) {
      for (let i = 0; i < 5; i++) {
        const [cx, cz] = step(i * 0.3);
        put(
          rounds,
          [0.24, 1.5, 0.24],
          [cx, 0.75, cz],
          i % 2 ? new T.Color(0.1, 0.11, 0.115) : new T.Color(0.02, 0.08, 0.04)
        );
        put(rounds, [0.09, 0.14, 0.09], [cx, 1.57, cz], STEEL);
      }
      const [cx, cz] = step(0.6);
      put(boxes, alongX ? [1.7, 0.06, 0.4] : [0.4, 0.06, 1.7], [cx, 1.0, cz], SAFETY);
    } else if (kind === 4) {
      const [cx, cz] = step(0.3);
      stand('toolCart', cx, cz, out + Math.PI / 2 + (random() - 0.5) * 0.4);
      const [dx, dz] = step(1.8);
      stand('toolCart', dx, dz, out + Math.PI / 2);
    } else {
      const [cx, cz] = step(0.5);
      stand('cableReel', alongX ? cx : cx + 0.4, alongX ? cz + 0.4 : cz, out);
    }
  };
  for (let z = -D + 3; z < D - 6; z += 3.5 + random() * 4) along(-W + 1.3, z, false);
  for (let x = -W + 4; x < W - 6; x += 3.5 + random() * 4)
    if (Math.abs(x) > doorHalf + 2.5 * u) along(x, -D + 1.3, true);
  // Bay numbers on the side columns and a fire point on every second one.
  for (let k = 1; k < nz; k++) {
    const z = -D + k * sz;
    for (const side of [-1, 1]) {
      const x = side * (W - 0.6 * u - 0.01),
        facing = side < 0 ? 0 : Math.PI;
      stand(SIGNS[(k - 1) % SIGNS.length], x, z, facing, 4.2);
      if (k % 2) stand('firePoint', x, z + 0.25 * u + 0.4, facing);
    }
  }
  // Service pipes on the back wall and a duct along the left one.
  for (const side of [-1, 1]) {
    const from = side * (doorHalf + 1.2 * u),
      to = side * (W - 0.7 * u);
    for (const [y, r] of [
      [2.3, 0.16],
      [2.72, 0.1],
      [2.95, 0.07]
    ])
      put(rounds, [r, Math.abs(to - from), r], [(from + to) / 2, y, -D + 0.25], STEEL_LIGHT, [
        0,
        0,
        Math.PI / 2
      ]);
  }
  put(rounds, [0.55 * u, 2 * D - 1, 0.55 * u], [-W + 0.75 * u, walkY + 4.2 * u, 0], STEEL_LIGHT, [
    Math.PI / 2,
    0,
    0
  ]);
  const instanced = (geometry: T.BufferGeometry, material: T.Material, list: Instance[]) => {
    if (!list.length) return;
    const mesh = new T.InstancedMesh(geometry, material, list.length);
    list.forEach((instance, i) => {
      mesh.setMatrixAt(i, instance.matrix);
      mesh.setColorAt(i, instance.color);
    });
    // One mesh spans the hall: culling it as a whole would only cost the bounds.
    mesh.frustumCulled = false;
    room.add(mesh);
    parts.fitted.push(mesh);
    return mesh;
  };
  instanced(parts.boxGeometry, parts.structureMaterial, boxes);
  instanced(parts.roundGeometry, parts.structureMaterial, rounds);
  instanced(parts.boxGeometry, parts.glowMaterial, glows);
  instanced(parts.shaftGeometry, parts.openingMaterial, openings);
  // The shafts are screen-filling additive quads (0.9 ms of a 3.2 ms frame on `low`, 0.5 ms on `medium`,
  // Radeon 780M): only `high` draws them; the door and windows still show the daylight.
  const haze =
    mainRenderQuality().tier === 'high' ? instanced(parts.shaftGeometry, parts.shaftMaterial, shafts) : null;
  if (haze) haze.renderOrder = 5;
  for (const kind of PROP_KINDS) {
    const matrices = props.get(kind);
    if (!matrices) continue;
    const mesh = new T.InstancedMesh(parts.propGeometries[kind], parts.propMaterial, matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.frustumCulled = false;
    room.add(mesh);
    parts.fitted.push(mesh);
  }
}
/**
 * Aims the studio lighting at the craft: the key (the scene's `sun`) from the front right with its shadow
 * map fitted to the craft's bounds, softer ambient than in flight (the hall's environment map fills in),
 * and the hall's haze and background. Runs after every rebuild, so it also restores the workshop's look
 * when a flight ends.
 */
function lightWorkshop(bounds: T.Box3) {
  const {scene, sun, ambient, pipeline} = sceneCore(),
    empty = bounds.isEmpty(),
    centre = empty ? new T.Vector3(0, 2, 0) : bounds.getCenter(new T.Vector3()),
    radius = empty ? 6 : Math.max(2.5, bounds.getSize(new T.Vector3()).length() / 2 + 0.5),
    reach = radius * 2 + 20,
    shadow = sun.shadow;
  const light = hallLight();
  KEY_DIRECTION.set(...light.from).normalize();
  sun.target.position.copy(centre);
  sun.position.copy(centre).addScaledVector(KEY_DIRECTION, reach);
  pipeline.contactLight.copy(KEY_DIRECTION).normalize();
  sun.color.set(light.key);
  sun.intensity = light.keyPower;
  ambient.groundColor.set('#8f887c');
  for (const name of STUDIO_LIGHTS) {
    const lamp = scene.getObjectByName(name);
    if (lamp instanceof T.DirectionalLight) {
      if (name === 'workshopRim') {
        lamp.color.set(light.rim);
        lamp.intensity = light.rimPower;
      }
      lamp.visible = true;
    }
  }
  const glow = workshopBay();
  glow.uniforms.hallDim.value = light.lamps;
  glow.glowMaterial.color.setScalar(light.lamps);
  glow.openingMaterial.uniforms.doorLight.value = light.lamps;
  Object.assign(shadow.camera, {
    left: -radius,
    right: radius,
    top: radius,
    bottom: -radius,
    near: 1,
    far: reach + radius * 3.5 + 5
  });
  shadow.camera.updateProjectionMatrix();
  // One texel of the map, in metres: the bias scales with it.
  const texel = (2 * radius) / shadow.mapSize.x;
  Object.assign(shadow, shadowBias(texel, shadow.camera.far - shadow.camera.near));
  // The key is a softbox, wider than the sun: shadows open up with distance from what casts them.
  sunPenumbra(sun, KEY_TANGENT);
  toneHall();
}
/** Whether the craft is looked at from below: no floor and no hall in the way, as on a drawing board. */
let under = false;
export const seenFromBelow = (): boolean => under;
export function showUnderside(on: boolean): void {
  if (on === under) return;
  under = on;
  sceneCore().bay.visible = !on;
  toneHall();
}
/** Background and ambient light, by whether the hall is there: whoever changes either comes through here. */
function toneHall(): void {
  const {scene, ambient} = sceneCore();
  // (without the hall's floor nothing throws light up at the craft)
  ambient.intensity = (under ? 0.65 : 0.26) * hallLight().ambient;
  if (scene.background instanceof T.Color) scene.background.set(under ? BOARD : HALL_BACKGROUND);
}
const FILL_FROM = new T.Vector3(-14, 9, 10).normalize(),
  fillTo = new T.Vector3(),
  fillAside = new T.Vector3();
/**
 * The soft fill, every frame: from its place at the side, and the further the camera goes below the craft the
 * more it comes with it, a little from the left and stronger. All other lamps hang above.
 */
export function followFill(): void {
  const {scene, camera, controls} = sceneCore(),
    fill = scene.getObjectByName('workshopFill');
  if (!(fill instanceof T.DirectionalLight)) return;
  fillTo.copy(camera.position).sub(controls.target).normalize();
  const share = T.MathUtils.smoothstep(-fillTo.y, 0.03, 0.4);
  fillAside.set(-1, 0, 0).applyQuaternion(camera.quaternion);
  fillTo.addScaledVector(fillAside, 0.45).normalize();
  fill.position.copy(FILL_FROM).lerp(fillTo, share).normalize().multiplyScalar(20);
  fill.intensity = T.MathUtils.lerp(FILL, FILL_BELOW, share) * hallLight().fill;
  glideFloor();
}
/** The hall as the craft mirrors it (not on `low`, which keeps the plain box of hangar-environment.ts). */
let mirror: PlaceEnvironment | null = null,
  mirrored: {key: string; map: T.Texture} | null = null;
/**
 * Draws the hall round the craft into its environment map: its lamps, walls, floor and door, and the two
 * studio softboxes that only reflections see. Anew when the hall was laid out differently.
 */
function mirrorHall(key: string, centre: T.Vector3, floor: number) {
  const {scene, camera, sun, bay, renderer, canvas} = sceneCore();
  if (contentTier() === 'low') return;
  if (!mirror) {
    mirror = new PlaceEnvironment(renderer);
    canvas.addEventListener('webglcontextrestored', () => {
      mirror = new PlaceEnvironment(renderer);
      mirrored = null;
    });
  }
  if (mirrored?.key !== key && !(mirroring === key && mirror.busy)) {
    const eye = new T.Vector3(centre.x, Math.max(floor + 2.2, Math.min(centre.y, floor + 6)), centre.z),
      panels = studioPanels();
    panels.position.set(centre.x, floor, centre.z);
    // (seen from below the hall is put away, but a craft always mirrors it)
    const own = mirror,
      /** One face, or the filtering of all six. */
      step = () => {
        const {visible} = bay,
          door = workshopBay().openingMaterial.uniforms.doorLight,
          {environment, environmentIntensity} = scene;
        bay.add(panels);
        bay.visible = true;
        door.value = DOOR_MIRRORED;
        const map = own.step({scene, camera, sun, shown: [bay]}, eye);
        bay.visible = visible;
        door.value = hallLight().lamps;
        bay.remove(panels);
        Object.assign(scene, {environment, environmentIntensity});
        if (map) mirrored = {key, map};
      };
    own.start();
    mirroring = key;
    // The first time at once. After that (lane D) a face a frame, while the craft mirrors the hall as it was laid out before:
    // hardly another picture, and a craft that is opened need not wait for it.
    if (!mirrored) while (own.busy) step();
    else {
      const go = () => {
        if (mirroring !== key || mirror !== own || !own.busy) return;
        if (state.flight || state.atCenter) {
          mirroring = '';
          return;
        }
        step();
        if (own.busy) requestAnimationFrame(go);
        else if (mirrored) scene.environment = mirrored.map;
      };
      // (Its programs first, and not before the craft has been seen.)
      const craftSeen = () => {
        if (mirroring !== key || mirror !== own) return;
        if (shadersPending()) requestAnimationFrame(craftSeen);
        else void own.prepare({scene, camera, sun, shown: [bay]}).then(() => requestAnimationFrame(go));
      };
      // On the way into the hall they are made behind the veil with the others: a link can hold up the pictures.
      if (transitPending()) readyBehindVeil(() => own.prepare({scene, camera, sun, shown: [bay]}));
      requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(craftSeen)));
    }
  }
  // (Back to the layout whose mirror is there: one under way for another is dropped.)
  if (mirrored?.key === key) mirroring = key;
  if (mirrored) scene.environment = mirrored.map;
}
/** The layout whose mirror was begun last. */
let mirroring = '';
let panels: T.Group | null = null;
/** Softboxes over the turntable: the key's, the cool rim's behind, and strip lights along the hall. */
function studioPanels(): T.Group {
  if (panels) return panels;
  panels = new T.Group();
  const geometry = new T.PlaneGeometry(1, 1),
    add = (size: [number, number], at: T.Vector3Tuple, rgb: T.Vector3Tuple) => {
      const material = new T.MeshBasicMaterial({side: T.DoubleSide, fog: false});
      material.color.setRGB(...rgb);
      const mesh = new T.Mesh(geometry, material);
      mesh.scale.set(size[0], size[1], 1);
      mesh.position.set(...at);
      mesh.lookAt(panels?.localToWorld(new T.Vector3(0, 3, 0)) ?? mesh.position);
      mesh.layers.set(MIRRORED_LAYER);
      panels?.add(mesh);
    };
  add([5, 3], [8, 12, 9], [5.5, 5.0, 4.3]);
  add([1.2, 9], [-9, 6.5, -11], [2.6, 3.6, 4.8]);
  // The floor's bounce, as if the turntable were a pale sheet: it is what lights a powerhead from below.
  const sheet = new T.Mesh(
    new T.CircleGeometry(3.4, 32).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({color: new T.Color(0.44, 0.42, 0.38), fog: false})
  );
  sheet.position.y = 0.25;
  sheet.layers.set(MIRRORED_LAYER);
  panels.add(sheet);
  // The craft is left out of its own reflections, and with it the shade it stands in: the lit floor round it, seen
  // along a flat side, turned a black intake grey. (From there the floor far off counts, so all of it is dimmed.)
  const shade = new T.Mesh(
    new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 vAt;void main(){vAt=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 vAt;void main(){gl_FragColor=vec4(0.,0.,0.,.62*(1.-smoothstep(.6,1.,length(vAt))));}'
    })
  );
  shade.scale.setScalar(SHADED);
  shade.position.y = 0.12;
  shade.layers.set(MIRRORED_LAYER);
  panels.add(shade);
  for (const x of [-5.5, 0, 5.5]) add([0.5, 16], [x, 13, 0], [6, 5.4, 4.5]);
  // Low along both sides, as a car is photographed: a dark flank and a belly have a line of light to turn under. On
  // white paint it is lost.
  for (const x of [-6, 6]) add([15, 0.7], [x, 0.55, 0], [2.2, 2.3, 2.5]);
  return panels;
}
/** Share of the open door's daylight that the craft mirrors, and metres to which the floor it mirrors is dimmed. */
const DOOR_MIRRORED = 0.5,
  SHADED = 120;
const HALL_BACKGROUND = '#0b1217',
  BOARD = '#22333d';
/** The fill's intensity from its place at the side, and from beside a camera under the craft. */
const FILL = 0.32,
  FILL_BELOW = 1.2;
/** Tangent of the key softbox's half-angle (its shadows' penumbra; flight-shadows.ts). */
const KEY_TANGENT = 0.045;
/**
 * The workshop-only lights of scene.ts (their strength: hall-light.ts and followFill). In flight they leave the light
 * list: dark, they still cost every lit pixel (0.17 ms on the pad, Radeon 780M). The flight adds its own
 * lights anyway, so lit programs differ between the two light sets whatever these do; three.js keeps both.
 */
const STUDIO_LIGHTS = ['workshopFill', 'workshopRim'] as const;
/**
 * Hands the shared lights back to the flight as they were before the workshop fitted them: the shadow
 * frustum the flight expects around the vessel, the studio lights dark. flight-lifecycle.ts calls it when a
 * flight starts.
 */
export function leaveWorkshopLighting() {
  const {scene, sun} = sceneCore();
  under = false;
  for (const name of STUDIO_LIGHTS) {
    const light = scene.getObjectByName(name);
    if (light instanceof T.DirectionalLight) {
      light.intensity = 0;
      light.visible = false;
    }
  }
  Object.assign(sun.shadow.camera, {left: -18, right: 18, top: 18, bottom: -18, near: 0.1, far: 100});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0;
}
/** A craft that is looked at stands as low as its stand allows; while it is built the floor stays where it was. */
let finished = false;
export function showFinished(on: boolean): void {
  finished = on;
  updateWorkshop();
}
/** The lowest point that is drawn of some parts, exactly: the box of a leaning leg reaches far below its foot. */
function lowestDrawn(ids: readonly string[]): number {
  const at = new T.Vector3();
  let low = Infinity;
  for (const id of ids) {
    const o = objects.get(id);
    o?.updateWorldMatrix(true, true);
    o?.traverseVisible(m => {
      if (!(m instanceof T.Mesh)) return;
      const points: unknown = m.geometry.getAttribute('position');
      if (!(points instanceof T.BufferAttribute || points instanceof T.InterleavedBufferAttribute)) return;
      for (let i = 0; i < points.count; i++)
        low = Math.min(low, at.fromBufferAttribute(points, i).applyMatrix4(m.matrixWorld).y);
    });
  }
  return low;
}
/** Seconds in which the floor comes to the craft's new foot. */
const FLOOR_GLIDE = 0.35;
let floorGlide = {from: 0, start: 0};
function glideFloor(): void {
  const {bay} = sceneCore(),
    t = Math.min(1, (performance.now() - floorGlide.start) / 1000 / FLOOR_GLIDE);
  bay.position.y = T.MathUtils.lerp(floorGlide.from, state.workshopFloor, t * t * (3 - 2 * t));
  workshopBay().uniforms.hallOrigin.value.copy(bay.position);
}
/** A round shade, darkest in the middle. */
function footShade(): T.DataTexture {
  const n = 64,
    data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const r = Math.hypot((i % n) + 0.5 - n / 2, Math.floor(i / n) + 0.5 - n / 2) / (n / 2),
      dark = 215 * Math.max(0, 1 - r) ** 1.4;
    data.set([dark, dark, dark, 255], 4 * i);
  }
  const map = new T.DataTexture(data, n, n);
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}
/** Lists of points apart where there is a gap in them along an axis. */
function apart(points: readonly T.Vector3[], axis: 'x' | 'z', gap: number): T.Vector3[][] {
  const groups: T.Vector3[][] = [];
  for (const q of [...points].sort((a, b) => a[axis] - b[axis])) {
    const last = groups.at(-1),
      before = last?.at(-1);
    if (last && before && q[axis] - before[axis] < gap) last.push(q);
    else groups.push([q]);
  }
  return groups;
}
/** Where a wheel or a leg touches the ground, every tyre by itself: what is drawn of it just over its lowest point. */
function printsOf(id: string): {x: number; z: number; wide: number; long: number}[] {
  const points: T.Vector3[] = [];
  objects.get(id)?.traverseVisible(m => {
    if (!(m instanceof T.Mesh)) return;
    const from: unknown = m.geometry.getAttribute('position');
    if (!(from instanceof T.BufferAttribute || from instanceof T.InterleavedBufferAttribute)) return;
    for (let i = 0; i < from.count; i++)
      points.push(new T.Vector3().fromBufferAttribute(from, i).applyMatrix4(m.matrixWorld));
  });
  const low = points.reduce((y, q) => Math.min(y, q.y), Infinity);
  return apart(
    points.filter(q => q.y < low + 0.05),
    'z',
    0.3
  )
    .flatMap(axle => apart(axle, 'x', 0.3))
    .map(tyre => {
      const {min, max} = new T.Box3().setFromPoints(tyre);
      return {x: (min.x + max.x) / 2, z: (min.z + max.z) / 2, wide: max.x - min.x, long: max.z - min.z};
    });
}
/** Sets the turntable under the wheels, each of them on it, with its shade; without wheels it is level. */
function setDeck(parts: Bay, own: boolean, origin: readonly number[]): void {
  const {workshopDeck, prints, printMaterial, shaftGeometry} = parts,
    plane = own ? groundPlane(state.parts) : null,
    [x, y, z] = origin,
    key = JSON.stringify([plane && state.parts.map(p => [p.type, p.p, p.r]), origin]);
  for (const o of [workshopDeck, prints]) {
    o.rotation.x = plane ? -Math.atan(plane.rise) : 0;
    o.position.y = plane ? plane.height + plane.rise * z - UNDER_TYRE - (y + DECK_TOP) : 0;
  }
  if (key === parts.printKey) return;
  parts.printKey = key;
  for (const old of [...prints.children]) {
    old.removeFromParent();
    if (old instanceof T.InstancedMesh) old.dispose();
  }
  if (!plane) return;
  // The shade is wider than what touches, as the tyre bends away over it.
  const feet = state.parts
      .filter(p => spec(p).wheel || LEG.test(p.type))
      .flatMap(p => printsOf(p.id))
      .map(f => ({...f, wide: 1.35 * f.wide + 0.12, long: 1.35 * f.long + 0.12})),
    mesh = new T.InstancedMesh(shaftGeometry, printMaterial, feet.length),
    at = new T.Object3D();
  if (!feet.length) return;
  for (const [i, f] of feet.entries()) {
    at.position.set(f.x - x, DECK_TOP + SHADE_OVER, f.z - z);
    at.rotation.x = -Math.PI / 2;
    at.scale.set(f.wide, f.long, 1);
    at.updateMatrix();
    mesh.setMatrixAt(i, at.matrix);
  }
  mesh.renderOrder = 1;
  prints.add(mesh);
}
/** Its posts are as quiet as the hall's own steel: the craft is what one looks at. */
const STAND_LOOK = {steel: STEEL, paint: '#5d686e', band: SAFETY, pad: '#1b1e20'} as const;
const standSearch = new StandSearch({
  frame: then => void requestAnimationFrame(then),
  now: () => performance.now(),
  away: () => !!state.flight,
  show: () => drawStand(workshopBay(), standSearch.beams, standOrigin)
});
/** Where the hall stands for the stand that was asked for last. */
let standOrigin: readonly number[] = [0, 0, 0],
  standWanted: Omit<StandFor, 'worn'> | null = null;
function askStand() {
  if (!standWanted || state.flight) return;
  drawStand(
    workshopBay(),
    standSearch.ask({...standWanted, worn: standingDresser()}, !layingOutCraft()),
    standOrigin
  );
}
function drawStand(parts: Bay, beams: readonly Beam[], origin: readonly number[]): void {
  const {stand, standMaterial, boxGeometry, roundGeometry} = parts,
    key = JSON.stringify([beams, origin]);
  if (key === parts.standKey) return;
  parts.standKey = key;
  for (const old of [...stand.children]) {
    old.removeFromParent();
    if (old instanceof T.InstancedMesh) old.dispose();
  }
  const [x, y, z] = origin,
    place = new T.Object3D(),
    colour = new T.Color();
  place.rotation.order = 'YXZ';
  for (const round of [false, true]) {
    const list = beams.filter(b => !!b.round === round);
    if (!list.length) continue;
    const mesh = new T.InstancedMesh(round ? roundGeometry : boxGeometry, standMaterial, list.length);
    for (const [i, {size, at, turn = 0, pitch = 0, lean = 0, look}] of list.entries()) {
      place.position.set(at[0] - x, at[1] - y, at[2] - z);
      place.rotation.set(pitch, turn, lean);
      place.scale.set(...size);
      place.updateMatrix();
      mesh.setMatrixAt(i, place.matrix);
      mesh.setColorAt(i, colour.set(STAND_LOOK[look]));
    }
    mesh.castShadow = mesh.receiveShadow = true;
    stand.add(mesh);
  }
}
/** The floor as the craft wants it, and how far (m) it has gone down below that for what is carried. */
let ownFloor = 0,
  dip = 0;
/** Air (m) left under what is carried. */
const UNDER_HAND = 0.35;
/**
 * Lets the floor down where what is carried would stand in it (`foot`: how low that reaches), or up again (null). It does
 * not come up by itself in between: a floor that follows the hand would sway. Returns how far it is down.
 */
export function dipFloor(foot: number | null): number {
  const to = foot === null ? 0 : foot < ownFloor - dip + 0.02 ? ownFloor - foot + UNDER_HAND : dip;
  if (to !== dip) {
    dip = to;
    state.workshopFloor = ownFloor - dip;
    floorGlide = {from: sceneCore().bay.position.y, start: performance.now()};
  }
  return dip;
}
/** Air (m) that is kept under a rocket while something can still be hung below it: more than a tank and an engine. */
const ROOM_BELOW = 3.5;
/** How far (m) the craft's middle may stand off the turntable's before the hall moves under it. */
const HALL_SLACK = 3;
export function updateWorkshop() {
  const {bay, camera, controls, craftRoot} = sceneCore(),
    parts = workshopBay(),
    {workshopDeck, uniforms} = parts;
  if (state.flight) return;
  const bounds = new T.Box3().setFromObject(craftRoot),
    // Nothing stands under a rocket that goes on downwards: one sees the room there is.
    open =
      !finished && state.bayMode === 'vab' && standKind(state.parts) === 'launch' && opensBelow(state.parts),
    kind = bounds.isEmpty() || open ? 'none' : standKind(state.parts),
    onLegs = kind === 'own' && state.parts.some(p => LEG.test(p.type));
  if (onLegs)
    bounds.min.y = Math.max(bounds.min.y, Math.min(bounds.max.y, lowestDrawn(state.parts.map(p => p.id))));
  const layout = workshopLayout(
    bounds,
    camera.fov,
    camera.aspect,
    open ? ROOM_BELOW : STAND_HEIGHT[kind],
    // On its own wheels it stands on the floor at once; a stand reaches up to it until the craft is looked at.
    kind === 'own' || finished
  );
  craftBounds.copy(bounds);
  // The hall stands still while the craft grows: it follows the craft's middle only when that has gone well
  // away from the turntable's, not at every metre.
  for (const [i, axis] of [[0, 'x'] as const, [2, 'z'] as const])
    if (!bounds.isEmpty() && Math.abs(layout.origin[i] - bay.position[axis]) < HALL_SLACK)
      layout.origin[i] = bay.position[axis];
  const before = bay.position.y;
  bay.position.fromArray(layout.origin);
  state.workshopFloor = ownFloor = layout.origin[1];
  dip = 0;
  floorGlide = {from: before, start: performance.now()};
  standOrigin = layout.origin;
  standWanted = {parts: state.parts, kind, deck: layout.origin[1] + DECK_TOP};
  askStand();
  setDeck(parts, kind === 'own', layout.origin);
  uniforms.hallOrigin.value.copy(bay.position);
  workshopDeck.scale.set(layout.platformScale, 1, layout.platformScale);
  const top = bounds.isEmpty() ? 5 : Math.max(5, Math.ceil((bounds.max.y - layout.origin[1]) / 2.5) * 2.5),
    hall = hallFor(layout, top, state.bayMode === 'sph'),
    key = JSON.stringify(hall);
  shownBay = state.bayMode;
  if (key !== parts.hallKey) {
    parts.hallKey = key;
    layoutHall(parts, hall);
  }
  // The surface shader draws the hazard ring at the deck's exact edge, whatever radius the layout used.
  uniforms.hallDeck.value.x = 4.9 * layout.platformScale;
  if (bounds.isEmpty()) uniforms.hallCraft.value.set(1e6, 1e6, 1, 1);
  else
    uniforms.hallCraft.value.set(
      (bounds.min.x + bounds.max.x) / 2 - layout.origin[0],
      (bounds.min.z + bounds.max.z) / 2 - layout.origin[2],
      Math.max(0.7, (bounds.max.x - bounds.min.x) / 2 + 0.35),
      Math.max(0.7, (bounds.max.z - bounds.min.z) / 2 + 0.35)
    );
  lightWorkshop(bounds);
  mirrorHall(
    key,
    bounds.isEmpty() ? new T.Vector3(...layout.origin) : bounds.getCenter(new T.Vector3()),
    layout.origin[1]
  );
  if (state.workshopGridSize !== layout.gridSize) {
    parts.grid.removeFromParent();
    parts.grid.geometry.dispose();
    for (const material of Array.isArray(parts.grid.material) ? parts.grid.material : [parts.grid.material])
      material.dispose();
    state.workshopGridSize = layout.gridSize;
    const step = Math.max(1, Math.ceil(state.workshopGridSize / 200)),
      divisions = Math.ceil(state.workshopGridSize / step);
    uniforms.hallGrid.value = state.workshopGridSize / divisions;
    parts.grid = asUnderlay(
      new T.GridHelper(state.workshopGridSize, divisions, GRID_CENTRE, GRID_LINE),
      uniforms
    );
    bay.add(parts.grid);
  }
  const fit = workshopFrame(bounds, camera.fov, camera.aspect);
  if (fit) {
    controls.maxDistance = fit.maxDistance;
    setWorkshopFog(fit.fogNear, fit.fogFar);
  }
}
