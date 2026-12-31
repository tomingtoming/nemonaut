// Trees, shrubs and grass shared by the space-centre overview and the flight world. The woodland layout is
// one deterministic list in campus-model coordinates, so the trees seen around the pad in flight stand
// where the overview shows them. Every kind is one instanced draw. Visual only: nothing here collides, so
// the callers keep aprons, roads, the runway and its approaches clear. No DOM (node tests build these).
import * as T from 'three';
import {patchScenery, type SceneryContext} from './scenery-materials.js';
import {FOLIAGE_KINDS, FOLIAGE_SPAN, FOLIAGE_VIEWS, foliageAtlas} from './foliage-texture.js';
import {contentTier} from './render-quality.js';
import {noiseTextures} from './sky-noise.js';
import {siteGroundGLSL, sitePavedAt} from './site-ground.js';
import {scorchUniforms, turfScorchGLSL} from './scorch-ground.js';
import {meadowGLSL} from './surface-shaders.js';
import {terrainView} from './terrain-view.js';

export const LAND_LEVEL = 0.9,
  EXTENT = 14000;
// Coastline x at z, from the campus generator's shore polyline (Blender y is -z), run on to the horizon.
export const SHORE: readonly [z: number, x: number][] = [
  [-EXTENT, 1500],
  [-1100, 360],
  [-420, 300],
  [-230, 265],
  [-100, 230],
  [10, 220],
  [120, 230],
  [210, 245],
  [300, 255],
  [500, 265],
  [1100, 250],
  [EXTENT, -70]
];
export const smoothstep = (x: number, a: number, b: number) => T.MathUtils.smoothstep(x, a, b);
export function shoreX(z: number): number {
  let x = SHORE[0][1];
  for (let i = 1; i < SHORE.length; i++) {
    const [z0, x0] = SHORE[i - 1],
      [z1, x1] = SHORE[i];
    x += (x1 - x0) * T.MathUtils.clamp((z - z0) / (z1 - z0), 0, 1);
  }
  return x;
}
const lattice = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
export function valueNoise(x: number, y: number): number {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = smoothstep(x - i, 0, 1),
    v = smoothstep(y - j, 0, 1);
  return (
    (lattice(i, j) * (1 - u) + lattice(i + 1, j) * u) * (1 - v) +
    (lattice(i, j + 1) * (1 - u) + lattice(i + 1, j + 1) * u) * v
  );
}
/** Overview hills beyond the modelled campus: none near it or on the coast, rising inland. */
export function farHeight(x: number, z: number): number {
  const out = Math.hypot(Math.max(0, -1000 - x), Math.max(0, Math.abs(z - 100) - 1050)),
    inland = smoothstep(shoreX(z) - x, 60, 1700);
  const relief = valueNoise(x / 2600, z / 2600) * 0.65 + valueNoise(x / 900 + 7, z / 900) * 0.35;
  return LAND_LEVEL + smoothstep(out, 0, 1100) * inland * (30 + 520 * Math.pow(relief, 1.6));
}
/** The campus model's wooded hills (assets-source/space_center_details.py hill_height). */
export function modelHillHeight(x: number, z: number): number {
  const y = -z,
    edge = T.MathUtils.clamp(
      Math.min((y - 120) / 90, (800 - y) / 100, (150 - x) / 100, (x + 900) / 100),
      0,
      1
    );
  let height = 0;
  for (const [cx, cy, sx, sy, h] of [
    [-380, 380, 210, 180, 45],
    [-70, 480, 160, 170, 60],
    [-650, 570, 220, 150, 75]
  ])
    height += h * Math.exp(-(((x - cx) / sx) ** 2) - ((y - cy) / sy) ** 2);
  return 0.96 + height * edge * edge;
}

/**
 * Plant kinds, one impostor each (foliage-texture.ts): 0 round broadleaf, 1 tall narrow crown, 2 spruce,
 * 3 shrub, 4 dead snag, 5 birch, 6 pine, 7 undergrowth.
 */
export type Plant = {
  x: number;
  z: number;
  kind: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  height: number;
  /** Crown width as a fraction of the height, on both ground axes. */
  spread: [number, number];
  turn: number;
  color: T.ColorRepresentation;
};
/** Typical height in metres and crown radius as a fraction of the height, by kind. */
const PLANT_HEIGHT = [9.5, 13, 13, 2.6, 8, 11.5, 14, 0.9],
  PLANT_CROWN = [0.42, 0.17, 0.3, 0.5, 0.08, 0.3, 0.27, 0.5];
