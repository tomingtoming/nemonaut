// Trees, shrubs and grass shared by the space-centre overview and the flight world. The woodland layout is
// one deterministic list in campus-model coordinates, so the trees seen around the pad in flight stand
// where the overview shows them. Every kind is one instanced draw. Visual only: nothing here collides, so
// the callers keep aprons, roads, the runway and its approaches clear. No DOM (node tests build these).
import * as T from 'three';
import {patchScenery, type SceneryContext} from './scenery-materials.js';
import {foliageAtlas, grassAtlas} from './foliage-texture.js';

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

/** Plant kinds, one card geometry each: round broadleaf, tall narrow crown, conifer, shrub, dead snag. */
export type Plant = {
  x: number;
  z: number;
  kind: 0 | 1 | 2 | 3 | 4;
  height: number;
  /** Crown width as a fraction of the height, on both ground axes. */
  spread: [number, number];
  turn: number;
  color: T.ColorRepresentation;
};
export function seededRandom(seed: number): () => number {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
/** One plant with the jitter every stand shares; `wooded` favours conifers (hills, deep woodland). */
export function plant(random: () => number, x: number, z: number, wooded: number): Plant {
  const pick = random(),
    kind =
      pick < 0.025
        ? 4
        : pick < 0.15
          ? 3
          : pick < 0.15 + 0.6 * wooded
            ? 2
            : pick < 0.88 - 0.1 * wooded
              ? 0
              : 1,
    shade = 0.8 + 0.4 * random(),
    // Autumn-tinged and dry crowns here and there keep a stand from reading as one green.
    warm = random() < 0.12 ? 0.4 + 0.6 * random() : 0.2 * random();
  return {
    x,
    z,
    kind,
    height: [9.5, 13, 13, 2.6, 8][kind] * (0.55 + 0.9 * random() ** 1.5),
    spread: [0.85 + 0.45 * random(), 0.85 + 0.45 * random()],
    turn: random() * Math.PI * 2,
    // A tint over the painted foliage (the texture carries the greens and the bark).
    color: new T.Color((1 + 0.5 * warm) * shade, (1 - 0.12 * warm) * shade, (1 - 0.3 * warm) * shade)
  };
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
      grove = valueNoise(x / 230 + 3, z / 230) * 0.65 + valueNoise(x / 70, z / 70 + 5) * 0.35;
    if (
      random() >
      Math.max(0.02, hill > 2.5 ? 0.85 * smoothstep(grove, 0.3, 0.45) : smoothstep(grove, 0.52, 0.56))
    )
      continue;
    woodland.push(plant(random, x, z, hill > 9 ? 1 : 0.25));
  }
  return woodland;
}

// Atlas tile (column, row) of each kind's side view and of its crown seen from above (null: none).
const TILES: readonly [side: [number, number], above: [number, number] | null][] = [
  [
    [0, 0],
    [1, 1]
  ],
  [
    [0, 0],
    [1, 1]
  ],
  [
    [1, 0],
    [2, 1]
  ],
  [
    [2, 0],
    [1, 1]
  ],
  [[0, 1], null]
];
/**
 * A plant of unit height: three upright cards fanned around the trunk and one level card through the
 * crown, so it holds up from the side and from the overview's height. Normals point out from the
 * crown's middle, so the cards shade as one rounded volume.
 */
function plantGeometries(): T.BufferGeometry[] {
  return TILES.map(([side, above], kind) => {
    const positions: number[] = [],
      uvs: number[] = [],
      index: number[] = [],
      half = kind === 1 ? 0.3 : 0.5,
      quad = (corners: T.Vector3Tuple[], [column, row]: [number, number]) => {
        const first = positions.length / 3;
        for (const [i, corner] of corners.entries()) {
          positions.push(...corner);
          uvs.push((column + (i === 1 || i === 2 ? 1 : 0)) / 3, (row + (i > 1 ? 1 : 0)) / 2);
        }
        index.push(first, first + 1, first + 2, first, first + 2, first + 3);
      };
    for (let card = 0; card < 3; card++) {
      const a = (card / 3) * Math.PI + 0.3,
        x = Math.cos(a) * half,
        z = Math.sin(a) * half;
      quad(
        [
          [-x, 0, -z],
          [x, 0, z],
          [x, 1, z],
          [-x, 1, -z]
        ],
        side
      );
    }
    const level = kind === 2 ? 0.34 : kind === 3 ? 0.45 : 0.68,
      reach = kind === 1 ? 0.24 : kind === 2 ? 0.36 : 0.42;
    if (above)
      quad(
        [
          [-reach, level, reach],
          [reach, level, reach],
          [reach, level, -reach],
          [-reach, level, -reach]
        ],
        above
      );
    const geometry = new T.BufferGeometry(),
      normals: number[] = [];
    for (let i = 0; i < positions.length; i += 3) {
      const n = new T.Vector3(
        positions[i],
        (positions[i + 1] - 0.45) * 1.2 + 0.5,
        positions[i + 2]
      ).normalize();
      normals.push(n.x, n.y, n.z);
    }
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    return geometry;
  });
}
/**
 * Thins an instanced stand at its first draw for the tier actually rendering (instances are in random
 * order, so a prefix is an even thinning): told by the pipeline's target, none on `low`, 2x or 4x MSAA.
 */
