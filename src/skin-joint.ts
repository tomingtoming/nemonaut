// The joint between two bodies of a rocket stacked wall to wall: a doubler strap laid over both, its two edges
// screwed down. It carries the craft's paint like the skin beside it, so that a stage reads as one built thing and not as the
// parts it was put together from. Drawn by the part below the joint. Used by shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {BodyShape, ShellShape} from './shape.js';
import {bodySkin, shellSkin, type BodySkin} from './shape-skin.js';
import {columnsAt} from './skin-body.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, type SkinVertex} from './skin-grid.js';

export type Stacked = BodyShape | ShellShape;
export const stackedSkin = (shape: Stacked): BodySkin =>
  shape.kind === 'body' ? bodySkin(shape) : shellSkin(shape);
/** Half the width of the strap and its thickness (m) on a stage so wide. */
const strap = (wide: number) => ({half: Math.min(0.11, 0.03 + 0.03 * wide), thick: 0.004 + 0.0012 * wide});

export function strapSheet(grid: Grid, own: Stacked, above: Stacked, lod: Lod) {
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
  const directions = columnsAt(low, top, lod),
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
        p.addScaledVector(n, up);
        const rim = i === 0 || i === all.length - 1;
        return {p, n, skin: [half - Math.abs(at), girth], seam: rim ? [0, 9] : [half - Math.abs(at), 9]};
      });
    });
  const [row, next] = [rows[4], rows[3]],
    face = row[0].p.clone().sub(next[0].p).cross(next[1].p.clone().sub(next[0].p));
  grid.sheet(rows, ZONE.fillet, face.dot(row[0].n ?? new T.Vector3()) < 0);
}
