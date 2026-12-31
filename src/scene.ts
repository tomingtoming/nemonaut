import {fixedToInertial, overWater} from './surface-frame.js';
import {PLANET} from './planet.js';
// 3D scene core: renderer, scene, camera, orbit controls, lights, the
// top-level groups, the editor markers and overlays, the registry of part objects and the camera framing.
// No import-time scene creation: app.ts calls the create* functions at the places where these objects were
// created before, so the creation order (and the order of the scene's children) is unchanged.
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {TransformControls} from 'three/addons/controls/TransformControls.js';
import {
  flightFrameOffset,
  flightViewDistance,
  flightViewOffset,
  setOrbitUp,
  sceneMouseButtons
} from './camera-up.js';
import {SUNLIGHT, faceSun} from './sunlight.js';
import {bodyView, bodyViewOffset, highOver} from './body-view.js';
import {groundHeight} from './terrain.js';
import {chaseOffset, wayAhead, onRoad} from './chase-view.js';
import {behindDistance, behindView, pilotAxes, viewRound} from './behind-view.js';
import {bodyAltitude, bodyUp, referenceBody} from './celestial.js';
import {workshopFrame, type WorkshopFrame} from './workshop-layout.js';
import {centreView} from './workshop-centre.js';
import {freeMiddle, freeView} from './workshop-free-view.js';
import {OPENING_VIEW} from './workshop-camera.js';
import {state} from './app-state.js';
import {flightCenter} from './current-flight.js';
import {followed, viewPoint} from './view-point.js';
import {
  renderQuality,
  tierOverride,
  defaultTier,
  setContentTier,
  type RenderQuality
} from './render-quality.js';
import {RenderPipeline, supportedTier, reversedDepthFor, gameToneMapping} from './render-pipeline.js';
import {setMainDepthEncoding} from './scene-depth.js';
import {installSpecularFilter} from './specular-filter.js';
import {installViewSpaceShadows, viewSpaceShadow} from './flight-shadows.js';
import {isTouchDevice} from './touch-device.js';
import {hangarEnvironment, renewHangarEnvironment} from './hangar-environment.js';
import {PartOutline} from './part-outline.js';
export type SceneCore = {
  canvas: HTMLCanvasElement;
  viewport: HTMLElement;
  renderer: T.WebGLRenderer;
  /** Draws the scene: every frame goes through pipeline.render(scene, camera), not renderer.render. */
  pipeline: RenderPipeline;
  scene: T.Scene;
  camera: T.PerspectiveCamera;
  controls: OrbitControls;
  ambient: T.HemisphereLight;
  sun: T.DirectionalLight;
  bay: T.Group;
  testWorld: T.Group;
  craftRoot: T.Group;
  markers: T.Group;
};
export type EditorMarkers = {
  aeroMarker: T.Mesh<T.SphereGeometry, T.MeshBasicMaterial>;
  comMarker: T.Mesh<T.SphereGeometry, T.MeshBasicMaterial>;
  gizmo: TransformControls;
};
export type SelectionOverlays = {
  highlight: T.BoxHelper;
  placementCopies: T.Group;
  partHover: T.BoxHelper;
  /** The part that the one being placed, or just placed, stands in. */
  clash: T.BoxHelper;
};
/** Part id → its object under craftRoot (filled by rebuild and by the flight). */
export const objects = new Map<string, T.Object3D>();
/** So far (px) a pressed pointer moves before it is a drag of the view. */
const DRAGGED = 4;
/** The point the camera follows in flight. */
export const flightFocus = new T.Vector3();
let base: {
    canvas: HTMLCanvasElement;
    renderer: T.WebGLRenderer;
    scene: T.Scene;
    pipeline: RenderPipeline;
  } | null = null,
  core: SceneCore | null = null,
  editor: EditorMarkers | null = null,
  selection: SelectionOverlays | null = null;