export function seededRandom(seed: number): () => number {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
/** One plant with the jitter every stand shares; `wooded` favours conifers (hills, deep woodland). */
export function plant(random: () => number, x: number, z: number, wooded: number): Plant {
  const pick = random(),
    conifers = 0.15 + 0.6 * wooded,
    broadleaves = 0.88 - 0.1 * wooded,
    kind =
      pick < 0.025
        ? 4
        : pick < 0.15
          ? 3
          : pick < conifers
            ? (pick - 0.15) / (conifers - 0.15) < 0.68
              ? 2
              : 6
            : pick < broadleaves
              ? (pick - conifers) / (broadleaves - conifers) < 0.6
                ? 0
                : 5
              : 1,
    shade = 0.8 + 0.4 * random(),
    // Autumn-tinged and dry crowns here and there keep a stand from reading as one green.
    warm = random() < 0.12 ? 0.4 + 0.6 * random() : 0.2 * random();
  return {
    x,
    z,
    kind,
    height: PLANT_HEIGHT[kind] * (0.55 + 0.9 * random() ** 1.5),
    spread: [0.85 + 0.45 * random(), 0.85 + 0.45 * random()],
    turn: random() * Math.PI * 2,
    // A tint over the painted foliage (the texture carries the greens and the bark).
    color: new T.Color((1 + 0.5 * warm) * shade, (1 - 0.12 * warm) * shade, (1 - 0.3 * warm) * shade)
  };
}
/**
 * The edge and the floor of a wood, for the stands seen from the ground: around each tree of `trees`
 * that `rim` (0 deep inside a grove, 1 at its edge or alone) says stands near open ground, smaller
 * trees and bushes; under and between all of them, clumps of undergrowth. Returns the extra plants.
 */
export function understory(
  random: () => number,
  trees: readonly Plant[],
  rim: (x: number, z: number) => number
): Plant[] {
  const extra: Plant[] = [];
  for (const tree of trees) {
    if (tree.kind === 3 || tree.kind === 7) continue;
    const edge = rim(tree.x, tree.z),
      reach = 3 + tree.height * 0.6;
    for (let i = 0, n = Math.floor(edge * 2.4 + random()); i < n; i++) {
      const a = random() * Math.PI * 2,
        d = reach * (0.5 + random()),
        p = plant(random, tree.x + d * Math.cos(a), tree.z + d * Math.sin(a), 0.2);
      // Bushes mostly; here and there a sapling half the height of its neighbours.
      extra.push(
        random() < 0.7
          ? {...p, kind: 3, height: 1.3 + 2.6 * random()}
          : {...p, height: Math.min(p.height, tree.height) * (0.35 + 0.3 * random())}
      );
    }
    for (let i = 0, n = Math.floor(1.3 + random()); i < n; i++) {
      const a = random() * Math.PI * 2,
        d = reach * 1.3 * Math.sqrt(random()),
        p = plant(random, tree.x + d * Math.cos(a), tree.z + d * Math.sin(a), 0);
      extra.push({...p, kind: 7, height: 0.5 + 0.9 * random()});
    }
  }
  return extra;
}
let woodland: Plant[] | undefined;
/**
 * The woodland around the campus, in campus-model coordinates, in a fixed random order: a prefix of the
 * list is an even thinning of the whole (lower tiers, the flight world).
 */
export function campusWoodland(): readonly Plant[] {
  if (woodland) return woodland;
  const random = seededRandom(9151);
  woodland = [];
  for (let tries = 0; woodland.length < 9000 && tries < 400000; tries++) {
    // Denser near the campus, thinning toward 1.6 km.
    const radius = 180 + 1450 * random() ** 1.4,
      angle = random() * Math.PI * 2,
      x = -150 + radius * Math.cos(angle),
      z = 20 + radius * Math.sin(angle);
    if (x > shoreX(z) - 35) continue;
    // The built-up campus, its roads and the runway strip stay clear.
    if (x > -262 && z > -128 && z < 182) continue;
    // Groves with clearings between them: a sharp threshold on two scales of noise, and the odd loner.
    const hill = modelHillHeight(x, z),
      grove = campusGrove(x, z);
    if (
      random() >
      Math.max(0.02, hill > 2.5 ? 0.85 * smoothstep(grove, 0.3, 0.45) : smoothstep(grove, 0.52, 0.56))
    )
      continue;
    woodland.push(plant(random, x, z, hill > 9 ? 1 : 0.25));
  }
  return woodland;
}
/** The noise the campus woodland's groves are cut from (above about 0.54 on the plain there is wood). */
export const campusGrove = (x: number, z: number): number =>
  valueNoise(x / 230 + 3, z / 230) * 0.65 + valueNoise(x / 70, z / 70 + 5) * 0.35;

/**
 * The shade of the flight world's trees on the ground, in the pad's frame: one byte a texel, 1 under a
 * crown. Trees cast no shadow-map shadow (thousands of alpha-tested quads in the shadow pass for a few
 * pixels each); the terrain shader reads this map instead, once under itself (the dim under a crown) and
 * again a crown's height toward the sun (its shadow), and the grass and the trees can do the same.
 */
export const CANOPY = {x: -1900, z: -1620, span: 4608};
let canopy: T.DataTexture | undefined,
  canopyBytes = new Uint8Array(0);
export function canopyTexture(): T.DataTexture {
  if (canopy) return canopy;
  const size = contentTier() === 'high' ? 2048 : 1024;
  canopyBytes = new Uint8Array(size * size);
  canopy = new T.DataTexture(canopyBytes, size, size, T.RedFormat);
  canopy.magFilter = T.LinearFilter;
  canopy.minFilter = T.LinearMipmapLinearFilter;
  canopy.generateMipmaps = true;
  canopy.needsUpdate = true;
  return canopy;
}
/** Paints the crowns (pad-frame x and z, crown radius in metres) into the canopy map, replacing what was there. */
function bakeCanopy(crowns: readonly {x: number; z: number; radius: number}[]) {
  const map = canopyTexture(),
    data = canopyBytes,
    size = Math.round(Math.sqrt(data.length)),
    texel = CANOPY.span / size;
  data.fill(0);
  for (const {x, z, radius} of crowns) {
    const r = Math.max(radius * 1.1, texel * 0.75) / texel,
      u = (x - CANOPY.x) / texel,
      v = (z - CANOPY.z) / texel,
      // A crown narrower than a texel keeps its area, as a fainter spot.
      full = Math.min(1, (radius * 1.1) / (texel * 0.75)) ** 2 * 235;
    for (let j = Math.max(0, Math.floor(v - r)); j <= Math.min(size - 1, Math.ceil(v + r)); j++)
      for (let i = Math.max(0, Math.floor(u - r)); i <= Math.min(size - 1, Math.ceil(u + r)); i++) {
        const d2 = ((i + 0.5 - u) ** 2 + (j + 0.5 - v) ** 2) / (r * r);
        if (d2 >= 1) continue;
        const k = j * size + i,
          add = full * (1 - d2 * d2);
        data[k] = Math.round(255 - ((255 - data[k]) * (255 - add)) / 255);
      }
  }
  map.needsUpdate = true;
}
/**
 * GLSL: `canopyShade(q, sun, pixel)` for a point q of the pad's frame (x and z, metres), the unit vector
 * to the sun in the pad's axes and the size of a pixel there in metres. x is the sunlight the crowns in
 * its path leave and y the skylight left under them (both 1 off the map and where a pixel outgrows a
 * wood); z is how much of the ground there is under crowns, at any distance.
 */
export const canopyGLSL = `
uniform sampler2D canopyMap;
vec3 canopyShade(vec2 q,vec3 sun,float pixel){
  vec2 uv=(q-vec2(${CANOPY.x}.,${CANOPY.z}.))/${CANOPY.span}.;
  if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.)return vec3(1.,1.,0.);
  float lod=log2(max(pixel,.01)*float(textureSize(canopyMap,0).x)/${CANOPY.span}.);
  float under=textureLod(canopyMap,uv,lod).r;
  if(pixel>24.)return vec3(1.,1.,under);
  vec2 reach=sun.xz/(max(sun.y,.2)*${CANOPY.span}.);
  // The crown stands five to six metres up: its shadow lies that far along the ground toward the sun.
  float thrown=max(textureLod(canopyMap,uv+reach*5.5,lod+.6).r,.85*textureLod(canopyMap,uv+reach*2.5,lod).r);
  float near=1.-smoothstep(12.,24.,pixel);
  return vec3(1.-.8*thrown*near*smoothstep(-.02,.06,sun.y),1.-.45*under*near,under);
}
`;

/** A plant of unit height: one quad the vertex shader turns to the eye; as it lies, an upright card. */
function plantGeometries(): T.BufferGeometry[] {
  const half = FOLIAGE_SPAN / 2;
  return Array.from({length: FOLIAGE_KINDS}, (_, kind) => {
    const geometry = new T.BufferGeometry(),
      corners = [
        [-half, 0.5 - half],
        [half, 0.5 - half],
        [half, 0.5 + half],
        [-half, 0.5 + half]
      ];
    geometry.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        corners.flatMap(([x, y]) => [x, y, 0]),
        3
      )
    );
    geometry.setAttribute(
      'normal',
      new T.Float32BufferAttribute(
        corners.flatMap(() => [0, 0.5, 0.87]),
        3
      )
    );
    // The level view's tile: what the shadow pass (which knows nothing of the impostor) draws.
    geometry.setAttribute(
      'uv',
      new T.Float32BufferAttribute(
        corners.flatMap((_, i) => [
          (kind + (i === 1 || i === 2 ? 1 : 0)) / FOLIAGE_KINDS,
          (i > 1 ? 1 : 0) / FOLIAGE_VIEWS
        ]),
        2
      )
    );
    geometry.setAttribute('plantKind', new T.Float32BufferAttribute([kind, kind, kind, kind], 1));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    return geometry;
  });
}
/**
 * Thins an instanced stand to `few` plants at its first draw on `low`, told by the pipeline's target
 * (none on `low`): three trees in ten and no undergrowth, about what that tier drew as cards. The other
 * tiers draw every plant: the ground under them carries their shade (the canopy map), which must match
 * what stands there.
 */
