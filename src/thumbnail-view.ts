// How a part is shown in its catalogue thumbnail: the direction it is seen from and a display-only scale
// that keeps long or thin parts readable. Pure; asset-loader.ts applies both when it renders the thumbnails.

/** Parts that read better from another side than their family's: the eye direction (x, y, z), unnormalised. */
const EYE: Record<string, readonly [number, number, number]> = {
  lightCabin: [1.9, 0.35, 0.9],
  lightNose: [1.6, 0.25, 1.2],
  lightTail: [1.9, 0.5, 0.9],
  sail: [1.9, 0.4, 0.7],
  hullBow: [1.7, 1.1, -0.9],
  airscrewPod: [1.3, 0.9, 1.2]
};
/**
 * The direction from a part towards the thumbnail camera. Heat shields show their rim and ablator face,
 * engines their bell; `EYE` overrides both for single parts.
 */
export function thumbnailEye(type: string, thrust: boolean): [number, number, number] {
  const own = EYE[type];
  if (own) return [...own];
  return [1.25, /^heatShield/.test(type) ? -0.3 : thrust ? -0.32 : 0.75, 1.7];
}
/** Longest side over the next one beyond which a part is drawn shortened. */
export const THUMBNAIL_ASPECT = 5;
/** Smallest drawn side as a fraction of the longest drawn one. */
export const THUMBNAIL_THICKNESS = 0.09;
/**
 * Display scale of a part of the given box size: a part much longer than it is wide (a 4 m strut, a whip
 * antenna, a keel) is drawn shortened to THUMBNAIL_ASPECT, and no side is drawn thinner than
 * THUMBNAIL_THICKNESS of the longest then, so nothing shrinks to a hairline. Other parts keep (1, 1, 1).
 */
export function thumbnailScale(size: readonly number[]): [number, number, number] {
  const order = [0, 1, 2].sort((a, b) => size[b] - size[a]),
    scale: [number, number, number] = [1, 1, 1],
    [long, mid] = order;
  // Only rod-like parts: plates (wings, panels) keep their true thickness.
  if (!(size[long] > THUMBNAIL_ASPECT * size[mid])) return scale;
  const length = size[mid] * THUMBNAIL_ASPECT;
  scale[long] = length / size[long];
  for (const axis of order.slice(1))
    if (size[axis] > 0) scale[axis] = Math.max(size[axis], length * THUMBNAIL_THICKNESS) / size[axis];
  return scale;
}
