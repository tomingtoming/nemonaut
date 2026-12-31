// Materials of the vehicle parts, tuned at load. The GLBs carry flat untextured materials (about 95 names
// over about 25 parameter sets); here every one of them is replaced by a shared PartMaterial chosen by its
// name: painted panels with a clear coat, brushed metal, coated glass, solar cells, foil, rubber, fabric,
// ablator. Fine detail (panel seams, rivets, brushing, grime, cell and weave patterns) is procedural in
// the fragment shader, in the model's own space, so no model needs UVs or a re-export.
//  - One material instance per name, shared by every part and every clone: a 200-part craft adds no
//    materials. Code that clones a part's material (placement ghost, wreck tint, stage highlight) gets a
//    PartMaterial back, because the shader hook and its uniforms live in the subclass, not on the instance.
//  - All PartMaterials compile to the same program per feature set (clear coat or not): the class of a
//    surface is a uniform, not a define.
//  - Panel seams are counted from the model's own corner in runs that divide its extents evenly
//    (`partGrid`/`partCell`, baked per vertex), so seams start and end at the part's edges.
//  - Detail coordinates are baked per vertex into `partPos`/`partNrm` (model-root space): a model of many
//    nodes (119 heat-shield tiles) gets one continuous pattern, and moving a node later (gimbal, rotor) does
//    not slide the pattern over it.
import * as T from 'three';
import {FOIL_GLSL} from './foil.js';
import {surfaceNoise} from './surface-noise.js';
import {ClearGlass} from './clear-glass.js';
import {limited} from './specular-filter.js';
import {
  CAPPED_LIGHTS,
  HERO_FINISH_COUNT,
  HERO_HARDWARE,
  HERO_PATTERN_FRAGMENT,
  OPENNESS_FRAGMENT,
  TONE_FRAGMENT,
  heroFinishTables
} from './hero-finishes.js';
import type {PaintRole} from './paint.js';
import {FLOWN_FRAGMENT_PARS, FLOWN_VERTEX, FLOWN_VERTEX_PARS} from './flown-look.js';
/** Detail pattern of a surface (the z of `detail`). */
const PATTERN = {none: 0, solar: 1, fabric: 2, foil: 3, tile: 4, /** Lane C. */ pane: 20};
const VERTEX_PARS = /* glsl */ `
attribute vec3 partPos;
attribute vec3 partNrm;
attribute vec4 partTone;
varying vec3 vPartPos;
varying vec3 vPartNrm;
varying vec4 vPartTone;
#ifdef PART_HERO
uniform vec4 heroSurface[${HERO_FINISH_COUNT}];
uniform vec4 heroDetail[${HERO_FINISH_COUNT}];
varying vec4 vHeroSurface;
varying vec4 vHeroDetail;
varying vec3 vPartEye; // the camera in the model's axes
#else
attribute vec3 partGrid;
attribute vec3 partCell;
varying vec3 vPartGrid;
varying vec3 vPartCell;
#endif
`;
const VERTEX_MAIN = /* glsl */ `
vPartPos = partPos;
vPartNrm = partNrm;
vPartTone = partTone;
#ifdef PART_HERO
int finish = int(partTone.z * 255.0 + 0.5);
vHeroSurface = heroSurface[finish];
vHeroDetail = heroDetail[finish];
if (vHeroDetail.z > 7.5 && vHeroDetail.z < 8.5) {
  // Lane C: a panel gap is a strip a few millimetres wide on the skin: gone once a pixel is wider (HERO_PATTERN.seam).
  #ifdef USE_BATCHING
  vec4 there = modelViewMatrix * (batchingMatrix * vec4(position, 1.0));
  #else
  vec4 there = modelViewMatrix * vec4(position, 1.0);
  #endif
  float pixel = -there.z * 2.0 / (projectionMatrix[1][1] * 1000.0);
  transformed -= normal * 0.006 * smoothstep(0.0045, 0.0075, pixel);
}
#ifdef USE_BATCHING
vPartEye = partPos - position + (inverse(modelMatrix * batchingMatrix) * vec4(cameraPosition, 1.0)).xyz;
#else
vPartEye = partPos - position + (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
#endif
#else
vPartGrid = partGrid;
vPartCell = partCell;
#endif
`;
const FRAGMENT_PARS = /* glsl */ `
varying vec3 vPartPos;
varying vec3 vPartNrm;
varying vec4 vPartTone;
#ifdef PART_HERO
varying vec4 vHeroSurface; // colour, metalness
varying vec4 vHeroDetail; // roughness, brushing, pattern, grime
varying vec3 vPartEye;
#else
varying vec3 vPartGrid;
varying vec3 vPartCell;
uniform vec4 partDetail; // x panel seams, y brushing, z pattern, w grime
#endif
// (Lane B: at the edge of a triangle a sample may lie outside it, on a sliver far outside: what is read there is no value
// of any corner. A brightness of two hundred became a white blot of bloom.)
#define vPartTone clamp( vPartTone, 0.0, 1.0 )
#ifdef PART_HERO
#define vHeroSurface clamp( vHeroSurface, vec4( 0.0 ), vec4( 3.0, 3.0, 3.0, 1.0 ) ) // (a lamp's lens is brighter than white)
#define vHeroDetail clamp( vHeroDetail, vec4( 0.0 ), vec4( 1.0, 1.0, 1000.0, 1.0 ) ) // (more dirt than all is light below none)
#endif
uniform sampler2D partNoise;
${FOIL_GLSL}
vec4 partTriplanar(vec3 p, vec3 w) {
  return texture2D(partNoise, p.yz) * w.x + texture2D(partNoise, p.xz) * w.y + texture2D(partNoise, p.xy) * w.z;
}
// Panel seams on one projection plane and the rivet rows beside them: x groove, y rivet. 'g' counts
// panels from the model's corner (seams at whole numbers: every panel run starts and ends at the part's
// own edges), 'cell' is a panel's size in metres. Seams differ in weight, so the grid does not read as
// tiling; rivets are pitched to divide each panel evenly. Lines thinner than a pixel are drawn a pixel wide
// and proportionally fainter, so they fade with distance instead of aliasing.
vec2 partSeams(vec2 g, vec2 cell, float px) {
  vec2 line = floor(g + 0.5);
  vec2 a = abs(g - line) * cell;
  vec2 weight = 0.45 + 0.55 * fract(sin(line * 12.9898 + 4.1) * 43758.5453);
  float w = max(0.004, px);
  vec2 grooves = (1.0 - smoothstep(0.5 * w, 1.5 * w, a)) * weight * (0.004 / w);
  vec2 pitch = cell / max(vec2(1.0), floor(cell / 0.06 + 0.5));
  vec2 along = abs(fract(g.yx * cell.yx / pitch.yx) - 0.5) * pitch.yx;
  vec2 d = vec2(length(vec2(a.x - 0.03, along.x)), length(vec2(a.y - 0.03, along.y)));
  vec2 rivets = (1.0 - smoothstep(0.0035, 0.0065, d)) * weight;
  return vec2(max(grooves.x, grooves.y), max(rivets.x, rivets.y) * clamp(0.005 / px - 0.6, 0.0, 1.0));
}
// Lines at the centre of cells of size 'cell', 'width' wide, faded like the seams.
float partGrid(vec2 q, float cell, float width, float px) {
  vec2 a = abs((fract(q / cell) - 0.5) * cell);
  float w = max(width, px);
  return (1.0 - smoothstep(0.5 * w, 1.5 * w, min(a.x, a.y))) * (width / w);
}
`;
const FLOWN_MAIN = /* glsl */ `
{
  float unused = 0.0;
  float radius_ = length(vPartPos.xz);
  float turn_ = atan(vPartPos.x, vPartPos.z);
  flownOn(vec2(vPartPos.x + 0.71 * vPartPos.z, vPartPos.y), vec3(turn_, radius_, vPartPos.y), diffuseColor.rgb, roughnessFactor, metalnessFactor, unused);
}
`;
const FRAGMENT_DETAIL = /* glsl */ `
{
  vec3 pp = vPartPos;
  #ifdef PART_HERO
  // Its own marks (hero-finishes.ts): none of the general brushing and grime.
  vec4 partDetail = vec4(0.0, 0.0, vHeroDetail.z, 0.0);
  diffuseColor.rgb *= vHeroSurface.rgb * 1.25;
  // A little of a metal's light is scattered by its grain: machinery in the shade does not go black.
  metalnessFactor = vHeroSurface.a * 0.86;
  // (Lane B: only a lamp's lens is brighter than white. A metal that gives back more than it gets, as beside the edge of a
  // sliver, leaves less than nothing for its diffuse light.)
  if (metalnessFactor > 0.01) diffuseColor.rgb = min(diffuseColor.rgb, 1.0);
  roughnessFactor = vHeroDetail.x;
  #endif
  vec3 pn = normalize(vPartNrm);
  vec3 tw = pow(abs(pn), vec3(4.0));
  tw /= tw.x + tw.y + tw.z;
  float px = max(length(dFdx(pp)), length(dFdy(pp)));
  // Projection plane of the dominant axis, for patterns that must not be blended.
  vec2 flatUv = tw.y > max(tw.x, tw.z) ? pp.xz : (tw.x > tw.z ? pp.yz : pp.xy);
  float height = 0.0;
  vec2 slope = vec2(0.0); // of a pattern whose derivative is known: along the screen's x and y
  vec4 cloud = partTriplanar(pp * 0.41, tw);
  vec4 grain = partTriplanar(pp * 4.7, tw);
  // Grime: cloudy patches, darker and rougher; fine grain breaks up every highlight a little.
  // Streaks run down the model's long axis (Y) on its sides, where fluids and handling leave them.
  float streak = (texture2D(partNoise, vec2(pp.z * 1.3, pp.y * 0.4)).g * tw.x
    + texture2D(partNoise, vec2(pp.x * 1.3, pp.y * 0.4)).g * tw.z) / max(tw.x + tw.z, 0.001);
  float grime = partDetail.w * smoothstep(0.38, 0.74, cloud.r * 0.55 + grain.g * 0.2 + streak * 0.25 * (tw.x + tw.z) + 0.25 * tw.y * cloud.a);
  diffuseColor.rgb *= 1.0 - 0.24 * grime;
  // (Lane E: not on bare metal: on a door in the colour of a polished belly it stood as a coarse speckle.)
  #ifdef PART_HERO
  const float broken = 1.0;
  #else
  float broken = 1.0 - 0.9 * clamp(metalnessFactor, 0.0, 1.0);
  #endif
  roughnessFactor += 0.24 * grime + broken * ((grain.g - 0.5) * 0.12 + (cloud.a - 0.5) * 0.14);
  // Edge wear: where the surface turns tightly (curvature from the normal's screen derivative, 1/m), paint
  // is rubbed thin in specks.
  float curvature = length(fwidth(pn)) / max(px, 0.0002);
  float wear = partDetail.w * smoothstep(5.0, 18.0, curvature) * smoothstep(0.35, 0.6, grain.b * 0.6 + grain.g * 0.4);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55 + 0.1, 0.5 * wear);
  roughnessFactor += 0.2 * wear;
  #ifndef PART_HERO
  if (partDetail.x > 0.0) {
    vec3 pg = vPartGrid, pc = vPartCell;
    vec2 seam = tw.x * partSeams(pg.yz, pc.yz, px) + tw.y * partSeams(pg.xz, pc.xz, px)
      + tw.z * partSeams(pg.xy, pc.xy, px);
    seam *= partDetail.x;
    diffuseColor.rgb *= (1.0 - 0.38 * seam.x) * (1.0 - 0.1 * seam.y);
    roughnessFactor += 0.25 * seam.x;
    height += 0.0011 * seam.y - 0.0022 * seam.x;
  }
  #endif
  if (partDetail.y > 0.0) {
    // Turned metal: streaks run around the model's long axis (Y), concentric on its end faces.
    float around = atan(pp.z, pp.x) * 0.15915;
    float streak = texture2D(partNoise, vec2(around, pp.y * 5.3)).g * (tw.x + tw.z)
      + texture2D(partNoise, vec2(around, length(pp.xz) * 5.3)).g * tw.y;
    // Only where the surface runs round the axis or faces along it: on a twisted blade the two patterns
    // would cross into a wood grain.
    float turned = partDetail.y * smoothstep(0.55, 0.9, max(tw.y, tw.x + tw.z));
    roughnessFactor += (streak - 0.5) * 0.42 * turned;
    diffuseColor.rgb *= 1.0 + (streak - 0.5) * 0.16 * turned;
  }
  if (partDetail.z > 0.5 && partDetail.z < 1.5 && tw.z < 0.5) {
    // The rim of a panel: its frame, not cells.
    diffuseColor.rgb = vec3(0.32, 0.33, 0.34);
    roughnessFactor = 0.42;
  } else if (partDetail.z > 0.5 && partDetail.z < 1.5) {
    // Solar cells: dark gaps, two silver busbars per cell, cell-to-cell tint and a violet sheen at grazing
    // angles, under the clear cover glass.
    const float CELL = 0.16;
    float gap = partGrid(flatUv + 0.5 * CELL, CELL, 0.005, px);
    float bus = partGrid(vec2(flatUv.x, 0.0), CELL * 0.5, 0.0022, px);
    float fingers = 0.5 + 0.5 * sin(flatUv.y * 2513.0);
    float fine = clamp(0.0005 / px - 0.3, 0.0, 1.0);
    float tint = texture2D(partNoise, (floor(flatUv / CELL) + 0.5) / 256.0).b;
    diffuseColor.rgb *= 0.8 + 0.45 * tint;
    diffuseColor.rgb += vec3(0.05, 0.0, 0.11) * pow(clamp(1.0 - abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.64, 0.66), max(bus, 0.5 * fingers * fine) * (1.0 - gap));
    diffuseColor.rgb *= 1.0 - 0.85 * gap;
    roughnessFactor += 0.25 * gap + 0.12 * fingers * fine;
  } else if (partDetail.z < 2.5 && partDetail.z > 1.5) {
    // Ripstop fabric: a fine weave under a 25 mm reinforcement grid.
    float rip = partGrid(flatUv, 0.025, 0.0016, px);
    float weave = sin(flatUv.x * 3927.0) * sin(flatUv.y * 3927.0) * clamp(0.0006 / px, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 - 0.22 * rip + 0.08 * weave;
    height += 0.0005 * rip + 0.0002 * weave;
  } else if (partDetail.z < 3.5 && partDetail.z > 2.5) {
    // Foil (foil.ts).
    #ifdef PART_HERO
    Foil film = foilAt(flatUv, px, 0.0, 0.0);
    #else
    Foil film = foilAt(flatUv, px, 0.0, 1.0);
    #endif
    // (Lane E: where the plane of projection changes on a round thing, its difference between two pixels is a leap: that
    // drew a row of dark dots along the legs of the lander.)
    vec2 filmX = dFdx(flatUv), filmY = dFdy(flatUv);
    if (max(length(filmX), length(filmY)) < 1.5 * px) slope += vec2(dot(film.slope, filmX), dot(film.slope, filmY));
    diffuseColor.rgb = mix(diffuseColor.rgb * film.tint, vec3(0.5, 0.3, 0.1), film.tape) * (1.0 - film.dark);
    roughnessFactor = mix(film.rough, 0.42, film.tape);
    metalnessFactor *= 1.0 - 0.85 * film.tape;
  } else if (partDetail.z > 3.5 && partDetail.z < 4.5) {
    // Ablator: mottled and pitted.
    diffuseColor.rgb *= 0.82 + 0.36 * grain.g;
    height += 0.004 * (grain.g - 0.5) * clamp(0.02 / px, 0.0, 1.0);
  } else if (partDetail.z > 19.5 && partDetail.z < 20.5) {
    // Lane C: a pane one does not see through in the model: what is behind it is drawn on it, a dark cabin with
    // its fittings, set back by the thickness of the wall and moving against the frame as the eye moves.
    vec3 vx = dFdx(-vViewPosition), vy = dFdy(-vViewPosition), look = normalize(vViewPosition);
    float facing = max(dot(look, normal), 0.18), xx = dot(vx, vx), yy = dot(vy, vy), xy = dot(vx, vy);
    vec3 slant = look - normal * dot(look, normal);
    float sx = dot(slant, vx), sy = dot(slant, vy), det_ = max(xx * yy - xy * xy, 1e-20);
    vec3 into = ((sx * yy - sy * xy) / det_ * dFdx(pp) + (sy * xx - sx * xy) / det_ * dFdy(pp)) / facing;
    vec3 near_ = pp - (into + pn) * 0.09, far = pp - (into + pn) * 0.42;
    vec3 room = floor(far / 0.17), in_ = abs(fract(far / 0.17) - 0.5);
    float lot = fract(sin(dot(room, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float fitting = step(0.55, lot) * smoothstep(0.46, 0.42, max(in_.x, max(in_.y, in_.z)));
    vec3 cabin_ = vec3(0.011, 0.013, 0.015) + fitting * (0.012 + 0.035 * fract(lot * 7.0)) * vec3(0.95, 1.0, 1.02);
    // The liner round the opening catches some light.
    float liner = smoothstep(0.35, 0.75, partTriplanar(near_ * 0.9, tw).r);
    diffuseColor.rgb = cabin_ + 0.012 * liner;
  }
  #ifdef PART_HERO
  ${HERO_PATTERN_FRAGMENT}
  #endif
  ${TONE_FRAGMENT}
  roughnessFactor = clamp(roughnessFactor, 0.045, 1.0);
  // Bump from the height (metres) through screen-space derivatives.
  vec3 sigmaX = dFdx(-vViewPosition), sigmaY = dFdy(-vViewPosition);
  vec3 r1 = cross(sigmaY, normal), r2 = cross(normal, sigmaX);
  float det = dot(sigmaX, r1) * faceDirection;
  vec3 gradient = sign(det) * ((dFdx(height) + slope.x) * r1 + (dFdy(height) + slope.y) * r2);
  normal = normalize(abs(det) * normal - gradient);
}
`;
const heroTables = heroFinishTables();
/** MeshPhysicalMaterial with the procedural part detail; `detail` is (seams, brushing, pattern, grime). */
export class PartMaterial extends T.MeshPhysicalMaterial {
  readonly detail = new T.Vector4();
  /** What a paint scheme may recolour this surface as (paint.ts); null is never painted. */
  role: PaintRole | null = null;
  /** Hardware of a hero part: colour, metalness and roughness per vertex (hero-finishes.ts). */
  hero = false;
  /** A canopy: reflections cover, the glass itself hardly does (lane E). */
  clear = false;
  onBeforeCompile(shader: T.WebGLProgramParametersWithUniforms) {
    shader.uniforms.partNoise = {value: surfaceNoise()};
    shader.uniforms.partDetail = {value: this.detail};
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>' + VERTEX_PARS)
      .replace('#include <batching_pars_vertex>', '#include <batching_pars_vertex>' + FLOWN_VERTEX_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>' + VERTEX_MAIN + FLOWN_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>' + FRAGMENT_PARS + FLOWN_FRAGMENT_PARS)
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>' + FRAGMENT_DETAIL + (this.clear ? '' : FLOWN_MAIN)
      )
      .replace('#include <aomap_fragment>', OPENNESS_FRAGMENT)
      .replace('#include <lights_fragment_begin>', CAPPED_LIGHTS);
    if (this.clear)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        {
          vec3 mirrored = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
          ${limited('mirrored')}
          float covered = clamp(max(mirrored.r, max(mirrored.g, mirrored.b)), 0.0, 1.0);
          gl_FragColor.a = opacity + (1.0 - opacity) * covered;
          gl_FragColor.rgb = totalDiffuse * opacity / max(gl_FragColor.a, 0.001) + mirrored / max(gl_FragColor.a, 0.001);
        }`
      );
    if (this.hero) {
      shader.vertexShader = '#define PART_HERO\n' + shader.vertexShader;
      shader.fragmentShader = '#define PART_HERO\n' + shader.fragmentShader;
      shader.uniforms.heroSurface = {value: heroTables.surface};
      shader.uniforms.heroDetail = {value: heroTables.detail};
    }
  }
  customProgramCacheKey(): string {
    return this.hero ? 'part-hero' : this.clear ? 'part-clear' : 'part-detail';
  }
  copy(source: T.MeshPhysicalMaterial) {
    super.copy(source);
    if (source instanceof PartMaterial) {
      this.detail.copy(source.detail);
      this.role = source.role;
      this.hero = source.hero;
      this.clear = source.clear;
    }
    return this;
  }
}
/** Glass one looks through: it casts no shadow. */
export const isClear = (material: unknown): boolean =>
  material instanceof ClearGlass || (material instanceof PartMaterial && material.clear);
type Look = {
  /** Multiplies the model's base colour (linear). */
  tint?: number;
  /** Replaces the model's base colour (linear RGB). */
  color?: T.Vector3Tuple;
  metalness: number;
  /** Roughness; null keeps the model's. */
  roughness: number | null;
  clearcoat?: number;
  clearcoatRoughness?: number;
  envMapIntensity?: number;
  /** The surface's role for paint schemes; a new material name inherits it from the recipe it matches. */
  role?: PaintRole;
  /** Glass one looks through: how much its own colour covers (lane E). */
  clear?: number;
  detail: [seams: number, brushing: number, pattern: number, grime: number];
};
// First match wins. Albedo stays physically plausible (white paint at most 0.8) so the same materials hold
// up under the flight's sun.
const LOOKS: [RegExp, Look][] = [
  [/fabric|Rescue orange/, {metalness: 0, roughness: 0.82, detail: [0, 0, PATTERN.fabric, 0.3]}],
  [
    /Optical/,
    {
      // Lane C: glass is dark with a room behind it, not a blue mirror.
      color: [0.014, 0.017, 0.02],
      metalness: 0,
      roughness: 0.05,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.5,
      detail: [0, 0, PATTERN.pane, 0]
    }
  ],
  [
    /Photovoltaic/,
    {
      color: [0.014, 0.024, 0.085],
      metalness: 0.55,
      roughness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      detail: [0, 0, PATTERN.solar, 0.1]
    }
  ],
  [/foil/, {metalness: 1, roughness: 0.3, role: 'foil', detail: [0, 0, PATTERN.foil, 0.25]}],
  // Charred ablator: the model's brown is the virgin resin; a flown shield is near black.
  [/Phenolic|Charcoal/, {tint: 0.3, metalness: 0, roughness: 0.95, detail: [0, 0, PATTERN.tile, 0.6]}],
  [/rubber|tread|seal|gasket|joints/, {metalness: 0, roughness: 0.86, detail: [0, 0, 0, 0.8]}],
  // Cowls of the hero parts: their joints are modelled where the real ones run, so no panel grid.
  [
    /Cowl/,
    {
      tint: 0.97,
      metalness: 0,
      roughness: 0.34,
      clearcoat: 0.7,
      clearcoatRoughness: 0.12,
      role: 'body',
      detail: [0, 0, 0, 0.25]
    }
  ],
  [
    /white|ivory|Ceramic|Insulated/i,
    {
      tint: 0.97,
      metalness: 0,
      roughness: 0.4,
      clearcoat: 0.6,
      clearcoatRoughness: 0.24,
      role: 'body',
      detail: [1, 0, 0, 0.85]
    }
  ],
  [
    /vermilion|amber|ochre|marking|marks|insulator/,
    {
      metalness: 0,
      roughness: 0.38,
      clearcoat: 0.6,
      clearcoatRoughness: 0.16,
      role: 'accent',
      detail: [0.5, 0, 0, 0.7]
    }
  ],
  [
    /[Tt]itanium|Brushed|aluminium|ring|piston|rims/,
    {tint: 1.5, metalness: 1, roughness: null, detail: [0, 0.22, 0, 0.12]}
  ],
  [
    /Graphite|graphite|liner/,
    {tint: 1.25, metalness: 0.35, roughness: 0.46, role: 'trim', detail: [0.7, 0, 0, 0.6]}
  ]
];
const SCREW_BRONZE: Look = {color: [0.4, 0.26, 0.11], metalness: 1, roughness: 0.4, detail: [0, 0.7, 0, 0.5]};
const LAMP_LENS: Look = {color: [0.6, 0.58, 0.5], metalness: 0, roughness: 0.2, detail: [0, 0, 0, 0]};
/** A model whose materials depart from the recipes their names select. */
export type PartVariant = 'screw' | 'lamp' | 'unpainted';
const FALLBACK: Look = {metalness: 0.2, roughness: null, detail: [0, 0, 0, 0.5]};
const shared = new Map<string, T.Material>();
/** A shared part material by its name, undressed. */
export const sharedPartMaterial = (name: string): T.Material | undefined => shared.get(name);
/** The shared material for a model's material: one per name, Blender's `.001` duplicate suffixes dropped. */
function partMaterial(source: T.Material, clearcoat: boolean, variant: PartVariant | null): T.Material {
  // Lane C: a generated skin brings its own material (skin-material.ts), which needs no recipe.
  if (source instanceof T.MeshStandardMaterial && /^(Craft skin|Film wing)/.test(source.name)) return source;
  if (!(source instanceof T.MeshStandardMaterial) || source instanceof PartMaterial) return source;
  // A marine screw's blades carry the foil's name (the catalogue finds the rotor by it) but are cast bronze:
  // the name stays, the recipe and the shared instance differ.
  const name = source.name.replace(/\.\d{3}$/, ''),
    bronze = variant === 'screw' && /foil/.test(name),
    lens = variant === 'lamp' && /Optical/.test(name),
    // Radiator panels and dish reflectors keep their white whatever the scheme: only their trim paints.
    fixed = variant === 'unpainted' && /white/i.test(name),
    key = bronze || lens || fixed ? name + '|' + variant : name,
    known = shared.get(key);
  if (known) return known;
  // Lane C: glass that is seen through, over a model that has something behind it.
  if (/canopy glass|clear glass|hero canopy/i.test(name)) {
    const clear = /dome/i.test(name) ? ClearGlass.dome(name) : new ClearGlass(name, source.side);
    shared.set(key, clear);
    return clear;
  }
  if (name === HERO_HARDWARE) {
    // Colour, metalness and roughness come per vertex from the finish tables (which the shader scales by
    // 1/0.8); the material's own colour is a multiplier for whoever tints a clone (ghost, wreck).
    const hero = new PartMaterial();
    hero.name = name;
    hero.side = source.side;
    hero.hero = true;
    hero.color.setScalar(0.8);
    shared.set(key, hero);
    return hero;
  }
  const look = bronze
      ? SCREW_BRONZE
      : lens
        ? LAMP_LENS
        : (LOOKS.find(([pattern]) => pattern.test(name))?.[1] ?? FALLBACK),
    material = new PartMaterial();
  material.name = name;
  material.side = source.side;
  if (look.color) material.color.setRGB(...look.color);
  else material.color.copy(source.color).multiplyScalar(look.tint ?? 1);
  // No channel above 0.8: brighter paint than that does not exist, and it would clip in sunlight.
  material.color.multiplyScalar(
    Math.min(1, 0.8 / Math.max(material.color.r, material.color.g, material.color.b))
  );
  material.metalness = look.metalness;
  material.roughness = look.roughness ?? source.roughness + 0.06;
  if (clearcoat && look.clearcoat) {
    material.clearcoat = look.clearcoat;
    material.clearcoatRoughness = look.clearcoatRoughness ?? 0;
  } else if (look.clearcoat) material.roughness = Math.max(0.05, material.roughness - 0.1);
  material.envMapIntensity = look.envMapIntensity ?? 1;
  material.detail.fromArray(look.detail);
  if (look.clear !== undefined) {
    material.clear = true;
    material.transparent = true;
    material.opacity = look.clear;
    // (Lane E: drawn after all that is behind it, it writes its depth: the ambient occlusion, which is laid on last,
    // reads the pane and not the cabin, whose corners stood as black blots and speckles on the reflections.)
    material.depthWrite = true;
  }
  material.role = fixed ? null : (look.role ?? null);
  if (lens) {
    // A lit lamp: no real light, but bright enough to bloom (HDR convention: emitters at 4–16).
    material.emissive.setRGB(1, 0.9, 0.72);
    material.emissiveIntensity = 7;
  }
  shared.set(key, material);
  return material;
}
/**
 * Prepares a loaded part model for drawing: shared tuned materials, and the model-space position and
 * normal of every vertex baked into `partPos`/`partNrm` for the detail shader. The model's own materials
 * are disposed. `clearcoat` gives paint and glass their second, glossy layer (an extra specular lobe per
 * light: left out below the `high` tier, where the base layer is made a little glossier instead).
 */
export function tunePartModel(model: T.Object3D, clearcoat: boolean, variant: PartVariant | null = null) {
  model.updateMatrixWorld(true);
  const toModel = model.matrixWorld.clone().invert(),
    grid = panelGrid(model),
    matrix = new T.Matrix4(),
    baked = new Map<T.BufferGeometry, string>();
  model.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    const sources: T.Material[] = Array.isArray(node.material) ? node.material : [node.material];
    const tuned = sources.map(source => partMaterial(source, clearcoat, variant));
    for (const [i, source] of sources.entries()) if (tuned[i] !== source) source.dispose();
    node.material = Array.isArray(node.material) ? tuned : tuned[0];
    matrix.multiplyMatrices(toModel, node.matrixWorld);
    const key = matrix.elements.map(e => e.toFixed(5)).join(),
      geometry: T.BufferGeometry = node.geometry;
    // A geometry drawn by several nodes (duplicated bolts) needs its own copy per placement.
    let target = geometry;
    if (baked.has(geometry) && baked.get(geometry) !== key) node.geometry = target = geometry.clone();
    if (baked.get(target) === key) return;
    baked.set(target, key);
    bakeDetail(target, matrix, grid);
  });
}
/** The model-space box of a part model and its panel runs of about 0.62 m, dividing each extent evenly. */
function panelGrid(model: T.Object3D) {
  model.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(model).applyMatrix4(model.matrixWorld.clone().invert()),
    extent = box.getSize(new T.Vector3()),
    cell = extent
      .clone()
      .divide(
        extent
          .clone()
          .divideScalar(0.62)
          .round()
          .max(new T.Vector3(1, 1, 1))
      )
      .max(new T.Vector3(0.01, 0.01, 0.01));
  return {min: box.min, cell};
}
/** The tone of a model that carries none: no heat tint, no soot, no finish number, fully open. */
function neutralTone(count: number): T.BufferAttribute {
  const tone = new Uint8Array(count * 4);
  for (let i = 3; i < tone.length; i += 4) tone[i] = 255;
  return new T.BufferAttribute(tone, 4, true);
}
/** Bakes the detail shader's attributes into `target`, whose vertices `matrix` takes into model space. */
function bakeDetail(target: T.BufferGeometry, matrix: T.Matrix4, grid: {min: T.Vector3; cell: T.Vector3}) {
  const normalMatrix = new T.Matrix3().getNormalMatrix(matrix),
    position = target.getAttribute('position'),
    normal = target.getAttribute('normal'),
    partPos = new Float32Array(position.count * 3),
    partNrm = new Float32Array(position.count * 3),
    partGrid = new Float32Array(position.count * 3),
    partCell = new Float32Array(position.count * 3),
    tone = target.getAttribute('_tone') ?? neutralTone(position.count),
    v = new T.Vector3();
  // (Lane D: written straight into the arrays; every skin of a craft goes through here.)
  const {min, cell} = grid;
  for (let i = 0, k = 0; i < position.count; i++, k += 3) {
    v.fromBufferAttribute(position, i).applyMatrix4(matrix);
    partPos[k] = v.x;
    partPos[k + 1] = v.y;
    partPos[k + 2] = v.z;
    partGrid[k] = (v.x - min.x) / cell.x;
    partGrid[k + 1] = (v.y - min.y) / cell.y;
    partGrid[k + 2] = (v.z - min.z) / cell.z;
    partCell[k] = cell.x;
    partCell[k + 1] = cell.y;
    partCell[k + 2] = cell.z;
    if (normal) v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
    else v.set(0, 1, 0);
    partNrm[k] = v.x;
    partNrm[k + 1] = v.y;
    partNrm[k + 2] = v.z;
  }
  target.setAttribute('partPos', new T.BufferAttribute(partPos, 3));
  target.setAttribute('partNrm', new T.BufferAttribute(partNrm, 3));
  target.setAttribute('partGrid', new T.BufferAttribute(partGrid, 3));
  target.setAttribute('partCell', new T.BufferAttribute(partCell, 3));
  target.setAttribute('partTone', tone);
  if (target.hasAttribute('_tone')) target.deleteAttribute('_tone');
}
/**
 * Bakes the detail shader's attributes into a geometry added to a tuned part model at run time (a moving
 * panel built in code): `matrix` takes its vertices into the model's space, where its panel grid continues
 * the model's own.
 */
export function bakeAddedDetail(target: T.BufferGeometry, matrix: T.Matrix4, model: T.Object3D) {
  bakeDetail(target, matrix, panelGrid(model));
}
