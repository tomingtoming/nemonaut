// Where one wing runs into another: a winglet bent up out of a wing's tip. Used by skin-wing.ts (for a strake that
// runs into the wing behind it see skin-strake.ts). Pure geometry.
import * as T from 'three';
import type {WingShape} from './shape.js';
import {wingSkin, type WingSkin} from './shape-skin.js';
import {ordered, type Lod, type Place} from './skin-foil.js';
import {Grid, ZONE, steps, type SkinVertex} from './skin-grid.js';

/** Another wing beside this one: its shape, and the matrix from its axes to this one's. */
export interface Beside {
  shape: WingShape;
  toOwn: T.Matrix4;
}
/** Span fraction of a winglet from which it is straight, and the wing's own straight end beside it. */
export const FOLD = 0.38;
export const foldEnd = (wing: WingShape, winglet: WingShape): number =>
  Math.max(
    Math.max(0.5, ...wing.cuts.map(c => c.to)) + 0.004,
    1 - Math.min(0.12, (0.36 * winglet.span) / wing.span)
  );

/** The bend between a wing's end and a winglet: every line along the span goes over from one into the other. */
export function foldSheet(grid: Grid, own: WingShape, line: readonly Place[], wing: Beside, lod: Lod) {
  const skin = wingSkin(own),
    other = wingSkin(wing.shape),
    end = foldEnd(wing.shape, own),
    turn = new T.Matrix3().setFromMatrix4(wing.toOwn),
    // The wing's upper side goes on in the side of the winglet that looks the same way at the bend.
    same = new T.Vector3(0, 0, other.panel.hand).applyMatrix3(turn).z * skin.panel.hand >= 0 ? 1 : -1,
    places = ordered(skin, line),
    e = 1e-3,
    ends = places.map(({x, side}) => {
      const far: 1 | -1 = side * same > 0 ? 1 : -1,
        a = other.point(end, x, far),
        ta = other
          .point(end + e, x, far)
          .sub(a)
          .applyMatrix3(turn)
          .normalize(),
        b = skin.point(FOLD, x, side),
        tb = skin
          .point(FOLD + e, x, side)
          .sub(b)
          .normalize();
      a.applyMatrix4(wing.toOwn);
      const reach = 0.6 * a.distanceTo(b);
      return {a, b, c: a.clone().addScaledVector(ta, reach), d: b.clone().addScaledVector(tb, -reach)};
    }),
    rows = steps(0, 1, [12, 7, 4][lod]).map(t =>
      ends.map(({a, b, c, d}, i): SkinVertex => {
        const s = 1 - t,
          p = a
            .clone()
            .multiplyScalar(s ** 3)
            .addScaledVector(c, 3 * s * s * t)
            .addScaledVector(d, 3 * s * t * t)
            .addScaledVector(b, t ** 3),
          chord = other.chord(end) * s + skin.chord(FOLD) * t;
        return {
          p,
          skin: [(t - 1) * FOLD * own.span, p.y],
          seam: [places[i].x * chord, (1 - places[i].x) * chord],
          girth: chord
        };
      })
    );
  grid.sheet(rows, ZONE.skin);
  const aft = new T.Vector3(0, -1, 0);
  grid.sheet(
    rows.map(row => [row[row.length - 1], row[0]].map(v => ({...v, n: aft}))),
    ZONE.trailing
  );
}
