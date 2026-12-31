// The flight world: planet globe, Moon, the surface patch under the vessel,
// the launch pad, runway and survey markers under testWorld, and their per-frame placement. No import-time
// side effects.
import * as T from 'three';
import {PLANET, center} from './planet.js';
import {WORLDS, type Satellite} from './bodies.js';
import {CLOUD, CLOUD_ALONE, CLOUD_GROUND_FROM} from './cloud-air.js';
import {OBORO_HIGHEST, oboroHeight} from './oboro-ground.js';
import {bodyState, bodyUp, bodyOrbitState} from './celestial.js';
import {
  FlightScenery,
  MOON_NOISE_FRAME,
  SOLID_EDGES,
  moonMaterial,
  scorchGround,
  setMoonCap,
  setMoonRelief,
  setSurfacePatch,
  surfaceMaterial
} from './flight-scenery.js';
import {bodyGround, type BodyGround} from './body-ground.js';
import {solidGround} from './solid-ground.js';
import {HIGHEST, groundHeight as azukiHeight} from './azuki-ground.js';
import {moonRocks, type MoonRocks} from './moon-rocks.js';
import {CAP_COARSE_GROWTH, CAP_FINE_FROM, CAP_GROWTH, CAP_RING_MAX, CAP_SPOKES} from './surface-shaders.js';
import {warmNoise} from './sky-noise.js';
import {warmGroundTextures} from './ground-texture.js';
import {warmFoliageAtlas} from './foliage-texture.js';
import {loadCampus, addingPadBuildings, addRunwayHangar, warmFlightWoods} from './campus-scenery.js';
import {addLaunchpad, landMaskRows, warmLandMask} from './launchpad-scenery.js';
import {addSurveyMarkers} from './survey-markers.js';
import {addRunwayMarkings} from './runway-scenery.js';
import {RUNWAY} from './runway-navigation.js';
import {launchSiteOrientation, surfaceOrientation} from './surface-frame.js';
import {state} from './app-state.js';
import {idleWork} from './idle-work.js';
import {ScorchView} from './scorch-view.js';
import {usesGrains} from './light-drive.js';
import {fleet} from './fleet.js';
import type {Flight} from './core.js';
import {currentFlight, flightCenter} from './current-flight.js';
import {sceneCore, mat, mainRenderQuality} from './scene.js';
import {assets} from './asset-loader.js';
import {disposeVisuals} from './part-visuals.js';
let surfacePatch: T.Mesh, planetGlobe: T.Mesh, groundFacilities: T.Group, runwaySite: T.Group;
/** What is drawn of a moon: its standing ground, and the cap under a craft that is close to it. */
interface MoonView {
  moon: Satellite;
  ground: BodyGround;
  /** The ground under a closed cloud; it is `patch` then. */
  under: BodyGround | null;
  globe: T.Mesh;
  globeMaterial: T.Material;
  patch: T.Mesh;
  patchMaterial: T.Material;
  /** The rings of that cap (m from the craft). */
  rings: readonly number[];
  /** What the cap covers of the standing ground now. */
  cap: {up: T.Vector3; reach: number} | null;
}
const moonViews: MoonView[] = [];
/** What of the world is far from a craft that departs: the planet's own globe and the other worlds. */
export const farWorlds = (): readonly T.Object3D[] =>
  worldObjects
    ? [planetGlobe, ...moonViews.flatMap(v => [v.globe, v.patch]), ...(rocks ? [rocks.mesh] : [])]
    : [];
/**
 * Those of them that may soon be drawn: what is there now; another world once it is more than a point in the sky (a third of a
 * degree wide), and its ground and stones on the way down to it. `eye`: where the camera stands.
 */
export function worldsAhead(eye: T.Vector3): T.Object3D[] {
  if (!worldObjects) return [];
  const near = moonViews.map(v => ({v, away: eye.distanceTo(v.globe.position) / v.moon.radius}));
  return [
    ...farWorlds().filter(o => o.visible),
    ...near.filter(n => n.away < 350).map(n => n.v.globe),
    ...near.filter(n => n.away < 12).map(n => n.v.patch),
    ...(rocks && near.some(n => n.away < 3) ? [rocks.mesh] : [])
  ];
}
/** Brings the moons to where they are now, turned as they are. */
/** Farther off (m) no globe is more than a point, which the sky draws. */
const FAR_GLOBE = 5e8;
function placeMoons(time: number): void {
  for (const {moon, globe, under, patch} of moonViews) {
    globe.position.copy(bodyState(moon, time).position);
    globe.quaternion.copy(surfaceOrientation(time, moon));
    if (under) patch.quaternion.copy(globe.quaternion);
  }
}
let rocks: MoonRocks | null = null;
const rockEye = new T.Vector3(),
  rockCraft = new T.Vector3();
