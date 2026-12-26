// Part and scenery models: the loaded GLB scenes by part type, their bounds,
// and the start-up loading. No import-time side effects: boot() in app.ts calls
// loadAssets() at the place where the models were loaded before.
import * as T from 'three';
import {loadModel} from './model-fetch.js';
import {PARTS} from './catalog.js';
import {mainRenderQuality} from './scene.js';
import {prepareFlex} from './engine-flex.js';
import {fineModelUrl, hasTwoLevels, partModelUrl} from './hero-parts.js';
import {tunePartModel, type PartVariant} from './part-materials.js';
import type {DeckModel} from './skin-flightdeck.js';
/** Part type (or scenery name) → its loaded model; clone it, never add it to a scene directly. */
export const assets = new Map<string, T.Object3D>();
/** Part type → bounds of its model. */
export const assetBounds = new Map<string, T.Box3>();
export function assetModel(type: string): T.Object3D {
  const model = assets.get(type);
  if (!model) throw Error('部品モデルが見つかりません: ' + type);
  return model;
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
  void loadModel(fineModelUrl(model))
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
  void loadModel(`./assets/parts/${name}${fine ? '' : '.lod1'}.glb`)
    .then(({scene}) => {
      tunePartModel(scene, fine);
      assets.set(name, scene);
      for (const wait of deckWaits.get(name)?.splice(0) ?? []) wait();
    })
    .catch((error: unknown) => console.warn('flight deck', error));
}
/**
 * Loads every part and scenery model. `onProgress` is called with the number of models loaded so far and
 * the total. What does not come is asked for again (model-fetch.ts).
 */
export async function loadAssets(onProgress: (done: number, total: number) => void = () => {}) {
  const clearcoat = mainRenderQuality().tier === 'high',
    types = Object.keys(PARTS),
    total = types.length + 8;
  let done = 0;
  const count = () => onProgress(++done, total);
  await Promise.all(
    types.map(async type => {
      const gltf = await loadModel(partModelUrl(PARTS[type].model || type));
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
    const {scene} = await loadModel(`./assets/parts/${name}${light}.glb`);
    tunePartModel(scene, clearcoat);
    assets.set(name, scene);
    count();
  }
  const shroud = await loadModel('./assets/parts/engine-shroud.glb');
  tunePartModel(shroud.scene, clearcoat);
  assets.set('engine-shroud', shroud.scene);
  count();
  const strut = await loadModel('./assets/parts/gear-strut.glb');
  tunePartModel(strut.scene, clearcoat);
  assets.set('gear-strut', strut.scene);
  count();
  const canopy = await loadModel('./assets/parts/parachute-open.glb');
  // Its materials are double sided in the model (the canopy is seen from below).
  tunePartModel(canopy.scene, clearcoat);
  assets.set('parachute-open', canopy.scene);
  count();
  await Promise.all(
    ['north', 'east'].map(async id => {
      const marker = await loadModel('./assets/scenery/survey-' + id + '.glb');
      assets.set('survey-' + id, marker.scene);
      count();
    })
  );
  const pad = await loadModel('./assets/scenery/launchpad.glb');
  assets.set('launchpad', pad.scene);
  count();
}
