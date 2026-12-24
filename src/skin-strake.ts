// A strake or a dorsal fin that runs aft into the leading edge of the wing behind it. Used by skin-wing.ts. Pure
// geometry.
import * as T from 'three';
import type {WingShape} from './shape.js';
import {wingSkin} from './shape-skin.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, smooth, steps, type SkinVertex} from './skin-grid.js';
import {Hull, type HullBody} from './skin-hull.js';
import {filletCurves, onFillet, standing, type Behind} from './skin-root.js';

/** Share of the chord of the wing behind at which a strake ends inside it. */
const IN = 0.15;

/**
 * A ridge that rises from a point on the hull to its full height at the leading edge of the wing behind. Its last
 * section is that wing's own there, with the fillet at its root: the two are one surface where they meet. Ahead of it
 * the section shrinks toward the toe.
 */
export function strakeSheets(
  grid: Grid,
  own: WingShape,
  bodies: readonly HullBody[],
  behind: Behind,
  lod: Lod
): boolean {
  const skin = wingSkin(own),
    hull = new Hull(bodies),
    other = wingSkin(behind.shape),
    lip = 0.7 * hull.lip(lod),
    toe = skin.point(0, 0),
    top = skin.point(1, 0.5).x,
    // The hull straight below a point. (It answers along its own radius: a few steps until that is straight below.)
    floor = (y: number, z: number): number => {
      const p = new T.Vector3(top, y, z);
      for (let k = 0; k < 6; k++) p.x = hull.project(p).x;
      return p.x;
    },
    // The wing behind on its hull, in its own axes.
    {line, root} = standing(behind.shape, behind.on, lod),
    chord = line.reduce((best, {x}) => (Math.abs(x - IN) < Math.abs(best - IN) ? x : best), 1),
    /** Its skin at a height over the strake's root: `side` 0 for the middle. */
    at = (x: number, side: 0 | 1 | -1): T.Vector3 => {
      const a = other.point(0, chord, side).applyMatrix4(behind.toOwn),
        b = other.point(1, chord, side).applyMatrix4(behind.toOwn);
      return other.point((x - a.x) / (b.x - a.x), chord, side).applyMatrix4(behind.toOwn);
    },
    end = at(top, 0),
    high = top - floor(end.y, end.z);
  if (toe.y - end.y < 0.2 || high < 0.03) return false;
  const along = [20, 12, 7][lod],
    down = [9, 6, 4][lod],
    cap = [4, 3, 2][lod],
    curves = root && filletCurves(other, root, line, lod),
    nose = (toe.y - other.point(0, 0).applyMatrix4(behind.toOwn).y) / (toe.y - end.y);
  for (const side of [1, -1] as const) {
    // The side of the wing behind that looks the same way.
    const face: 1 | -1 = at(top, 1).z > end.z === side > 0 ? 1 : -1,
      curve = curves?.[line.findIndex(p => p.x === chord && p.side === face)],
      // The last section, from the crest down to the hull: how high each point lies over the hull, how far aft and
      // how far from the middle.
      wall = Math.abs(at(top, face).z - end.z),
      r = Math.min(wall, 0.6 * high),
      // Where the fillet lets go of the wing's skin.
      free = curve
        ? Math.min(top - r - 0.01, curve.q.clone().applyMatrix4(behind.toOwn).x)
        : top - high + 0.01,
      points: T.Vector3[] = [
        ...steps(0, Math.PI / 2, cap).map(a => {
          const p = at(top - r * (1 - Math.cos(a)), 0);
          p.z += side * wall * Math.sin(a);
          return p;
        }),
        ...steps(0, 1, 2)
          .slice(1)
          .map(t => at(top - r + (free - top + r) * t, face)),
        ...steps(1, 0, down)
          .slice(1)
          .map(t => (curve ? onFillet(curve, t).applyMatrix4(behind.toOwn) : at(free - 0.01 * (1 - t), face)))
      ],
      section = points.map(p => ({
        high: p.x - floor(p.y, p.z),
        aft: p.y,
        // …the wing's own half thickness, and what the fillet lays on it.
        half: Math.min(Math.abs(p.z - at(p.x, 0).z), Math.abs(at(p.x, face).z - at(p.x, 0).z)),
        more: Math.abs(p.z - at(p.x, 0).z),
        x: p.x
      })),
      rows = steps(0, 1, along).map(u => {
        const rise = 0.35 * u + 0.65 * u * u,
          // Slender ahead; beside the nose of the wing behind as wide as the tongue of its fillet there.
          wide = (0.01 + 0.99 * u ** 0.9) * (1 + 0.35 * smooth(nose - 0.35, nose, u) * smooth(1, nose, u)),
          // Where it dives under the wing's skin the last hair is hidden.
          sunk = 0.003 * smooth(nose, 1, u),
          row = section.map(({high: up, aft, half, more, x}): SkinVertex => {
            const y = toe.y + (aft - toe.y) * u,
              z =
                toe.z +
                (at(x, 0).z - toe.z) * u +
                side * Math.max(0, half * (0.04 + 0.96 * u ** 0.8) + (more - half) * wide - sunk);
            const p = new T.Vector3(floor(y, z) + up * rise + 0.006 * (1 - u), y, z);
            // Nowhere nearer to the hull than its edge is: the facets of the two would cross.
            if (hull.outside(p) < lip) {
              const foot = hull.project(p);
              p.copy(foot).addScaledVector(hull.normal(foot), lip);
            }
            return {p};
          }),
          last = row[row.length - 1],
          foot = hull.project(last.p),
          n = hull.normal(foot);
        last.p = foot.clone().addScaledVector(n, lip);
        last.n = n;
        row.push({p: foot.clone().addScaledVector(n, -0.01), n, seam: [0, 9]});
        let left = 0;
        const flare = Math.max(0.05, behind.shape.fillet);
        for (let i = row.length - 2; i >= 0; i--) {
          if (i < row.length - 2) left += row[i].p.distanceTo(row[i + 1].p);
          row[i].seam = [left, 9];
          row[i].skin = [left, row[i].p.y];
          row[i].ao = 0.85 + 0.15 * Math.min(1, Math.abs(left - 0.4 * flare) / flare);
        }
        return row;
      });
    grid.sheet(rows, ZONE.fillet, side > 0);
  }
  return true;
}
