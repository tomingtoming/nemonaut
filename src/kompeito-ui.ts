// The two moments of the fetching that are told, a line each: grains stick to the craft, and grains have come home.
import {state} from './app-state.js';
import type {Flight, FlightPart} from './core.js';
import {endNews, hasKompeito, keepKompeito, kompeitoNews} from './kompeito.js';
import {showBand} from './kompeito-view.js';
import {grainsHome, hasGrains, passBand} from './kompeito-watch.js';
import {objects, sceneCore} from './scene.js';
import {appendHistory} from './world-history.js';
import {$, notify} from './ui-common.js';

const HOME = '光る粒を持ち帰りました。組立棟の棚に、見慣れない部品が増えています';
/** In the operations record it stands in the same words (departure-mode.ts). */
const STUCK = '何か光るものが、機体にくっついています';
/** Milliseconds between two looks whether a craft with grains has come home. */
const LOOK = 500;
let looked = 0,
  flight: Flight | null = null;
/** Call once a frame after the flight's step. */
export function followBand(f: Flight, now: number): void {
  if (flight !== f) {
    // (The first flight after they were seen on the shelf: from now on they are parts like any other.)
    endNews(localStorage, true);
    flight = f;
  }
  const met = passBand(f);
  if (met === 'stuck') {
    // One wants to see that.
    const warp = $('#warp', 'select');
    if (Number(warp.value) > 1) {
      warp.value = '1';
      warp.dispatchEvent(new Event('change', {bubbles: true}));
    }
    notify(STUCK, 'good');
    writeDown(f);
  } else if (met) notify('光る粒がいくつか、そばを流れていきます');
  if (now - looked < LOOK && now >= looked) return;
  looked = now;
  if (hasKompeito(localStorage)) return;
  const line = homeLine(f);
  if (line) notify(line, 'good');
}
/** Into the operations record, where it can be read again. */
function writeDown(f: Flight): void {
  const world = state.parkedWorld;
  if (!world || state.practiceSession) return;
  try {
    world.history = appendHistory({history: world.history, universalTime: f.universalTime}, 'glow', {
      vesselId: f.vesselId,
      vesselName: f.vesselName,
      state: {time: f.time},
      parts: f.parts
    });
  } catch {
    // It was said; what sticks to the craft does not hang on the record.
  }
}
/** For the card of a landing: that a craft brings grains home, while that is news; else null. It counts from then on. */
export function homeLine(f: Flight): string | null {
  // (A practice begins where one likes: what it brings home counts for nothing.)
  return !state.practiceSession && grainsHome(f) ? broughtHome(f.parts) : null;
}
/** The same for a craft that is recovered. */
export function broughtHome(parts: readonly FlightPart[]): string | null {
  if (!hasGrains(parts)) return null;
  keepKompeito(localStorage);
  return kompeitoNews(localStorage) ? HOME : null;
}
/** Draws it; `dt`: real seconds, 0 while the flight stands still. */
export function drawBand(f: Flight, dt: number): void {
  const {scene, camera, craftRoot, renderer, pipeline} = sceneCore();
  showBand(
    f,
    dt,
    {scene, camera, craft: craftRoot},
    id => objects.get(id),
    pipeline.quality.tier,
    renderer.domElement.height
  );
}
