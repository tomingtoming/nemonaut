import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PLANET} from './planet.js';
import {groundScenery, padGround, padOnLand} from './launchpad-scenery.js';
import {dressScenery, groundSkirt, lampGlows, type Lamp, type SceneryContext} from './scenery-materials.js';
import {campusWoodland, plant, plantInstances, seededRandom, valueNoise} from './scenery-vegetation.js';

let campus: Promise<T.Group> | undefined;
export function loadCampus(): Promise<T.Group> {
  return (campus ??= new GLTFLoader()
    .loadAsync('./assets/scenery/space-center.glb')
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
const FLIGHT_TREES = 4500;
export function addPadBuildings(parent: T.Group, source: T.Group) {
  const buildings = new T.Group();
  buildings.position.set(0, PLANET.radius, 0).sub(campusPadOrigin);
  copyBuildings(buildings, source, ['vab', 'tracking']);
  parent.add(buildings);
  // Worn ground around the foundations, in campus coordinates: VAB with its crawler apron, the two
  // operations buildings and the dish field. Its own group: the buildings group holds facilities only.
  const skirts = new T.Group();
  skirts.position.copy(buildings.position);
  for (const [rect, margin] of [
    [[-88, -46, -36, 16], 10],
    [[-193, -4, -132, 26], 8],
    [[-172, -58, -110, -8], 8]
  ] as const)
    skirts.add(groundSkirt(groundScenery, rect, margin, () => campusPadOrigin.y + 0.03));
  const woods = new T.Group(),
    eye = new T.Vector3();
  skirts.add(
    lampGlows(campusBeacons, groundScenery, (_glows, camera) => {
      // Out of sight (and only specks) from a few kilometres up.
      woods.visible = skirts.worldToLocal(eye.copy(camera.position)).y < 5000;
    })
  );
  // The overview's woodland, thinned, plus open groves toward the runway where the overview has sea
  // (the flight world's coast lies west of the pad). Nothing within 95 m of the pad, on the campus
  // lawns and roads, within 130 m of the runway's line and its approaches, or by the hangar.
  const random = seededRandom(3371),
    plants = [...campusWoodland().slice(0, FLIGHT_TREES)];
  for (let tries = 0; tries < 60000 && plants.length < 9000; tries++) {
    const x = 240 + 2500 * random(),
      z = -1500 + 3400 * random(),
      grove = valueNoise(x / 210 + 9, z / 210) * 0.7 + valueNoise(x / 70, z / 70 + 2) * 0.3;
    if (random() < Math.max(0.012, T.MathUtils.smoothstep(grove, 0.55, 0.59)))
      plants.push(plant(random, x, z, 0.3));
  }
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
  woods.add(plantInstances(groundScenery, plants, ground, 2600));
  skirts.add(woods);
  parent.add(skirts);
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
