// The flight world: planet globe, Moon, the surface patch under the vessel,
// the launch pad, runway and survey markers under testWorld, and their per-frame placement. No import-time
// side effects.
import * as T from 'three';
import {PLANET, center} from './planet.js';
import {MOON, bodyState, bodyUp, bodyOrbitState} from './celestial.js';
import {
  FlightScenery,
  MOON_NOISE_FRAME,
  moonMaterial,
  setSurfacePatch,
  surfaceMaterial
} from './flight-scenery.js';
import {moonRocks, type MoonRocks} from './moon-rocks.js';
import {CAP_COARSE_GROWTH, CAP_FINE_FROM, CAP_GROWTH, CAP_RING_MAX, CAP_SPOKES} from './surface-shaders.js';
import {warmNoise} from './sky-noise.js';
import {warmGroundTextures} from './ground-texture.js';
import {warmFoliageAtlas} from './foliage-texture.js';
import {loadCampus, addPadBuildings, addRunwayHangar, warmFlightWoods} from './campus-scenery.js';
import {addLaunchpad, warmLandMask} from './launchpad-scenery.js';
import {addSurveyMarkers} from './survey-markers.js';
import {addRunwayMarkings} from './runway-scenery.js';
import {RUNWAY} from './runway-navigation.js';
import {launchSiteOrientation, surfaceOrientation} from './surface-frame.js';
import {state} from './app-state.js';
import {currentFlight, flightCenter} from './current-flight.js';
import {sceneCore, mat, mainRenderQuality} from './scene.js';
import {assets} from './asset-loader.js';
import {disposeVisuals} from './part-visuals.js';
let surfacePatch: T.Mesh, moonPatch: T.Mesh;
let planetGlobe: T.Mesh, moonGlobe: T.Mesh, groundFacilities: T.Group, runwaySite: T.Group;
let moonGlobeMaterial: T.Material;
let rocks: MoonRocks | null = null;
const rockEye = new T.Vector3(),
  rockCraft = new T.Vector3();
/** Angular radius of the exact surface caps: beyond the horizon up to low orbit. */
const PATCH_EXTENT = 0.62,
  // The globe is cut out a little inside the cap's rim so the two overlap.
  PATCH_CUT = Math.cos(PATCH_EXTENT - 0.012);
/**
 * A cap of the sphere of `radius` centred on its top at the origin, as rings that widen with distance:
 * a few centimetres from the true sphere under the craft (the globes' facets sag by tens of metres
 * there), and round to the horizon.
 */
