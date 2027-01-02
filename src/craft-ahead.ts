// A craft made before it is shown, a step at a time: its skins, its lettering and fittings, its objects, on a stage of their
// own. Two uses. A sample or a saved craft that is opened is made between pictures while the craft before it still stands, and
// the two are exchanged in one go; any touch, click or key finishes it at once, so that nobody ever acts on the old one. And at
// the space center two samples are made in idle moments and thrown away: a browser runs code it has never run many times slower,
// and the first craft of a visit paid for all of it. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {modelsHere, wantModels, type Needs} from './asset-loader.js';
import {preset} from './catalog.js';
import {dressing} from './craft-livery.js';
import {adoptCraft, renewing} from './craft-rebuild.js';
import {rehearsePools} from './craft-batch.js';
import {fetchFine, levelsAhead} from './detail-levels.js';
import {craftDresser, type Dresser} from './dress.js';
import type {FlightPart} from './core.js';
import {idleWork} from './idle-work.js';
import {disposeVisuals, forgetSkin, skinsToMake} from './part-visuals.js';
import {mainRenderQuality, sceneCore} from './scene.js';
import {pictureDrawn} from './shader-gate.js';
import {settledShapes} from './shape-settle.js';
import {dressAhead} from './workshop-livery.js';

type Steps = Generator<void, void>;
interface Stage {
  root: T.Group;
  known: Map<string, T.Object3D>;
}
/** Makes a craft on a stage; `dress` finds what it wears. */
function* making(
  parts: readonly FlightPart[],
  stage: Stage,
  dress: () => Generator<void, Dresser | null>
): Steps {
  for (const make of skinsToMake(parts)) {
    make();
    yield;
  }
  const dresser = yield* dress();
  yield;
  if (!dresser) return;
  yield* renewing(stage.root, stage.known, parts, dresser, true, true);
  stage.root.updateMatrixWorld(true);
  const {camera, viewport} = sceneCore();
  yield* levelsAhead(stage.root, camera, viewport.clientHeight);
}
const newStage = (): Stage => ({root: new T.Group(), known: new Map()});
function clear({root, known}: Stage) {
  for (const o of [...root.children]) {
    disposeVisuals(o);
    root.remove(o);
  }
  known.clear();
}

// ── A craft that is opened ───────────────────────────────────────────────────────────────────────
/** How long (ms) one turn goes on: the picture keeps moving meanwhile, if not as smoothly as it can. */
const TURN = 30;
let coming: {steps: Steps; stage: Stage; show: () => void} | null = null,
  listening = false;
function exchange() {
  const now = coming;
  coming = null;
  if (!now) return;
  if (now.stage.known.size) adoptCraft(now.stage.root, now.stage.known);
  now.show();
  void pictureDrawn().then(() => {
    if (!coming) say(false);
  });
}
/**
 * Says that a craft is on its way, from a moment after it was asked for until its first picture: the craft before it stands
 * meanwhile, or nothing does, and a phone may take some seconds to link the skin of the first aircraft of a visit.
 */
let sign: HTMLElement | null = null;
function say(on: boolean) {
  if (on && !sign) {
    sign = document.createElement('div');
    sign.id = 'craftComing';
    sign.setAttribute('role', 'status');
    sceneCore().viewport.append(sign);
  }
  if (!sign) return;
  sign.textContent = on ? '機体を運び入れています…' : '';
  sign.hidden = !on;
}
/** Makes what is left of a craft that is being opened, and shows it: whoever acts on the craft acts on that one. */
export function finishOpening(): void {
  if (!coming) return;
  while (!coming.steps.next().done);
  exchange();
}
export const openingCraft = (): boolean => !!coming;
/** Makes `parts` ready between the next pictures; `show` then puts them into the workshop (state.parts, rebuild). */
export function openCraft(made: FlightPart[], name: string, show: (parts: FlightPart[]) => void): void {
  finishOpening();
  if (!listening) {
    listening = true;
    for (const type of ['pointerdown', 'click', 'keydown'])
      addEventListener(type, finishOpening, {capture: true});
  }
  const parts = settledShapes(made),
    stage = newStage(),
    mine = {steps: making(parts, stage, () => dressAhead(parts, name)), stage, show: () => show(parts)};
  coming = mine;
  void wantModels(parts).catch((error: unknown) => console.warn(error));
  setTimeout(() => {
    if (coming === mine) say(true);
  }, 300);
  const turn = () => {
    if (coming !== mine) return;
    // (The screen was left by some other way: at once then.)
    if (state.flight || state.atCenter || document.hidden) return finishOpening();
    // (Who acts before they are here gets the craft without them for a moment: late-models.ts.)
    if (!modelsHere(parts)) return next();
    const end = performance.now() + TURN;
    do if (mine.steps.next().done) return exchange();
    while (performance.now() < end);
    next();
  };
  const next = () => requestAnimationFrame(() => setTimeout(turn));
  next();
}

// ── A rehearsal at the space center ──────────────────────────────────────────────────────────────
/** An aircraft and a rocket with boosters: between them they use nearly all a craft is made with. */
const REHEARSED = ['sport-jet', 'booster-launcher'];
function* rehearsing(): Steps {
  for (const id of REHEARSED) {
    const parts = settledShapes(preset(id)),
      stage = newStage();
    yield;
    try {
      yield* making(parts, stage, function* () {
        const dress = yield* dressing(parts, 'Nemonaut / 01');
        return craftDresser(parts, dress, mainRenderQuality().tier);
      });
      yield* rehearsePools(stage.root);
    } finally {
      clear(stage);
      for (const p of parts) forgetSkin(p.id);
    }
    yield;
  }
}
/** What the two samples are made of: their models come first (asset-loader.ts). */
export const rehearsed = (): Needs => REHEARSED.flatMap(id => preset(id));
/** Makes two samples in idle moments, to be thrown away. */
export function rehearse(): void {
  const steps = rehearsing(),
    parts = rehearsed();
  idleWork(left => {
    if (state.flight || coming) {
      steps.return();
      return true;
    }
    if (!modelsHere(parts)) return false;
    // (No detailed model is fetched for what nobody sees.)
    fetchFine(false);
    try {
      do if (steps.next().done) return true;
      while (left() > 0);
    } finally {
      fetchFine(true);
    }
    return false;
  }, true);
}
