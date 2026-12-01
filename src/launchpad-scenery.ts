import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {PLANET} from './planet.js';
import {SUN_DIRECTION} from './power.js';
import {fixedToInertial, overWater} from './surface-frame.js';
import {
  FLAT_PAD_MATERIALS,
  dressScenery,
  groundSkirt,
  lampGlows,
  markThinMembers,
  sceneryContext,
  type Lamp,
  lightPool
} from './scenery-materials.js';
import {grassField} from './scenery-vegetation.js';
/**
 * Materials and clock of everything that stands on the ground in flight (pad, campus buildings, runway).
 * The pad's lamp glows advance it once a frame: `night` follows the sun's height over the launch site.
 */
export const groundScenery = sceneryContext('flight', new T.Vector3(), 1);
/**
 * Floodlit places away from the pad, in the pad's coordinates (the runway threshold registers its masts).
 * The pad's three real lights are all the ground has, so two of them move to the nearest such place
 * while the eye is closer to it than to the pad: no light is added and no material recompiles.
 */
export const remoteFloodlights: T.Vector3[][] = [];
/** Ground height in the pad's frame, `d2` metres squared from the deck centre: the planet's curve. */
export const padGround = (d2: number) => -(d2 / (2 * PLANET.radius)) * (1 + d2 / (4 * PLANET.radius ** 2));
/** Luminous intensity of a floodlight mast at night, in candela. */
const MAST_INTENSITY = 1100;
const up = new T.Vector3(),
  eye = new T.Vector3();
// Paved or built-on rectangles the grass keeps off, in the pad's frame: [centre x, z, half x, z, margin].
// The pad apron and its road, VAB, operations buildings and dish field, runway, taxiway and hangar apron.
const PAVED: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 37, 39, 9],
  [0, 77, 7.5, 40, 3],
  [-169, 51, 27, 32, 7],
  [-269.5, 77, 31.5, 16, 6],
  [-248, 33, 32, 26, 6],
  [2000, 650, 10.5, 802, 6],
  [2026, 0, 18, 8.5, 3],
  [2075, 0, 33.5, 38.5, 7]
];
const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n));
/** Whether a point of the pad's frame is dry land, by the world's own sea test (whatever shape the coast has). */
export function padOnLand(x: number, z: number): boolean {
  const y = Math.sqrt(Math.max(0, PLANET.radius ** 2 - x * x - z * z));
  return !overWater(fixedToInertial(new T.Vector3(x, y, z), 0), 0);
}
// Land (1) and sea (0) around the pad for the grass shader: 256 texels of 50 m, sampled smoothly.
const LAND_SPAN = 12800;
function landMask(): T.DataTexture {
  const size = 256,
    data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++)
      data[(j * size + i) * 4] = padOnLand(
        ((i + 0.5) / size - 0.5) * LAND_SPAN,
        ((j + 0.5) / size - 0.5) * LAND_SPAN
      )
        ? 255
        : 0;
  const texture = new T.DataTexture(data, size, size, T.RGBAFormat);
  texture.magFilter = texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Copings and buttresses on the four blast walls and the two gate posts the fence lacks (its rails run
 * 3 m past the last posts at the south gate in the model). Pad coordinates.
 */
function padExtras(): T.Mesh[] {
  const concrete: T.BufferGeometry[] = [],
    steel: T.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    new T.BoxGeometry(w, h, d).translate(x, y, z);
  for (const side of [-1, 1])
    for (const offset of [-2.8, 2.8]) {
      const x = side * 14 + offset;
      concrete.push(box(0.78, 0.13, 24.3, x, 1.86, 0));
      // Buttresses on the face away from the flame channel.
      for (let z = -10; z <= 10; z += 4)
        concrete.push(box(0.42, 1.25, 0.5, x + Math.sign(offset) * 0.44, 0.63, z));
    }
  for (const x of [-9, 9]) steel.push(new T.CylinderGeometry(0.055, 0.055, 2, 8).translate(x, 1, 36));
  return [['Weathered warm concrete', concrete] as const, ['Oxidised blue steel', steel] as const].flatMap(
    ([name, parts]) => {
      const material = groundScenery.materials.get(name),
        geometry = mergeGeometries(parts);
      if (!material) return [];
      markThinMembers(geometry);
      const mesh = new T.Mesh(geometry, material);
      mesh.name = 'Pad01 extras ' + name;
      return [mesh];
    }
  );
}

