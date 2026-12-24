// When frames stay long on the phone's tier and the craft fills a good part of the picture, its skin is drawn with
// the plain shader of tier `low`: the design, the lettering, the windows and the panel seams stay, the fine wear
// between them goes. The frame-time governor asks for it (render-governor.ts: a rung of its own after the first
// step in resolution) and takes it back like any other step. The plain shader is compiled before it is put on, so
// that the change costs no long frame.
import * as T from 'three';
import {trialPool} from './craft-batch.js';
import {sceneCore} from './scene.js';
import {setSkinDetail, skinDetailNow} from './dress.js';
import {SkinMaterial} from './skin-material.js';

/** Share of the picture the craft's outline must fill before its skin can be what a frame waits for. */
const FILLS = 0.12,
  LOOK_EVERY_MS = 700;
let lookedAt = -Infinity,
  /** The shader being made ready, and since when the skins wear it. */
  ready: 'no' | 'soon' | 'yes' = 'no';

/** Share of the picture inside the sphere round an object, 0 to 1. */
export function pictureShare(radius: number, distance: number, fovDegrees: number, aspect: number): number {
  if (!(radius > 0)) return 0;
  if (distance <= radius) return 1;
  const half = Math.tan(T.MathUtils.degToRad(fovDegrees) / 2),
    // Radius of its outline, with half the height of the picture as 1.
    r = radius / Math.sqrt(distance * distance - radius * radius) / half;
  return Math.min(1, (Math.min(2 * r, 2) * Math.min(2 * r, 2 * aspect)) / (4 * aspect));
}
function share(): number {
  const {craftRoot, camera} = sceneCore(),
    // The share of the box, not of the sphere round it: a long craft seen from the side fills little.
    box = new T.Box3().setFromObject(craftRoot);
  if (box.isEmpty() || !craftRoot.visible) return 0;
  const sphere = box.getBoundingSphere(new T.Sphere()),
    size = box
      .getSize(new T.Vector3())
      .toArray()
      .sort((a, b) => b - a);
  return (
    pictureShare(sphere.radius, camera.position.distanceTo(sphere.center), camera.fov, camera.aspect) *
    Math.min(1, (2 * size[1]) / Math.max(size[0], 0.01))
  );
}
/** Compiles the plain shader for the craft in view, in the background where the browser can. */
async function prepare(): Promise<void> {
  const {craftRoot, camera, scene, pipeline} = sceneCore();
  let worn: T.Mesh | undefined;
  craftRoot.traverse(o => {
    if (!worn && o instanceof T.Mesh && o.material instanceof SkinMaterial) worn = o;
  });
  if (!worn || !(worn.material instanceof SkinMaterial)) return;
  const material = new SkinMaterial(worn.material.look, 'plain'),
    // (Lane B: as the pools draw it, craft-batch.ts.)
    model = trialPool(worn, material);
  await pipeline.compileAsync(model, camera, scene);
  // Kept until the skins have been drawn with the program: it goes with its last user.
  setTimeout(() => {
    model.dispose();
    material.dispose();
  }, 4000);
}
/** Before every frame of the main view. */
export function economise(now: number): void {
  const {pipeline} = sceneCore();
  if (!pipeline.adaptive) return;
  if (!pipeline.wantsPlainSkin) {
    if (skinDetailNow() === 'plain') setSkinDetail('full');
    return;
  }
  if (skinDetailNow() === 'plain' || ready === 'soon' || now - lookedAt < LOOK_EVERY_MS) return;
  lookedAt = now;
  if (share() < FILLS) return;
  if (ready === 'yes') {
    setSkinDetail('plain');
    return;
  }
  ready = 'soon';
  void prepare().finally(() => {
    ready = 'yes';
    if (pipeline.wantsPlainSkin) setSkinDetail('plain');
  });
}
