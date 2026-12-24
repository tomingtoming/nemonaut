// Puts what the flown craft has been through (flown-watch.ts) on its objects, when it changes or they were made anew.
import type * as T from 'three';
import type {Flight} from './core.js';
import {objects} from './scene.js';
import {showFlown} from './dress.js';
import {readFlown} from './flown.js';
import {watchFlown} from './flown-watch.js';

/** What each object shows. */
const shown = new WeakMap<T.Object3D, string>();
export function showHistory(flight: Flight) {
  if (!watchFlown(flight)) return;
  for (const p of flight.parts) {
    const o = objects.get(p.id),
      code = p.paint?.startsWith('^') ? p.paint.slice(0, p.paint.indexOf('^', 1)) : '';
    if (!o || (shown.get(o) ?? '') === code) continue;
    const flown = readFlown(p.paint);
    if (!flown) continue;
    shown.set(o, code);
    showFlown(o, flown);
  }
}
