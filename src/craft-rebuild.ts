// The objects of the workshop's craft after an edit: a part whose own shape, place, paint and surroundings are what they
// were keeps its object, the others are made anew. What an object was made from is written down beside it in full; so the
// craft that comes out is the one that would be made from nothing (tests/craft-rebuild.test.mjs).
import type * as T from 'three';
import {state} from './app-state.js';
import {spec} from './catalog.js';
import type {FlightPart} from './core.js';
import {
  dressCode,
  dressCover,
  dressPart,
  fittedIn,
  fittings,
  hideMark,
  liftedOff,
  refit,
  type Dresser
} from './dress.js';
import {assets, modelHere} from './asset-loader.js';
import {drawInPools} from './craft-batch.js';
import {enginesOn, fitEngineBays} from './engine-bays.js';
import {syncEngineShrouds} from './engine-shrouds.js';
import {fitEngineSkirts} from './engine-skirts.js';
import {snagsOn} from './flown-show.js';
import {readFlown} from './flown.js';
import {fittingGearLegs, gearFamilies} from './gear-legs.js';
import {feedsStraight, fitIntakeFaces} from './intake-faces.js';
import {takesMarks} from './marks.js';
import {
  cloneModel,
  disposeVisuals,
  fitStrut,
  makePartVisual,
  skinSurroundings,
  surroundAll
} from './part-visuals.js';
import {finish} from './livery-layout.js';
import {fitSaddles} from './saddles.js';
import {editorMarkers, objects, sceneCore} from './scene.js';
import {fitPylonFairings} from './turbofan-visuals.js';
import {workshopDresser} from './workshop-livery.js';

/** What an object was made from. */
type Recipe = readonly string[];
const madeFrom = new WeakMap<T.Object3D, Recipe>(),
  same = (a: Recipe | undefined, b: Recipe) => !!a && a.every((v, i) => v === b[i]);