function thinByTier(mesh: T.InstancedMesh, few: number) {
  mesh.onBeforeRender = renderer => {
    if ((renderer.getRenderTarget()?.samples ?? -1) < 0) mesh.count = few;
    mesh.onBeforeRender = () => {};
  };
}
let geometries: T.BufferGeometry[] | undefined;
const materials = new WeakMap<SceneryContext, Map<string, T.MeshStandardMaterial>>();
/**
 * Instanced meshes (one per kind, and per 700 m cell when `far` is set) for plants whose ground height
 * `ground` returns; plants it returns null for are left out. `far` adds a vertex-stage cull beyond that
 * distance from the eye, and lights the stand by the terrain's own light. `pad` (with `far`) is the pad's
 * place in the plants' coordinates: given it, the stand's shade is baked into the canopy map.
 */
export function plantInstances(...of: Parameters<typeof plantingInstances>): T.Group {
  const work = plantingInstances(...of);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
/** The same a piece at a time (Lane D: thirteen thousand plants stood the hall still for most of a second on a phone). */
export function* plantingInstances(
  context: SceneryContext,
  plants: readonly Plant[],
  ground: (plant: Plant) => number | null,
  far = 0,
  pad?: {x: number; z: number}
): Generator<void, T.Group, void> {
  geometries ??= plantGeometries();
  const shaded = far > 0 && !!pad,
    key = `${far}:${shaded ? `${pad.x}:${pad.z}` : ''}`;
  let byKey = materials.get(context);
  if (!byKey) materials.set(context, (byKey = new Map()));
  let material = byKey.get(key);
  if (!material) {
    const atlas = foliageAtlas();
    material = patchScenery(
      new T.MeshStandardMaterial({
        map: atlas.color,
        alphaTest: 0.4,
        alphaToCoverage: true,
        side: T.DoubleSide,
        roughness: 1,
        metalness: 0,
        envMapIntensity: 0.6
      }),
      context,
      {
        name: 'plant' + key,
        // The painted foliage, a little mottled.
        recipe: `
          scC *= .85 + .3 * scN(vScPos.xz * .11 + vScPos.y * .05).g;
          scRough = 1.4;`,
        vertexPars: `uniform float scTime;
          attribute float plantKind;
          varying vec3 vPlantRight, vPlantUp, vPlantTo, vPlantSky;
          varying vec2 vPlantFlip;
          ${shaded ? `uniform sampler2D canopyMap;` : ''}`,
        pars: `varying vec3 vPlantRight, vPlantUp, vPlantTo, vPlantSky;
          varying vec2 vPlantFlip;
          uniform sampler2D plantNormalMap;
          uniform vec3 tvSun, tvAmbient, tvMoon, tvSunDir;\n`,
        uniforms: {
          plantNormalMap: {value: atlas.normal},
          tvSun: terrainView.sun,
          tvAmbient: terrainView.ambient,
          tvMoon: terrainView.moon,
          tvSunDir: terrainView.sunDir,
          ...(shaded ? {canopyMap: {value: canopyTexture()}} : {})
        }
      }
    );
    const patch = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      patch(shader, renderer);
      // The quad stands at the plant's foot and turns to the eye; the picture on it is the plant seen
      // from the eye's height (the atlas row), so a wood holds up from a tower and from the air.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `vec4 plantFoot = modelViewMatrix * instanceMatrix * vec4(0., 0., 0., 1.);
        vec3 plantAxis = mat3(modelViewMatrix) * instanceMatrix[1].xyz;
        float plantTall = length(plantAxis);
        plantAxis /= plantTall;
        float plantWide = length(instanceMatrix[0].xyz) / length(instanceMatrix[1].xyz);
        vec2 plantSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * vec2(43758.5453, 22578.1459));
        ${
          far > 0
            ? `// Far stands sink away over their last half kilometre instead of being cut off at a line.
        plantTall *= 1. - smoothstep(${(far * 0.8).toFixed(1)}, ${far.toFixed(1)}, length(plantFoot.xyz));`
            : ''
        }
        vec3 plantMid = plantFoot.xyz + plantAxis * (.5 * plantTall);
        vec3 plantTo = isOrthographic ? vec3(0., 0., 1.) : normalize(-plantMid);
        float plantRise = clamp(dot(plantTo, plantAxis), 0., 1.);
        // The row nearest the eye's height, by a little of the plant's own dice so a wood does not
        // change pictures all at once.
        float plantRow = clamp(floor(asin(plantRise) / .5236 + .5 + (plantSeed.x - .5) * .4), 0., ${FOLIAGE_VIEWS - 1}.);
        vec3 plantAcross = cross(plantAxis, plantTo);
        // Seen from straight above there is no upright to keep: the picture turns with the plant instead.
        vec3 plantOwn = mat3(modelViewMatrix) * instanceMatrix[0].xyz;
        plantAcross = normalize(mix(plantAcross, normalize(plantOwn - plantTo * dot(plantOwn, plantTo)), smoothstep(.9, .99, plantRise)));
        vec3 plantUp = cross(plantTo, plantAcross);
        float plantFlip = plantSeed.y < .5 ? -1. : 1.;
        // Crowns sway and lean a little, each its own way; feet stand.
        float plantLean = (plantSeed.x - .5) * .16 + position.y * .02 *
          sin(scTime * 1.2 + (instanceMatrix[3].x + instanceMatrix[3].z) * .37);
        vec4 mvPosition = vec4(plantMid + (plantAcross * (position.x * plantWide + position.y * plantLean * (1. - plantRise)) +
          plantUp * (position.y - .5)) * plantTall, 1.);
        gl_Position = projectionMatrix * mvPosition;
        vec2 plantCorner = (position.xy - vec2(${(-FOLIAGE_SPAN / 2).toFixed(3)}, ${(0.5 - FOLIAGE_SPAN / 2).toFixed(3)})) / ${FOLIAGE_SPAN.toFixed(3)};
        if (plantFlip < 0.) plantCorner.x = 1. - plantCorner.x;
        vMapUv = (vec2(plantKind, plantRow) + plantCorner) / vec2(${FOLIAGE_KINDS}., ${FOLIAGE_VIEWS}.);
        vPlantRight = plantAcross * plantFlip;
        vPlantUp = plantUp;
        vPlantTo = plantTo;
        vPlantSky = plantAxis;
        vPlantFlip = vec2(plantFlip, 0.);
        ${
          shaded
            ? `// How deep in a wood the plant stands: the canopy map blurred to a dozen metres about its foot.
        vPlantFlip.y = smoothstep(.3, .75, textureLod(canopyMap, (instanceMatrix[3].xz - vec2(${(pad.x + CANOPY.x).toFixed(1)}, ${(pad.z + CANOPY.z).toFixed(1)})) / ${CANOPY.span}., log2(float(textureSize(canopyMap, 0).x) * ${(14 / CANOPY.span).toFixed(6)})).r);`
            : ''
        }`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        vec4 plantShape = texture2D(plantNormalMap, vMapUv);
        vec3 plantN = plantShape.xyz * 2. - 1.;
        normal = normalize(vPlantRight * plantN.x + vPlantUp * plantN.y + vPlantTo * plantN.z);
        float plantHigh = plantShape.a;
        ${far > 0 ? '' : '// The sky reaches round a crown: no side of it is left to the sun alone.\nnormal = normalize(normal + vPlantSky * .6);'}`
      );
      // In flight the stand takes the light the ground under it takes (terrain-view.ts), not three.js's:
      // the sun wrapped around the crown and through its leaves, the sky from above, feet in the
      // stand's own shade. A low sun reaches only the tops (the neighbours stand in its way), and so
      // does any sun deep in a wood, so a wood at dusk goes dark with the meadow instead of glowing.
      // The overview keeps three.js's lights and shadows; on top of them the sun wraps round the crown
      // and comes through its leaves, so a wood seen against the light is not a field of black blobs.
      if (far <= 0)
        shader.fragmentShader = shader.fragmentShader.replace(
          'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
          `vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
          #if NUM_DIR_LIGHTS > 0
            float plantNdl = dot(normal, directionalLights[0].direction);
            outgoingLight += diffuseColor.rgb * directionalLights[0].color * (RECIPROCAL_PI * .8 *
              (clamp((plantNdl + .6) / 1.6, 0., 1.) - max(plantNdl, 0.) + .25 * max(-plantNdl, 0.)) * mix(.6, 1., plantHigh));
          #endif`
        );
      if (far > 0)
        shader.fragmentShader = shader.fragmentShader.replace(
          'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
          `float plantNdl = 0.;
          vec3 tvSunView = vec3(0., 1., 0.);
          #if NUM_DIR_LIGHTS > 0
            tvSunView = directionalLights[0].direction;
            plantNdl = dot(normal, tvSunView);
          #endif
          float plantLow = 1. - smoothstep(.04, .4, tvSunDir.y);
          float plantTop = smoothstep(.15, .95, plantHigh);
          float plantHid = max(plantLow, .7 * vPlantFlip.y);
          // Leaves let the sun through: a crown seen against the light glows at its rim instead of
          // standing black.
          float plantBack = max(dot(-normalize(vViewPosition), tvSunView), 0.);
          float plantSun = (clamp((plantNdl + .4) / 1.4, 0., 1.) + .2 * max(-plantNdl, 0.) +
            .5 * plantBack * plantBack * (1. - abs(plantNdl))) *
            mix(1., .25 + .65 * plantTop, plantHid) * mix(.66, 1., plantTop);
          float plantSky = mix(.55, 1.05, plantTop) * (.7 + .3 * dot(normal, vPlantSky)) * (1. - .25 * vPlantFlip.y * (1. - plantTop));
          vec3 outgoingLight = diffuseColor.rgb * (tvSun * plantSun + (tvAmbient + tvMoon) * plantSky) +
            totalEmissiveRadiance;`
        );
    };
    const cacheKey = material.customProgramCacheKey;
    material.customProgramCacheKey = () => cacheKey.call(material) + ':impostor';
    byKey.set(key, material);
  }
  const group = new T.Group(),
    matrix = new T.Matrix4(),
    rotation = new T.Quaternion(),
    upward = new T.Vector3(0, 1, 0),
    color = new T.Color();
  const placed = plants.flatMap(p => {
    const y = ground(p);
    return y === null ? [] : [{p, y}];
  });
  yield;
  if (shaded)
    bakeCanopy(
      placed.map(({p}) => ({
        x: p.x - pad.x,
        z: p.z - pad.z,
        radius: PLANT_CROWN[p.kind] * p.height * 0.5 * (p.spread[0] + p.spread[1])
      }))
    );
  // Flight stands are cut into 700 m cells so the frustum test drops most of them; the overview sees all.
  const cells = new Map<string, typeof placed>();
  for (const item of placed) {
    // (the overview's shadow pass draws the quads as plain cards and needs each kind's own picture on them)
    const key = far > 0 ? `${Math.floor(item.p.x / 700)}:${Math.floor(item.p.z / 700)}` : String(item.p.kind),
      cell = cells.get(key);
    if (cell) cell.push(item);
    else cells.set(key, [item]);
  }
  for (const own of cells.values()) {
    yield;
    let geometry = geometries[own[0].p.kind],
      trees = own.length;
    if (far > 0) {
      // One draw for all the kinds of a cell: the kind is an attribute of the instance. Undergrowth last,
      // so that a prefix of the cell (the `low` tier) is an even thinning of its trees.
      own.sort((a, b) => Number(a.p.kind === 7) - Number(b.p.kind === 7));
      trees = own.filter(({p}) => p.kind !== 7).length;
      geometry = new T.BufferGeometry();
      for (const name of ['position', 'normal', 'uv'])
        geometry.setAttribute(name, geometries[0].getAttribute(name));
      geometry.setIndex(geometries[0].getIndex());
      geometry.setAttribute(
        'plantKind',
        new T.InstancedBufferAttribute(
          Float32Array.from(own, ({p}) => p.kind),
          1
        )
      );
    }
    const mesh = new T.InstancedMesh(geometry, material, own.length);
    for (const [i, {p, y}] of own.entries()) {
      rotation.setFromAxisAngle(upward, p.turn);
      matrix.compose(
        new T.Vector3(p.x, y - 0.05, p.z),
        rotation,
        new T.Vector3(p.height * p.spread[0], p.height, p.height * p.spread[1])
      );
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color.set(p.color));
    }
    mesh.computeBoundingSphere();
    mesh.userData.sharedAsset = true;
    mesh.name = 'Woodland';
    if (far > 0) thinByTier(mesh, Math.ceil(trees * 0.3));
    group.add(mesh);
  }
  return group;
}

