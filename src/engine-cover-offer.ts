// Under a stage wider than its engine the skirt that belongs there is offered as a ghost while the engine is selected
// (as it is right after it was placed): a click on it, or on the line beside it, puts it in. Nothing is asked and
// nothing has to be put away; engine-cover.ts works the skirt out.
import * as T from 'three';
import {hooks} from './app-hooks.js';
import {state} from './app-state.js';
import {coverEngine, type EngineCover} from './engine-cover.js';
import {toScreen} from './handle-layer.js';
import {disposeGhost, ghostOf, partModels} from './part-ghost.js';
import {partPointToVessel} from './part-frame.js';
import {sceneCore} from './scene.js';
import {pointer, raycaster} from './workshop-pick.js';
import {showing} from './hall-light.js';
import {notify} from './ui-common.js';
import {painting} from './workshop-paint.js';
import {checkpoint} from './workshop-undo.js';
import {randomId} from './random-id.js';

/** The second click of a double one on the engine just placed is not yet an answer (ms). */
const HASTE = 500;
interface Offer {
  parts: unknown;
  id: string | null;
  cover: EngineCover | null;
  ghost: T.Object3D | null;
  since: number;
}
let offer: Offer = {parts: null, id: null, cover: null, ghost: null, since: 0},
  tag: HTMLButtonElement | null = null;

export const engineGhost = (): T.Object3D | null => offer.ghost;
function drop() {
  if (offer.ghost) disposeGhost(offer.ghost);
  if (tag) tag.hidden = true;
  offer = {parts: null, id: null, cover: null, ghost: null, since: 0};
}
function accept() {
  const {cover} = offer;
  if (!cover) return;
  drop();
  checkpoint();
  state.parts = cover.parts;
  hooks.rebuild();
  notify('エンジンスカートを付けました · Ctrl+Z で戻せます');
}
/** Every frame of the workshop. */
export function updateEngineOffer(): void {
  const open =
    !state.flight &&
    !state.atCenter &&
    !state.placing &&
    !state.movingBranch &&
    state.mode === 'select' &&
    !painting() &&
    !showing();
  if (!open || !state.selected) {
    if (offer.id !== null) drop();
    return;
  }
  if (offer.parts !== state.parts || offer.id !== state.selected) {
    drop();
    const cover = coverEngine(state.parts, state.selected, randomId);
    offer = {parts: state.parts, id: state.selected, cover, ghost: null, since: performance.now()};
    if (cover) {
      offer.ghost = ghostOf(partModels(cover.skirts), 0.42);
      // In the interface's own colour: in the dark paint of a stage's foot it could not be seen.
      offer.ghost.traverse(o => {
        if (!(o instanceof T.Mesh)) return;
        for (const m of Array.isArray(o.material) ? o.material : [o.material])
          if (m instanceof T.MeshStandardMaterial) m.emissive.set('#2aa9b8');
      });
      sceneCore().scene.add(offer.ghost);
    }
  }
  const [skirt] = offer.cover?.skirts ?? [];
  if (!skirt || !tag || skirt.shape?.kind !== 'shell') return;
  const {canvas, camera} = sceneCore(),
    {rear, length} = skirt.shape,
    foot = toScreen(partPointToVessel(skirt, [0, -length / 2, 0])),
    aside = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(rear.w / 2),
    edge = toScreen(partPointToVessel(skirt, [0, -length / 2, 0]).add(aside));
  tag.hidden = !foot.ahead;
  const x = Math.min(edge.x + 14, canvas.clientWidth - tag.offsetWidth - 8);
  tag.style.transform = `translate(${x.toFixed(1)}px,${(foot.y - tag.offsetHeight / 2).toFixed(1)}px)`;
}
const onGhost = (e: PointerEvent): boolean => {
  if (!offer.ghost) return false;
  pointer(e);
  return raycaster.intersectObject(offer.ghost, true).length > 0;
};
export function wireEngineOffer(): void {
  const {canvas, viewport} = sceneCore();
  tag = document.createElement('button');
  tag.type = 'button';
  tag.id = 'engineOffer';
  tag.hidden = true;
  tag.textContent = '＋ スカートでつつむ';
  tag.title = '上の段の太さに合わせた裾を、エンジンのまわりに付けます';
  tag.onclick = accept;
  viewport.append(tag);
  let press: {x: number; y: number} | null = null;
  // Heard before the workshop's own click, which would select what stands behind the ghost.
  canvas.addEventListener(
    'pointerdown',
    e => {
      press = e.button === 0 && offer.ghost ? {x: e.clientX, y: e.clientY} : null;
    },
    true
  );
  canvas.addEventListener(
    'pointerup',
    e => {
      const from = press;
      press = null;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5 || !onGhost(e)) return;
      if (performance.now() - offer.since < HASTE) return;
      // (Not stopped: the view's controls must hear the release too. Without this the click selects nothing.)
      state.pointerDown = null;
      accept();
    },
    true
  );
}