function surfaceCap(radius: number): T.BufferGeometry {
  const spokes = CAP_SPOKES,
    arcs: number[] = [];
  // The far rings draw the horizon seen from altitude, and beyond 4 km from the craft they carry the
  // distant relief, read at the mesh's own spacing (see reliefParsGLSL, which these numbers are shared with).
  for (
    let arc = 30;
    arc < PATCH_EXTENT * radius;
    arc += Math.min(arc * (arc < CAP_FINE_FROM ? CAP_COARSE_GROWTH : CAP_GROWTH), CAP_RING_MAX)
  )
    arcs.push(arc);
  arcs.push(PATCH_EXTENT * radius);
  const positions = [0, 0.01, 0],
    normals = [0, 1, 0],
    indices: number[] = [];
  arcs.forEach((arc, ring) => {
    const angle = arc / radius,
      sine = Math.sin(angle),
      drop = -2 * radius * Math.sin(angle / 2) ** 2 + 0.01;
    for (let k = 0; k < spokes; k++) {
      const a = (2 * Math.PI * k) / spokes,
        next = (k + 1) % spokes,
        here = 1 + ring * spokes;
      positions.push(radius * sine * Math.cos(a), drop, radius * sine * Math.sin(a));
      normals.push(sine * Math.cos(a), Math.cos(angle), sine * Math.sin(a));
      if (ring === 0) indices.push(0, here + next, here + k);
      else
        indices.push(
          here - spokes + k,
          here - spokes + next,
          here + k,
          here + k,
          here - spokes + next,
          here + next
        );
    }
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}
let campus: 'missing' | 'loading' | 'added' = 'missing';
/** Materials of the planet globe and the surface patch (read each frame by the flight scenery). */
export let planetMaterial: ReturnType<typeof surfaceMaterial>,
  patchMaterial: ReturnType<typeof surfaceMaterial>;
/** The world's own children of testWorld, once built; a flight adds its canopies and debris after them. */
let worldObjects: Set<T.Object3D> | null = null;
/** Adds the campus buildings once their model has loaded; a failed load is tried again at the next flight. */
function addCampus() {
  if (campus !== 'missing') return;
  campus = 'loading';
  const {testWorld} = sceneCore(),
    site = groundFacilities,
    runway = runwaySite;
  void loadCampus()
    .then(model => {
      if (site !== groundFacilities || site.parent !== testWorld) return;
      addPadBuildings(site, model);
      addRunwayHangar(runway, model);
      campus = 'added';
    })
    .catch(error => {
      if (site === groundFacilities) campus = 'missing';
      console.warn('宇宙センターの建物を表示できません', error);
    });
}
/**
 * Prepares testWorld for a flight starting at `time`. The globes, the surface patch, the sky and the ground
 * facilities depend on nothing but the time, which updateWorldGeometry and the scenery follow each frame, so
 * they are built once; what the previous flight left under testWorld is disposed either way.
 */
export function buildTestWorld(time: number) {
  const {testWorld} = sceneCore();
  if (worldObjects) {
    for (const o of [...testWorld.children])
      if (!worldObjects.has(o)) {
        disposeVisuals(o);
        testWorld.remove(o);
      }
    moonGlobe.position.copy(bodyState(MOON, time).position);
    addCampus();
    return;
  }
  // Whatever buildTestWorldStep has not built yet, in one go.
  building ??= worldStages(time);
  while (!building.next().done);
  building = undefined;
  moonGlobe.position.copy(bodyState(MOON, time).position);
}
/** The stages of the build, between two of which the background build lets frames through. */
let building: Generator<void, void, void> | undefined;
/**
 * Builds one more stage of the world ahead of the first flight (each a few to a few tens of
 * milliseconds; in one go they are most of a second); true once it stands. For the background work
 * (idle-work.ts), outside a flight; a flight that starts earlier builds the rest itself.
 */
export function buildTestWorldStep(time: number): boolean {
  if (worldObjects) return true;
  building ??= worldStages(time);
  if (building.next().done) building = undefined;
  return !!worldObjects;
}
function* worldStages(time: number): Generator<void, void, void> {
  const {testWorld} = sceneCore();
  disposeVisuals(testWorld);
  testWorld.clear();
  groundFacilities = new T.Group();
  testWorld.add(groundFacilities);
  const tier = mainRenderQuality().tier;
  planetMaterial = surfaceMaterial({tier, globe: true});
  planetGlobe = new T.Mesh(new T.SphereGeometry(PLANET.radius, 256, 128), planetMaterial);
  planetGlobe.layers.set(1);
  planetGlobe.position.copy(center);
  testWorld.add(planetGlobe);
  yield;
  moonGlobeMaterial = moonMaterial({tier, globe: true});
  moonGlobe = new T.Mesh(new T.SphereGeometry(MOON.radius, 192, 96), moonGlobeMaterial);
  moonGlobe.layers.set(1);
  moonGlobe.position.copy(bodyState(MOON, time).position);
  testWorld.add(moonGlobe);
  yield;
  patchMaterial = surfaceMaterial({tier, relief: true});
  surfacePatch = new T.Mesh(surfaceCap(PLANET.radius), patchMaterial);
  yield;
  const scenery = new FlightScenery(testWorld, tier),
    moonPatchMaterial = moonMaterial({tier, relief: true});
  state.flightScenery = scenery;
  scenery.track(moonGlobeMaterial, moonPatchMaterial);
  yield;
  moonPatch = new T.Mesh(surfaceCap(MOON.radius), moonPatchMaterial);
  surfacePatch.receiveShadow = moonPatch.receiveShadow = true;
  surfacePatch.frustumCulled = moonPatch.frustumCulled = false;
  // The ground under the camera is drawn after the scenery that stands on it: three.js sorts opaque
  // objects by the distance of their origin, and these would otherwise be shaded under the whole pad
  // (1 ms on the pad with the reversed depth buffer; see scene-depth.ts).
  surfacePatch.renderOrder = moonPatch.renderOrder = planetGlobe.renderOrder = moonGlobe.renderOrder = 5;
  testWorld.add(surfacePatch, moonPatch);
  yield;
  rocks = moonRocks(tier, MOON_NOISE_FRAME);
  if (rocks) testWorld.add(rocks.mesh);
  yield;
  addLaunchpad(groundFacilities, assets.get('launchpad'));
  yield;
  addSurveyMarkers(groundFacilities, assets);
  runwaySite = new T.Group();
  runwaySite.quaternion.copy(launchSiteOrientation('runway'));
  runwaySite.position.set(0, PLANET.radius, 0).applyQuaternion(runwaySite.quaternion);
  groundFacilities.add(runwaySite);
  campus = 'missing';
  const runwayGeometry = new T.PlaneGeometry(RUNWAY.width, RUNWAY.length, 1, 80);
  runwayGeometry.rotateX(-Math.PI / 2);
  runwayGeometry.translate(0, 0, RUNWAY.center);
  const rp = runwayGeometry.attributes.position;
  for (let i = 0; i < rp.count; i++)
    rp.setY(i, 0.025 - (rp.getX(i) ** 2 + rp.getZ(i) ** 2) / (2 * PLANET.radius));
  runwayGeometry.computeVertexNormals();
  const runway = new T.Mesh(runwayGeometry, mat('#3a4245'));
  runway.receiveShadow = true;
  runwaySite.add(runway);
  addRunwayMarkings(runwaySite);
  yield;
  // Last, and alone in its stage: the buildings and the woods arrive in a task of their own right after.
  addCampus();
  worldObjects = new Set(testWorld.children);
}
/** Idle-time preparation for the first flight, safe to call every frame from the workshop. */
export const warmFlightWorld = (): void => {
  warmNoise();
  warmGroundTextures();
  warmFoliageAtlas();
  warmLandMask();
  warmFlightWoods();
};
export function updateWorldGeometry() {
  const fl = currentFlight(),
    o = fl.orbit || bodyOrbitState(flightCenter(), fl.vel, fl.universalTime);
  moonGlobe.position.copy(bodyState(MOON, fl.universalTime).position);
  groundFacilities.quaternion.copy(surfaceOrientation(fl.universalTime));
  groundFacilities.position.copy(center);
  const up = bodyUp(fl.pos, fl.universalTime);
  // The cap of the body the craft belongs to follows the craft; that body's globe steps aside under it,
  // and is not drawn at all while the cap reaches past the eye's horizon (low and near the craft).
  const eye = sceneCore().camera.position;
  for (const [patch, globe, material, own] of [
    [surfacePatch, planetGlobe, planetMaterial, o.bodyId === 'planet'],
    [moonPatch, moonGlobe, moonGlobeMaterial, o.bodyId !== 'planet']
  ] as const) {
    patch.visible = own;
    if (patch === moonPatch && rocks) {
      rocks.mesh.visible = own;
      if (own) rocks.view(rockEye.copy(eye).sub(o.center), rockCraft.copy(flightCenter()).sub(o.center));
    }
    setSurfacePatch(material, own ? up : null, PATCH_CUT);
    globe.visible = true;
    if (!own) continue;
    patch.position.copy(up).multiplyScalar(o.body.radius).add(o.center);
    patch.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), up);
    const reach = PATCH_EXTENT * o.body.radius,
      height = eye.distanceTo(o.center) - o.body.radius;
    globe.visible = !(
      height > -1000 &&
      eye.distanceTo(patch.position) + Math.sqrt(2 * o.body.radius * Math.max(height, 0)) < 0.8 * reach
    );
  }
}