export type GrassOptions = {
  /** Ground height at a point of the parent's frame (GLSL expression in `p`, a vec2 of x and z). */
  heightGlsl: string;
  /** 1 where grass may grow besides the launch site's paving (GLSL expression in `p`): 0 on water. */
  maskGlsl: string;
  /** Uniforms and their declarations for the two expressions. */
  uniforms?: Record<string, T.IUniform<unknown>>;
  pars?: string;
  /** Radius of the lamp-lit pool of ground about the parent's origin that the blades share at night. */
  poolRadius?: number;
};
/**
 * The two rings of turf around the eye. Blades are real, opaque triangles (three to a blade): no alpha
 * test, so the multisampling smooths them and nothing is shaded only to be discarded.
 *  - tufts and blades per tuft on `high`, the tile's half-width, and the distance up to which every tuft is
 *    drawn (beyond it they thin as 1/distance and widen to hold their cover);
 *  - blade height range, half-width and how far the feet of a tuft spread, in metres.
 */
const GRASS_LAYERS = [
  {tufts: 15000, blades: 5, radius: 13, full: 4.5, height: [0.14, 0.42], width: 0.008, spread: 0.12},
  {tufts: 11000, blades: 3, radius: 56, full: 13, height: [0.22, 0.6], width: 0.018, spread: 0.3}
] as const;
/**
 * Turf in two round fields that follow the eye: each instance is a tuft of blades at a fixed place in a
 * tile that repeats every 2 * radius, so the grass stays put on the ground while the field wraps around
 * the camera. A fine field for the first metres and a coarse one of taller tufts beyond it, each
 * thinning with distance instead of ending at an edge; two draws. A blade is lit in the vertex stage by
 * the terrain's own light (terrain-view.ts) and takes the colour the terrain shader gives the meadow
 * under it, so the turf neither glows nor goes black against its ground; the fragment stage only adds
 * the craft's and the buildings' shadow. Blades keep off the launch site's paving, shorten where the
 * ground is mown and leave the worn patches bare. `eye` is the camera position in the parent's frame,
 * set by the caller every frame; `thin` sets the fraction of tufts drawn (the tier).
 */
