// After every change to the workshop's craft: the control surfaces its wings are missing, and the smooth joints
// between shaped bodies (reshape.ts completeShapes). No import-time side effects.
import {completeShapes} from './reshape.js';
import {state} from './app-state.js';

export function settleShapes(): void {
  if (!state.parts.some(p => p.shape)) return;
  try {
    state.parts = completeShapes(state.parts);
  } catch (e) {
    // A craft that does not check out is said elsewhere (saving, departing); it is shown as it is.
    console.warn(e);
  }
}
