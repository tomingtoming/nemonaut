import * as T from 'three';
import {PLANET} from './planet.js';
import {SUNLIGHT} from './sunlight.js';
import {fixedToInertial, overWater} from './surface-frame.js';
import {
  FLAT_PAD_MATERIALS,
  dressScenery,
  groundSkirt,
  lampGlows,
  sceneryContext,
  type Lamp,
  lightPool
} from './scenery-materials.js';
import {grassField} from './scenery-vegetation.js';
import {idleWork} from './idle-work.js';
/**
 * Materials and clock of everything that stands on the ground in flight (pad, campus buildings, runway).
 * The pad's lamp glows advance it once a frame: `night` follows the sun's height over the launch site.
 */
export const groundScenery = sceneryContext('flight', new T.Vector3(), 1);
/**
 * Floodlit places away from the pad, in the pad's coordinates (the runway threshold registers its masts):
 * two lamp positions. The pad's three real lights are all the ground has,
 * so two of them move to the nearest such place while the eye is closer to it than to the pad: no light
 * is added and no material recompiles.
 */
export const remoteFloodlights: T.Vector3[][] = [];
/** Whether the pad's floodlights still stand (1; 0: blown away), and those of a place away from it (scorch-view.ts). */
export const siteLamps: {pad: number; remote: ((place: readonly T.Vector3[]) => boolean) | null} = {
  pad: 1,
  remote: null
};
/** Ground height in the pad's frame, `d2` metres squared from the deck centre: the planet's curve. */
export const padGround = (d2: number) => -(d2 / (2 * PLANET.radius)) * (1 + d2 / (4 * PLANET.radius ** 2));
/** Luminous intensity of a floodlight mast at night, in candela. */
const MAST_INTENSITY = 2300;
/**
 * Half-angle of a floodlight's beam, radians. The beam fades from its axis all the way to its edge and is
 * aimed over the deck, not at it: a 10 m mast lights the ground at its own foot some twenty times as
 * strongly as the deck 40 m away, so a wide cone's edge fell where the light was strongest and drew a
 * hard arc there. This one's edge meets the ground 9 m out, already dim.
 */
const FLOOD_CONE = 0.7;
const up = new T.Vector3(),
  eye = new T.Vector3();
const glsl = (n: number) => (Number.isInteger(n) ? n + '.' : String(n));
/** Whether a point of the pad's frame is dry land, by the world's own sea test (whatever shape the coast has). */
export function padOnLand(x: number, z: number): boolean {
  const y = Math.sqrt(Math.max(0, PLANET.radius ** 2 - x * x - z * z));
  return !overWater(fixedToInertial(new T.Vector3(x, y, z), 0), 0);
}
// Turf (1) or not (0) around the pad for the grass shader, 256 texels of 50 m, sampled smoothly: dry land
// at least two texels from the sea, so that no blades stand on the beach.
const LAND_SPAN = 12800,
  LAND_SIZE = 256;
/** The mask's bytes, worked out once; `land` is the sea test per texel, filled row by row up to `rows`. */
let landData: Uint8Array | undefined,
  landRows = 0,
  landWarming = false;
