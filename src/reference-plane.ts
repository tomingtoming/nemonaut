// Where a reference drawing stands in the hall: upright through the craft's middle, square to the side view (key 1) or to
// the plan (an aircraft from above, a rocket from the front), its left and up as the player sees them there. Pure.
import * as T from 'three';

export const REFERENCE_SIDES = ['side', 'plan'] as const;
export type ReferenceSide = (typeof REFERENCE_SIDES)[number];
export interface Reference {
  /** Width of the whole picture and the place of its middle, to the right and up as it is seen (m). */
  wide: number;
  x: number;
  y: number;
  /** 0 to 1. */
  seen: number;
  shown: boolean;
  /** Left and right changed over. */
  turned: boolean;
  /** Drawn over the craft and not behind its near half. */
  over: boolean;
}
export const REFERENCE_LIMITS = {wide: [0.5, 80], place: [-40, 40], seen: [0.05, 1]} as const;
/** To the right, up and to the viewer, in the craft's axes. */
export function referenceAxes(side: ReferenceSide, lying: boolean): [T.Vector3, T.Vector3, T.Vector3] {
  const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  if (side === 'side') return [v(0, 0, -1), v(0, 1, 0), v(1, 0, 0)];
  return lying ? [v(0, 0, -1), v(-1, 0, 0), v(0, 1, 0)] : [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)];
}
/** Over the craft, and as large along its longer side: drawings are cut close to what they show. */
export function referenceOver(
  bounds: T.Box3,
  side: ReferenceSide,
  lying: boolean,
  aspect: number
): Reference {
  const [right, up] = referenceAxes(side, lying),
    empty = bounds.isEmpty(),
    middle = empty ? new T.Vector3(0, 3, 0) : bounds.getCenter(new T.Vector3()),
    size = empty ? new T.Vector3(6, 6, 6) : bounds.getSize(new T.Vector3()),
    across = Math.abs(size.dot(right)),
    high = Math.abs(size.dot(up)),
    round = (n: number) => Math.round(n * 20) / 20;
  return {
    wide: round(T.MathUtils.clamp(across >= high ? across : high * aspect, ...REFERENCE_LIMITS.wide)),
    x: round(middle.dot(right)),
    y: round(middle.dot(up)),
    seen: 0.5,
    shown: true,
    turned: false,
    over: false
  };
}
/** Settings read back from the browser's storage; null: not ones of ours. */
export function readReference(value: unknown): Reference | null {
  if (typeof value !== 'object' || value === null) return null;
  const at = new Map<string, unknown>(Object.entries(value)),
    number = (key: string, [least, most]: readonly [number, number]) => {
      const n = at.get(key);
      return typeof n === 'number' && Number.isFinite(n) ? T.MathUtils.clamp(n, least, most) : null;
    },
    wide = number('wide', REFERENCE_LIMITS.wide),
    x = number('x', REFERENCE_LIMITS.place),
    y = number('y', REFERENCE_LIMITS.place),
    seen = number('seen', REFERENCE_LIMITS.seen);
  if (wide === null || x === null || y === null || seen === null) return null;
  return {
    wide,
    x,
    y,
    seen,
    shown: at.get('shown') !== false,
    turned: at.get('turned') === true,
    over: at.get('over') === true
  };
}
/** How much of the picture's strength is left as the view turns away from it: seen askew it would only mislead. */
export const squareOn = (cosine: number): number => T.MathUtils.smoothstep(Math.abs(cosine), 0.9, 0.97);
