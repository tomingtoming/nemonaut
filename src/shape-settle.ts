// After every change to the workshop's craft: the control surfaces its wings are missing, and the smooth joints
// between shaped bodies (reshape.ts completeShapes). No import-time side effects.
import {completeShapes} from './reshape.js';
import {state} from './app-state.js';
import type {FlightPart} from './core.js';

export const settleShapes = (): void => void (state.parts = settledShapes(state.parts));
/** Any craft's parts with all that; as they are where there is nothing to find. */
export function settledShapes(parts: FlightPart[]): FlightPart[] {
  if (!parts.some(p => p.shape)) return parts;
  try {
    return completeShapes(parts);
  } catch (e) {
    // A craft that does not check out is said elsewhere (saving, departing); it is shown as it is.
    console.warn(e);
    return parts;
  }
}