// Facilities are children of the co-rotating, planet-centred group.
// This visual asset keeps the existing departure floor and physics unchanged.
export function addLaunchpad(parent: T.Object3D, source: T.Object3D | null | undefined): T.Object3D | null {
  if (!source) return null;
  const pad = source.clone(true);
  pad.name = 'Launch complex 01';
  dressScenery(pad, groundScenery);
  pad.add(...padExtras());
  pad.position.set(0, PLANET.radius, 0);
  pad.traverse(o => {
    if (o instanceof T.Mesh) {
      o.userData.sharedAsset = true;
      o.castShadow = !FLAT_PAD_MATERIALS.has(o.material instanceof T.Material ? o.material.name : '');
      o.receiveShadow = true;
    }
  });
  // Three real lights for the whole pad (they also light the craft and the ground around it). They are
  // switched off (not just dimmed) by day; see below.
  const masts: T.PointLight[] = [],
    home: T.Vector3[] = [];
  for (const [x, z] of [
    [-30, 26],
    [30, 26],
    [30, -26]
  ]) {
    const light = new T.PointLight('#ffdfaa', 0, 150, 2);
    // In front of the lamp heads, not on the mast's axis: a light inside the pole shades it in stripes.
    light.position.set(x - Math.sign(x) * 1.6, 10.1, z - Math.sign(z) * 1.6);
    light.visible = false;
    pad.add(light);
    masts.push(light);
    home.push(light.position.clone());
  }
  const lamps: Lamp[] = [];
  for (const x of [-30, 30])
    for (const z of [-26, 26])
      for (const dx of [-0.8, 0.8])
        lamps.push({position: [x + dx, 10.65, z + 0.36], color: [9, 7.2, 4.2], size: 1.1, minPixels: 3});
  for (let z = -28; z <= 32; z += 8)
    for (const x of [-33, 33])
      lamps.push({position: [x, 0.36, -z], color: [5, 4, 2.2], size: 0.35, minPixels: 1.5});
  lamps.push({
    position: [-22, 35.3, -12],
    color: [16, 0.6, 0.2],
    size: 1.3,
    minPixels: 3,
    flash: 3.927,
    day: 1
  });
  // Grass around the eye wherever the ground is neither paved nor sea. High tier's count; the first
  // frame thins it for the tier actually running.
  const grass = grassField(groundScenery, {
    count: 6500,
    radius: 30,
    heightGlsl: `.012 - dot(p, p) / ${glsl(2 * PLANET.radius)}`,
    maskGlsl:
      PAVED.map(
        ([x, z, hx, hz, m]) =>
          `smoothstep(0., ${glsl(m)}, max(abs(p.x - ${glsl(x)}) - ${glsl(hx)}, abs(p.y - ${glsl(z)}) - ${glsl(hz)}))`
      ).join(' * ') + ` * smoothstep(.75, .95, texture2D(grassLand, p / ${glsl(LAND_SPAN)} + .5).r)`,
    uniforms: {grassLand: {value: landMask()}},
    pars: 'uniform sampler2D grassLand;'
  });
  let tiered = false;
  pad.add(grass.mesh);
  pad.add(
    lampGlows(lamps, groundScenery, (glows, camera, renderer) => {
      const e = glows.matrixWorld.elements,
        elevation = up.set(e[4], e[5], e[6]).normalize().dot(SUN_DIRECTION);
      // Lamps come on while the sun is still up: fully lit below 4 degrees, off above 11.
      groundScenery.night.value = 1 - T.MathUtils.smoothstep(elevation, 0.07, 0.19);
      groundScenery.time.value = (performance.now() / 1000) % 3600;
      pad.worldToLocal(eye.copy(camera.position));
      grass.eye.copy(eye);
      if (!tiered) {
        // Tier by what the pipeline renders into: nothing (low), a 2x or a 4x multisampled target.
        const samples = renderer.getRenderTarget()?.samples ?? -1;
        grass.geometry.instanceCount = samples < 0 ? 0 : samples >= 4 ? 6500 : 3500;
        tiered = true;
      }
      // Out of sight from a few hundred metres up; on `low` there is none.
      grass.mesh.visible = grass.geometry.instanceCount > 0 && eye.y < 250;
      const remote = remoteFloodlights.find(place => place[0].distanceTo(eye) < eye.length());
      for (const [i, light] of masts.entries()) {
        light.intensity = MAST_INTENSITY * groundScenery.night.value;
        // By day the three masts leave the light list (1.2 ms of every lit pixel on the pad for nothing).
        // The count changes only at dusk and dawn, where one recompile of the lit materials is accepted.
        light.visible = light.intensity > 0;
        light.position.copy((i > 0 && remote?.[i - 1]) || home[i]);
      }
    })
  );
  // Worn ground around the apron foundation (72 m by 76 m), following the planet's curve.
  pad.add(groundSkirt(groundScenery, [-36, -38, 36, 38], 13, (x, z) => 0.018 + padGround(x * x + z * z), 30));
  const pool = lightPool(groundScenery, 120, (x, z) => 0.016 + padGround(x * x + z * z));
  pool.castShadow = false;
  pad.add(pool);
  parent.add(pad);
  return pad;
}