/** Whether a press in the workshop starts on empty space (workshop-place.ts answers; camera-up.ts). */
let emptyPress: (e: PointerEvent) => boolean = () => false;
export function setEmptyPressTest(test: (e: PointerEvent) => boolean): void {
  emptyPress = test;
}
/** Renderer and scene (first part of the set-up; app.ts then creates the failure visuals). */
export function createRenderer(canvas: HTMLCanvasElement) {
  const touch = isTouchDevice(),
    tier = supportedTier(tierOverride(location.search) ?? defaultTier(touch)),
    quality = renderQuality(touch, devicePixelRatio, 'main', tier);
  setContentTier(tier);
  // Depth: reversed float on the HDR tiers where the browser can (hidden fragments are then rejected before
  // they are shaded: on the pad a pixel is covered nine times over), logarithmic otherwise. See scene-depth.ts.
  const reversed = reversedDepthFor(tier, location.search);
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: quality.antialias,
    logarithmicDepthBuffer: !reversed,
    reversedDepthBuffer: reversed
  });
  setMainDepthEncoding(renderer.capabilities.reversedDepthBuffer ? 'reversed' : 'log');
  if (renderer.capabilities.reversedDepthBuffer) {
    // Polygon offsets never worked in this view: the logarithmic buffer's gl_FragDepth overwrites the
    // offset depth. They stay switched off here, so both depth paths draw the same picture (the skirts
    // around the paving would otherwise climb over the taxiway).
    const gl = renderer.getContext(),
      offset = gl.polygonOffset.bind(gl);
    gl.polygonOffset = () => offset(0, 0);
  }
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = shadowMapType(quality);
  renderer.toneMapping = gameToneMapping(location.search, tier);
  renderer.toneMappingExposure = 1.0;
  const scene = new T.Scene();
  scene.background = new T.Color('#293c49');
  scene.fog = new T.Fog('#293c49', 55, 135);
  base = {canvas, renderer, scene, pipeline: new RenderPipeline(renderer, quality, true)};
  return base;
}
/** three.js shadow filter for a render quality. */
const shadowMapType = (quality: RenderQuality): T.ShadowMapType =>
  quality.shadowType === 'pcf' ? T.PCFShadowMap : T.PCFSoftShadowMap;
