// The glazing of a flight deck, lane E: six flat panes let into the round nose of a cabin. The skin is cut round
// each; a raised frame with its screws lies over the cut, a wall leads down to the pane, and behind it one sees a
// lined deck: the shell of the room is made here from the skin itself, so that it fits every nose; what stands in it
// is a model (generate_hero_command.py, flight-deck.glb) that part-visuals.ts puts where `deckPlace` says.
// On tier `low` the panes are painted on the skin instead (skin-material.ts, zone 33), in the same places.
import * as T from 'three';
import type {BodyShape} from './shape.js';
import {bodySkin, type BodySkin} from './shape-skin.js';
import type {SkinFeature} from './skin-body.js';
import {Grid, ZONE, bolt, steps, type SkinVertex} from './skin-grid.js';
import type {Lod} from './skin-foil.js';

type Point = readonly [u: number, v: number];
/** Zones of what stands on a skin: black composite, bare metal (skin-details.ts DETAIL). */
const BLACK = 39,
  METAL = 72;
/** Half the width of a post between two panes (m), narrower in a small nose. */
const halfPost = (w: number) => 0.045 * Math.min(1, w / 1.2);
/** The panes of the starboard side: corners in metres round from the top line and along the body, forward positive. */
function panes(w: number, l: number): Point[][] {
  const p = halfPost(w);
  return [
    [
      [p, -0.3 * l],
      [0.34 * w, -0.35 * l],
      [0.31 * w, 0.66 * l],
      [p, 0.82 * l]
    ],
    [
      [0.34 * w + 2 * p, -0.36 * l],
      [0.66 * w, -0.47 * l],
      [0.6 * w, 0.34 * l],
      [0.31 * w + 2 * p, 0.63 * l]
    ],
    [
      [0.66 * w + 2 * p, -0.5 * l],
      [0.96 * w, -0.78 * l],
      [0.94 * w, -0.24 * l],
      [0.6 * w + 2 * p, 0.27 * l]
    ]
  ];
}
/** A convex outline moved outward by `out` with its corners rounded; as many points whatever `out`. */
function outline(corners: readonly Point[], out: number, radius: number, n: number): Point[] {
  const count = corners.length,
    lines = corners.map((a, i) => {
      const b = corners[(i + 1) % count],
        long = Math.hypot(b[0] - a[0], b[1] - a[1]),
        d: Point = [(b[0] - a[0]) / long, (b[1] - a[1]) / long],
        start: Point = [a[0] + d[1] * out, a[1] - d[0] * out];
      // (The corners run anticlockwise as seen with u to the right and v up.)
      return {a: start, d};
    }),
    moved = lines.map(({a, d}, i): Point => {
      const before = lines[(i + count - 1) % count],
        cross = before.d[0] * d[1] - before.d[1] * d[0],
        t = ((a[0] - before.a[0]) * d[1] - (a[1] - before.a[1]) * d[0]) / cross;
      return [before.a[0] + before.d[0] * t, before.a[1] + before.d[1] * t];
    });
  return moved.flatMap((c, i) => {
    const into = lines[(i + count - 1) % count].d,
      away = lines[i].d,
      from: Point = [c[0] - into[0] * radius, c[1] - into[1] * radius],
      to: Point = [c[0] + away[0] * radius, c[1] + away[1] * radius];
    return steps(0, 1, n).map((t): Point => {
      const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      return [p * from[0] + q * c[0] + r * to[0], p * from[1] + q * c[1] + r * to[1]];
    });
  });
}
const CORNER = 0.07;
/** All six, starboard first, each anticlockwise. */
function allPanes(f: SkinFeature): Point[][] {
  const right = panes(f.halfW, f.halfH);
  return [...right, ...right.map(q => q.map(([u, v]): Point => [-u, v]).reverse())];
}
/** The holes of a skin under the frames. */
export const deckHoles = (f: SkinFeature, lod: Lod): Point[][] =>
  allPanes(f).map(q => outline(q, 0.4 * halfPost(f.halfW), CORNER, [3, 2, 1][lod]));