export function grassField(context: SceneryContext, options: GrassOptions) {
  const eye = {value: new T.Vector3()},
    group = new T.Group(),
    geometries: {geometry: T.InstancedBufferGeometry; tufts: number}[] = [];
  group.name = 'Grass';
  for (const [index, layer] of GRASS_LAYERS.entries()) {
    const random = seededRandom(5417 + index),
      positions: number[] = [],
      blades: number[] = [],
      indices: number[] = [];
    for (let b = 0; b < layer.blades; b++) {
      const first = positions.length / 3,
        a = random() * Math.PI * 2,
        r = Math.sqrt(random()),
        yaw = random() * Math.PI * 2,
        tall = 0.55 + 0.45 * random(),
        hue = random();
      // Two feet, two shoulders at 45% of the height, one tip.
      for (const [side, t] of [
        [-1, 0],
        [1, 0],
        [-0.8, 0.45],
        [0.8, 0.45],
        [0, 1]
      ]) {
        positions.push(Math.cos(a) * r, t, Math.sin(a) * r);
        blades.push(side, yaw, tall, hue);
      }
      indices.push(
        first,
        first + 1,
        first + 2,
        first + 1,
        first + 3,
        first + 2,
        first + 2,
        first + 3,
        first + 4
      );
    }
    const geometry = new T.InstancedBufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute(
      'normal',
      new T.Float32BufferAttribute(
        positions.map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3
      )
    );
    geometry.setAttribute('blade', new T.Float32BufferAttribute(blades, 4));
    geometry.setIndex(indices);
    const seeds = new Float32Array(layer.tufts * 4);
    for (let i = 0; i < layer.tufts; i++)
      seeds.set(
        [(random() * 2 - 1) * layer.radius, (random() * 2 - 1) * layer.radius, random(), random()],
        i * 4
      );
    geometry.setAttribute('tuft', new T.InstancedBufferAttribute(seeds, 4));
    geometry.instanceCount = layer.tufts;
    const material = new T.MeshLambertMaterial({side: T.DoubleSide});
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, options.uniforms, {
        grassEye: eye,
        scorchCount: scorchUniforms.scorchCount,
        scorchSite: scorchUniforms.scorchSite,
        // One program for all layers: their measures are uniforms.
        turfField: {value: new T.Vector4(layer.radius, layer.full, ...layer.height)},
        turfTuft: {value: new T.Vector2(layer.spread, layer.width)},
        scTime: context.time,
        scNight: context.night,
        noiseA: {value: noiseTextures().gradient},
        tvSun: terrainView.sun,
        tvAmbient: terrainView.ambient,
        tvMoon: terrainView.moon,
        tvSunDir: terrainView.sunDir,
        tvCamDetail: terrainView.camDetail,
        tvToNoise: terrainView.toNoise,
        tvLand: terrainView.land,
        tvSavanna: terrainView.savanna,
        tvMacro: terrainView.macro
      });
      shader.vertexShader =
        `attribute vec4 tuft, blade;
        uniform vec3 grassEye, tvSun, tvAmbient, tvMoon, tvSunDir, tvCamDetail, tvLand, tvSavanna, tvMacro;
        uniform mat3 tvToNoise;
        uniform float scTime, scNight;
        uniform vec4 turfField; // radius, distance to which every tuft stands, least and greatest height (m)
        uniform vec2 turfTuft; // width of a tuft over the model's, of a blade (m)
        uniform highp sampler3D noiseA;
        varying vec3 vGrassSun, vGrassSky;
        ${options.pars ?? ''}
        ${siteGroundGLSL}
        ${turfScorchGLSL}
        ${meadowGLSL}
        float grassHeight(vec2 p) { return ${options.heightGlsl}; }
        float grassMask(vec2 p) { return ${options.maskGlsl}; }\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          // The tuft's place: its tile offset wrapped into the field centred on the eye.
          vec2 root = grassEye.xz + mod(tuft.xy - grassEye.xz + turfField.x, turfField.x * 2.) - turfField.x;
          vec2 off = root - grassEye.xz;
          float away = length(off), ground = grassHeight(root);
          // Every tuft up close, then as many as hold the same number per pixel, none at the rim; the
          // ones left grow wider with distance so the cover stays.
          float keep = min(1., turfField.y / max(away, .01)) * (1. - smoothstep(turfField.x * .72, turfField.x, away));
          float wide = sqrt(max(away / turfField.y, 1.));
          // The field-scale noise of the terrain shader at the root (its n5, n6 and n7).
          vec3 det = tvCamDetail + tvToNoise * vec3(off.x, ground - grassEye.y, off.y);
          float n5 = textureLod(noiseA, (det * .01 + vec3(.5, .25, .75)) * .125, 0.).x;
          float n6 = textureLod(noiseA, (det * .08 + vec3(.1, .6, .3)) * .125, 0.).x;
          float n7 = textureLod(noiseA, (det * .64 + vec3(.7, .2, .9)) * .125, 0.).x;
          float pave = sitePaved(root);
          float mown = 1. - smoothstep(16., 48., pave + (n6 - .5) * 16.);
          vec2 scorched = scorchCount > 0 ? turfScorch(root) : vec2(1., 0.);
          float grow = step(tuft.z, keep) * scorched.x * grassMask(root) * tvMacro.x * smoothstep(.6, 2.6 + 2. * n7, pave) *
            (1. - smoothstep(.6, .66, meadowWear(n5, n6, n7, mown) - .1 * tuft.w));
          float lush = clamp(n6 * 1.3 - .15 + .5 * (tuft.w - .5), 0., 1.);
          float tall = mix(turfField.z, turfField.w, lush) * blade.z * mix(1., .45, mown) * grow * mix(1., 1.35, wide - 1.);
          float turn = tuft.w * 6.2832, yaw = blade.y + turn, t = position.y;
          vec2 lean = vec2(cos(yaw), sin(yaw)), across = vec2(-lean.y, lean.x);
          // Blades turn half-way to face the eye: none is seen edge-on, so fewer fill the view.
          vec2 facing = normalize(vec2(-off.y, off.x) + 1e-5);
          across = normalize(mix(across, facing * sign(dot(across, facing) + 1e-5), .55));
          vec2 foot = root + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xz * turfTuft.x * wide;
          float gust = sin(scTime * 1.7 + root.x * .21 + root.y * .17) + .5 * sin(scTime * 3.1 + root.x * .5);
          vec2 sway = lean * (.28 + .3 * blade.w) + vec2(.8, .6) * (.1 * gust + .05);
          transformed = vec3(foot.x, ground - .02 * (1. - grow), foot.y) +
            vec3(across.x, 0., across.y) * (blade.x * turfTuft.y * wide * step(.001, grow)) +
            vec3(sway.x * t * t, t * (1. - .12 * t), sway.y * t * t) * tall;
          // The meadow's colour under the tuft; feet in the tuft's shade, tips in the light, a blade in
          // seven dried to straw (more where the growth is thin).
          vec3 albedo = meadowColour(tvLand, tvSavanna, tvMacro.x, tvMacro.y, tvMacro.z, n5, n6, mown) * (.8 + .4 * n6);
          float hue = fract(blade.w + tuft.w * 7.31), dry = step(.9 - .2 * (1. - lush), hue);
          albedo *= mix(vec3(.66 + .3 * hue, 1.1, .55 + .45 * fract(hue * 7.3)), vec3(1.5, 1.25, .75), dry) *
            mix(.5, 1.5, pow(t, .8));
          albedo = mix(albedo, vec3(.23, .16, .07) * (.4 + .9 * t), .85 * scorched.y);
          float mus = tvSunDir.y;
          // Level-ground light as the terrain takes it, plus the sun through the blades when it is ahead.
          vec3 toBlade = normalize(vec3(off.x, -grassEye.y + ground, off.y));
          float through = pow(max(dot(toBlade, tvSunDir), 0.), 3.) * t;
          vGrassSun = albedo * tvSun * (max((mus + .22) / 1.22, 0.) * (.8 + .35 * t) + .55 * through);
          vGrassSky = albedo * (tvAmbient * (1.1 * (.75 + .25 * n6) * mix(.55, 1., t)) + tvMoon)${
            options.poolRadius
              ? ` + vec3(.085, .07, .04) * scNight * (.35 + .7 * t) * pow(1. - smoothstep(.25, 1., length(root) / ${options.poolRadius.toFixed(1)}), 2.)`
              : ''
          };`
        );
      shader.fragmentShader =
        'varying vec3 vGrassSun, vGrassSky;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `float grassShadow = 1.;
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
            DirectionalLightShadow grassLight = directionalLightShadows[0];
            grassShadow = getShadow(directionalShadowMap[0], grassLight.shadowMapSize, grassLight.shadowIntensity, grassLight.shadowBias, grassLight.shadowRadius, vDirectionalShadowCoord[0]);
          #endif
          outgoingLight = max(vGrassSun * grassShadow + vGrassSky, 0.);
          #include <opaque_fragment>`
        );
    };
    material.customProgramCacheKey = () =>
      `turf:${context.key}:${options.heightGlsl.length}:${options.maskGlsl.length}:${options.poolRadius ?? 0}`;
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.userData.sharedAsset = true;
    mesh.name = 'Grass';
    group.add(mesh);
    geometries.push({geometry, tufts: layer.tufts});
  }
  let drawn = 1;
  return {
    mesh: group,
    /**
     * Centres the fields on the eye (the parent's frame) and sets how many tufts each draws. A field
     * loses tufts as it comes to lie on paving or far below the eye, down to none (on the pad the fine
     * one never draws): by its instance count, not its visibility, so that its program is compiled with
     * the rest of the scene and the grass thins without a step as the eye moves.
     */
    place(at: T.Vector3) {
      eye.value.copy(at);
      const paved = sitePavedAt(at.x, at.z);
      for (const [i, layer] of GRASS_LAYERS.entries()) {
        const seen =
          T.MathUtils.clamp(1 + paved / Math.min(0.7 * layer.radius, 25), 0, 1) *
          (1 - T.MathUtils.smoothstep(at.y, layer.radius * 1.5, layer.radius * 2.5));
        geometries[i].geometry.instanceCount = Math.ceil(layer.tufts * drawn * seen);
      }
    },
    /** Draws that fraction of the tufts (they are in random order: a prefix is an even thinning). */
    thin(fraction: number) {
      drawn = fraction;
      group.visible = fraction > 0;
    }
  };
}
