// Part and scenery models: the loaded GLB scenes by part type, their bounds, and when each is loaded.
// No import-time side effects: boot() in app.ts calls loadStart().
import * as T from 'three';
import {fetchAhead, loadModel} from './model-fetch.js';
import {PARTS, type Part} from './catalog.js';
import {idleTurn} from './idle-work.js';
import {mainRenderQuality} from './scene.js';
import {prepareFlex} from './engine-flex.js';
import {fineModelUrl, hasTwoLevels, partModelUrl} from './hero-parts.js';
import {tunePartModel, type PartVariant} from './part-materials.js';
import type {DeckModel} from './skin-flightdeck.js';
/** The model of the space center (campus-scenery.ts). */
export const SPACE_CENTER = './assets/scenery/space-center.glb';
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
// ── Which models are here ────────────────────────────────────────────────────────────────────────
// The start waits for those of the craft in the hall only (loadStart); the others follow in idle moments (loadRest). Before a
// flight its craft's are waited for behind the veil (transition-veil.ts). In the hall nothing waits: a part whose model is not
// here yet stands there without one, and the craft is brought up to date as soon as it is (late-models.ts).
/** What is asked about: parts as they are, or as a design or a save has them. */
export type Needed = Pick<Part, 'type' | 'shape'>;
export type Needs = Iterable<Needed>;
/** The model of this type is here. */
export const modelHere = (type: string): boolean => assets.has(type);
/** The types with a model of their own among these parts; a type of an older version stands for all. */
function typesOf(needs: Needs | null): string[] {
  const types = new Set<string>();
  for (const {type, shape} of needs ?? []) {
    if (shape) continue;
    if (!Object.hasOwn(PARTS, type)) return Object.keys(PARTS);
    types.add(type);
  }
  return needs ? [...types] : Object.keys(PARTS);
}
/** Whether the models of these parts are here; `null`: all there are. */
export const modelsHere = (needs: Needs | null): boolean => typesOf(needs).every(modelHere);
const coming = new Map<string, Promise<void>>();
const urlOf = (type: string): string => partModelUrl(PARTS[type].model || type);
function bringModel(type: string): Promise<void> {
  let on = coming.get(type);
  if (on) return on;
  on = (async () => {
    if (modelHere(type)) return;
    const {scene} = await loadModel(urlOf(type));
    tunePartModel(scene, mainRenderQuality().tier === 'high', variantOf(type));
    if (hasTwoLevels(PARTS[type].model || type)) {
      groupNodes(scene);
      prepareFlex(scene);
    }
    assets.set(type, scene);
    assetBounds.set(type, new T.Box3().setFromObject(scene));
    if (late.delete(type)) for (const hear of hears) hear(type);
  })();
  coming.set(type, on);
  // (One that failed is asked for again when it is needed again, but not at every frame.)
  on.then(
    () => {},
    () => setTimeout(() => coming.delete(type), 4000)
  );
  return on;
}
/** Brings the models of these parts at once; `null`: all. `onProgress`: how many are here, of how many, now and as they come. */
export async function wantModels(
  needs: Needs | null,
  onProgress: (done: number, total: number) => void = () => {}
): Promise<void> {
  const types = typesOf(needs),
    missing = types.filter(type => !modelHere(type));
  let done = types.length - missing.length;
  if (missing.length) onProgress(done, types.length);
  await Promise.all(missing.map(type => bringModel(type).then(() => onProgress(++done, types.length))));
}
const late = new Set<string>(),
  hears: ((type: string) => void)[] = [];
let lazily = false;
/** Calls `hear` when a model has come that lateModel() stood in for. */
export const whenLateComes = (hear: (type: string) => void): void => void hears.push(hear);
/**
 * Stands in for a model that is not here yet, a faint box of its size that can be picked and built on, and asks for it until it
 * is here; null before the start, where one that is missing is a mistake.
 */
export function lateModel(type: string): T.Object3D | null {
  if (!lazily || modelHere(type) || !Object.hasOwn(PARTS, type)) return null;
  const want = () =>
    void bringModel(type).catch((error: unknown) => {
      console.warn('model', type, error);
      setTimeout(want, 5000);
    });
  if (!late.has(type)) {
    late.add(type);
    want();
  }
  const {size, center} = PARTS[type].drawn ?? {size: PARTS[type].size, center: [0, 0, 0]},
    stand = new T.Group(),
    room = new T.Mesh(
      new T.BoxGeometry(...size),
      new T.MeshBasicMaterial({color: '#9fc4d6', transparent: true, opacity: 0.16, depthWrite: false})
    );
  room.position.fromArray(center);
  stand.add(room);
  stand.userData.late = type;
  return stand;
}
/** Whether this stands in for a model that is still on its way. */
export const isLate = (model: T.Object3D): boolean => model.userData.late !== undefined;
/** What every craft may need at any moment, and what stands at the launch site. */
const ALWAYS: readonly [name: string, folder: 'parts' | 'scenery'][] = [
  ['engine-bay', 'parts'],
  ['intake-face', 'parts'],
  ['engine-shroud', 'parts'],
  ['gear-strut', 'parts'],
  // (Its materials are double sided in the model: the canopy is seen from below.)
  ['parachute-open', 'parts'],
  ['survey-north', 'scenery'],
  ['survey-east', 'scenery'],
  ['launchpad', 'scenery']
];
// (Lane E: nine engines have nine boots: below `high` each is a sixth of the triangles.)
const alwaysUrl = (name: string, folder: string): string =>
  `./assets/${folder}/${name}${name === 'engine-bay' && mainRenderQuality().tier !== 'high' ? '.lod1' : ''}.glb`;
/**
 * Loads what the first screen and the craft in the hall need: `onProgress` is called with the number of models loaded so far
 * and the total. What does not come is asked for again (model-fetch.ts).
 */
export async function loadStart(
  needs: Needs,
  onProgress: (done: number, total: number) => void = () => {}
): Promise<void> {
  lazily = true;
  const clearcoat = mainRenderQuality().tier === 'high',
    types = typesOf(needs),
    total = types.length + ALWAYS.length;
  let done = 0;
  const count = () => onProgress(++done, total);
  void fetchAhead(SPACE_CENTER);
  await Promise.all([
    ...types.map(type => bringModel(type).then(count)),
    ...ALWAYS.map(async ([name, folder]) => {
      const {scene} = await loadModel(alwaysUrl(name, folder));
      if (folder === 'parts') tunePartModel(scene, clearcoat);
      assets.set(name, scene);
      count();
    })
  ]);
}
/** So many models are fetched at a time beside the game. */
const ABREAST = 6;
/** Brings all others, a few at a time and each made ready in an idle moment; `first` before the rest. */
export async function loadRest(first: Needs = []): Promise<void> {
  const left = [...new Set([...typesOf(first), ...Object.keys(PARTS)])].filter(type => !coming.has(type));
  const ready = async (type: string) => {
    // (A flight leaves no idle moment: what is asked for then has its bytes at hand at least.)
    await idleTurn();
    await bringModel(type);
  };
  const ends: Promise<void>[] = [];
  await Promise.all(
    Array.from({length: ABREAST}, async () => {
      for (let type = left.shift(); type; type = left.shift()) {
        const one = type;
        if (!coming.has(one)) await fetchAhead(urlOf(one)).catch(() => {});
        ends.push(ready(one).catch((error: unknown) => console.warn('model', one, error)));
      }
    })
  );
  await Promise.all(ends);
}
