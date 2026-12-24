// The selected part moved by the arrow keys, by centimetres and along the craft's own axes: left and right as the player
// sees them, and away and near (seen level, up and down); PageUp and PageDown are always the height. Pure.
import * as T from 'three';

/** Metres of a press: plain, with Shift, with Ctrl. */
export const NUDGE = {plain: 0.05, fine: 0.01, coarse: 0.25} as const;
export const AXIS_NAMES = ['左右', '高さ', '前後'] as const;
export interface Nudge {
  axis: 0 | 1 | 2;
  sign: 1 | -1;
}
/** Seen flatter than this the arrows up and down are the height. */
const LEVEL = Math.sin((20 * Math.PI) / 180);
/** `right`: to the viewer's right; `forward`: the way the viewer looks. */
export function nudgeOf(code: string, right: T.Vector3, forward: T.Vector3): Nudge | null {
  if (code === 'PageUp') return {axis: 1, sign: 1};
  if (code === 'PageDown') return {axis: 1, sign: -1};
  const across: Nudge =
      Math.abs(right.x) >= Math.abs(right.z)
        ? {axis: 0, sign: right.x > 0 ? 1 : -1}
        : {axis: 2, sign: right.z > 0 ? 1 : -1},
    // The other axis of the floor, on the side that is away from the viewer: over the left shoulder of "right".
    away = new T.Vector3(0, 1, 0).cross(right),
    along: Nudge =
      across.axis === 0 ? {axis: 2, sign: away.z > 0 ? 1 : -1} : {axis: 0, sign: away.x > 0 ? 1 : -1},
    turned = ({axis, sign}: Nudge): Nudge => ({axis, sign: sign > 0 ? -1 : 1});
  if (code === 'ArrowRight') return across;
  if (code === 'ArrowLeft') return turned(across);
  const up: Nudge = Math.abs(forward.y) < LEVEL ? {axis: 1, sign: 1} : along;
  if (code === 'ArrowUp') return up;
  if (code === 'ArrowDown') return turned(up);
  return null;
}
