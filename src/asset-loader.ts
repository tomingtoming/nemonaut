// Part and scenery models: the loaded GLB scenes by part type, their bounds,
// and the start-up loading with the catalogue thumbnails. No import-time side effects: boot() in app.ts calls
// loadAssets() at the place where the models were loaded before.
import {openThumbnailCache, usableThumbnail} from './thumbnail-cache.js';
import {BUILD_ID} from './build-id.js';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS} from './catalog.js';
import {mainRenderQuality} from './scene.js';
import {hangarEnvironment} from './hangar-environment.js';
import {thumbnailEye, thumbnailScale} from './thumbnail-view.js';
import {tunePartModel} from './part-materials.js';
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
/**
 * Loads every part and scenery model. `onProgress` is called with the number of models loaded so far and
 * the total. The catalogue thumbnails are rendered later, by renderThumbnails().
 */
export async function loadAssets(onProgress: (done: number, total: number) => void = () => {}) {
  const loader = new GLTFLoader(),
    clearcoat = mainRenderQuality().tier === 'high',
    types = Object.keys(PARTS),
    total = types.length + 6;
  let done = 0;
  const count = () => onProgress(++done, total);
  await Promise.all(
    types.map(async type => {
      const gltf = await loader.loadAsync(`./assets/parts/${PARTS[type].model || type}.glb`);
      tunePartModel(
        gltf.scene,
        clearcoat,
        PARTS[type].screwBlades
          ? 'screw'
          : type === 'floodlight'
            ? 'lamp'
            : /^(radiator|dish)/.test(type)
              ? 'unpainted'
              : null
      );
      assets.set(type, gltf.scene);
      assetBounds.set(type, new T.Box3().setFromObject(gltf.scene));
      count();
    })
  );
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
let lastInput = 0,
  paused: () => boolean = () => false;
/**
 * Resolves when the browser reports idle time and the player has left the pointer, wheel and keys alone
 * for a moment: background work never competes with a drag or a camera move.
 */
const quiet = () =>
  new Promise<void>(resolve => {
    const attempt = () => {
      if (paused()) setTimeout(attempt, 1000);
      else if (performance.now() - lastInput < 400) setTimeout(attempt, 200);
      else if (typeof requestIdleCallback === 'function')
        requestIdleCallback(() => resolve(), {timeout: 300});
      else setTimeout(resolve, 30);
    };
    attempt();
  });
/**
 * Fills the catalogue thumbnails after start-up: from the cache of this build where there is one, the
 * rest rendered one per idle slice while the player's hands are off the controls, their PNG encoded off
 * the main thread and stored for the next visit. `onThumbnail` is called for each one so that a catalogue
 * already on screen can swap its placeholder.
 */
export async function renderThumbnails(
  onThumbnail: (type: string, url: string) => void = () => {},
  /** True while the work should wait (in flight: the catalogue is not on screen and frames matter). */
  wait: () => boolean = () => false
) {
  paused = wait;
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown'])
    addEventListener(type, () => (lastInput = performance.now()), {passive: true, capture: true});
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
  await quiet();
  // Rendered at twice the card's size, so the images stay crisp on dense screens.
  const thumbRenderer = new T.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
  thumbRenderer.setSize(360, 240);
  thumbRenderer.setPixelRatio(1);
  thumbRenderer.toneMapping = T.ACESFilmicToneMapping;
  thumbRenderer.toneMappingExposure = 1.3;
  // Product-shot lighting: the hall's environment (its softboxes draw the highlights), a strong warm key
  // from the camera's right so white paint comes out white, a cool rim from behind that separates dark
  // engines from the card, over a backdrop that glows behind the part and fades into the card's colour.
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
  const sheet = document.createElement('canvas');
  sheet.width = 360;
  sheet.height = 240;
  const card = sheet.getContext('2d');
  if (!card) throw Error('部品画像を描けません');
  card.font = '600 18px sans-serif';
  card.textBaseline = 'middle';
  for (const type of Object.keys(PARTS)) {
    const model = assets.get(type);
    if (!model || thumbnails.has(type)) continue;
    const clone = model.clone(true);
    // Display only: long or thin parts are drawn shortened and thickened (thumbnail-view.ts).
    clone.scale.set(...thumbnailScale(PARTS[type].size));
    ts.add(clone);
    const b = new T.Box3().setFromObject(clone),
      center = b.getCenter(new T.Vector3());
    aim(type);
    const own = fit(b, center),
      distance = Math.min(Math.max(own, widest.get(PARTS[type].cat) ?? own), own * 1.3);
    tc.position.copy(center).addScaledVector(toEye, distance);
    tc.lookAt(center);
    thumbRenderer.render(ts, tc);
    // Size is what tells siblings apart: a one-metre bar at the part's own scale and its diameter (or
    // its longest side) are drawn into the image.
    card.drawImage(thumbRenderer.domElement, 0, 0);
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
    ts.remove(clone);
    // The PNG is encoded off the main thread; the sheet is not touched again until it is done.
    const image = await new Promise<Blob | null>(resolve => sheet.toBlob(resolve));
    if (image) {
      const url = URL.createObjectURL(image);
      thumbnails.set(type, url);
      onThumbnail(type, url);
      cache.put(type, image);
    }
    // A part seen for the first time costs tens of milliseconds (its programs are compiled for this
    // renderer): spaced out, so an idle scene drops a frame now and then instead of stuttering.
    await new Promise(resolve => setTimeout(resolve, 150));
    await quiet();
  }
  backdrop.dispose();
  environment.dispose();
  thumbRenderer.dispose();
  // Touch: give the thumbnail context back to the browser (phones allow only a few at a time); the
  // thumbnails are data URLs by now and this renderer is never used again.
  if (mainRenderQuality().releaseUnusedContexts) thumbRenderer.forceContextLoss();
}