/** Angular radius of the exact surface caps: beyond the horizon up to low orbit. */
const PATCH_EXTENT = 0.62,
  // The globe is cut out a little inside the cap's rim so the two overlap.
  PATCH_CUT = Math.cos(PATCH_EXTENT - 0.012);
/** How far the Moon's cap reaches from the craft in metres: to the farthest hills one sees from the ground. */
const MOON_CAP = 32000,
  /** On a small body the cap ends at this share of its radius, where the ground bends away. */
  capOf = (radius: number): number => Math.min(MOON_CAP, radius * 0.6);
/** The rings of a surface cap: their distances from the craft in metres, out to `extent`. */
function capRings(extent: number): number[] {
  const arcs: number[] = [];
  // The far rings draw the horizon seen from altitude, and beyond 4 km from the craft they carry the
  // distant relief, read at the mesh's own spacing (see reliefParsGLSL, which these numbers are shared with).
  for (
    let arc = 30;
    arc < extent;
    arc += Math.min(arc * (arc < CAP_FINE_FROM ? CAP_COARSE_GROWTH : CAP_GROWTH), CAP_RING_MAX)
  )
    arcs.push(arc);
  arcs.push(extent);
  return arcs;
}
/**
 * A cap of the sphere of `radius` centred on its top at the origin, as rings that widen with distance:
 * a few centimetres from the true sphere under the craft (the globes' facets sag by tens of metres
 * there), and round to the horizon.
 */
function surfaceCap(radius: number, extent: number): T.BufferGeometry {
  const spokes = CAP_SPOKES,
    arcs = capRings(extent);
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
/** The campus on its way into the world, a piece at a time while no flight needs it. */
let placingCampus: Generator<void, void, void> | null = null;
function* placing(site: T.Group, runway: T.Group, model: T.Group): Generator<void, void, void> {
  yield* addingPadBuildings(site, model);
  yield;
  addRunwayHangar(runway, model);
  campus = 'added';
  placingCampus = null;
}
/** A flight begins: what is left of it at once, behind the veil. */
function finishCampus(): void {
  while (placingCampus && !placingCampus.next().done);
}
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
      const work = placing(site, runway, model);
      placingCampus = work;
      if (state.flight) finishCampus();
      else
        idleWork(left => {
          do if (placingCampus !== work || work.next().done) return true;
          while (left() > 0);
          return false;
        });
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
    placeMoons(time);
    addCampus();
    finishCampus();
    return;
  }
  // Whatever buildTestWorldStep has not built yet, in one go.
  building ??= worldStages(time);
  while (!building.next().done);
  building = undefined;
  finishCampus();
  placeMoons(time);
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
  scorch = null;
  testWorld.add(groundFacilities);
  const tier = mainRenderQuality().tier;
  planetMaterial = surfaceMaterial({tier, globe: true});
  planetGlobe = new T.Mesh(new T.SphereGeometry(PLANET.radius, 256, 128), planetMaterial);
  planetGlobe.layers.set(1);
  planetGlobe.position.copy(center);
  testWorld.add(planetGlobe);
  yield;
  patchMaterial = surfaceMaterial({tier, relief: true});
  surfacePatch = new T.Mesh(surfaceCap(PLANET.radius, PATCH_EXTENT * PLANET.radius), patchMaterial);
  yield;
  const scenery = new FlightScenery(testWorld, tier);
  state.flightScenery = scenery;
  moonViews.length = 0;
  for (const moon of WORLDS) {
    const globeMaterial = moonMaterial({tier, ground: true, moon}),
      patchMaterial = moonMaterial({tier, relief: true, moon}),
      solid = moon.surface.look === 'red',
      ground = solid
        ? solidGround(moon.radius, globeMaterial, azukiHeight, HIGHEST, SOLID_EDGES[tier])
        : bodyGround(
            // (of the clouded planet one sees the cloud)
            moon.radius + (moon.surface.look === 'cloud' ? CLOUD.top : 0),
            globeMaterial,
            moon.surface.highest
          ),
      globe = ground.mesh,
      under =
        moon.surface.look === 'cloud'
          ? solidGround(moon.radius, patchMaterial, oboroHeight, OBORO_HIGHEST, SOLID_EDGES[tier], 1)
          : null,
      patch = under?.mesh ?? new T.Mesh(surfaceCap(moon.radius, capOf(moon.radius)), patchMaterial);
    globe.layers.set(1);
    globe.renderOrder = 6;
    globe.receiveShadow = solid;
    patch.receiveShadow = true;
    patch.frustumCulled = false;
    patch.visible = false;
    patch.renderOrder = 5;
    scenery.track(globeMaterial, patchMaterial);
    moonViews.push({
      moon,
      ground,
      under,
      globe,
      globeMaterial,
      patch,
      patchMaterial,
      rings: capRings(capOf(moon.radius)),
      cap: null
    });
    testWorld.add(globe, patch);
    yield;
  }
  placeMoons(time);
  surfacePatch.receiveShadow = true;
  surfacePatch.frustumCulled = false;
  // The ground under the camera is drawn after the scenery that stands on it: three.js sorts opaque
  // objects by the distance of their origin, and these would otherwise be shaded under the whole pad
  // (1 ms on the pad with the reversed depth buffer; see scene-depth.ts).
  surfacePatch.renderOrder = planetGlobe.renderOrder = 5;
  testWorld.add(surfacePatch);
  yield;
  rocks = moonRocks(tier, MOON_NOISE_FRAME);
  if (rocks) testWorld.add(rocks.mesh);
  yield;
  // (Where the land is, for the grass: some rows at a time.)
  while (!landMaskRows(4)) yield;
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
/** Whether the world of the flights has been built. */
export const worldStands = (): boolean => !!worldObjects;
/** Idle-time preparation for the first flight, safe to call every frame from the workshop. */
export const warmFlightWorld = (): void => {
  warmNoise();
  warmGroundTextures();
  warmFoliageAtlas();
  warmLandMask();
  warmFlightWoods();
};
/** The marks that grains have left on home (scorch-view.ts); made with the world. */
let scorch: ScorchView | null = null;
/** Nearer than this to the centre (m), grains aboard could reach it. */
const REACHES = 2e5;
const carriesGrains = (f: Flight): boolean =>
  fleet(f).some(v => v.parts.some(p => usesGrains(p) && (v.fuel.get(p.id) ?? 0) > 0));
