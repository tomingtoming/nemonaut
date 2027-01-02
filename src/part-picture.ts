// Small pictures of parts and sub-assemblies, for the cards of the catalogue and of the shelf.
import * as T from 'three';
import {wantModels} from './asset-loader.js';
import {compileReady} from './compile-ready.js';
import type {FlightPart} from './core.js';
import {undress, type Dresser} from './dress.js';
import {partModels} from './part-ghost.js';
import {sceneCore} from './scene.js';

export interface PictureLook {
  turn?: readonly [number, number, number];
  light?: number;
}
const PICTURE = {width: 240, height: 160};
/** How far out toward the edge (1) of a camera's picture the points of a model reach. */
function widest(model: T.Object3D, camera: T.Camera): number {
  const v = new T.Vector3();
  let most = 0;
  model.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    const points: T.BufferAttribute = o.geometry.getAttribute('position');
    for (let i = 0; i < points.count; i += 3) {
      v.fromBufferAttribute(points, i).applyMatrix4(o.matrixWorld).project(camera);
      most = Math.max(most, Math.abs(v.x), Math.abs(v.y));
    }
  });
  return most;
}
/**
 * A picture of a sub-assembly on its own, drawn with the main view's renderer into a small sheet. It is there some pictures later:
 * the page does not stand still until the driver has drawn it.
 */
export async function partsPicture(
  parts: readonly FlightPart[],
  /** Its livery; null the bare skin of the catalogue, left out that of the craft on the stand. */
  dresser?: Dresser | null,
  /** How it is turned to the viewer; more light for what is dark by nature. */
  {turn = [0, 0, 0], light = 1}: PictureLook = {},
  /** How much larger than usual. */
  scale = 1
): Promise<string> {
  await wantModels(parts);
  const {renderer, scene} = sceneCore(),
    width = PICTURE.width * scale,
    height = PICTURE.height * scale,
    target = new T.WebGLRenderTarget(width * 2, height * 2, {samples: 4}),
    stage = new T.Scene(),
    model = dresser === undefined ? partModels(parts) : partModels(parts, parts, dresser),
    camera = new T.PerspectiveCamera(28, width / height, 0.05, 500),
    key = new T.DirectionalLight('#fff3e0', 1.6),
    rim = new T.DirectionalLight('#9fd0ff', 1.2),
    before = renderer.getRenderTarget(),
    bytes = new Uint8Array(width * 2 * height * 2 * 4);
  stage.environment = scene.environment;
  model.rotation.set(...turn);
  stage.environmentIntensity = 0.9 * light;
  key.intensity *= light;
  rim.intensity *= light;
  key.position.set(5, 7, 4);
  rim.position.set(-5, 4, -6);
  stage.add(model, key, rim, new T.HemisphereLight('#e4f0ff', '#56616c', 0.4));
  const box = new T.Box3().setFromObject(model),
    centre = box.getCenter(new T.Vector3()),
    radius = box.getSize(new T.Vector3()).length() / 2;
  camera.position
    .set(1, 0.45, 1.25)
    .setLength((radius / Math.sin(T.MathUtils.degToRad(14))) * 1.02)
    .add(centre);
  camera.lookAt(centre);
  // Nearer or farther until it fills the picture, whatever its form and however it is turned.
  for (let round = 0; round < 2; round++) {
    camera.updateMatrixWorld();
    const fill = widest(model, camera) / 0.86;
    if (fill > 0) camera.position.sub(centre).multiplyScalar(fill).add(centre);
  }
  // (Its programs first, as they are drawn with into a sheet like this.)
  renderer.setRenderTarget(target);
  const programs = compileReady(renderer, stage, camera);
  renderer.setRenderTarget(before);
  await programs;
  const now = renderer.getRenderTarget(),
    clear = renderer.getClearColor(new T.Color()),
    alpha = renderer.getClearAlpha(),
    shadows = renderer.shadowMap.autoUpdate;
  let read: Promise<unknown> = Promise.resolve();
  try {
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor('#000', 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(stage, camera);
    read = renderer.readRenderTargetPixelsAsync(target, 0, 0, width * 2, height * 2, bytes);
  } finally {
    renderer.setRenderTarget(now);
    renderer.setClearColor(clear, alpha);
    renderer.shadowMap.autoUpdate = shadows;
    undress(model);
  }
  await read.finally(() => target.dispose());
  const large = document.createElement('canvas'),
    sheet = document.createElement('canvas');
  large.width = width * 2;
  large.height = height * 2;
  sheet.width = width;
  sheet.height = height;
  const pen = large.getContext('2d'),
    out = sheet.getContext('2d');
  if (!pen || !out) return '';
  const image = pen.createImageData(width * 2, height * 2),
    row = width * 2 * 4;
  // Bottom row first, linear light: turned over and encoded for the screen.
  for (let y = 0; y < height * 2; y++)
    for (let x = 0; x < row; x += 4) {
      const from = (height * 2 - 1 - y) * row + x,
        to = y * row + x;
      for (let c = 0; c < 3; c++) image.data[to + c] = 255 * (bytes[from + c] / 255) ** (1 / 2.2);
      image.data[to + 3] = bytes[from + 3];
    }
  pen.putImageData(image, 0, 0);
  const glow = out.createRadialGradient(width / 2, height * 0.45, 4, width / 2, height / 2, width * 0.6);
  glow.addColorStop(0, '#3d5560');
  glow.addColorStop(1, '#141f26');
  out.fillStyle = glow;
  out.fillRect(0, 0, width, height);
  out.imageSmoothingQuality = 'high';
  out.drawImage(large, 0, 0, width, height);
  return sheet.toDataURL('image/jpeg', scale > 1 ? 0.95 : 0.82);
}
