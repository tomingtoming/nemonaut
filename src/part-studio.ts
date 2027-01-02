// The pictures of the parts library, taken once by tools/part-pictures.mjs and shipped as files: a phone stood still for half a
// minute's worth of links and read-backs to take them itself at every new version. Imported by that tool alone.
import {HIDDEN_PARTS} from './kompeito.js';
import * as T from 'three';
import {assetBounds, assetModel, wantModels} from './asset-loader.js';
import {PARTS} from './catalog.js';
import {hangarEnvironment} from './hangar-environment.js';
import {partsPicture} from './part-picture.js';
import {completeShapes} from './reshape.js';
import {SHAPE_CARDS} from './shape-cards.js';
import {thumbnailEye, thumbnailScale} from './thumbnail-view.js';

/** Size of the pictures as they are taken; the tool makes them as small as they are shipped. */
const WIDE = 360,
  HIGH = 240;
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
/** Takes the picture of every part of the catalogue: `take` gets its type and the sheet, which the next one is drawn on. */
export async function takeParts(take: (type: string, sheet: HTMLCanvasElement) => Promise<void>) {
  await wantModels(null);
  const thumbRenderer = new T.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
  // (Twice as large and drawn down, for clean edges.)
  thumbRenderer.setSize(2 * WIDE, 2 * HIGH);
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
  const sheet = document.createElement('canvas'),
    card = sheet.getContext('2d');
  sheet.width = WIDE;
  sheet.height = HIGH;
  if (!card) throw Error('部品画像を描けません');
  card.imageSmoothingQuality = 'high';
  card.textBaseline = 'middle';
  for (const type of Object.keys(PARTS)) {
    if (PARTS[type].hidden && !HIDDEN_PARTS.has(type)) continue;
    const clone = assetModel(type).clone(true);
    // The well a leg folds into is let into a wing or a hull: alone it is a box that hides the leg.
    const well = clone.getObjectByName('GearBay');
    if (well) well.removeFromParent();
    // Display only: long or thin parts are drawn shortened and thickened (thumbnail-view.ts).
    clone.scale.set(...thumbnailScale(PARTS[type].size));
    clone.updateMatrixWorld(true);
    const b = new T.Box3().setFromObject(clone),
      center = b.getCenter(new T.Vector3());
    aim(type);
    const own = fit(b, center),
      distance = Math.min(Math.max(own, widest.get(PARTS[type].cat) ?? own), own * 1.3),
      eye = center.clone().addScaledVector(toEye, distance);
    ts.add(clone);
    tc.position.copy(eye);
    tc.lookAt(center);
    thumbRenderer.render(ts, tc);
    ts.remove(clone);
    card.drawImage(thumbRenderer.domElement, 0, 0, WIDE, HIGH);
    card.font = '600 18px sans-serif';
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
    await take(type, sheet);
  }
  backdrop.dispose();
  environment.dispose();
  thumbRenderer.dispose();
}
/** The pictures of the shape cards, in the light of the hall, which has to be on the screen. */
export async function* takeShapes(): AsyncGenerator<{id: string; picture: string}> {
  for (const {id, type, shape, look} of SHAPE_CARDS)
    yield {
      id,
      picture: await partsPicture(
        completeShapes([{id: 'card', type, p: [0, 0, 0], r: [0, 0, 0], parent: null, stage: 0, shape}]),
        null,
        look,
        1.5
      )
    };
}