/** Quality in effect for the main renderer: tier and knobs (the thumbnail renderer follows it). */
export function mainRenderQuality(): RenderQuality {
  const quality = base?.pipeline.quality ?? assumed;
  if (!quality) throw Error('描画器がまだ作られていません');
  return quality;
}
let assumed: RenderQuality | null = null;
/** The quality to build parts for where there is no renderer: tests of what they cost. */
export function assumeQuality(quality: RenderQuality) {
  assumed = quality;
}
/** Camera, controls, environment, lights and the top-level groups. */
export function createView(viewport: HTMLElement): SceneCore {
  if (!base) throw Error('描画器がまだ作られていません');
  const {canvas, renderer, scene, pipeline} = base,
    quality = pipeline.quality;
  const camera = new T.PerspectiveCamera(40, 1, 0.05, 50000000);
  camera.position.set(10, 7, 12);
  camera.layers.enable(1);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 2, 0);
  controls.enableDamping = true;
  controls.minDistance = 2;
  controls.maxDistance = 80;
  controls.mouseButtons = sceneMouseButtons(false);
  // Chosen as each button goes down, before OrbitControls (a listener on the canvas itself) reads it.
  window.addEventListener(
    'pointerdown',
    e => {
      if (e.target === canvas)
        controls.mouseButtons = sceneMouseButtons(
          !!state.flight,
          e.shiftKey || e.ctrlKey || e.metaKey,
          !state.flight && emptyPress(e)
        );
    },
    true
  );
  const held = new Map<number, number>();
  // The view the player turns is his: the game leaves it alone (body-view.ts).
  canvas.addEventListener('pointermove', e => {
    if (!state.flight || !e.buttons) return;
    bodyView.turned(performance.now());
    // Two fingers bring the view nearer; it goes on behind the craft. A trembling press does not end it either.
    held.set(e.pointerId, (held.get(e.pointerId) ?? 0) + Math.abs(e.movementX) + Math.abs(e.movementY));
    if (held.size > 1 || (held.get(e.pointerId) ?? 0) < DRAGGED) return;
    viewRound.turned();
    if (behindView.following) behindView.release();
  });
  for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const)
    window.addEventListener(
      type,
      e => {
        if (type === 'pointerdown' && e.target === canvas) held.set(e.pointerId, 0);
        else held.delete(e.pointerId);
      },
      true
    );
  let hangar = hangarEnvironment(renderer);
  scene.environment = hangar;
  // The hall's map is lost with the WebGL context; rebuilt when the context comes back.
  canvas.addEventListener('webglcontextrestored', () => {
    const lost = hangar;
    hangar = renewHangarEnvironment(renderer, lost);
    if (scene.environment === lost) scene.environment = hangar;
  });
  const ambient = new T.HemisphereLight('#c7e8ff', '#414346', 0.9);
  scene.add(ambient);
  if (quality.tier !== 'low') installSpecularFilter();
  installViewSpaceShadows(quality.tier === 'high' ? 'soft' : quality.tier === 'medium' ? 'box' : 'stock');
  const sun = new T.DirectionalLight('#fff0d8', 2.4);
  sun.position.set(12, 24, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  Object.assign(sun.shadow.camera, {left: -18, right: 18, top: 18, bottom: -18, near: 0.1, far: 100});
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  scene.add(sun.target);
  viewSpaceShadow(sun, camera);
  const bay = new T.Group(),
    testWorld = new T.Group(),
    craftRoot = new T.Group(),
    markers = new T.Group();
  scene.add(bay, testWorld, craftRoot, markers);
  // Workshop-only studio lights: a cool fill from the camera's left and a cool rim from behind (the door's
  // daylight). `sun` is the warm key and the only shadow caster. workshop-bay.ts sets their intensity and
  // takes them out of the light list in flight.
  const fill = new T.DirectionalLight('#9fc3e6', 0.55),
    rim = new T.DirectionalLight('#bfe0ff', 1.5);
  fill.name = 'workshopFill';
  rim.name = 'workshopRim';
  fill.position.set(-14, 9, 10);
  rim.position.set(-9, 13, -18);
  scene.add(fill, rim);
  testWorld.visible = false;
  core = {
    canvas,
    viewport,
    renderer,
    pipeline,
    scene,
    camera,
    controls,
    ambient,
    sun,
    bay,
    testWorld,
    craftRoot,
    markers
  };
  return core;
}
export function sceneCore(): SceneCore {
  if (!core) throw Error('3D表示がまだ作られていません');
  return core;
}
/** Aerodynamic-centre and centre-of-mass markers and the transform gizmo. */
export function createEditorMarkers(): EditorMarkers {
  const {scene, camera, canvas} = sceneCore();
  const aeroMarker = new T.Mesh(
    new T.SphereGeometry(0.13, 16, 12),
    new T.MeshBasicMaterial({color: '#55dce8', depthTest: false})
  );
  aeroMarker.renderOrder = 10;
  aeroMarker.visible = false;
  scene.add(aeroMarker);
  const comMarker = new T.Mesh(
    new T.SphereGeometry(0.13, 16, 12),
    new T.MeshBasicMaterial({color: '#e7cf4c', depthTest: false})
  );
  comMarker.renderOrder = 10;
  comMarker.visible = false;
  scene.add(comMarker);
  const gizmo = new TransformControls(camera, canvas);
  scene.add(gizmo.getHelper());
  gizmo.setSize(0.8);
  gizmo.setSpace('local');
  editor = {aeroMarker, comMarker, gizmo};
  return editor;
}
export function editorMarkers(): EditorMarkers {
  if (!editor) throw Error('編集用の表示がまだ作られていません');
  return editor;
}
/** Selection box, symmetry placement copies and the hover box. */
export function createSelectionOverlays(): SelectionOverlays {
  const {scene, craftRoot} = sceneCore();
  // Silhouette outlines, not boxes (see part-outline.ts). Colours stay below 1, so they do not bloom.
  const highlight = new PartOutline(new T.Object3D(), '#ffab4a');
  highlight.visible = false;
  scene.add(highlight);
  const placementCopies = new T.Group();
  scene.add(placementCopies);
  const partHover = new PartOutline(craftRoot, '#7fe8c4');
  partHover.visible = false;
  scene.add(partHover);
  const clash = new PartOutline(craftRoot, '#ff9a2e');
  clash.visible = false;
  scene.add(clash);
  selection = {highlight, placementCopies, partHover, clash};
  return selection;
}
export function selectionOverlays(): SelectionOverlays {
  if (!selection) throw Error('選択表示がまだ作られていません');
  return selection;
}
export const mat = (c: T.ColorRepresentation, metal = 0.1, rough = 0.7) =>
  new T.MeshStandardMaterial({color: c, metalness: metal, roughness: rough});
