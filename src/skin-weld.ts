// The fillet between a body and the side of another it is mounted on: an intake trunk, a pod, a nacelle. It runs
// along both lines where the two skins cross. Used by shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {BodyShape} from './shape.js';
import {bodySkin, type BodySkin} from './shape-skin.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, smooth, steps, type SkinVertex} from './skin-grid.js';
import {Hull, type HullBody} from './skin-hull.js';

/** The radius a fillet has when nobody chose one. */
export const weldRadius = (shape: BodyShape): number =>
  shape.fillet ??
  Math.min(0.5, 0.14 * Math.min(shape.front.w, shape.front.h, shape.rear.w, shape.rear.h) + 0.01);

/** The two directions round a body's section at which it leaves the hull, the arc between them (rising) outside. */
export function crossings(skin: BodySkin, hull: Hull, y: number): readonly [number, number] | null {
  const n = 48,
    out = (a: number) => hull.outside(skin.point(y, a)) > 0,
    found: {a: number; leaves: boolean}[] = [];
  let before = out(-Math.PI);
  for (let i = 1; i <= n; i++) {
    const a = -Math.PI + (2 * Math.PI * i) / n,
      now = out(a);
    if (now !== before) {
      let low = a - (2 * Math.PI) / n,
        high = a;
      for (let k = 0; k < 14; k++) {
        const middle = (low + high) / 2;
        if (out(middle) === before) low = middle;
        else high = middle;
      }
      found.push({a: (low + high) / 2, leaves: now});
    }
    before = now;
  }
  if (found.length !== 2) return null;
  const from = found[0].leaves ? found[0] : found[1],
    to = found[0].leaves ? found[1] : found[0];
  return [from.a, to.a < from.a ? to.a + 2 * Math.PI : to.a];
}
export function weldSheets(grid: Grid, shape: BodyShape, bodies: readonly HullBody[], lod: Lod) {
  const wanted = weldRadius(shape);
  if (wanted < 0.004 || !bodies.length) return;
  const skin = bodySkin(shape),
    hull = new Hull(bodies),
    half = shape.length / 2,
    edge = Math.min(0.02, half / 10),
    look = steps(-half + edge, half - edge, 40),
    stands = look.map(y => !!crossings(skin, hull, y));
  // The longest stretch over which the two cross.
  let best: [number, number] | null = null,
    start = -1;
  for (let i = 0; i <= look.length; i++) {
    if (stands[i]) {
      if (start < 0) start = i;
      continue;
    }
    if (start >= 0 && (!best || i - 1 - start > best[1] - best[0])) best = [start, i - 1];
    start = -1;
  }
  if (!best || best[1] - best[0] < 2) return;
  const low = look[best[0]],
    high = look[best[1]],
    fade = Math.min(3 * wanted, 0.3 * (high - low)),
    lift = 0.7 * hull.lip(lod),
    own =
      0.7 * [0.005, 0.01, 0.018][lod] * Math.min(3, Math.max(0.5, Math.max(skin.size[0], skin.size[2]) / 2)),
    across = [7, 4, 2][lod],
    // Closer together at the ends, where the lines curve.
    ys = steps(0, 1, [56, 28, 14][lod]).map(
      t => low + (high - low) * (t - (0.75 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI))
    ),
    rows: SkinVertex[][][] = [[], []];
  for (const y of ys) {
    const ends = crossings(skin, hull, y);
    if (!ends) continue;
    const [from, to] = ends,
      middle = skin.at(y),
      ease = smooth(low - 0.1 * fade, low + fade, y) * smooth(high + 0.1 * fade, high - fade, y);
    for (const [side, a, way] of [
      [0, from, 1],
      [1, to, -1]
    ] as const) {
      const c = skin.point(y, a),
        reach = Math.hypot(c.x - middle.x, c.z - middle.z),
        r = Math.max(0.006, Math.min(wanted * ease, 0.35 * (to - from) * reach)),
        up = a + (way * r) / reach,
        foot = skin.point(y, up),
        nFoot = skin.normal(y, up),
        nc = hull.normal(c),
        // Along the hull, square to the body's length, away from it.
        d = new T.Vector3(0, 1, 0).cross(nc).normalize();
      if (
        skin.locate(c.clone().addScaledVector(d, 0.01)).out <
        skin.locate(c.clone().addScaledVector(d, -0.01)).out
      )
        d.negate();
      const base = hull.project(c.clone().addScaledVector(d, r)),
        nBase = hull.normal(base),
        p0 = base.clone().addScaledVector(nBase, lift),
        p2 = foot.clone().addScaledVector(nFoot, own),
        // Out of the corner by as much as its two edges stand off.
        p1 = c.clone().addScaledVector(nBase, lift).addScaledVector(nFoot, own),
        curve = steps(0, 1, across).map((t): SkinVertex => {
          const p = p0
            .clone()
            .multiplyScalar((1 - t) ** 2)
            .addScaledVector(p1, 2 * t * (1 - t))
            .addScaledVector(p2, t * t);
          return {
            p,
            ...(t === 0 && {n: nBase}),
            ...(t === 1 && {n: nFoot}),
            skin: [p.distanceTo(p0), y],
            seam: [p.distanceTo(p0), 9],
            ao: 0.82 + 0.18 * Math.abs(2 * t - 1)
          };
        });
      // The strip it laps over the hull with, screwed down, its edge let into the skin.
      const lap = Math.min(0.06, 0.25 * r),
        end = hull.project(c.clone().addScaledVector(d, r + lap)),
        nEnd = hull.normal(end);
      for (const v of curve) v.seam = [lap + (v.seam?.[0] ?? 0), 9];
      curve.unshift(
        {p: end.clone().addScaledVector(nEnd, -0.01), n: nEnd, skin: [0, y], seam: [0, 9]},
        {p: end.clone().addScaledVector(nEnd, lift), n: nEnd, skin: [0, y], seam: [0.004, 9]}
      );
      curve.push({p: foot.clone().addScaledVector(nFoot, -0.01), n: nFoot, skin: [r, y], seam: [9, 9]});
      rows[side].push(curve);
    }
  }
  // Which way is outward depends on the side of the hull: ask the hull's own normal in the middle of each.
  for (const sheet of rows) {
    if (sheet.length < 2) continue;
    const i = sheet.length >> 1,
      row = sheet[i - 1],
      next = sheet[i],
      face = next[1].p.clone().sub(row[1].p).cross(row[2].p.clone().sub(row[1].p));
    grid.sheet(sheet, ZONE.fillet, face.dot(row[1].n ?? face) < 0);
  }
}
