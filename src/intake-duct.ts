// The way of the air behind an intake (shape.ts `intake`): a duct that follows the bend of its body, from the lip to the
// compressor that stands at its end. The skin (skin-body.ts) draws its wall, intake-faces.ts puts the compressor there.
// Pure geometry.
import type {BodyShape, Section} from './shape.js';
import {bodySkin} from './shape-skin.js';

/** The thickness (m) of an intake's lip: a raked mouth is a fast aircraft's, thin and sharp. */
export const lipOf = ({front, intake}: BodyShape): number =>
  Math.min((intake?.rake ? 0.02 : 0.045) * Math.min(front.w, front.h), 0.08);
/** How far (m) behind the mouth the compressor stands: some three widths, so that one sees into the bend. */
export const ductDepth = ({front, length}: BodyShape): number =>
  Math.min(3 * Math.min(front.w, front.h), 0.62 * length);
const smooth = (t: number) => t * t * (3 - 2 * t);
/** The duct at a share `t` of its depth (0 mouth, 1 compressor): height along the body, middle and section. */
export function ductAt(shape: BodyShape, t: number): {y: number; x: number; z: number; section: Section} {
  const skin = bodySkin(shape),
    {front} = shape,
    y = shape.length / 2 - t * ductDepth(shape),
    s = skin.at(y),
    wall = 4 * lipOf(shape),
    // It narrows toward the engine, and its corners round off.
    narrow = 1 - 0.1 * smooth(t);
  return {
    y,
    x: s.x,
    z: s.z,
    section: {
      w: narrow * (Math.min(s.w, 1.1 * front.w) - wall),
      h: narrow * (Math.min(s.h, front.h) - wall),
      n: front.n + (Math.min(front.n, 2.6) - front.n) * smooth(t)
    }
  };
}
