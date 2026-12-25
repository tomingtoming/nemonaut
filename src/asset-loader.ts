// Part and scenery models: the loaded GLB scenes by part type, their bounds,
// and the start-up loading with the catalogue thumbnails. No import-time side effects: boot() in app.ts calls
// loadAssets() at the place where the models were loaded before.
import {openThumbnailCache, usableThumbnail} from './thumbnail-cache.js';
import {idleTurn} from './idle-work.js';
import {BUILD_ID} from './build-id.js';
import * as T from 'three';
import {compileReady} from './compile-ready.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS} from './catalog.js';
import {mainRenderQuality} from './scene.js';
import {hangarEnvironment} from './hangar-environment.js';
import {prepareFlex} from './engine-flex.js';
import {thumbnailEye, thumbnailScale} from './thumbnail-view.js';
import {fineModelUrl, hasTwoLevels, partModelUrl} from './hero-parts.js';
import {tunePartModel, type PartVariant} from './part-materials.js';
import type {DeckModel} from './skin-flightdeck.js';
/** Part type (or scenery name) → its loaded model; clone it, never add it to a scene directly. */
export const assets = new Map<string, T.Object3D>();
/** Part type → bounds of its model. */
export const assetBounds = new Map<string, T.Box3>();
// Kept apart from the models: Object3D.clone() copies userData through JSON, once per part visual.
const thumbnails = new Map<string, string>();
/** Part type → data URL of its catalogue thumbnail. */
export function assetThumbnail(type: string): string {
  return thumbnails.get(type) ?? THUMBNAIL_PLACEHOLDER;
}
/** A transparent pixel: what a catalogue card shows until its thumbnail has been rendered. */
export const THUMBNAIL_PLACEHOLDER =
  'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
export function assetModel(type: string): T.Object3D {
  const model = assets.get(type);
  if (!model) throw Error('部品モデルが見つかりません: ' + type);
  return model;
}
/** Backdrop of a thumbnail: lighter behind the part, the catalogue card's own colour at the edges. */
function thumbnailBackdrop(): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (!context) throw Error('部品画像の背景を描けません');
  const glow = context.createRadialGradient(48, 36, 2, 48, 34, 52);
  glow.addColorStop(0, '#51646f');
  glow.addColorStop(0.55, '#32434c');
  glow.addColorStop(1, '#1e2c33');
  context.fillStyle = glow;
  context.fillRect(0, 0, 96, 64);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}
/** How a part's materials depart from the recipes of their names. */
const variantOf = (type: string): PartVariant | null =>
  PARTS[type].screwBlades
    ? 'screw'
    : type === 'floodlight'
      ? 'lamp'
      : /^(radiator|dish)/.test(type)
        ? 'unpainted'
        : null;
/** Puts every node of a model that is a mesh itself into a group of its name: meshes of another level can join it. */
export function groupNodes(model: T.Object3D) {
  for (const node of [...model.children]) {
    if (!(node instanceof T.Mesh)) continue;
    const group = new T.Group();
    group.name = node.name;
    group.position.copy(node.position);
    node.position.set(0, 0, 0);
    node.name = '';
    model.add(group);
    group.add(node);
  }
}
const fineModels = new Map<string, T.Object3D | null>();
/** Fetches the detailed level of a hero part's model, once; what fails stays with the light one. */
export function requestFineModel(type: string) {
  const model = PARTS[type].model || type;
  if (fineModels.has(model)) return;
  fineModels.set(model, null);
  void new GLTFLoader()
    .loadAsync(fineModelUrl(model))
    .then(({scene}) => {
      tunePartModel(scene, true, variantOf(type));
      groupNodes(scene);
      prepareFlex(scene);
      fineModels.set(model, scene);
    })
    .catch((error: unknown) => console.warn('detailed model', model, error));
}
/** The detailed model of a part type, or null while it is not here. */
export const fineModel = (type: string): T.Object3D | null =>
  fineModels.get(PARTS[type].model || type) ?? null;
const deckWaits = new Map<DeckModel, (() => void)[]>();
/**
 * What stands behind the panes of a flight deck (skin-flightdeck.ts), for `use` as soon as it is here: at once, or when
 * it has been fetched, which the first craft with such a nose asks for. Without it the deck stays empty.
 */