/** An object was changed by hand (a pulled shape): it is not what it was made from any more. */
export const spoil = (o: T.Object3D | undefined): void => void (o && madeFrom.delete(o));
/** For every part all that its object depends on, but for its fittings (dress.ts) and its place in the row. */
function recipes(parts: readonly FlightPart[], craft: Dresser | null, beside: boolean): Map<string, Recipe> {
  const around = surroundAll(parts, beside, craft),
    // (When it fires says nothing of how it looks; whether its model is here does.)
    own = new Map(
      parts.map(p => [
        p.id,
        JSON.stringify([{...p, stage: 0}, around.get(p.id), !!p.shape || modelHere(p.type)])
      ])
    ),
    legs = gearFamilies(parts),
    family = parts
      .filter(p => legs.has(p.id))
      .map(p => own.get(p.id))
      .join();
  return new Map(
    parts.map(p => {
      const d = spec(p),
        {shape} = p,
        parent = p.parent ? own.get(p.parent) : undefined;
      return [
        p.id,
        [
          own.get(p.id) ?? '',
          craft ? dressCode(p, craft) : '',
          // What is laid on its parent, or hangs from it.
          ((d.surfaceMount || d.wheel || d.arm) && parent) || '',
          legs.has(p.id) ? family : '',
          shape?.kind === 'shell' && shape.form === 'skirt' ? JSON.stringify(enginesOn(p, shape, parts)) : '',
          shape?.kind === 'body' && shape.intake ? String(feedsStraight(p, parts)) : '',
          readFlown(p.paint) ? JSON.stringify(snagsOn(p, parts)) : ''
        ]
      ];
    })
  );
}
/** Brings the objects under `root` in line with `parts`; `anew`: every one is made again. Returns how many were made. */
export const renewCraft = (
  root: T.Object3D,
  known: Map<string, T.Object3D>,
  parts: readonly FlightPart[],
  craft: Dresser | null,
  anew = false
): number => finish(renewing(root, known, parts, craft, anew));
/** The same a step at a time; `beside`: on a stage of its own (craft-ahead.ts), while another craft stands. */
export function* renewing(
  root: T.Object3D,
  known: Map<string, T.Object3D>,
  parts: readonly FlightPart[],
  craft: Dresser | null,
  anew = false,
  beside = false
): Generator<void, number> {
  const recipe = recipes(parts, craft, beside),
    before = new Map(known),
    fresh = new Set<string>();
  let refitted = false;
  known.clear();
  for (const p of parts) {
    const made = recipe.get(p.id) ?? [],
      old = before.get(p.id);
    if (!anew && old && old.parent === root && same(madeFrom.get(old), made)) {
      before.delete(p.id);
      known.set(p.id, old);
      old.position.fromArray(p.p);
      old.rotation.set(...p.r);
      old.visible = true;
      if (!craft) continue;
      // For models that join it later.
      old.userData.dress = (model: T.Object3D) => dressPart(model, p, craft);
      old.userData.dressCover = (cover: T.Object3D, engine: FlightPart) => dressCover(cover, engine, craft);
      if (!takesMarks(spec(p).shape)) continue;
      hideMark(old, p);
      const worn = fittedIn(old, p)?.userData;
      if (craft.asBefore ? worn?.lifted === liftedOff(p, craft) : worn?.fittedWith === fittings(p, craft))
        continue;
      refit(old, p, craft);
      refitted = true;
      continue;
    }
    const o = makePartVisual(p, parts, craft);
    madeFrom.set(o, made);
    known.set(p.id, o);
    fresh.add(p.id);
    yield;
  }
  // (What is left under the root is of no part any more: the old objects, and whatever an edit under way put there.)
  const stays = new Set(known.values());
  for (const o of [...root.children])
    if (!stays.has(o)) {
      disposeVisuals(o);
      root.remove(o);
    }
  for (const o of known.values()) if (o.parent !== root) root.add(o);
  const order = new Map([...known.values()].map((o, i) => [o, i]));
  root.children.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  const every = (id: string) => known.get(id),
    only = (id: string) => (fresh.has(id) ? known.get(id) : undefined),
    legs = gearFamilies(parts);
  fitPylonFairings(parts, every);
  fitEngineSkirts(parts, every);
  yield;
  fitEngineBays(parts, only, () => cloneModel('engine-bay'));
  fitIntakeFaces(parts, only, () => cloneModel('intake-face'));
  if (refitted || [...legs].some(id => fresh.has(id)))
    yield* fittingGearLegs(parts, every, undefined, skinSurroundings);
  yield;
  // (A plate that is laid already stays as it is.)
  if (fresh.size) fitSaddles(parts, every);
  yield;
  for (const p of parts) {
    const wheel = only(p.id);
    if (wheel) fitStrut(p, parts, wheel);
  }
  syncEngineShrouds(parts, known, assets.get('engine-shroud'));
  return fresh.size;
}
/** A craft whose objects were made on a stage of their own takes the place of what stands: the rebuild finds them ready. */
export function adoptCraft(root: T.Object3D, known: ReadonlyMap<string, T.Object3D>) {
  const {craftRoot} = sceneCore();
  for (const o of [...craftRoot.children]) {
    disposeVisuals(o);
    craftRoot.remove(o);
  }
  objects.clear();
  for (const [id, o] of known) {
    root.remove(o);
    craftRoot.add(o);
    objects.set(id, o);
  }
}
/**
 * Brings the objects of the craft (state.parts) up to date under craftRoot. `flies`: it is one in flight, or about to be: it wears
 * what it took off in; else it is the design on the stand, laid out as it is.
 */
export function rebuildCraft(flies: boolean) {
  const {craftRoot} = sceneCore(),
    {gizmo} = editorMarkers();
  gizmo.detach();
  // Lane C.
  renewCraft(craftRoot, objects, state.parts, workshopDresser(state.parts, !flies), flies);
  drawInPools(craftRoot);
}
