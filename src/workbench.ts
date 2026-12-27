// The hall as it was left for a flight: where the camera stood, what was chosen, whose settings were open. Coming back
// to the same craft puts it so again. No import-time side effects.
import * as T from 'three';
import {state} from './app-state.js';
import {hooks} from './app-hooks.js';
import {sceneCore} from './scene.js';
import {partWindowPanels} from './flight-panels.js';

interface Bench {
  bay: string;
  /** The ids of the parts that stood there. */
  craft: string;
  eye: T.Vector3;
  target: T.Vector3;
  selected: string | null;
  window: string | null;
}
const craftOf = (): string => state.parts.map(p => p.id).join();
let bench: Bench | null = null;
/** To be asked while the hall is still on the screen. */
export function lookAtBench(): Bench {
  const {camera, controls} = sceneCore();
  return {
    bay: state.bayMode,
    craft: craftOf(),
    eye: camera.position.clone(),
    target: controls.target.clone(),
    selected: state.selected,
    window: partWindowPanels().designPartWindows.last()
  };
}
export function leaveBench(left: Bench | null): void {
  bench = left;
}
/** Puts the hall back as it was left, once, when it is the same craft in the same hall; whether it was. */
export function returnToBench(): boolean {
  const left = bench;
  if (!left || state.flight || state.atCenter) return false;
  bench = null;
  if (left.bay !== state.bayMode || left.craft !== craftOf()) return false;
  const {camera, controls} = sceneCore();
  camera.position.copy(left.eye);
  controls.target.copy(left.target);
  controls.update();
  const stands = (id: string | null) => state.parts.some(p => p.id === id);
  if (left.selected && stands(left.selected)) hooks.select(left.selected);
  if (left.window && stands(left.window) && !document.body.classList.contains('touch'))
    hooks.partWindow(left.window);
  return true;
}
