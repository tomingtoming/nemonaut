// The glazing of a flight deck, lane E: six flat panes let into the round nose of a cabin, between a level sill and a
// level head, with upright posts, as on any airliner. The skin is cut round each; a slim frame lies flush over the cut,
// a wall leads down to the pane, and behind it one sees a lined deck: the shell of the room is made here from the skin
// itself, so that it fits every nose; what stands in it is one of two models (generate_hero_command.py, flight-deck.glb
// and flight-deck-solo.glb) that part-visuals.ts puts where `deckPlace` finds room for it. In a nose too small for
// either, and on tier `low`, the panes are dark and there is no room behind them.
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
  if (plan === undefined) {
    // On a nose of an odd shape the panes are smaller and keep closer to its crown, where they still lie on it.
    plan = null;
    for (const share of [1, 0.8, 0.62, 0.48, 0.36]) if ((plan ??= layOut(shape, share))) break;
    plans.set(shape, plan);
  }
  return plan;
}
function layOut(shape: BodyShape, share: number): DeckPlan | null {
  const nose = shape.use === 'cabin' ? shape.caps?.front : undefined,
    size = Math.min(shape.front.w, shape.front.h);
  // (Not in the rounded edge round a flat wall, nor in a cap that is hardly more than one.)
  if (!nose || nose.face || size <= 0.9 || nose.length < 0.16 * size) return null;
  const skin = bodySkin(shape),
    long = Math.min(0.85, 0.36 * nose.length),
    middle = skin.y1 + 0.42 * nose.length - 0.3 * long,
    top = (y: number) => skin.point(y, 0).z,
    k = Math.min(1, size / 2.6),
    post = 0.012 + 0.026 * k,
    headAt = middle - Math.min(0.32, 0.12 * size - 0.3) * long,
    head = top(headAt),
    // As high as a window is where people sit behind it, or as the nose allows.
    sill = head - Math.max(0.45, share) * Math.min(0.64, Math.max(0.32, 0.09 + 0.125 * size)),
    s = skin.at(middle),
    // The skin at a height on a line through the deck: from y in a direction, 0 ahead, a quarter turn abeam.
    toward = (y: number, angle: number, z: number, most = skin.size[1] / 2 - 1e-3): T.Vector3 => {
      const p = new T.Vector3();
      let [near, far] = [0, 2 * skin.size[0] + nose.length];
      for (let i = 0; i < 30; i++) {
        const r = (near + far) / 2;
        p.set(s.x + r * Math.sin(angle), y + r * Math.cos(angle), z);
        if (p.y < most && within(skin, p)) near = r;
        else far = r;
      }
      return p;
    },
    // (Not from behind the nose, where the body may be lower than the glass.)
    from = (y: number) => Math.max(y, skin.y1 - 0.15 * size),
    wide = share * (toward(from(headAt - 0.25 * size), Math.PI / 2, sill).x - s.x),
    // Level lines round the nose at head and sill, from its middle to starboard (`side` 1) or to port, by their length.
    level = (z: number, side: 1 | -1, most?: number) => {
      const line = steps(0, 1.9, 60).map(angle => {
          const p = toward(from(headAt - 0.8 * wide), side * angle, z, most);
          // (The top of a nose that points upward does not come down to the level: along it at its height.)
          return most !== undefined && p.y > most - 1e-3 ? skin.point(p.y, skin.theta(p)) : p;
        }),
        run = [0];
      for (let i = 1; i < line.length; i++) run.push(run[i - 1] + line[i].distanceTo(line[i - 1]));
      return (at: number) => {
        const beyond = run.findIndex(r => r >= at),
          i = beyond < 0 ? run.length - 1 : Math.max(1, beyond);
        return line[i - 1].clone().lerp(line[i], (at - run[i - 1]) / (run[i] - run[i - 1]));
      };
    },
    // How wide the panes are along either: the ones in front as wide above as below, square to whoever stands before
    // them, the others a little wider at the sill, where the nose is.
    ends = [
      [0, 0],
      [0.4, 0.4],
      [0.8, 0.9],
      [1.14, 1.34]
    ].map(([h, l]) => [h * wide, l * wide]),
    row = (side: 1 | -1) => {
      const [upper, lower] = [level(head, side, headAt + 0.02), level(sill, side)];
      return [0, 1, 2].map(i => [
        upper(ends[i][0] + post),
        upper(ends[i + 1][0] - post),
        lower(ends[i + 1][1] - post),
        lower(ends[i][1] + post)
      ]);
    },
    // (Either side by itself: a nose may lean to one.)
    [right, left] = [row(1), row(-1)],
    panes = [...right, ...left.map(q => q.reverse())].map(inPlane),
    girth = girthTo(skin, middle),
    all = [...right, ...left].flat().map(p => [girth(Math.abs(skin.theta(p))), p.y] as const),
    low = Math.min(...all.map(([, y]) => y)),
    high = Math.max(...all.map(([, y]) => y));
  if (!panes.every(pane => liesOn(skin, pane, post))) return null;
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
/** Whether a pane with its frame lies on the skin all over, its corners the way round they should be. */
function liesOn(skin: BodySkin, pane: Pane, post: number): boolean {
  const {origin, n, corners} = pane;
  for (const [i, [u, v]] of corners.entries()) {
    const [a, b] = corners[(i + 1) % corners.length],
      [c, d] = corners[(i + 2) % corners.length];
    if ((a - u) * (d - b) - (b - v) * (c - a) < 1e-4) return false;
  }
  const long = Math.max(...corners.map(([u, v]) => Math.hypot(u, v)));
  // Flat glass lies as deep as the skin bends away over it: no well of more than a foot.
  let [low, top] = [0, 0];
  return [1 + (2 * post) / long, 0.5, 0].every(out =>
    corners.every(([u, v], i) =>
      [0, 0.25, 0.5, 0.75].every(t => {
        const [a, b] = corners[(i + 1) % corners.length],
          p = overPane(skin, pane, [out * (u + (a - u) * t), out * (v + (b - v) * t)]),
          high = p.clone().sub(origin).dot(n);
        low = Math.min(low, high);
        top = Math.max(top, high);
        return (
          Math.abs(high) < 0.05 + 0.2 * long &&
          top - low < 0.32 &&
          Math.abs(skin.locate(p).out) < 0.004 &&
          skin.normal(p.y, skin.theta(p)).dot(n) > 0.5
        );
      })
    )
  );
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
function overPane(skin: BodySkin, {origin, x, y, n, corners}: Pane, [u, v]: Point): T.Vector3 {
  const foot = origin.clone().addScaledVector(x, u).addScaledVector(y, v),
    p = new T.Vector3();
  // (A large pane of a strongly curved nose lies further off its skin.)
  const wide = 0.7 * Math.hypot(...corners[0]);
  let [near, far] = [-Math.max(0.15, wide), Math.max(0.5, wide)];
  for (let i = 0; i < 20; i++) {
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
/** Tier `low`, and a nose without room for a pilot: dark panes and their frames laid on the whole skin. */
function painted(grid: Grid, panes: readonly Pane[], post: number, skin: BodySkin, lod: Lod) {
  // As fine as the skin under them, or it would come through.
  const [up, across] = (
    [
      [10, 14],
      [6, 9],
      [2, 3]
    ] as const
  )[lod];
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
          steps(-tall, 1 + tall, up).map(v => steps(-wide, 1 + wide, across).map(u => on(u, v, high))),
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
  if (!glass) return painted(grid, panes, post, skin, lod);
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
/**
 * How much room a deck's model takes about its origin (metres at full size): a slice of it `from` … `to` along its way
 * forward, and the corners of its outline there, [out to either side, up]. tests/flight-deck-room.test.mjs holds the models to it.
 */
interface Slice {
  from: number;
  to: number;
  points: readonly Point[];
}
/** The two decks there are: for a pair of pilots with all that stands round them, and for one who leans back. */
export const DECKS: readonly {model: DeckModel; least: number; ahead: number; room: readonly Slice[]}[] = [
  {
    model: 'flight-deck',
    least: 0.8,
    ahead: 1.05,
    room: [
      {
        from: -1.36,
        to: -1.2,
        points: [
          [0.96, -0.84],
          [0.96, -0.04],
          [0.47, 0.23]
        ]
      },
      {
        from: -1.21,
        to: -1.05,
        points: [
          [0.96, -0.84],
          [0.96, -0.04]
        ]
      },
      {
        from: -0.91,
        to: -0.75,
        points: [
          [0.25, 0.18],
          [0.25, 0.2]
        ]
      },
      {
        from: -0.76,
        to: -0.6,
        points: [
          [0.25, 0.18],
          [0.31, 0.24],
          [0.3, 0.27]
        ]
      },
      {
        from: -0.61,
        to: -0.45,
        points: [
          [0.27, 0.21],
          [0.31, 0.23],
          [0.31, 0.29]
        ]
      },
      {
        from: -0.46,
        to: -0.31,
        points: [
          [0.31, -0.21],
          [1.03, -0.73],
          [1.03, -0.51],
          [0.81, 0.01],
          [0.7, 0.17],
          [0.31, 0.26]
        ]
      },
      {
        from: -0.32,
        to: -0.16,
        points: [
          [0.17, -0.88],
          [1.03, -0.73],
          [1.03, -0.51],
          [0.81, 0.02],
          [0.7, 0.18],
          [0.31, 0.25]
        ]
      },
      {
        from: -0.17,
        to: -0.01,
        points: [
          [0.17, -0.88],
          [1.03, -0.73],
          [1.03, -0.51],
          [0.6, 0.12],
          [0.3, 0.23]
        ]
      },
      {
        from: -0.02,
        to: 0.14,
        points: [
          [0.17, -0.88],
          [1.03, -0.73],
          [1.03, -0.51],
          [0.58, 0.12],
          [0.3, 0.21]
        ]
      },
      {
        from: 0.13,
        to: 0.29,
        points: [
          [0.17, -0.88],
          [1.03, -0.73],
          [1.03, -0.51],
          [0.87, -0.24],
          [0.01, -0.41]
        ]
      },
      {
        from: 0.28,
        to: 0.44,
        points: [
          [0.17, -0.88],
          [0.68, -0.81],
          [1.03, -0.73],
          [1.03, -0.51],
          [0.92, -0.24],
          [0.04, -0.42],
          [0.02, -0.46]
        ]
      },
      {
        from: 0.43,
        to: 0.59,
        points: [
          [0.73, -0.96],
          [0.81, -0.66],
          [0.74, -0.24]
        ]
      },
      {
        from: 0.58,
        to: 0.74,
        points: [
          [0.73, -0.96],
          [0.81, -0.67],
          [0.81, -0.28],
          [0.62, -0.24]
        ]
      }
    ]
  },
  {
    model: 'flight-deck-solo',
    least: 0.72,
    ahead: 0.75,
    room: [
      {
        from: -0.36,
        to: -0.21,
        points: [
          [0.21, -0.47],
          [0.21, -0.06],
          [0.11, 0.08]
        ]
      },
      {
        from: -0.22,
        to: -0.08,
        points: [
          [0.21, -0.71],
          [0.22, -0.21],
          [0.05, 0.1],
          [0.01, 0.12]
        ]
      },
      {
        from: -0.09,
        to: 0.06,
        points: [
          [0.21, -0.71],
          [0.32, -0.58],
          [0.32, -0.42],
          [0.26, -0.2],
          [0.06, 0.12],
          [0, 0.14]
        ]
      },
      {
        from: 0.05,
        to: 0.2,
        points: [
          [0.21, -0.71],
          [0.32, -0.58],
          [0.32, -0.42],
          [0.26, -0.27],
          [0, 0.01]
        ]
      },
      {
        from: 0.19,
        to: 0.33,
        points: [
          [0.21, -0.71],
          [0.32, -0.58],
          [0.32, -0.42],
          [0.27, -0.35],
          [0.23, -0.34],
          [0.06, -0.39],
          [0.04, -0.42]
        ]
      },
      {
        from: 0.32,
        to: 0.47,
        points: [
          [0.03, -0.46],
          [0.07, -0.53],
          [0.32, -0.58],
          [0.32, -0.42],
          [0.25, -0.1]
        ]
      },
      {
        from: 0.46,
        to: 0.61,
        points: [
          [0.05, -0.5],
          [0.1, -0.56],
          [0.32, -0.58],
          [0.32, -0.42],
          [0.24, -0.1]
        ]
      },
      {
        from: 0.6,
        to: 0.74,
        points: [
          [0.04, -0.61],
          [0.08, -0.65],
          [0.14, -0.65],
          [0.17, -0.61],
          [0.2, -0.1]
        ]
      },
      {
        from: 0.73,
        to: 0.88,
        points: [
          [0.04, -0.59],
          [0.06, -0.73],
          [0.14, -0.73],
          [0.18, -0.59],
          [0.14, -0.52],
          [0.08, -0.52]
        ]
      },
      {
        from: 0.87,
        to: 1.02,
        points: [
          [0.06, -0.68],
          [0.14, -0.68],
          [0.15, -0.59],
          [0.07, -0.58]
        ]
      }
    ]
  }
];
export type DeckModel = 'flight-deck' | 'flight-deck-solo';
export interface DeckStand {
  model: DeckModel;
  /** Where the pilots' eyes are, between the two, in the part's own axes. */
  at: T.Vector3;
  /** How large the model stands there. */
  scale: number;
}
/** How far (m) under the skin everything on a deck stays at least. */
const CLEAR = 0.035;
const stands = new WeakMap<DeckPlan, DeckStand | null>();
/**
 * Which deck stands behind the panes, where and how large: the largest that lies in the skin with all of it, the pilots'
 * eyes at the height of the glass. Null where there is no room for anybody: such a nose has dark panes.
 */
export function deckPlace(shape: BodyShape, plan: DeckPlan): DeckStand | null {
  let stand = stands.get(plan);
  if (stand === undefined) stands.set(plan, (stand = findStand(bodySkin(shape), plan)));
  return stand;
}
function findStand(skin: BodySkin, {sill, head, front, feature}: DeckPlan): DeckStand | null {
  const wide = (y: number) => skin.point(y, Math.PI / 2).x - skin.at(y).x,
    half = skin.size[1] / 2 - CLEAR,
    aft = feature.y - feature.halfH,
    p = new T.Vector3();
  for (const {model, least, ahead, room} of DECKS) {
    const most = model === 'flight-deck' ? Math.min(1, wide(front - 0.5) / 1.35) : 1,
      fits = (at: T.Vector3, scale: number): boolean =>
        room.every(({from, to, points}) =>
          [from, to].every(ahead => {
            const y = at.y + ahead * scale;
            if (Math.abs(y) > half) return false;
            return points.every(([u, v]) =>
              [-1, 1].every(side =>
                within(
                  skin,
                  p.set(
                    at.x + side * (u * scale + CLEAR),
                    y,
                    at.z + v * scale + (v < points[0][1] + 0.05 ? -CLEAR : CLEAR)
                  )
                )
              )
            );
          })
        );
    for (let scale = most; scale >= least; scale -= 0.04) {
      // Close behind the panes and high in them first: a hand lower is as bad as two hands further back.
      const places: {y: number; z: number; cost: number}[] = [];
      for (let back = 0, y; (y = front - ahead * scale - back) >= aft - 0.1; back += 0.06)
        for (let low = 0; low <= 0.48; low += 0.06)
          places.push({y, z: sill + (0.66 - low) * (head - sill), cost: 0.5 * back + low * (head - sill)});
      for (const {y, z} of places.sort((a, b) => a.cost - b.cost)) {
        const at = new T.Vector3(skin.at(y).x, y, z);
        if (fits(at, scale)) return {model, at, scale};
      }
    }
  }
  return null;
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
