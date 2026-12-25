// The glazing of a flight deck, lane E: six flat panes let into the round nose of a cabin, between a level sill and a
// level head, with upright posts, as on any airliner. The skin is cut round each; a slim frame lies flush over the cut,
// a wall leads down to the pane, and behind it one sees a lined deck: the shell of the room is made here from the skin
// itself, so that it fits every nose; what stands in it is a model (generate_hero_command.py, flight-deck.glb) that
// part-visuals.ts puts where `deckPlace` says. On tier `low` the panes are dark and there is no room.
import * as T from 'three';
import type {BodyShape} from './shape.js';
import {bodySkin, type BodySkin} from './shape-skin.js';
import type {SkinFeature} from './skin-body.js';
import {Grid, ZONE, steps, type SkinVertex} from './skin-grid.js';
import type {Lod} from './skin-foil.js';

type Point = readonly [u: number, v: number];
/** Zone of black composite on a skin (skin-details.ts DETAIL). */
const BLACK = 39,
  CORNER = 0.05;
/** A pane: its plane (origin, two axes in it, outward normal) and its corners there, anticlockwise seen from outside. */
interface Pane {
  origin: T.Vector3;
  x: T.Vector3;
  y: T.Vector3;
  n: T.Vector3;
  corners: Point[];
}
export interface DeckPlan {
  panes: readonly Pane[];
  /** Half the width of a post between two panes (m). */
  post: number;
  feature: SkinFeature;
  /** Heights of sill and head over the part's middle, and how far forward the sill reaches. */
  sill: number;
  head: number;
  front: number;
}
const plans = new WeakMap<BodyShape, DeckPlan | null>();
/** Where the panes of a cabin's nose lie; null where it is too small or no nose. */
export function deckPlan(shape: BodyShape): DeckPlan | null {
  let plan = plans.get(shape);
  if (plan === undefined) plans.set(shape, (plan = layOut(shape)));
  return plan;
}
function layOut(shape: BodyShape): DeckPlan | null {
  const nose = shape.use === 'cabin' ? shape.caps?.front : undefined,
    size = Math.min(shape.front.w, shape.front.h);
  // (Not in the rounded edge round a flat wall.)
  if (!nose || nose.face || size <= 0.9) return null;
  const skin = bodySkin(shape),
    long = Math.min(0.85, 0.36 * nose.length),
    middle = skin.y1 + 0.42 * nose.length - 0.3 * long,
    top = (y: number) => skin.point(y, 0).z,
    k = Math.min(1, size / 2.6),
    post = 0.012 + 0.026 * k,
    headAt = middle - Math.min(0.32, 0.12 * size - 0.3) * long,
    head = top(headAt),
    // As high as a window is where people sit behind it, or as the nose allows.
    sill = head - Math.min(0.64, Math.max(0.32, 0.09 + 0.125 * size)),
    s = skin.at(middle),
    // The skin at a height on a line through the deck: from (x, y) in a direction, 0 ahead, a quarter turn abeam.
    toward = (x: number, y: number, angle: number, z: number): T.Vector3 => {
      const p = new T.Vector3();
      let [near, far] = [0, 2 * skin.size[0] + nose.length];
      for (let i = 0; i < 30; i++) {
        const r = (near + far) / 2;
        p.set(s.x + x + r * Math.sin(angle), y + r * Math.cos(angle), z);
        if (p.y < skin.size[1] / 2 - 1e-3 && within(skin, p)) near = r;
        else far = r;
      }
      return p;
    },
    wide = toward(0, headAt - 0.25 * size, Math.PI / 2, sill).x - s.x,
    // Level lines round the nose at head and sill, from its middle to starboard, by their length.
    level = (z: number) => {
      const line = steps(0, 1.9, 60).map(angle => toward(0, headAt - 0.8 * wide, angle, z)),
        run = [0];
      for (let i = 1; i < line.length; i++) run.push(run[i - 1] + line[i].distanceTo(line[i - 1]));
      return (at: number) => {
        const i = Math.max(
          1,
          run.findIndex(r => r >= at)
        );
        return line[i - 1].clone().lerp(line[i], (at - run[i - 1]) / (run[i] - run[i - 1]));
      };
    },
    [upper, lower] = [level(head), level(sill)],
    // How wide the panes are along either: the ones in front as wide above as below, square to whoever stands before
    // them, the others a little wider at the sill, where the nose is.
    ends = [
      [0, 0],
      [0.4, 0.4],
      [0.8, 0.9],
      [1.14, 1.34]
    ].map(([h, l]) => [h * wide, l * wide]),
    right = [0, 1, 2].map(i => [
      upper(ends[i][0] + post),
      upper(ends[i + 1][0] - post),
      lower(ends[i + 1][1] - post),
      lower(ends[i][1] + post)
    ]),
    panes = [...right, ...right.map(q => q.map(p => new T.Vector3(2 * s.x - p.x, p.y, p.z)).reverse())].map(
      inPlane
    ),
    girth = girthTo(skin, middle),
    all = right.flat().map(p => [girth(skin.theta(p)), p.y] as const),
    low = Math.min(...all.map(([, y]) => y)),
    high = Math.max(...all.map(([, y]) => y));
  return {
    panes,
    post,
    sill,
    head,
    front: right[0][3].y,
    feature: {
      kind: 'deck',
      girth: 0,
      y: (low + high) / 2,
      halfW: Math.max(...all.map(([u]) => u)) + post,
      halfH: (high - low) / 2 + post
    }
  };
}
/** Whether a point lies inside a skin. */
function within(skin: BodySkin, p: T.Vector3): boolean {
  const s = skin.at(p.y),
    [x, z] = [p.x - s.x, p.z - s.z],
    edge = skin.point(p.y, Math.atan2(x, z), probe);
  return x * x + z * z < (edge.x - s.x) ** 2 + (edge.z - s.z) ** 2;
}
const probe = new T.Vector3();
/** Metres round the section at `y` from the top line to a direction to starboard. */
function girthTo(skin: BodySkin, y: number) {
  return (theta: number): number => {
    let sum = 0;
    for (let k = 1; k <= 24; k++)
      sum += skin.point(y, (k / 24) * theta).distanceTo(skin.point(y, ((k - 1) / 24) * theta));
    return sum;
  };
}
function inPlane(q: readonly T.Vector3[]): Pane {
  const origin = q.reduce((sum, p) => sum.add(p), new T.Vector3()).divideScalar(q.length),
    n = q[2].clone().sub(q[0]).cross(q[3].clone().sub(q[1])).normalize(),
    x = q[1].clone().sub(q[0]);
  x.addScaledVector(n, -x.dot(n)).normalize();
  const y = n.clone().cross(x);
  return {
    origin,
    x,
    y,
    n,
    corners: q.map((p): Point => {
      const d = p.clone().sub(origin);
      return [d.dot(x), d.dot(y)];
    })
  };
}
/** The skin over a place of a pane's plane. */
function overPane(skin: BodySkin, {origin, x, y, n}: Pane, [u, v]: Point): T.Vector3 {
  const foot = origin.clone().addScaledVector(x, u).addScaledVector(y, v),
    p = new T.Vector3();
  let [near, far] = [-0.15, 0.5];
  for (let i = 0; i < 18; i++) {
    const h = (near + far) / 2;
    if (within(skin, p.copy(foot).addScaledVector(n, h))) near = h;
    else far = h;
  }
  return p.copy(foot).addScaledVector(n, (near + far) / 2);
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
/**
 * The holes of a skin under the frames, in the coordinates `place` gives a point of it. A straight edge of a pane is a curve
 * there: each hole comes in several convex pieces.
 */
export function deckHoles(
  plan: DeckPlan,
  skin: BodySkin,
  place: (p: T.Vector3) => Point,
  lod: Lod
): Point[][] {
  const [across, up] = (
    [
      [6, 2],
      [5, 2],
      [3, 1]
    ] as const
  )[lod];
  return plan.panes.flatMap(pane => {
    const line = outline(pane.corners, 0.45 * plan.post, CORNER, [3, 2, 1][lod]),
      us = line.map(p => p[0]),
      vs = line.map(p => p[1]),
      cut = (piece: Point[], axis: 0 | 1, at: number, side: 1 | -1) =>
        half(piece, axis ? [0, at] : [at, 1], axis ? [1, at] : [at, 0], side),
      slices = (piece: Point[], axis: 0 | 1, from: number, to: number, count: number) =>
        Array.from({length: count}, (_, i) => {
          const [a, b] = [from + ((to - from) * i) / count, from + ((to - from) * (i + 1)) / count];
          return cut(cut(piece, axis, a, 1), axis, b, -1);
        });
    return slices(line, 0, Math.min(...us), Math.max(...us), across)
      .flatMap(strip => slices(strip, 1, Math.min(...vs), Math.max(...vs), up))
      .filter(piece => piece.length > 2 && area(piece) > 1e-7)
      .map(piece =>
        piece
          .map(p => place(overPane(skin, pane, p)))
          // (A side of no length has no direction to cut along.)
          .filter((p, i, all) => {
            const q = all[(i + 1) % all.length];
            return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3;
          })
      )
      .filter(piece => piece.length > 2);
  });
}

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
  const reach = (q: readonly Point[], axis: 0 | 1) =>
    [Math.min(...q.map(p => p[axis])), Math.max(...q.map(p => p[axis]))] as const;
  const [u, v] = [reach(piece, 0), reach(piece, 1)];
  for (const hole of holes) {
    const [hu, hv] = [reach(hole, 0), reach(hole, 1)];
    if (hu[0] >= u[1] || hu[1] <= u[0] || hv[0] >= v[1] || hv[1] <= v[0]) continue;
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
  }
  return pieces;
}
/** Tier `low`: dark panes and their frames laid on the whole skin. */
function painted(grid: Grid, panes: readonly Pane[], post: number, skin: BodySkin) {
  for (const pane of panes) {
    const [a, b, c, d] = pane.corners,
      on = (u: number, v: number, high: number): SkinVertex => {
        const at = (i: 0 | 1) => (a[i] * (1 - u) + b[i] * u) * (1 - v) + (d[i] * (1 - u) + c[i] * u) * v,
          p = overPane(skin, pane, [at(0), at(1)]),
          n = skin.normal(p.y, skin.theta(p));
        return {p: p.addScaledVector(n, high), n, feature: [0, 0, 1, 1]};
      },
      sheet = (more: number, high: number, zone: number) => {
        const wide = more / Math.hypot(b[0] - a[0], b[1] - a[1]),
          tall = more / Math.hypot(d[0] - a[0], d[1] - a[1]);
        grid.sheet(
          steps(-tall, 1 + tall, 2).map(v => steps(-wide, 1 + wide, 3).map(u => on(u, v, high))),
          zone,
          true
        );
      };
    sheet(post, 0.008, BLACK);
    sheet(0, 0.014, ZONE.deck);
  }
}
/** Frames, walls and wipers into `grid`; the panes into `glass`. Without it, dark ones are laid on the skin. */
export function deckSheets(
  grid: Grid,
  glass: Grid | undefined,
  {panes, post}: DeckPlan,
  skin: BodySkin,
  lod: Lod
) {
  if (!glass) return painted(grid, panes, post, skin);
  const round = [3, 2, 1][lod],
    along = [7, 5, 3][lod];
  for (const [index, pane] of panes.entries()) {
    const {n: facing, corners} = pane,
      ring = (out: number, high: number) => {
        // Between the corners too: the frame follows the nose.
        const points = outline(corners, out, CORNER, round);
        return points
          .flatMap((a, i): Point[] => {
            const b = points[(i + 1) % points.length],
              k = i % (round + 1) === round ? along : 1;
            return Array.from({length: k}, (_, j): Point => [
              a[0] + ((b[0] - a[0]) * j) / k,
              a[1] + ((b[1] - a[1]) * j) / k
            ]);
          })
          .map(at => {
            const p = overPane(skin, pane, at);
            return p.addScaledVector(skin.normal(p.y, skin.theta(p)), high);
          });
      },
      close = (row: SkinVertex[]) => [...row, {...row[0]}],
      edge = ring(0, 0),
      high = (p: T.Vector3) => p.clone().sub(pane.origin).dot(facing),
      // Flat glass, everywhere at least this deep under the skin.
      level = Math.min(...edge.map(high)) - 0.014,
      flat = edge.map(p => p.clone().addScaledVector(facing, level - high(p)));
    grid.sheet(
      (
        [
          [1, -0.003, 0.8],
          [0.92, 0.003, 1],
          [0.14, 0.003, 1],
          [0, 0, 0.9]
        ] as const
      ).map(([out, up, ao]) => close(ring(out * post, up).map(p => ({p, ao})))),
      BLACK,
      true
    );
    grid.sheet(
      [close(edge.map(p => ({p, ao: 0.8}))), close(flat.map(p => ({p, ao: 0.45})))],
      ZONE.cove,
      true
    );
    const centre = flat.reduce((sum, p) => sum.add(p), new T.Vector3()).divideScalar(flat.length);
    glass.sheet(
      [close(flat.map(p => ({p, n: facing}))), close(flat.map(() => ({p: centre, n: facing})))],
      ZONE.deck,
      true
    );
    // A wiper on each of the two in front, parked along the sill.
    if (lod === 2 || index % 3) continue;
    const [outer, inner] = index ? [corners[1], corners[0]] : [corners[2], corners[3]],
      place = (t: number, up: number) =>
        pane.origin
          .clone()
          .addScaledVector(pane.x, outer[0] + (inner[0] - outer[0]) * t)
          .addScaledVector(pane.y, outer[1] + (inner[1] - outer[1]) * t + (index ? up : -up))
          .addScaledVector(facing, level + 0.012),
      bar = (a: T.Vector3, b: T.Vector3, wide: number, tall: number) => {
        const across = facing.clone().cross(b.clone().sub(a).normalize());
        for (const turned of [true, false])
          grid.sheet(
            [a, b].map(p =>
              [
                [-1, -0.5],
                [-0.6, 1],
                [0.6, 1],
                [1, -0.5]
              ].map(([x, y]) => ({
                p: p
                  .clone()
                  .addScaledVector(across, x * wide)
                  .addScaledVector(facing, y * tall)
              }))
            ),
            BLACK,
            turned
          );
      };
    bar(place(0.12, 0.06), place(0.85, 0.05), 0.009, 0.012);
    bar(place(0.6, -0.01), place(0.5, 0.055), 0.008, 0.02);
  }
}
/** Where the pilots' eyes are, between the two, in the part's own axes; how large the model of the deck is there. */
export function deckPlace(shape: BodyShape, {sill, head, front}: DeckPlan): {at: T.Vector3; scale: number} {
  const skin = bodySkin(shape),
    wide = (y: number) => skin.point(y, Math.PI / 2).x - skin.at(y).x,
    scale = Math.min(1, Math.max(0.55, wide(front - 0.5) / 1.35)),
    y = front - 1.05 * scale,
    // Room over the heads.
    z = Math.min(sill + 0.66 * (head - sill), skin.point(y, 0).z - 0.33 * scale);
  return {at: new T.Vector3(skin.at(y).x, y, z), scale};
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