let grainParts: Flight['parts'] | null = null,
  grainsAboard = false;
function markScorch(f: Flight): void {
  // (The campus comes into the world a piece at a time.)
  if (campus !== 'added') return;
  if (grainParts !== f.parts) {
    grainParts = f.parts;
    grainsAboard = carriesGrains(f);
  }
  const {tier} = mainRenderQuality();
  scorch ??= new ScorchView(
    groundFacilities,
    tier,
    objects => {
      const {pipeline, camera, scene} = sceneCore(),
        group = new T.Group();
      for (const o of objects) group.add(o);
      return pipeline.compileAsync(group, camera, scene);
    },
    {
      burn: burnt => {
        for (const material of [planetMaterial, patchMaterial]) scorchGround(material, burnt);
      },
      ahead: () =>
        [
          {like: planetGlobe, material: surfaceMaterial({tier, globe: true})},
          {like: surfacePatch, material: surfaceMaterial({tier, relief: true})}
        ].map(({like, material}) => {
          scorchGround(material, true);
          const mesh = new T.Mesh(like.geometry, material);
          mesh.receiveShadow = like.receiveShadow;
          return mesh;
        })
    }
  );
  scorch.update(f, grainsAboard && f.pos.distanceTo(center) < PLANET.radius + REACHES);
}
export function updateWorldGeometry() {
  const fl = currentFlight(),
    o = fl.orbit || bodyOrbitState(flightCenter(), fl.vel, fl.universalTime);
  placeMoons(fl.universalTime);
  groundFacilities.quaternion.copy(surfaceOrientation(fl.universalTime));
  groundFacilities.position.copy(center);
  markScorch(fl);
  const up = bodyUp(fl.pos, fl.universalTime);
  // The cap of the body the craft belongs to follows the craft; that body's globe steps aside under it,
  // and is not drawn at all while the cap reaches past the eye's horizon (low and near the craft).
  const {camera} = sceneCore(),
    eye = camera.position,
    own = o.bodyId === 'planet';
  surfacePatch.visible = own;
  setSurfacePatch(planetMaterial, own ? up : null, PATCH_CUT);
  planetGlobe.visible = eye.distanceTo(center) < FAR_GLOBE;
  if (own) {
    placeCap(surfacePatch, up, o.body.radius, o.center);
    const height = eye.distanceTo(o.center) - o.body.radius;
    planetGlobe.visible = !(
      height > -1000 &&
      eye.distanceTo(surfacePatch.position) + Math.sqrt(2 * o.body.radius * Math.max(height, 0)) <
        0.8 * PATCH_EXTENT * o.body.radius
    );
  }
  if (rocks) rocks.mesh.visible = false;
  for (const view of moonViews) updateMoonGround(view, view.moon.id === o.bodyId ? up : null, fl.pos, camera);
}
function placeCap(cap: T.Mesh, up: T.Vector3, radius: number, center: T.Vector3) {
  cap.position.copy(up).multiplyScalar(radius).add(center);
  cap.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), up);
}
/** Picks the moons' ground anew for another eye at the camera's place (place-environment.ts). */
export function viewMoonGround(eye: T.PerspectiveCamera): void {
  for (const {ground, under, globe, patch, cap} of moonViews) {
    if (globe.visible) ground.view(eye, globe.position, cap);
    if (under && patch.visible) under.view(eye, globe.position);
  }
}
const moonEye = new T.Vector3(),
  moonBack = new T.Quaternion();