function thinByTier(mesh: T.InstancedMesh) {
  const full = mesh.count;
  mesh.onBeforeRender = renderer => {
    const samples = renderer.getRenderTarget()?.samples ?? -1;
    mesh.count = Math.ceil(full * (samples < 0 ? 0.35 : samples >= 4 ? 1 : 0.6));
    mesh.onBeforeRender = () => {};
  };
}
let geometries: T.BufferGeometry[] | undefined;
const materials = new WeakMap<SceneryContext, T.MeshStandardMaterial>();
/**
 * Instanced meshes (one per kind, and per 700 m cell when `far` is set) for plants whose ground height `ground` returns; plants it
 * returns null for are left out. `far` adds a vertex-stage cull beyond that distance from the eye.
 */
export function plantInstances(
  context: SceneryContext,
  plants: readonly Plant[],
  ground: (plant: Plant) => number | null,
  far = 0
): T.Group {
  geometries ??= plantGeometries();
  let material = materials.get(context);
  if (!material) {
    material = patchScenery(
      new T.MeshStandardMaterial({
        map: foliageAtlas(),
        alphaTest: 0.38,
        alphaToCoverage: true,
        side: T.DoubleSide,
        roughness: 1,
        metalness: 0,
        envMapIntensity: 0.6
      }),
      context,
      {
        name: 'plant' + far,
        // The painted foliage, a little mottled; brighter where the light comes through from behind.
        recipe: `
          scC *= .8 + .4 * scN(vScPos.xz * .11 + vScPos.y * .05).g;
          scRough = 1.4;`,
        // Crowns sway; trunks stand. Far stands are dropped in the vertex stage.
        vertex:
          `transformed.xz += position.y * position.y * .018 *
            sin(scTime * vec2(1.3, 1.1) + (instanceMatrix[3].x + instanceMatrix[3].z) * .37);` +
          (far > 0
            ? `if (length((modelViewMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz) > ${far.toFixed(1)}) transformed *= 0.;`
            : ''),
        vertexPars: 'uniform float scTime;'
      }
    );
    // Both faces of a card take the same rounded normal: no flip on the back face.
    const patch = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      patch(shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nnormal = normalize(vNormal);'
      );
    };
    materials.set(context, material);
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
  // Flight stands are cut into 700 m cells so the frustum test drops most of them; the overview sees all.
  const cells = new Map<string, typeof placed>();
  for (const item of placed) {
    const key = item.p.kind + (far > 0 ? `:${Math.floor(item.p.x / 700)}:${Math.floor(item.p.z / 700)}` : ''),
      cell = cells.get(key);
    if (cell) cell.push(item);
    else cells.set(key, [item]);
  }
  for (const own of cells.values()) {
    const mesh = new T.InstancedMesh(geometries[own[0].p.kind], material, own.length);
    for (const [i, {p, y}] of own.entries()) {
      rotation.setFromAxisAngle(upward, p.turn);
      matrix.compose(
        new T.Vector3(p.x, y - 0.25, p.z),
        rotation,
        new T.Vector3(p.height * p.spread[0], p.height, p.height * p.spread[1])
      );
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color.set(p.color));
    }
    mesh.computeBoundingSphere();
    mesh.userData.sharedAsset = true;
    mesh.name = 'Woodland';
    if (far > 0) thinByTier(mesh);
    group.add(mesh);
  }
  return group;
}