export function box(parent: T.Object3D, size: T.Vector3Tuple, pos: T.Vector3Tuple, material: T.Material) {
  const m = new T.Mesh(new T.BoxGeometry(...size), material);
  m.position.set(...pos);
  m.receiveShadow = true;
  m.castShadow = true;
  parent.add(m);
  return m;
}
export function partObject(id: string): T.Object3D {
  const o = objects.get(id);
  if (!o) throw Error('部品の表示が見つかりません: ' + id);
  return o;
}
export function setCameraUp(up: T.Vector3) {
  const {controls} = sceneCore();
  setOrbitUp(controls, up);
}
// Haze of the hall: a little lighter and bluer than its dark walls, so distance reads as depth.
const workshopFogColor = new T.Color('#111a21');
/** The workshop's fog from `near` to `far`: the scene's fog is moved when it is already the workshop's. */
export function setWorkshopFog(near: number, far: number) {
  const {scene} = sceneCore(),
    fog = scene.fog;
  if (fog instanceof T.Fog && fog.color.equals(workshopFogColor)) {
    fog.near = near;
    fog.far = far;
  } else scene.fog = new T.Fog(workshopFogColor, near, far);
}
export function resize() {
  const {viewport, renderer, camera} = sceneCore();
  const w = viewport.clientWidth,
    h = viewport.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
/** An exhaust plume (engine-plume.ts) or anything under one: not part of the craft's outline. */
function isPlume(object: T.Object3D): boolean {
  for (let o: T.Object3D | null = object; o; o = o.parent) if ('nominalThrust' in o.userData) return true;
  return false;
}
/** Pixels kept free above and below the craft. */
const HANDLE_ROOM = 34;
/** Where an empty hall is looked at: the room the first part and its neighbours will take. */
const EMPTY_ROOM = {
  vab: new T.Box3(new T.Vector3(-1.8, 0, -1.8), new T.Vector3(1.8, 6.4, 1.8)),
  sph: new T.Box3(new T.Vector3(-2.4, 0.4, -2.8), new T.Vector3(2.4, 3.8, 2.8))
};
/** The view of the whole craft in the workshop from a direction, clear of the panels. */
export function workshopShot(direction: T.Vector3): {
  target: T.Vector3;
  position: T.Vector3;
  fit: WorkshopFrame;
} {
  const {camera, craftRoot, viewport} = sceneCore(),
    bounds = new T.Box3().setFromObject(craftRoot);
  if (bounds.isEmpty())
    bounds
      .copy(state.bayMode === 'sph' ? EMPTY_ROOM.sph : EMPTY_ROOM.vab)
      .translate(new T.Vector3(0, state.workshopFloor, 0));
  // The panels leave a part of the picture free: the craft fits into that.
  const {clientWidth: w, clientHeight: h} = viewport,
    free = freeMiddle(freeView(), w, h),
    // (Room for the handles that stand off the ends of a selected part.)
    wide = Math.max(0.2, free.wide - (w ? 24 / w : 0)),
    high = Math.max(0.2, free.high - (h ? (2 * HANDLE_ROOM) / h : 0)),
    half = Math.tan(T.MathUtils.degToRad(camera.fov) / 2),
    fit = workshopFrame(
      bounds,
      2 * T.MathUtils.radToDeg(Math.atan(half * high)),
      (camera.aspect * wide) / high
    );
  if (!fit) throw Error('組立棟の視点を決められません');
  const target = fit.target.clone(),
    toEye = direction.clone().normalize();
  // No farther than the box needs from this side: the sphere round it leaves a long craft small.
  const right = new T.Vector3(0, 1, 0).cross(toEye);
  if (right.lengthSq() < 1e-4) right.set(0, 0, -1);
  right.normalize();
  const up = toEye.clone().cross(right),
    corner = new T.Vector3();
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    corner
      .set(
        i & 1 ? bounds.max.x : bounds.min.x,
        i & 2 ? bounds.max.y : bounds.min.y,
        i & 4 ? bounds.max.z : bounds.min.z
      )
      .sub(target);
    distance = Math.max(
      distance,
      corner.dot(toEye) + Math.abs(corner.dot(up)) / (half * high),
      corner.dot(toEye) + Math.abs(corner.dot(right)) / (half * camera.aspect * wide)
    );
  }
  distance = Math.min(fit.distance, Math.max(6, distance * 1.12));
  return {target, position: target.clone().addScaledVector(toEye, distance), fit};
}
/** Frames the craft: in the workshop from the opening view, in flight from where it is best seen. */
export function frame() {
  const {camera, controls, craftRoot} = sceneCore();
  behindView.clear();
  setCameraUp(state.flight ? bodyUp(flightCenter(), state.flight.universalTime) : new T.Vector3(0, 1, 0));
  if (!state.flight) {
    // (The line of sight stands in the middle of the free part: workshop-centre.ts.)
    centreView(camera, sceneCore().viewport, true);
    const {target, position, fit} = workshopShot(new T.Vector3(...OPENING_VIEW));
    controls.maxDistance = fit.maxDistance;
    setWorkshopFog(fit.fogNear, fit.fogFar);
    controls.target.copy(target);
    camera.position.copy(position);
    controls.update();
    return;
  }
  const bounds = new T.Box3();
  craftRoot.updateWorldMatrix(true, true);
  for (const p of state.flight.parts) {
    const object = objects.get(p.id);
    if (object) bounds.expandByObject(object);
  }
  // (Of a craft that is gone the place is looked at: gone.ts.)
  if (!state.flight.parts.length) bounds.setFromCenterAndSize(state.flight.pos, new T.Vector3(12, 12, 12));
  if (bounds.isEmpty()) return;
  const fit = workshopFrame(bounds, camera.fov, camera.aspect);
  if (!fit) return;
  followed.settle();
  flightFocus.copy(viewPoint(state.flight));
  const up = bodyUp(flightCenter(), state.flight.universalTime),
    water =
      overWater(flightFocus, state.flight.universalTime) &&
      bodyAltitude(flightFocus, state.flight.universalTime) <= fit.distance,
    // A rover, a boat, an aircraft: seen from behind, with its way ahead in the picture (chase-view.ts).
    ahead = wayAhead(state.flight);
  if (water && !ahead) {
    controls.target.copy(fit.target);
    camera.position.copy(fit.target).add(flightFrameOffset(fit.distance, up, true));
    controls.update();
    return;
  }
  // The craft alone (no exhaust plume), measured along the local vertical and across it.
  const upright = new T.Quaternion().setFromUnitVectors(up, new T.Vector3(0, 1, 0)),
    craft = new T.Box3(),
    part = new T.Box3(),
    corner = new T.Vector3();
  for (const p of state.flight.parts)
    objects.get(p.id)?.traverseVisible(o => {
      if (!(o instanceof T.Mesh) || isPlume(o)) return;
      o.geometry.boundingBox ?? o.geometry.computeBoundingBox();
      if (!o.geometry.boundingBox) return;
      part.copy(o.geometry.boundingBox);
      for (let i = 0; i < 8; i++)
        craft.expandByPoint(
          corner
            .set(
              i & 1 ? part.max.x : part.min.x,
              i & 2 ? part.max.y : part.min.y,
              i & 4 ? part.max.z : part.min.z
            )
            .applyMatrix4(o.matrixWorld)
            .applyQuaternion(upright)
        );
    });
  if (craft.isEmpty()) return;
  const size = craft.getSize(new T.Vector3()),
    distance = flightViewDistance(size.y, Math.hypot(size.x, size.z), camera.fov, camera.aspect);
  controls.target.copy(flightFocus);
  // On the launch pad (within 40 m of the deck's middle) a small craft gets the pad's own view.
  const onPad =
    fixedToInertial(new T.Vector3(0, PLANET.radius, 0), state.flight.universalTime).distanceTo(flightFocus) <
    40;
  bodyView.framed();
  faceSun(flightFocus, state.flight.universalTime);
  const body = referenceBody(flightFocus, state.flight.universalTime),
    altitude = bodyAltitude(flightFocus, state.flight.universalTime, body);
  camera.position
    .copy(controls.target)
    .add(
      highOver(body, altitude)
        ? bodyViewOffset(distance, up, body, altitude, SUNLIGHT)
        : ahead
          ? chaseOffset(distance, up, ahead, water || (onRoad(state.flight) && 'road'))
          : flightViewOffset(distance, up, SUNLIGHT, size.y, onPad)
    );
  controls.update();
}
/** The view from behind the craft, which then goes with it (behind-view.ts). */
export function lookFromBehind(): void {
  const {camera, controls} = sceneCore(),
    f = state.flight;
  if (!f) return;
  followed.settle();
  flightFocus.copy(viewPoint(f));
  controls.target.copy(flightFocus);
  behindView.start(f);
  // The loop puts the eye there before the next picture; it keeps the distance from here.
  const {ahead} = pilotAxes(f),
    time = f.universalTime,
    stand = (beside: boolean) =>
      camera.position
        .copy(flightFocus)
        .addScaledVector(ahead, -behindDistance(f, camera.fov, camera.aspect, beside)),
    body = referenceBody(flightFocus, time);
  // A rocket on the ground is seen from its side until it has climbed.
  if (
    bodyAltitude(stand(false), time, body) < groundHeight(camera.position, time, body) &&
    bodyAltitude(flightFocus, time, body) > 0
  )
    stand(true);
}