export function withFlightDeck(name: DeckModel, use: () => void, fetches = true) {
  if (assets.has(name)) return use();
  if (!fetches) return;
  const waits = deckWaits.get(name);
  if (waits) {
    waits.push(use);
    return;
  }
  deckWaits.set(name, [use]);
  const fine = mainRenderQuality().tier === 'high';
  void new GLTFLoader()
    .loadAsync(`./assets/parts/${name}${fine ? '' : '.lod1'}.glb`)
    .then(({scene}) => {
      tunePartModel(scene, fine);
      assets.set(name, scene);
      for (const wait of deckWaits.get(name)?.splice(0) ?? []) wait();
    })
    .catch((error: unknown) => console.warn('flight deck', error));
}
/**
 * Loads every part and scenery model. `onProgress` is called with the number of models loaded so far and
 * the total. The catalogue thumbnails are rendered later, by renderThumbnails().
 */
export async function loadAssets(onProgress: (done: number, total: number) => void = () => {}) {
  const loader = new GLTFLoader(),
    clearcoat = mainRenderQuality().tier === 'high',
    types = Object.keys(PARTS),
    total = types.length + 8;
  let done = 0;
  const count = () => onProgress(++done, total);
  await Promise.all(
    types.map(async type => {
      const gltf = await loader.loadAsync(partModelUrl(PARTS[type].model || type));
      tunePartModel(gltf.scene, clearcoat, variantOf(type));
      if (hasTwoLevels(PARTS[type].model || type)) {
        groupNodes(gltf.scene);
        prepareFlex(gltf.scene);
      }
      assets.set(type, gltf.scene);
      assetBounds.set(type, new T.Box3().setFromObject(gltf.scene));
      count();
    })
  );
  for (const name of ['engine-bay', 'intake-face']) {
    // (Lane E: nine engines have nine boots: below `high` each is a sixth of the triangles.)
    const light = name === 'engine-bay' && mainRenderQuality().tier !== 'high' ? '.lod1' : '';
    const {scene} = await loader.loadAsync(`./assets/parts/${name}${light}.glb`);
    tunePartModel(scene, clearcoat);
    assets.set(name, scene);
    count();
  }
  const shroud = await loader.loadAsync('./assets/parts/engine-shroud.glb');
  tunePartModel(shroud.scene, clearcoat);
  assets.set('engine-shroud', shroud.scene);
  count();
  const strut = await loader.loadAsync('./assets/parts/gear-strut.glb');
  tunePartModel(strut.scene, clearcoat);
  assets.set('gear-strut', strut.scene);
  count();
  const canopy = await loader.loadAsync('./assets/parts/parachute-open.glb');
  // Its materials are double sided in the model (the canopy is seen from below).
  tunePartModel(canopy.scene, clearcoat);
  assets.set('parachute-open', canopy.scene);
  count();
  await Promise.all(
    ['north', 'east'].map(async id => {
      const marker = await loader.loadAsync('./assets/scenery/survey-' + id + '.glb');
      assets.set('survey-' + id, marker.scene);
      count();
    })
  );
  const pad = await loader.loadAsync('./assets/scenery/launchpad.glb');
  assets.set('launchpad', pad.scene);
  count();
}
/**
 * The pixels of the renderer's canvas (top row first) without waiting for the GPU: they are copied into
 * a buffer on the GPU's side and fetched when it reports the copy done. Reading them directly (readPixels
 * into memory, drawImage or toBlob of the canvas) stops the page until the GPU has worked off everything
 * queued before it, the 3D view's frames included: a quarter of a second each on a busy GPU.
 */
async function readCanvas(renderer: T.WebGLRenderer, width: number, height: number): Promise<ImageData> {
  const gl = renderer.getContext();
  if (!(gl instanceof WebGL2RenderingContext)) throw Error('WebGL2');
  const buffer = gl.createBuffer(),
    bytes = new Uint8Array(width * height * 4);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes.length, gl.STREAM_READ);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  // Asked again and again, less often with time. A phone that links programs may be five seconds behind, and to take the wait then
  // stands the page still for all of the rest of it: only after half a minute without an answer.
  const asked = performance.now();
  for (let tries = 0; sync && performance.now() - asked < 30000; tries++) {
    await new Promise(resolve => setTimeout(resolve, tries < 50 ? 8 : 60));
    const status = gl.clientWaitSync(sync, 0, 0);
    if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED || status === gl.WAIT_FAILED)
      break;
  }
  gl.deleteSync(sync);
  if (gl.isContextLost()) throw Error('thumbnail context lost');
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.deleteBuffer(buffer);
  // WebGL's rows run bottom to top.
  const image = new ImageData(width, height),
    row = width * 4;
  for (let y = 0; y < height; y++)
    image.data.set(bytes.subarray((height - 1 - y) * row, (height - y) * row), y * row);
  return image;
}
/**
 * Fills the catalogue thumbnails after start-up: from the cache of this build where there is one, the
 * rest rendered one per free turn of the background work (idle-work.ts: never while the player's hands
 * are on the controls), read back and encoded as PNG without stopping the page, and stored for the next
 * visit. `onThumbnail` is called for each one so that a catalogue already on screen can swap its
 * placeholder.
 */
