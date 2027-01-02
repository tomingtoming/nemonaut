import * as T from 'three';
import {SPACE_CENTER} from './asset-loader.js';
import {loadModel} from './model-fetch.js';
import {PLANET} from './planet.js';
import {groundScenery, padGround, padOnLand} from './launchpad-scenery.js';
import {dressScenery, groundSkirt, lampGlows, type Lamp, type SceneryContext} from './scenery-materials.js';
import {
  campusGrove,
  campusWoodland,
  plant,
  plantingInstances,
  seededRandom,
  understory,
  valueNoise,
  type Plant
} from './scenery-vegetation.js';
import {idleWork} from './idle-work.js';

let campus: Promise<T.Group> | undefined;
export function loadCampus(): Promise<T.Group> {
  return (campus ??= loadModel(SPACE_CENTER)
    .then(gltf => gltf.scene)
    .catch(error => {
      campus = undefined;
      throw error;
    }));
}

// Position of the exported pad origin in the Blender campus (Three.js axes).
export const campusPadOrigin = new T.Vector3(107, 1.05, -66);
function copyBuildings(group: T.Group, source: T.Group, ids: readonly string[]) {
  source.traverse(root => {
    if (!ids.includes(root.userData.facility)) return;
    const copy = root.clone(true);
    dressScenery(copy, groundScenery);
    copy.traverse(o => {
      if (o instanceof T.Mesh) {
        o.userData.sharedAsset = true;
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    group.add(copy);
  });
}
// Obstruction lights in campus coordinates: VAB roof corners and the tracking dishes' receivers.
export const campusBeacons: readonly Lamp[] = [
  ...[
    [-79.5, 66.4, -26],
    [-44.5, 66.4, -26],
    [-79.5, 66.4, 6],
    [-44.5, 66.4, 6]
  ].map(([x, y, z]): Lamp => ({position: [x, y, z], color: [12, 0.5, 0.2], size: 1.6, minPixels: 3, day: 1})),
  ...[
    [-151, 18.3, -20],
    [-122, 18.3, -28],
    [-160, 18.3, -47]
  ].map(([x, y, z]): Lamp => ({position: [x, y, z], color: [9, 0.5, 0.2], size: 1, minPixels: 2.5, day: 1}))
];
/**
 * The aircraft hangar's barrel roof is an open tube in the model: these two gable walls close the
 * crescent above the door header and above the rear wall (campus coordinates, both faces drawn).
 */
export function hangarGables(context: SceneryContext): T.Mesh | null {
  const material = context.materials.get('Ivory cladding');
  if (!material) return null;
  const positions: number[] = [],
    steps = 24;
  for (const [z, base] of [
    [75.6, 21.2],
    [34.3, 18.3]
  ])
    for (let i = 0; i < steps; i++) {
      const arc = (k: number) => {
        const a = (Math.PI * k) / steps;
        return [62 + 30 * Math.cos(a), Math.max(base, 18 + 14 * Math.sin(a)), z];
      };
      const p = arc(i),
        q = arc(i + 1);
      // A strip from the header line up to the roof arc, wound both ways.
      positions.push(p[0], base, z, q[0], base, z, ...q, p[0], base, z, ...q, ...p);
      positions.push(q[0], base, z, p[0], base, z, ...q, ...q, p[0], base, z, ...p);
    }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'Hangar gables';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.sharedAsset = true;
  return mesh;
}
/** Tree counts of the flight world's campus woodland by how far the list is thinned. */
const FLIGHT_TREES = 7000;
type Woods = {plants: Plant[]; heights: Map<Plant, number | null>};
/**
 * The flight world's woods around the campus: every plant and the ground height it stands on. The same
 * for every flight, so worked out once, and a generator, so that it can be done a little at a time
 * between frames (warmFlightWoods); the yields change nothing in the result.
 */
function* growFlightWoods(): Generator<void, Woods, void> {
  // The overview's woodland, thinned, plus open groves toward the runway where the overview has sea
  // (the flight world's coast lies west of the pad). Nothing within 95 m of the pad, on the campus
  // lawns and roads, within 130 m of the runway's line and its approaches, or by the hangar.
  const random = seededRandom(3371),
    plants = [...campusWoodland().slice(0, FLIGHT_TREES)],
    openGrove = (x: number, z: number) =>
      valueNoise(x / 210 + 9, z / 210) * 0.7 + valueNoise(x / 70, z / 70 + 2) * 0.3;
  yield;
  for (let tries = 0; tries < 90000 && plants.length < FLIGHT_TREES + 6500; tries++) {
    if (tries % 1024 === 0) yield;
    const x = 240 + 2500 * random(),
      z = -1500 + 3400 * random(),
      grove = openGrove(x, z);
    if (random() < Math.max(0.012, T.MathUtils.smoothstep(grove, 0.55, 0.59))) {
      // Taller toward the middle of a grove, lower at its edge.
      const p = plant(random, x, z, 0.3);
      plants.push({...p, height: p.height * (0.8 + 0.5 * T.MathUtils.smoothstep(grove, 0.57, 0.7))});
    }
  }
  yield;
  // The woods' edge and floor: bushes and saplings where a grove meets the open, undergrowth throughout.
  plants.push(
    ...understory(random, plants, (x, z) =>
      x > 240
        ? 1 - T.MathUtils.smoothstep(openGrove(x, z), 0.57, 0.66)
        : 1 - T.MathUtils.smoothstep(campusGrove(x, z), 0.54, 0.62)
    )
  );
  const pad = campusPadOrigin,
    ground = ({x, z}: {x: number; z: number}) => {
      const px = x - pad.x,
        pz = z - pad.z,
        d2 = px * px + pz * pz;
      if (d2 < 95 * 95) return null;
      if (Math.abs(px - 2000) < 130 && pz > -1300 && pz < 2600) return null;
      if (px > 1990 && px < 2150 && Math.abs(pz) < 80) return null;
      // Off the water and its beach, wherever the coast runs.
      if (![0, 50, -50].every(d => padOnLand(px + d, pz) && padOnLand(px, pz + d))) return null;
      return pad.y + padGround(d2);
    };
  // Where each plant stands (null: nowhere). Six sea tests a plant: most of the time the woods take.
  const heights = new Map<Plant, number | null>();
  for (const [i, p] of plants.entries()) {
    if (i % 24 === 0) yield;
    heights.set(p, ground(p));
  }
  return {plants, heights};
}
let woodsGrown: Woods | undefined,
  woodsGrowing: Generator<void, Woods, void> | undefined,
  woodsWarming = false;
/** Grows the woods on to the next yield; true once they are complete. */
function growOn(): boolean {
  if (woodsGrown) return true;
  woodsGrowing ??= growFlightWoods();
  const step = woodsGrowing.next();
  if (step.done) {
    woodsGrown = step.value;
    woodsGrowing = undefined;
  }
  return !!woodsGrown;
}
function flightWoods(): Woods {
  while (!growOn());
  if (!woodsGrown) throw Error('woods');
  return woodsGrown;
}
/** Works the flight world's woods out in the background (idle-work.ts), so that the first flight does not. */
export function warmFlightWoods(): void {
  if (woodsGrown || woodsWarming) return;
  woodsWarming = idleWork(left => {
    do if (growOn()) return true;
    while (left() > 0);
    return false;
  });
}
export function addPadBuildings(parent: T.Group, source: T.Group): void {
  for (const work = addingPadBuildings(parent, source); !work.next().done;);
}
/** The same a piece at a time, the woods too where they have not grown yet; it is all put in at the end. */
export function* addingPadBuildings(parent: T.Group, source: T.Group): Generator<void, void, void> {
  while (!growOn()) yield;
  const buildings = new T.Group();
  buildings.position.set(0, PLANET.radius, 0).sub(campusPadOrigin);
  copyBuildings(buildings, source, ['vab', 'tracking']);
  yield;
  // Worn ground around the foundations, in campus coordinates: VAB with its crawler apron, the two
  // operations buildings and the dish field. Its own group: the buildings group holds facilities only.
  const skirts = new T.Group();
  skirts.position.copy(buildings.position);
  for (const [rect, margin] of [
    [[-88, -46, -36, 16], 10],
    [[-193, -4, -132, 26], 8],
    [[-172, -58, -110, -8], 8]
  ] as const) {
    skirts.add(groundSkirt(groundScenery, rect, margin, () => campusPadOrigin.y + 0.03));
    yield;
  }
  const woods = new T.Group(),
    eye = new T.Vector3();
  skirts.add(
    lampGlows(campusBeacons, groundScenery, (_glows, camera) => {
      // Out of sight (and only specks) from a few kilometres up.
      woods.visible = skirts.worldToLocal(eye.copy(camera.position)).y < 5000;
    })
  );
  const pad = campusPadOrigin,
    {plants, heights} = flightWoods();
  woods.add(
    yield* plantingInstances(groundScenery, plants, plant => heights.get(plant) ?? null, 2600, {
      x: pad.x,
      z: pad.z
    })
  );
  skirts.add(woods);
  parent.add(buildings, skirts);
}
export function addRunwayHangar(runwaySite: T.Group, source: T.Group) {
  // Align the model taxiway junction (60, 1, 145) with the departure point.
  // Campus 09 to 27 is +X, and the flight runway runs along local +Z.
  const hangar = new T.Group();
  hangar.rotation.y = -Math.PI / 2;
  hangar.position.set(145, -1, -60);
  copyBuildings(hangar, source, ['sph']);
  // The hangar apron (75 m by 65 m, model ground at y = 1).
  hangar.add(groundSkirt(groundScenery, [22.5, 37.5, 97.5, 102.5], 9, () => 1.03));
  const gables = hangarGables(groundScenery);
  if (gables) hangar.add(gables);
  runwaySite.add(hangar);
}