/**
 * A moon: its standing ground (body-ground.ts) and, near it, the cap under the craft (`up` is null while the
 * craft belongs to the planet). The cap is exact where the craft stands and carries the fine shapes, but what
 * it draws far off slides; so it draws in from a hundred metres up, and from two kilometres it is gone.
 */
function updateMoonGround(
  view: MoonView,
  up: T.Vector3 | null,
  craft: T.Vector3,
  camera: T.PerspectiveCamera
) {
  const {moon, ground, globe, globeMaterial, patch, patchMaterial, rings: moonRings} = view,
    center = globe.position,
    height = craft.distanceTo(center) - moon.radius,
    eyeHeight = camera.position.distanceTo(center) - moon.radius;
  if (eyeHeight > FAR_GLOBE) {
    patch.visible = globe.visible = false;
    return;
  }
  // A solid ground is one mesh from the feet of a craft to the horizon.
  if (moon.surface.look === 'red') {
    view.cap = null;
    patch.visible = false;
    ground.view(camera, center);
    if (rocks && up) {
      rocks.mesh.visible = true;
      rocks.view(
        rockEye.copy(camera.position).sub(center),
        rockCraft.copy(flightCenter()).sub(center),
        moon,
        globe.quaternion
      );
    }
    return;
  }
  // The top of its cloud; from just above that the dome paints all there is to see, the ground too.
  if (moon.surface.look === 'cloud') {
    view.cap = null;
    patch.visible = false;
    if (eyeHeight > CLOUD_ALONE) ground.view(camera, center);
    else globe.visible = false;
    if (view.under && eyeHeight < CLOUD_GROUND_FROM) view.under.view(camera, center);
    if (rocks && up && eyeHeight < CLOUD_GROUND_FROM) {
      rocks.mesh.visible = true;
      rocks.view(
        rockEye.copy(camera.position).sub(center),
        rockCraft.copy(flightCenter()).sub(center),
        moon,
        globe.quaternion
      );
    }
    return;
  }
  let ring = -1;
  if (up) {
    const reach = capOf(moon.radius) * Math.max(0, 1 - Math.max(0, height - 100) / 2400) ** 2.5;
    while (ring + 1 < moonRings.length && moonRings[ring + 1] <= reach) ring++;
    if (moonRings[Math.max(ring, 0)] < 300) ring = -1;
  }
  const edge = ring < 0 ? 0 : moonRings[ring];
  view.cap = up && edge ? {up, reach: edge - 1400} : null;
  patch.visible = ring >= 0;
  if (up && ring >= 0) {
    placeCap(patch, up, moon.radius, center);
    // A fan of three indices a spoke, then six to each ring.
    patch.geometry.setDrawRange(0, CAP_SPOKES * (3 + 6 * ring));
  }
  if (rocks && up) {
    rocks.mesh.visible = true;
    rocks.view(
      rockEye.copy(camera.position).sub(center),
      rockCraft.copy(flightCenter()).sub(center),
      moon,
      globe.quaternion
    );
  }
  setMoonRelief(
    [globeMaterial, patchMaterial],
    moonEye
      .copy(camera.position)
      .sub(center)
      .applyQuaternion(moonBack.copy(globe.quaternion).invert())
      .normalize(),
    eyeHeight,
    height,
    // (what lies well under the cap is not drawn at all)
    ground.view(camera, center, view.cap)
  );
  setMoonCap(globeMaterial, up, edge);
  // From the ground itself the cap holds all there is to see, the tops of hills beyond the horizon included.
  if (edge && Math.sqrt(2 * moon.radius * Math.max(eyeHeight, 0)) + 26000 < edge - 1400)
    globe.visible = false;
}