/** What is left of a convex piece on one side of the line from `a` to `b`: `side` 1 its left, -1 its right. */
function half(piece: readonly Point[], a: Point, b: Point, side: 1 | -1): Point[] {
  const over = ([u, v]: Point) => side * ((b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0])),
    out: Point[] = [];
  for (const [i, p] of piece.entries()) {
    const q = piece[(i + 1) % piece.length],
      [dp, dq] = [over(p), over(q)];
    if (dp >= 0) out.push(p);
    if (dp > 0 !== dq > 0 && Math.abs(dp - dq) > 1e-12) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}
const area = (piece: readonly Point[]) =>
  Math.abs(
    piece.reduce((sum, p, i) => {
      const q = piece[(i + 1) % piece.length];
      return sum + p[0] * q[1] - q[0] * p[1];
    }, 0)
  ) / 2;
/** A convex piece without convex holes, as convex pieces. */
export function without(piece: readonly Point[], holes: readonly (readonly Point[])[]): Point[][] {
  let pieces: Point[][] = [[...piece]];
  for (const hole of holes)
    pieces = pieces.flatMap(whole => {
      let left = whole;
      const kept: Point[][] = [];
      for (const [i, a] of hole.entries()) {
        const b = hole[(i + 1) % hole.length],
          cut = half(left, a, b, -1);
        if (area(cut) > 1e-8) kept.push(cut);
        left = half(left, a, b, 1);
        if (area(left) < 1e-8)
          return kept.length === 1 ? kept : area(whole) - 1e-8 < area(cut) ? [whole] : kept;
      }
      return kept;
    });
  return pieces;
}
/** Frames, walls and wipers into `grid`, panes into `glass`; `on` gives the skin at a place of the feature. */
export function deckSheets(
  grid: Grid,
  glass: Grid,
  f: SkinFeature,
  on: (u: number, v: number) => {p: T.Vector3; n: T.Vector3},
  lod: Lod
) {
  const post = halfPost(f.halfW),
    round = [3, 2, 1][lod];
  for (const [index, corners] of allPanes(f).entries()) {
    const ring = (out: number, high: number) => {
        // Between the corners too: the frame follows the nose.
        const points = outline(corners, out, CORNER, round),
          dense = points.flatMap((a, i): Point[] => {
            const b = points[(i + 1) % points.length],
              k = i % (round + 1) === round ? [6, 4, 2][lod] : 1;
            return Array.from({length: k}, (_, j): Point => [
              a[0] + ((b[0] - a[0]) * j) / k,
              a[1] + ((b[1] - a[1]) * j) / k
            ]);
          });
        return dense.map(([u, v]) => {
          const {p, n} = on(u, v);
          return {p: p.clone().addScaledVector(n, high), n};
        });
      },
      close = (row: SkinVertex[]) => [...row, {...row[0]}],
      edge = ring(0, 0),
      middle = edge.reduce((sum, e) => sum.add(e.p), new T.Vector3()).divideScalar(edge.length),
      facing = edge.reduce((sum, e) => sum.add(e.n), new T.Vector3()).normalize(),
      high = (p: T.Vector3) => p.clone().sub(middle).dot(facing),
      // Flat glass, everywhere at least this deep under the skin.
      level = Math.min(...edge.map(e => high(e.p))) - 0.016,
      pane = edge.map(e => e.p.clone().addScaledVector(facing, level - high(e.p)));
    const flange = (rows: readonly (readonly [number, number, number])[]) =>
      rows.map(([out, up, ao]) => close(ring(out * post, up).map(({p}) => ({p, ao}))));
    grid.sheet(
      flange([
        [0.97, -0.004, 0.7],
        [0.93, 0.008, 1],
        [0.2, 0.008, 1],
        [0.1, 0.005, 1],
        [0, 0, 0.9]
      ]),
      BLACK,
      true
    );
    grid.sheet(
      [close(edge.map(({p}) => ({p, ao: 0.8}))), close(pane.map(p => ({p, ao: 0.45})))],
      ZONE.cove,
      true
    );
    const centre = pane.reduce((sum, p) => sum.add(p), new T.Vector3()).divideScalar(pane.length);
    glass.sheet(
      [close(pane.map(p => ({p, n: facing}))), close(pane.map(() => ({p: centre, n: facing})))],
      0,
      true
    );
    if (lod === 2) continue;
    if (lod === 0) {
      const heads = ring(0.56 * post, 0.007);
      let left = 0;
      for (const [i, {p, n}] of heads.entries()) {
        const next = heads[(i + 1) % heads.length].p,
          long = p.distanceTo(next);
        for (; left < long; left += 0.17)
          bolt(grid, p.clone().lerp(next, left / long), n, 0.0085, 0.003, METAL);
        left -= long;
      }
    }
    // A wiper on each of the two in front, parked along the lower edge.
    if (index % 3) continue;
    const at = (u: number, v: number) => {
        const {p} = on(u, v);
        return p.clone().addScaledVector(facing, level - high(p) + 0.014);
      },
      way = Math.sign(corners[0][0] + corners[1][0]),
      [w, l] = [f.halfW, f.halfH],
      from = at(way * 0.27 * w, 0.62 * l),
      to = at(way * 0.05 * w, 0.62 * l),
      along = to.clone().sub(from).normalize(),
      across = facing.clone().cross(along);
    const bars: [T.Vector3, T.Vector3, number, number][] = [
      [from, to, 0.012, 0.016],
      [at(way * 0.17 * w, 0.76 * l), from.clone().lerp(to, 0.5), 0.01, 0.03]
    ];
    for (const [a, b, wide, tall] of bars)
      grid.sheet(
        [a, b].map(p =>
          [
            [-1, -0.4],
            [-0.5, 1],
            [0.5, 1],
            [1, -0.4]
          ].map(([x, y]) => ({
            p: p
              .clone()
              .addScaledVector(a === from ? across : along, x * wide)
              .addScaledVector(facing, y * tall)
          }))
        ),
        BLACK,
        a === from
      );
  }
}
/** Where the pilots' eyes are, between the two, in the part's own axes; how large the model of the deck is there. */
export function deckPlace(shape: BodyShape, f: SkinFeature): {at: T.Vector3; scale: number} {
  const skin = bodySkin(shape),
    sill = skin.point(f.y + 0.35 * f.halfH, 0),
    wide = (y: number) => skin.point(y, Math.PI / 2).x - skin.at(y).x,
    scale = Math.min(1, Math.max(0.55, wide(f.y + 0.3 * f.halfH) / 1.5)),
    y = f.y - 0.72 * scale,
    // Room over the heads.
    z = Math.min(sill.z, skin.point(y, 0).z - 0.42 * scale);
  return {at: new T.Vector3(0, y, z), scale};
}
/** The lining of the deck: a dark shell a hand inside the skin, closed fore and aft, seen from within. */
export function deckRoom(grid: Grid, skin: BodySkin, f: SkinFeature, lod: Lod) {
  const from = Math.max(skin.y0 + 0.05, f.y - f.halfH - 1.1),
    to = Math.min(f.y + f.halfH + 0.5, skin.size[1] / 2 - 0.3),
    row = (y: number, share = 1, n?: T.Vector3): SkinVertex[] => {
      const s = skin.at(Math.min(skin.y1, y)),
        middle = new T.Vector3(s.x, y, skin.point(y, 0).z / 2 + skin.point(y, Math.PI).z / 2);
      return steps(Math.PI, -Math.PI, [32, 24, 16][lod]).map(a => {
        const p = skin.point(y, a),
          out = p.clone().sub(middle),
          long = out.length();
        return {
          p: middle.clone().addScaledVector(out, (share * Math.max(0.01, long - 0.09)) / long),
          n,
          ao: 0.55
        };
      });
    },
    ys = steps(from, to, [8, 6, 4][lod]);
  grid.sheet(
    ys.map(y => row(y)),
    ZONE.inside,
    true
  );
  // Its ends (a row that is one point has no slope of its own to take a normal from).
  const fore = new T.Vector3(0, 1, 0),
    back = new T.Vector3(0, -1, 0);
  grid.sheet([row(from, 0, fore), row(from, 1, fore)], ZONE.inside, true);
  grid.sheet([row(to, 1, back), row(to, 0, back)], ZONE.inside, true);
}