export type GrassOptions = {
  /** Cards in the field around the eye and the field's half-width in metres. */
  count: number;
  radius: number;
  /** Ground height at a point of the parent's frame (GLSL expression in `p`, a vec2 of x and z). */
  heightGlsl: string;
  /** 1 where grass may grow (GLSL expression in `p`), 0 on paving, roads and water. */
  maskGlsl: string;
  /** Uniforms and their declarations for the two expressions. */
  uniforms?: Record<string, T.IUniform<unknown>>;
  pars?: string;
};
/**
 * Turf in a round field that follows the eye: each instance is a pair of crossed cards painted with
 * dozens of blades, at a fixed place in a tile that repeats every 2 * radius, so the grass stays put on
 * the ground while the field wraps around the camera. One draw. Height and colour follow patches of the
 * shared noise; one card in sixteen is a taller seeding clump with flowers. Cards sway, sink into the
 * ground toward the field's edge and where the mask says no. `eye` is the camera position in the
 * parent's frame, set by the caller every frame.
 */
export function grassField(context: SceneryContext, options: GrassOptions) {
  const {count, radius} = options,
    random = seededRandom(5417);
  const positions: number[] = [],
    uvs: number[] = [];
  for (let card = 0; card < 2; card++) {
    const a = card * 1.7 + 0.4,
      x = Math.cos(a) * 0.5,
      z = Math.sin(a) * 0.5;
    positions.push(-x, 0, -z, x, 0, z, x, 1, z, -x, 0, -z, x, 1, z, -x, 1, -z);
    uvs.push(0, 0, 0.5, 0, 0.5, 1, 0, 0, 0.5, 1, 0, 1);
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
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++)
    seeds.set([(random() * 2 - 1) * radius, (random() * 2 - 1) * radius, random(), random()], i * 4);
  geometry.setAttribute('tuft', new T.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;
  const eye = {value: new T.Vector3()};
  const material = new T.MeshStandardMaterial({
    map: grassAtlas(),
    alphaTest: 0.4,
    alphaToCoverage: true,
    roughness: 1,
    metalness: 0,
    side: T.DoubleSide
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, options.uniforms, {
      grassEye: eye,
      scTime: context.time,
      scNoise: context.noise
    });
    shader.vertexShader =
      `attribute vec4 tuft; uniform vec3 grassEye; uniform float scTime; uniform sampler2D scNoise;
      varying vec3 vGrass;
      ${options.pars ?? ''}
      float grassHeight(vec2 p) { return ${options.heightGlsl}; }
      float grassMask(vec2 p) { return ${options.maskGlsl}; }\n` +
      shader.vertexShader
        .replace(
          '#include <uv_vertex>',
          // One card in sixteen shows the tall clump (the atlas's right half).
          '#include <uv_vertex>\nfloat tall = step(.9375, tuft.w);\nvMapUv.x += .5 * tall;'
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
        // The card's place: its tile offset wrapped into the field centred on the eye.
        vec2 root = grassEye.xz + mod(tuft.xy - grassEye.xz + ${radius.toFixed(1)}, ${(radius * 2).toFixed(1)}) - ${radius.toFixed(1)};
        float away = length(root - grassEye.xz) / ${radius.toFixed(1)};
        vec4 patchy = texture2D(scNoise, root * .013);
        float grow = (1. - smoothstep(.6, 1., away)) * grassMask(root) * step(.22, patchy.g + tuft.z * .4);
        float tallness = mix(.12 + .16 * patchy.r + .14 * tuft.z * tuft.z, .5 + .35 * tuft.z, tall) * grow;
        float turn = tuft.w * 100.;
        float wide = mix(1.25, .8, tall) * (.8 + .5 * tuft.z);
        vec3 card = vec3(position.x * cos(turn) - position.z * sin(turn), position.y, position.x * sin(turn) + position.z * cos(turn));
        transformed = card * vec3(wide, tallness, wide);
        float gust = sin(scTime * 1.7 + root.x * .21 + root.y * .17) + .5 * sin(scTime * 3.1 + root.x * .5);
        transformed.xz += position.y * tallness * (.16 * gust + .08) * vec2(.8, .6);
        // Sunk a hand's breadth so the blades' feet never show a straight edge.
        transformed += vec3(root.x, grassHeight(root) - .25 * tallness - .3 * (1. - grow), root.y);
        vGrass = vec3(position.y, patchy.r, patchy.a);`
        );
    shader.fragmentShader =
      'varying vec3 vGrass;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Lush to straw by patch; feet darker, as between real blades.
        diffuseColor.rgb *= mix(vec3(1.05, 1.2, .72), vec3(1.5, 1.3, .8), smoothstep(.35, .75, vGrass.y)) *
          (.85 + .35 * vGrass.x) * (.85 + .3 * vGrass.z);`
      );
  };
  material.customProgramCacheKey = () =>
    `turf:${context.key}:${radius}:${options.heightGlsl.length}:${options.maskGlsl.length}`;
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.userData.sharedAsset = true;
  mesh.name = 'Grass';
  return {mesh, eye: eye.value, geometry};
}
