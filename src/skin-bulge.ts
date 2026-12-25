// The smooth bulge on the upper side of a wing or a body over a folding leg that needs more height than there is
// (gear-room.ts says how much and where). It is a sheet laid on the skin that is there: at its rim it goes under it. It has
// the skin's own coordinates, so paint and the lines of the panels run on over it. Drawing only. Pure geometry.
import * as T from 'three';
import {SkinField} from './skin-field.js';
import {ZONE, type Grid, type SkinVertex} from './skin-grid.js';

/** Raised by `high` (m) over a rectangle of the leg's mounting plane, and less and less around it. */
export interface Hump {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  high: number;
}
export interface Bulge {
  /** From the skin's own axes to the leg's: +Y up from its mounting, +Z ahead. */
  toLeg: T.Matrix4;
  humps: readonly Hump[];
}
/** Beside, ahead of and behind a hump its slope is so many times as long as it is high. */
const BESIDE = 2.2,
  AHEAD = 3,
  BEHIND = 4.5,
  /** The bulge dies out toward the leading edge of a skin over this distance (m), and over half of it toward any other. */
  EDGE = 0.45,
  /** No craft is higher (m) over a leg's mounting. */
  HIGH = 12,
  LEVEL = 0.28,
  /** Its rim lies so far (m) under the skin. */
  UNDER = 0.004;
