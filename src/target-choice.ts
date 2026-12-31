// What the player chooses as the target: a craft or a world, one at a time (relative-navigation.ts, world-target.ts), and
// what stands on the goal line then. Of a target and an aim (aims.ts) the one chosen last does: a target puts the aim aside,
// an aim taken afterwards leaves the target where it is. No import-time side effects.
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {aim, onAim, type Aim} from './aims.js';
import type {OrbitingBody} from './bodies.js';
import type {Flight} from './core.js';
import {setTarget} from './relative-navigation.js';
import {keepWorld, worldTarget} from './world-target.js';

/** The aim that was there when the target was chosen. */
let aside: Aim | null = null,
  listening = false;
/** Called with every choice of a target. */
export function putAimAside(): void {
  aside = aim();
  if (listening) return;
  listening = true;
  onAim(() => (aside = null));
}
/** The aim that stands before the target now; null: the target has the line, if there is one. */
export const aimBefore = (): Aim | null => (aim() === aside ? null : aim());
export const hasTarget = (f: Flight): boolean => !!f.navigationTarget || !!worldTarget(f);
function chosen(): void {
  putAimAside();
  hooks.updateNavigation();
  hooks.updateDebrisList();
}
/** The world becomes the target of the craft in control; null: it has none any more. */
export function targetWorld(world: OrbitingBody | null): void {
  const f = state.flight;
  if (!f) return;
  setTarget(f, f, null);
  keepWorld(f, world);
  chosen();
}
export function targetCraft(target: Flight | null): void {
  const f = state.flight;
  if (!f) return;
  setTarget(f, f, target);
  chosen();
}