const land = new Uint8Array(LAND_SIZE * LAND_SIZE);
/** Tests `count` more rows of texels against the sea (0.3 ms a row); true once the mask is complete. */
export function landMaskRows(count: number): boolean {
  if (landData) return true;
  const size = LAND_SIZE;
  for (const end = Math.min(size, landRows + count); landRows < end; landRows++)
    for (let i = 0, j = landRows; i < size; i++)
      land[j * size + i] = padOnLand(
        ((i + 0.5) / size - 0.5) * LAND_SPAN,
        ((j + 0.5) / size - 0.5) * LAND_SPAN
      )
        ? 1
        : 0;
  if (landRows < size) return false;
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let inland = 1;
      for (let dj = -2; dj <= 2 && inland; dj++)
        for (let di = -2; di <= 2 && inland; di++)
          inland =
            land[Math.min(size - 1, Math.max(0, j + dj)) * size + Math.min(size - 1, Math.max(0, i + di))];
      data[(j * size + i) * 4] = inland * 255;
    }
  landData = data;
  return true;
}
/** Works the land mask out in the background (idle-work.ts), so that the first flight does not. */
export function warmLandMask(): void {
  if (landData || landWarming) return;
  landWarming = idleWork(left => {
    do if (landMaskRows(2)) return true;
    while (left() > 0);
    return false;
  });
}
function landMask(): T.DataTexture {
  landMaskRows(LAND_SIZE);
  const size = LAND_SIZE,
    data = landData ?? new Uint8Array(size * size * 4);
  const texture = new T.DataTexture(data, size, size, T.RGBAFormat);
  texture.magFilter = texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Facilities are children of the co-rotating, planet-centred group.
// This visual asset keeps the existing departure floor and physics unchanged.
export function addLaunchpad(parent: T.Object3D, source: T.Object3D | null | undefined): T.Object3D | null {
  if (!source) return null;
  const pad = source.clone(true);
  pad.name = 'Launch complex 01';
  dressScenery(pad, groundScenery);
  pad.position.set(0, PLANET.radius, 0);
  pad.traverse(o => {
    if (o instanceof T.Mesh) {
      o.userData.sharedAsset = true;
      o.castShadow = !FLAT_PAD_MATERIALS.has(o.material instanceof T.Material ? o.material.name : '');
      o.receiveShadow = true;
    }
  });
  // Three real lights for the whole pad (they also light the craft and the ground around it). They are
  // floodlights: each throws a soft-edged cone at the middle of the deck, so the deck stands in a pool of
  // light that falls off toward the apron's edge. They are switched off (not just dimmed) by day; see below.
  const masts: T.SpotLight[] = [],
    home: T.Vector3[] = [],
    // What the beams are aimed at: a craft's middle, above the deck (see FLOOD_CONE).
    deck = new T.Vector3(0, 6, 0);
  for (const [x, z] of [
    [-30, 26],
    [30, 26],
    [30, -26]
  ]) {
    const light = new T.SpotLight('#ffdfaa', 0, 170, FLOOD_CONE, 1, 2);
    // In front of the lamp heads, not on the mast's axis: a light inside the pole shades it in stripes.
    light.position.set(x - Math.sign(x) * 1.6, 10.1, z - Math.sign(z) * 1.6);
    light.target.position.copy(deck);
    light.visible = false;
    pad.add(light, light.target);
    masts.push(light);
    home.push(light.position.clone());
  }
  // Lamp glows, where the model has its lenses (generate_launchpad.py): six per floodlight rack turned
  // toward the deck, the tower's work lights, the lamps along the apron's edge, and the red obstruction
  // lights on the tower, the four lightning masts and the water tower.
  const lamps: Lamp[] = [];
  for (const x of [-30, 30])
    for (const z of [-26, 26]) {
      const reach = Math.hypot(x, z),
        aim = [-x / reach, -z / reach];
      for (const row of [-0.32, 0.32])
        for (const column of [-1, 0, 1])
          lamps.push({
            position: [x + aim[0] * 0.6 - aim[1] * column, 10.75 + row, z + aim[1] * 0.6 + aim[0] * column],
            color: [3.2, 2.6, 1.55],
            size: 0.85,
            minPixels: 2
          });
      // The air around a rack glows a little: one wide, faint sprite.
      lamps.push({
        position: [x + aim[0], 10.75, z + aim[1]],
        color: [0.5, 0.4, 0.24],
        size: 5.5,
        minPixels: 2
      });
    }
  for (const y of [9.7, 17.7, 25.7, 33.7])
    for (const across of [-2.2, 2.2])
      lamps.push({
        position: [-18.97 + 0.479 * across, y, -10.35 - 0.878 * across],
        color: [4.4, 5, 6.2],
        size: 0.5,
        minPixels: 2
      });
  for (let z = -28; z <= 32; z += 8)
    for (const x of [-33, 33])
      lamps.push({position: [x, 0.36, -z], color: [5, 4, 2.2], size: 0.35, minPixels: 1.5});
  lamps.push({
    position: [-24, 36.9, -14],
    color: [16, 0.6, 0.2],
    size: 1.3,
    minPixels: 3,
    flash: 3.927,
    day: 1
  });
  for (const [x, y, z] of [
    [-32.5, 38.75, 33],
    [32.5, 38.75, 33],
    [32.5, 38.75, -33],
    [-32.5, 38.75, -33],
    [25, 31.3, -21]
  ])
    lamps.push({position: [x, y, z], color: [9, 0.45, 0.18], size: 0.9, minPixels: 2.5, day: 0.35});
  // Grass around the eye wherever the ground is neither paved (site-ground.ts) nor sea; the first frame
  // thins it for the tier actually running.
  const grass = grassField(groundScenery, {
    heightGlsl: `.012 - dot(p, p) / ${glsl(2 * PLANET.radius)}`,
    maskGlsl: `smoothstep(.75, .95, texture2D(grassLand, p / ${glsl(LAND_SPAN)} + .5).r)`,
    uniforms: {grassLand: {value: landMask()}},
    pars: 'uniform sampler2D grassLand;',
    poolRadius: 120
  });
  let tiered = false,
    grown = 0;
  pad.add(grass.mesh);
  pad.add(
    lampGlows(lamps, groundScenery, (glows, camera, renderer) => {
      const e = glows.matrixWorld.elements,
        elevation = up.set(e[4], e[5], e[6]).normalize().dot(SUNLIGHT);
      // Lamps come on while the sun is still up: fully lit below 4 degrees, off above 11.
      groundScenery.night.value = 1 - T.MathUtils.smoothstep(elevation, 0.07, 0.19);
      groundScenery.time.value = (performance.now() / 1000) % 3600;
      pad.worldToLocal(eye.copy(camera.position));
      grass.place(eye);
      if (!tiered) {
        // Tier by what the pipeline renders into: nothing (low), a 2x or a 4x multisampled target.
        const samples = renderer.getRenderTarget()?.samples ?? -1;
        grass.thin((grown = samples < 0 ? 0 : samples >= 4 ? 1 : 0.45));
        tiered = true;
      }
      // Out of sight from a hundred metres up, and grown only where the land mask reaches (the eye may
      // be on the far side of the planet, or at the Moon); on `low` there is none.
      grass.mesh.visible =
        grown > 0 &&
        eye.y < 120 &&
        eye.y > -60 &&
        Math.max(Math.abs(eye.x), Math.abs(eye.z)) < LAND_SPAN / 2 - 60;
      const remote = remoteFloodlights.find(place => place[0].distanceTo(eye) < eye.length());
      pool.visible = groundScenery.night.value * siteLamps.pad > 0;
      for (const [i, light] of masts.entries()) {
        const stands = i > 0 && remote ? (siteLamps.remote?.(remote) ?? true) : siteLamps.pad > 0;
        light.intensity = stands ? MAST_INTENSITY * groundScenery.night.value : 0;
        // By day the three masts leave the light list (1.2 ms of every lit pixel on the pad for nothing).
        // The count changes only at dusk and dawn, where one recompile of the lit materials is accepted.
        light.visible = light.intensity > 0;
        light.position.copy((i > 0 && remote?.[i - 1]) || home[i]);
        // Away from the pad a mast lights everything under it (the apron, the hangar door behind it):
        // a cone opened to a half-space, pointing straight down.
        const away = i > 0 && remote?.[i - 1];
        if (away) light.target.position.copy(away).setY(away.y - 10);
        else light.target.position.copy(deck);
        light.angle = away ? 1.55 : FLOOD_CONE;
      }
    })
  );
  // Worn ground around the apron foundation (72 m by 76 m), following the planet's curve.
  pad.add(groundSkirt(groundScenery, [-36, -38, 36, 38], 13, (x, z) => 0.018 + padGround(x * x + z * z), 30));
  const pool = lightPool(groundScenery, 120, (x, z) => 0.016 + padGround(x * x + z * z));
  pool.castShadow = false;
  // Lit only at night: by day it is a full-frame transparent layer that adds nothing.
  pool.visible = false;
  pad.add(pool);
  parent.add(pad);
  return pad;
}