function humpAt(h: Hump, x: number, z: number): number {
  const across = Math.abs(x - h.x),
    along = Math.abs(z - h.z),
    // Whole over an oval round the rectangle, nothing outside a larger one, rounder.
    [a, b] = [1.19 * h.halfX + 0.02, 1.19 * h.halfZ + 0.02],
    inner = ((across / a) ** 4 + (along / b) ** 4) ** 0.25 - 1;
  if (inner <= 0) return h.high;
  const outer =
    1 -
    ((across / (a + Math.max(0.1, BESIDE * h.high))) ** 2.4 +
      (along / (b + Math.max(0.12, (z > h.z ? AHEAD : BEHIND) * h.high))) ** 2.4) **
      (1 / 2.4);
  return outer <= 0 ? 0 : h.high * T.MathUtils.smootherstep(outer / (outer + 0.45 * inner), 0, 1);
}
/** The upper side of a skin over the leg's plane: heights as the leg's axes have them. */
export class UpperSide {
  readonly field: SkinField;
  readonly normal = new T.Vector3();
  /** `over`: the piece of the leg's plane that is asked about. */
  constructor(skins: readonly T.Object3D[], toLeg: T.Matrix4, over: T.Box3) {
    // Seen upside down it is the first skin one meets.
    this.field = new SkinField(
      skins,
      new T.Matrix4().makeScale(1, -1, 1).multiply(toLeg),
      new T.Box3(new T.Vector3(over.min.x, -HIGH, over.min.z), new T.Vector3(over.max.x, 1, over.max.z))
    );
  }
  /** `level`: only where it leans ahead or back by less than this; the bulge ends before a wing turns down to its leading edge. */
  at(x: number, z: number, level = 1): number | null {
    const y = this.field.over(x, z, -HIGH, this.normal);
    this.normal.y *= -1;
    return y === null || this.normal.y < 0.2 || Math.abs(this.normal.z) > level ? null : -y;
  }
}
export interface Swelling {
  x0: number;
  z0: number;
  step: number;
  nx: number;
  nz: number;
  /** At every point, row after row along x: the skin's height, null where there is none, and what the bulge adds. */
  skin: (number | null)[];
  added: number[];
}
const extentOf = (humps: readonly Hump[], more = 0) => ({
  x0: Math.min(...humps.map(h => h.x - 1.19 * h.halfX - Math.max(0.1, BESIDE * h.high))) - more,
  x1: Math.max(...humps.map(h => h.x + 1.19 * h.halfX + Math.max(0.1, BESIDE * h.high))) + more,
  z0: Math.min(...humps.map(h => h.z - 1.19 * h.halfZ - Math.max(0.12, BEHIND * h.high))) - more,
  z1: Math.max(...humps.map(h => h.z + 1.19 * h.halfZ + Math.max(0.12, AHEAD * h.high))) + more
});
/** The bulge as it lies on a skin: it keeps clear of the skin's edges. */
export function swellingOn(humps: readonly Hump[], upper: UpperSide, step: number): Swelling {
  const {x0, x1, z0, z1} = extentOf(humps, step),
    nx = Math.ceil((x1 - x0) / step) + 1,
    nz = Math.ceil((z1 - z0) / step) + 1,
    skin: (number | null)[] = [],
    added: number[] = [],
    level = (x: number, z: number) => upper.at(x, z, LEVEL),
    edge: [number, number][] = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) skin.push(level(x0 + i * step, z0 + j * step));
  // (A step from one piece of skin to another is an end too.)
  const whole = [...skin];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++)
      for (const k of [j * nx + i + 1, (j + 1) * nx + i]) {
        const [a, b] = [whole[j * nx + i], whole[k]];
        if ((k % nx === 0 && k === j * nx + i + 1) || typeof a !== 'number' || typeof b !== 'number')
          continue;
        if (Math.abs(a - b) > 1.2 * step) skin[j * nx + i] = skin[k] = null;
      }
  // Where the skin ends between two points of the grid, to a fraction of a step: the bulge dies out along a clean line.
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++)
      for (const [di, dj] of [
        [1, 0],
        [0, 1]
      ]) {
        if (i + di >= nx || j + dj >= nz) continue;
        const here = skin[j * nx + i] !== null;
        if (here === (skin[(j + dj) * nx + i + di] !== null)) continue;
        let [low, high] = [0, 1];
        for (let k = 0; k < 6; k++) {
          const half = (low + high) / 2;
          if ((level(x0 + (i + half * di) * step, z0 + (j + half * dj) * step) !== null) === here) low = half;
          else high = half;
        }
        edge.push([x0 + (i + low * di) * step, z0 + (j + low * dj) * step]);
      }
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const [x, z] = [x0 + i * step, z0 + j * step];
      // Two that meet run into one another without a crease.
      const high =
        skin[j * nx + i] === null ? 0 : humps.reduce((sum, h) => sum + humpAt(h, x, z) ** 4, 0) ** 0.25;
      let near = Infinity;
      if (high)
        for (const [a, b] of edge) near = Math.min(near, ((a - x) ** 2 + (b - z) ** 2) * (b > z ? 1 : 4));
      added.push(high && high * T.MathUtils.smootherstep(Math.sqrt(near), 0, EDGE));
    }
  return {x0, z0, step, nx, nz, skin, added};
}
/** What a swelling adds over a point, between its four. */
export function addedAt(s: Swelling, x: number, z: number): number {
  const u = (x - s.x0) / s.step,
    v = (z - s.z0) / s.step,
    i = Math.floor(u),
    j = Math.floor(v);
  if (i < 0 || j < 0 || i + 1 >= s.nx || j + 1 >= s.nz) return 0;
  const at = (a: number, b: number) => s.added[(j + b) * s.nx + i + a],
    [p, q] = [u - i, v - j];
  return (at(0, 0) * (1 - p) + at(1, 0) * p) * (1 - q) + (at(0, 1) * (1 - p) + at(1, 1) * p) * q;
}
/** Lays the bulges on a skin made so far, `on`: the pieces it consists of; `placeOn`: the coordinates of the skin near a point. */
export function bulgeSheets(
  grid: Grid,
  bulges: readonly Bulge[],
  lod: 0 | 1 | 2,
  on: readonly Grid[],
  placeOn: (p: T.Vector3) => Pick<SkinVertex, 'skin' | 'seam' | 'girth'>
) {
  if (!bulges.length || grid.empty) return;
  const meshes = on.filter(g => !g.empty).map(g => new T.Mesh(g.geometry()));
  for (const {toLeg, humps} of bulges) {
    const {x0, x1, z0, z1} = extentOf(humps),
      upper = new UpperSide(
        meshes,
        toLeg,
        new T.Box3(new T.Vector3(x0 - 0.3, 0, z0 - 0.3), new T.Vector3(x1 + 0.3, 0, z1 + 0.3))
      ),
      long = Math.max(...humps.map(h => 2 * h.halfZ + (AHEAD + BEHIND) * h.high)),
      step = Math.max(0.03, long / [56, 28, 18][lod]),
      s = swellingOn(humps, upper, step),
      back = toLeg.clone().invert(),
      points: (SkinVertex & {n: T.Vector3})[] = [],
      index = new Map<number, number>(),
      triangles: number[] = [],
      raised = (i: number, j: number) =>
        s.added[T.MathUtils.clamp(j, 0, s.nz - 1) * s.nx + T.MathUtils.clamp(i, 0, s.nx - 1)],
      most = Math.max(...humps.map(h => h.high)),
      point = (i: number, j: number): number => {
        const key = j * s.nx + i,
          known = index.get(key);
        if (known !== undefined) return known;
        const [x, z] = [s.x0 + i * step, s.z0 + j * step],
          y = upper.at(x, z) ?? 0,
          n = upper.normal.clone().divideScalar(Math.max(0.2, upper.normal.y));
        n.x -= (raised(i + 1, j) - raised(i - 1, j)) / (2 * step);
        n.z -= (raised(i, j + 1) - raised(i, j - 1)) / (2 * step);
        const high = raised(i, j);
        const p = new T.Vector3(x, y + high - UNDER * (1 - Math.min(1, high / (0.2 * most))), z).applyMatrix4(
          back
        );
        points.push({p, n: n.normalize().transformDirection(back), ...placeOn(p)});
        index.set(key, points.length - 1);
        return points.length - 1;
      },
      mirrored = toLeg.determinant() < 0;
    for (let j = 0; j + 1 < s.nz; j++)
      for (let i = 0; i + 1 < s.nx; i++) {
        const corners = [
          [i, j],
          [i, j + 1],
          [i + 1, j + 1],
          [i + 1, j]
        ];
        if (corners.some(([a, b]) => s.skin[b * s.nx + a] === null)) continue;
        if (corners.every(([a, b]) => raised(a, b) < UNDER)) continue;
        const [a, b, c, d] = corners.map(([k, l]) => point(k, l));
        triangles.push(...(mirrored ? [a, c, b, a, d, c] : [a, b, c, a, c, d]));
      }
    grid.patch(points, triangles, ZONE.skin);
  }
  for (const {geometry} of meshes) geometry.dispose();
}
