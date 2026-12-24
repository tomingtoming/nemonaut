// The splitter plate of an air intake that stands beside a hull, and the wedge behind it: the slow air along the hull
// goes round the trunk instead of into its mouth. Used by shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {BodyShape} from './shape.js';
import {bodySkin} from './shape-skin.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, steps, type SkinVertex} from './skin-grid.js';
import {Hull, type HullBody} from './skin-hull.js';

export function diverterSheets(grid: Grid, shape: BodyShape, bodies: readonly HullBody[], lod: Lod) {
  if (!shape.intake || !bodies.length) return;
  const skin = bodySkin(shape),
    hull = new Hull(bodies),
    mouth = skin.end('front'),
    half = shape.length / 2,
    middle = new T.Vector3(mouth.x, half, mouth.z),
    // Square to the trunk, toward the hull, and along the plate.
    d = hull.normal(middle).setY(0).normalize().negate(),
    t = new T.Vector3(-d.z, 0, d.x),
    centre = (y: number): T.Vector3 => {
      const {x, z} = skin.at(y);
      return new T.Vector3(x, y, z);
    },
    // How far the trunk reaches toward the hull at a height, and to both sides.
    reach = (y: number, way: T.Vector3) =>
      steps(-Math.PI, Math.PI, 48).reduce(
        (most, a) => Math.max(most, skin.point(y, a).sub(centre(y)).dot(way)),
        0
      ),
    point = (y: number, along: number, out: number): T.Vector3 =>
      centre(y).addScaledVector(t, along).addScaledVector(d, out),
    /** From a point toward the hull until it meets it. */
    ground = (p: T.Vector3): T.Vector3 => {
      for (let k = 0; k < 8; k++) p.addScaledVector(d, hull.outside(p));
      return p;
    },
    edge = half - 0.03,
    inner = reach(edge, d),
    gap = hull.outside(point(edge, 0, inner)),
    wide = 0.84 * Math.min(reach(edge, t), reach(edge, t.clone().negate())),
    size = Math.min(mouth.w, mouth.h);
  // Not beside a hull at all, or grown into it already.
  if (gap < 0.02 || gap > 0.45 * size || wide < 0.05) return;
  const thick = Math.min(0.014, 0.4 * gap),
    front = half + 0.3 * size,
    knee = half - 0.02,
    // (The mouth's lip leans back by its rake.)
    back = half - 0.1 * size - Math.min(Math.tan(Math.abs(shape.intake.rake)) * mouth.h, 0.38 * shape.length),
    out = inner + thick / 2 + 0.002,
    // The plate, from under the lip to a front edge with round corners.
    ys = [
      back,
      ...steps(0, 1, [10, 6, 4][lod]).map(v => knee + (front - knee) * Math.sin((v * Math.PI) / 2))
    ],
    width = (y: number) => wide * (1 - Math.max(0, (y - knee) / (front - knee)) ** 5) ** 0.2,
    // Its middle surface is drawn to a sharp edge all round, the way a plate is bevelled.
    side = (way: 1 | -1): SkinVertex[][] =>
      ys.map(y => {
        const w = width(y),
          bevel = Math.min(w, 2.2 * thick),
          near = Math.min(1, (front - y) / (2.2 * thick));
        return [-w, -w + bevel, 0, w - bevel, w].map((a, i): SkinVertex => ({
          p: point(Math.min(y, half), a, out + (way * (i % 4 ? thick : 0) * near) / 2).setY(y),
          n: d.clone().multiplyScalar(way),
          skin: [a, y],
          ao: way > 0 ? 0.6 : 1
        }));
      });
  sheet(grid, side(-1), ZONE.leading, d.clone().negate());
  sheet(grid, side(1), ZONE.leading, d);
  // The wedge: two walls from a keel on the hull behind the plate's edge, wider aft until the trunk has met the hull.
  const from = half + 0.12 * size,
    aft =
      steps(half, -half + 0.05, 40).find(y => hull.outside(point(y, 0, reach(y, d))) < 0.01) ?? -half + 0.05,
    rows = steps(0, 1, [14, 9, 5][lod]).map(v => from + (aft - from) * v);
  for (const way of [1, -1] as const) {
    const wall = rows.map((y): SkinVertex[] => {
      const v = (from - y) / (from - aft),
        at = Math.min(y, half),
        w = way * 0.62 * wide * Math.sin((Math.min(1, 1.25 * v) * Math.PI) / 2),
        // Under the plate, and behind it in the trunk's skin.
        top = point(at, w, y > back ? out : reach(at, d) - 0.02).setY(y),
        // Where the trunk lies in the hull already nothing is left between them.
        base = hull.outside(top) > 0 ? ground(top.clone()).addScaledVector(d, 0.01) : top.clone();
      return [0, 0.5, 1].map(k => ({p: top.clone().lerp(base, k), skin: [k * gap, y], ao: 0.55 + 0.2 * k}));
    });
    sheet(grid, wall, ZONE.fillet, t.clone().multiplyScalar(way));
  }
}
/** Adds a sheet that is seen from the side `toward` points to. */
function sheet(grid: Grid, rows: SkinVertex[][], zone: number, toward: T.Vector3) {
  const i = rows.length >> 1,
    [a, b, c] = [rows[i - 1][0].p, rows[i][0].p, rows[i - 1][rows[0].length - 1].p],
    face = b.clone().sub(a).cross(c.clone().sub(a));
  grid.sheet(rows, zone, face.dot(toward) < 0);
}
