// The joint between two bodies of a rocket stacked wall to wall: a doubler strap laid over both, its two edges
// screwed down. It carries the craft's paint like the skin beside it, so that a stage reads as one built thing and not as the
// parts it was put together from. Drawn by the part below the joint. Used by shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {BodyShape, ShellShape} from './shape.js';
import {bodySkin, shellSkin, type BodySkin} from './shape-skin.js';
import {columnsAt} from './skin-body.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, smooth, type SkinVertex} from './skin-grid.js';

export type Stacked = BodyShape | ShellShape;
export const stackedSkin = (shape: Stacked): BodySkin =>
  shape.kind === 'body' ? bodySkin(shape) : shellSkin(shape);
/** Half the width of the strap and its thickness (m) on a stage so wide. */
const strap = (wide: number) => ({half: Math.min(0.11, 0.03 + 0.03 * wide), thick: 0.004 + 0.0012 * wide});

/** Half the width (m) of the strap over a joint. */
export const strapHalf = (own: Stacked): number => {
  const {w, h} = stackedSkin(own).end('front');
  return strap(Math.min(w, h)).half;
};
/** `stops`: directions in which something stands on the joint, each with half the angle it takes: the strap is let down before it. */
export function strapSheet(
  grid: Grid,
  own: Stacked,
  above: Stacked,
  lod: Lod,
  stops: readonly (readonly [theta: number, half: number])[] = []
) {
  if (lod > 1) return;
  const low = stackedSkin(own),
    high = stackedSkin(above),
    top = own.length / 2,
    s = low.end('front'),
    {half, thick} = strap(Math.min(s.w, s.h)),
    // (Clear of the facets of the skins under it.)
    out = thick + 0.0009 * Math.min(s.w, s.h) * (lod ? 2.8 : 1),
    bevel = 0.7 * thick;
  if (own.length < 4 * half || above.length < 4 * half) return;
  // (Within the breadth of a fin's flange: it goes under that.)
  const run = 0.07 / Math.min(s.w, s.h),
    /** How much of it stands out in a direction. */
    there = (a: number) =>
      stops.reduce(
        (least, [at, wide]) =>
          Math.min(least, smooth(0, run, Math.abs(Math.atan2(Math.sin(a - at), Math.cos(a - at))) - wide)),
        1
      ),
    plain = columnsAt(low, top, lod),
    // (Columns of its own where it runs down, or a facet of it would still stand out beside a fin.)
    directions = [
      ...plain,
      ...stops.flatMap(([at, wide]) =>
        [-1, 1].flatMap(way =>
          [0, 0.5, 1].map(t => {
            const a = at + way * (wide + t * run);
            return Math.atan2(Math.sin(a), Math.cos(a));
          })
        )
      )
    ]
      .filter((a, i, all) => i < plain.length || all.every((b, j) => j >= i || Math.abs(a - b) > 1e-4))
      .sort((a, b) => (plain[0] > plain[plain.length - 1] ? b - a : a - b)),
    rows = [
      [-half, -0.003],
      [-half, out - bevel],
      [-half + bevel, out],
      [-0.5 * half, out],
      [-0.0005, out],
      [0.0005, out],
      [0.5 * half, out],
      [half - bevel, out],
      [half, out - bevel],
      [half, -0.003]
    ].map(([at, up], i, all) => {
      const skin = at < 0 ? low : high,
        y = at < 0 ? top + at : at - above.length / 2;
      let girth = 0;
      return directions.map((a, k): SkinVertex => {
        const p = skin.point(y, a).setY(top + at),
          n = skin.normal(y, a);
        if (k) girth += p.distanceTo(skin.point(y, directions[k - 1]).setY(top + at));
        const share = there(a);
        p.addScaledVector(n, up > 0 ? up * share - 0.006 * (1 - share) : up - 0.004 * (1 - share));
        const rim = i === 0 || i === all.length - 1;
        return {p, n, skin: [half - Math.abs(at), girth], seam: rim ? [0, 9] : [half - Math.abs(at), 9]};
      });
    });
  const [row, next] = [rows[4], rows[3]],
    face = row[0].p.clone().sub(next[0].p).cross(next[1].p.clone().sub(next[0].p));
  grid.sheet(rows, ZONE.fillet, face.dot(row[0].n ?? new T.Vector3()) < 0);
}