export async function renderThumbnails(
  onThumbnail: (type: string, url: string) => void = () => {},
  /** Which of the part types still without a picture to render next (the ones on screen first). */
  next: (missing: string[]) => string = missing => missing[0]
) {
  const cache = await openThumbnailCache(BUILD_ID + (mainRenderQuality().tier === 'high' ? ':h' : ':m'));
  // Entries are checked (decoded at the size rendered below) before use; a bad one is rendered again.
  const entries = [...cache.entries].filter(([type]) => Object.hasOwn(PARTS, type)),
    usable = await Promise.all(entries.map(([, image]) => usableThumbnail(image, 360, 240)));
  for (const [i, [type, image]] of entries.entries()) {
    if (!usable[i]) continue;
    const url = URL.createObjectURL(image);
    thumbnails.set(type, url);
    onThumbnail(type, url);
  }
  if (Object.keys(PARTS).every(type => thumbnails.has(type))) return;
  // Each step that costs more than a few milliseconds (the context, the environment map, the first
  // programs) gets a turn of its own.
  await idleTurn();
  // Rendered at twice the card's size, so the images stay crisp on dense screens.
  const thumbRenderer = new T.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
  thumbRenderer.setSize(360, 240);
  thumbRenderer.setPixelRatio(1);
  thumbRenderer.toneMapping = T.ACESFilmicToneMapping;
  thumbRenderer.toneMappingExposure = 1.3;
  // Product-shot lighting: the hall's environment (its softboxes draw the highlights), a strong warm key
  // from the camera's right so white paint comes out white, a cool rim from behind that separates dark
  // engines from the card, over a backdrop that glows behind the part and fades into the card's colour.
  await idleTurn();
  const ts = new T.Scene(),
    environment = hangarEnvironment(thumbRenderer),
    backdrop = thumbnailBackdrop();
  ts.environment = environment;
  ts.environmentIntensity = 1.6;
  ts.background = backdrop;
  ts.add(new T.HemisphereLight('#e4f0ff', '#56616c', 0.7));
  const light = new T.DirectionalLight('#fff3e0', 3.4);
  light.position.set(5, 7, 4);
  ts.add(light);
  const rim = new T.DirectionalLight('#9fd0ff', 3.2);
  rim.position.set(-5, 4, -6);
  ts.add(rim);
  const tc = new T.PerspectiveCamera(30, 1.5, 0.01, 400),
    tan = Math.tan(T.MathUtils.degToRad(tc.fov / 2)),
    toEye = new T.Vector3(),
    right = new T.Vector3(),
    up = new T.Vector3(),
    corner = new T.Vector3();
  // Three-quarter view; engines are seen from slightly below, so the bell's size and length show.
  const aim = (type: string) => {
    toEye.set(...thumbnailEye(type, !!PARTS[type].thrust)).normalize();
    right.crossVectors(new T.Vector3(0, 1, 0), toEye).normalize();
    up.crossVectors(toEye, right);
  };
  /** Distance at which the box just fills 88% of the frame from the aimed direction. */
  const fit = (b: T.Box3, center: T.Vector3) => {
    let distance = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).sub(center);
      const toward = corner.dot(toEye);
      distance = Math.max(
        distance,
        toward + Math.abs(corner.dot(up)) / (tan * 0.88),
        toward + Math.abs(corner.dot(right)) / (tan * tc.aspect * 0.88)
      );
    }
    return distance;
  };
  // Within a category the parts share a scale as far as legibility allows: a part is drawn at the
  // category's common scale, but never smaller than 1/1.3 of the frame, so small and large variants
  // read as such.
  const widest = new Map<string, number>();
  for (const [type, b] of assetBounds) {
    aim(type);
    const cat = PARTS[type].cat;
    widest.set(cat, Math.max(widest.get(cat) ?? 0, fit(b, b.getCenter(new T.Vector3()))));
  }
  const claimed = new Set<string>(),
    missing = () =>
      Object.keys(PARTS).filter(type => assets.has(type) && !thumbnails.has(type) && !claimed.has(type));
  /**
   * One line of work: takes the next part without a picture until none is left. Each has a sheet of its
   * own, kept in memory, not on the GPU: its PNG is then encoded without asking the GPU for the pixels.
   */
  const lane = async () => {
    const sheet = document.createElement('canvas');
    sheet.width = 360;
    sheet.height = 240;
    const card = sheet.getContext('2d', {willReadFrequently: true});
    if (!card) throw Error('部品画像を描けません');
    card.font = '600 18px sans-serif';
    card.textBaseline = 'middle';
    for (;;) {
      await idleTurn();
      const left = missing();
      if (!left.length) return;
      const picked = next(left),
        type = left.includes(picked) ? picked : left[0],
        clone = assetModel(type).clone(true);
      // The well a leg folds into is let into a wing or a hull: alone it is a box that hides the leg.
      const well = clone.getObjectByName('GearBay');
      if (well) well.removeFromParent();
      claimed.add(type);
      // Display only: long or thin parts are drawn shortened and thickened (thumbnail-view.ts).
      clone.scale.set(...thumbnailScale(PARTS[type].size));
      clone.updateMatrixWorld(true);
      const b = new T.Box3().setFromObject(clone),
        center = b.getCenter(new T.Vector3());
      aim(type);
      const own = fit(b, center),
        distance = Math.min(Math.max(own, widest.get(PARTS[type].cat) ?? own), own * 1.3),
        eye = center.clone().addScaledVector(toEye, distance);
      // A part seen for the first time needs its programs compiled for this renderer (tens of
      // milliseconds): done on the GPU's side while the page goes on, where the browser can.
      await compileReady(thumbRenderer, clone, tc, ts);
      await idleTurn();
      ts.add(clone);
      tc.position.copy(eye);
      tc.lookAt(center);
      thumbRenderer.render(ts, tc);
      ts.remove(clone);
      card.putImageData(await readCanvas(thumbRenderer, 360, 240), 0, 0);
      // Size is what tells siblings apart: a one-metre bar at the part's own scale and its diameter (or
      // its longest side) are drawn into the image.
      const metre = 240 / (2 * distance * tan),
        d = PARTS[type],
        diameters = (d.stackDiameters ?? []).filter((v): v is number => typeof v === 'number'),
        label = diameters.length
          ? '⌀' + [...new Set(diameters)].join('–') + ' m'
          : Math.max(...d.size).toFixed(Math.max(...d.size) < 10 ? 1 : 0) + ' m';
      card.fillStyle = '#0e171ccc';
      card.fillRect(8, 204, card.measureText(label).width + 16, 28);
      card.fillStyle = '#e8f1f2';
      card.fillText(label, 16, 219);
      const bar = Math.min(metre, 150),
        shown = bar < metre ? bar / metre : 1;
      card.fillStyle = '#ffb45c';
      card.fillRect(344 - bar, 222, bar, 4);
      card.fillRect(344 - bar, 216, 2, 10);
      card.fillRect(342, 216, 2, 10);
      card.font = '600 16px sans-serif';
      card.textAlign = 'right';
      card.fillText(shown === 1 ? '1 m' : shown.toFixed(1) + ' m', 344, 205);
      card.textAlign = 'left';
      card.font = '600 18px sans-serif';
      // The PNG is encoded in the browser's own idle time; the sheet is not touched again until it is done.
      const image = await new Promise<Blob | null>(resolve => sheet.toBlob(resolve));
      // (Without an image the type would be picked again for ever: it keeps its placeholder instead.)
      const url = image ? URL.createObjectURL(image) : THUMBNAIL_PLACEHOLDER;
      thumbnails.set(type, url);
      claimed.delete(type);
      if (image) {
        onThumbnail(type, url);
        cache.put(type, image);
      }
    }
  };
  // A few at a time: each spends most of its time waiting (for the GPU, for the encoder), not working.
  await Promise.all([lane(), lane(), lane()]);
  backdrop.dispose();
  environment.dispose();
  thumbRenderer.dispose();
  // Touch: give the thumbnail context back to the browser (phones allow only a few at a time); the
  // thumbnails are data URLs by now and this renderer is never used again.
  if (mainRenderQuality().releaseUnusedContexts) thumbRenderer.forceContextLoss();
}
