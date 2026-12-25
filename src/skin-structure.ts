// What stands raised on a body because of how it is built. The wall of a rocket's tank shows a section between its two
// tanks, on stringers, corrugated or with a grid of ribs, a ring at either end and a bolted door in it; or welded lands, one
// where each dome meets the barrel; it is filled through a plate of couplings and lifted by lugs. A fuselage has a strap over
// each joint of its sections, and round its doors a frame with hinges and a gutter. All of it wears the paint of the skin
// under it. It is drawn with the fittings (skin-details.ts), for lettering goes first. Pure geometry; the painted lines and
// rivets are the skin material's.
import * as T from 'three';
import type {BodyShape} from './shape.js';
import {bodySkin, type BodySkin} from './shape-skin.js';
import {along, bodyFeatures, columnsAt, directionAt, type SkinFeature} from './skin-body.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, bolt, rectangle, smooth, steps, type SkinVertex} from './skin-grid.js';
import {block, boltRow, hoop} from './skin-shell.js';

/** What stands out all round a body over a stretch of it. Where it goes: livery-structure.ts. */
export interface Built {
  kind: 'ribbed' | 'corrugated' | 'grid' | 'land' | 'strap' | 'strake';
  /** Directions round the section, each with half the angle about it, where something else stands: it stops there. */
  gaps: readonly (readonly [theta: number, half: number])[];
  /** Direction of the bolted door in it. */
  door?: number;
  /** Directions of the fittings a crane takes hold of, on its upper ring. */
  lugs?: readonly number[];
  /** A ship's rubbing strake: on which side, how far (m) under the edge of the deck at even steps from its lower end to its upper. */
  side?: 1 | -1;
  under?: readonly number[];
  /** Whether it goes on at either end, on the next body; else it runs out into the plating. */
  runs?: readonly [boolean, boolean];
}
const away = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
/** Width and length (m) of the door between two tanks. */
export const doorSize = (d: number, long: number) => ({
  wide: Math.min(0.5, 0.5 * d),
  long: Math.min(0.62, 0.6 * long)
});
const UP = new T.Vector3(0, 0, 1);
/** A place in a skin: metres round from the top centre line, along Y, and half its size. */
type Place = Omit<SkinFeature, 'kind'>;
/** A round stub standing on a skin: a coupling, a cap. */
function stub(
  grid: Grid,
  skin: BodySkin,
  y: number,
  a: number,
  at: number,
  radius: number,
  high: number,
  sides: number
) {
  const n = skin.normal(y, a),
    foot = skin.point(y, a).addScaledVector(n, at),
    u = new T.Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize(),
    v = n.clone().cross(u),
    ring = (r: number, up: number, ao: number, normal?: T.Vector3): SkinVertex[] =>
      steps(0, 2 * Math.PI, sides).map(t => {
        const out = u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v, Math.sin(t));
        return {p: foot.clone().addScaledVector(out, r).addScaledVector(n, up), n: normal ?? out, ao};
      }),
    bevel = 0.12 * radius;
  grid.sheet([ring(radius, 0, 0.6), ring(radius, high - bevel, 1)], ZONE.frame, true);
  grid.sheet([ring(radius, high - bevel, 1), ring(radius - bevel, high, 1, n)], ZONE.frame, true);
  grid.sheet([ring(radius - bevel, high, 1, n), ring(0.62 * radius, high, 1, n)], ZONE.frame, true);
  grid.sheet([ring(0.62 * radius, high, 0.5), ring(0.55 * radius, 0.4 * high, 0.2)], ZONE.cove, true);
  grid.sheet([ring(0.55 * radius, 0.4 * high, 0.25, n), ring(0, 0.4 * high, 0.25, n)], ZONE.cove, true);
}
/** The plate a stage is filled through, with its couplings: on `half` round the body and along it. */
export function couplingSheets(
  grid: Grid,
  skin: BodySkin,
  y: number,
  a: number,
  half: readonly [number, number],
  lod: Lod
) {
  const high = 0.02;
  block(grid, skin, y, a, [2 * half[0], 2 * half[1], high], ZONE.fillet);
  for (const [v, r] of [
    [-0.52, 0.46],
    [0.2, 0.38],
    [0.7, 0.2]
  ])
    stub(grid, skin, y + v * half[1], a, high, r * half[0], 0.045, lod ? 8 : 20);
}
/** A flat ring round a body with bevelled edges: a few triangles, for there are many. */
function band(
  grid: Grid,
  skin: BodySkin,
  thetas: readonly number[],
  [low, high]: readonly [number, number],
  out: number,
  zone: number = ZONE.fillet,
  /** How much of it stands out in a direction: it runs down into the wall before what it cannot pass. */
  there: (a: number) => number = () => 1
) {
  const bevel = Math.min(0.7 * out, 0.3 * (high - low)),
    row = (y: number, up: number, lean: number): SkinVertex[] =>
      thetas.map(a => {
        const n = skin.normal(y, a),
          share = there(a);
        return {
          p: skin.point(y, a).addScaledVector(n, up > 0 ? up * share - 0.004 * (1 - share) : up),
          n: n
            .clone()
            .add(new T.Vector3(0, lean, 0))
            .normalize(),
          seam: [9, 9],
          ao: up > 0 ? 1 : 0.6
        };
      });
  grid.sheet(
    [row(low, -0.002, -1), row(low + bevel, out, -0.35), row(high - bevel, out, 0.35), row(high, -0.002, 1)],
    zone
  );
}
/** A low rib along a line of places (height, direction) on a skin: two slopes and a flat top. */
function rib(
  grid: Grid,
  skin: BodySkin,
  line: readonly (readonly [y: number, a: number])[],
  wide: number,
  high: number,
  lod: Lod
) {
  const points = line.map(([y, a]) => ({p: skin.point(y, a), n: skin.normal(y, a)})),
    rows = points.map(({p, n}, i) => {
      const side = points[Math.min(points.length - 1, i + 1)].p
        .clone()
        .sub(points[Math.max(0, i - 1)].p)
        .cross(n)
        .normalize();
      const profile = lod
        ? [
            [-1, -0.002],
            [0, high],
            [1, -0.002]
          ]
        : [
            [-1, -0.002],
            [-0.45, high],
            [0.45, high],
            [1, -0.002]
          ];
      return profile.map(([u, up]): SkinVertex => ({
        p: p
          .clone()
          .addScaledVector(side, u * wide)
          .addScaledVector(n, up),
        n: n
          .clone()
          .addScaledVector(side, up > 0 ? 0.35 * u : 0.8 * u)
          .normalize(),
        seam: [9, 9],
        ao: up > 0 ? 1 : 0.7
      }));
    }),
    face = rows[1][1].p.clone().sub(rows[0][1].p).cross(rows[0][2].p.clone().sub(rows[0][1].p));
  grid.sheet(rows, ZONE.wall, face.dot(points[0].n) < 0);
}
/** The direction on a ship's side a distance under the edge of its deck. */
export function sideAt(skin: BodySkin, y: number, side: 1 | -1, under: number): number {
  const {z, h} = skin.at(y);
  let [a, b] = [0, Math.PI];
  for (let k = 0; k < 22; k++) {
    const m = (a + b) / 2;
    if (skin.point(y, side * m).z > z + h / 2 - under) a = m;
    else b = m;
  }
  return (side * (a + b)) / 2;
}
/** How far under the edge of the deck a strake runs, at a share of its length. */
export function strakeUnder(under: readonly number[], share: number): number {
  const t = share * (under.length - 1),
    i = Math.max(0, Math.min(under.length - 2, Math.floor(t)));
  return under.length < 2 ? under[0] : under[i] + (under[i + 1] - under[i]) * (t - i);
}
/** A half-round bar along a ship's side, its ends run down into the plating. */
function strakeSheets(
  grid: Grid,
  skin: BodySkin,
  [from, to]: readonly [number, number],
  {side = 1, under = [0.4], runs = [false, false]}: Pick<Built, 'side' | 'under' | 'runs'>,
  lod: Lod
) {
  const radius = 0.06,
    /** It runs out over so much of its length: slimmer and flatter, into the plating. */
    fade = Math.min(0.7, (to - from) / 3),
    round = steps(0, Math.PI, lod ? 4 : 8),
    ends = steps(0, 1, lod ? 2 : 5).map(t => fade * t * t),
    ys = [
      ...(runs[0] ? [from] : ends.map(e => from + e)),
      ...steps(from + fade, to - fade, Math.max(4, Math.ceil((to - from) / (lod ? 0.7 : 0.3)))).slice(
        runs[0] ? 0 : 1,
        runs[1] ? undefined : -1
      ),
      ...(runs[1] ? [to] : ends.map(e => to - e).reverse())
    ],
    rows = ys.map(y => {
      const a = sideAt(skin, y, side, strakeUnder(under, (y - from) / (to - from))),
        n = skin.normal(y, a),
        up = UP.clone().addScaledVector(n, -n.z).normalize(),
        near = Math.min(runs[0] ? 9 : y - from, runs[1] ? 9 : to - y),
        rise = Math.sqrt(Math.min(1, near / fade)),
        slim = 0.12 + 0.88 * rise;
      return round.map((t): SkinVertex => {
        const out = up.clone().multiplyScalar(Math.cos(t)).addScaledVector(n, Math.sin(t));
        return {
          p: skin
            .point(y, a)
            .addScaledVector(up, radius * slim * Math.cos(t))
            .addScaledVector(n, radius * Math.sin(t) * rise - 0.004),
          n: out,
          seam: [9, 9],
          ao: 0.75 + 0.25 * Math.sin(t)
        };
      });
    }),
    k = round.length >> 1,
    face = rows[1][k].p
      .clone()
      .sub(rows[0][k].p)
      .cross(rows[0][k + 1].p.clone().sub(rows[0][k].p));
  grid.sheet(rows, ZONE.fillet, face.dot(rows[0][k].n ?? face) < 0);
}
/** What `built` says, over `long` metres of a body about `middle`. */
export function builtSheets(
  grid: Grid,
  shape: BodyShape,
  middle: number,
  long: number,
  built: Built,
  lod: Lod
) {
  const skin = bodySkin(shape),
    thetas = columnsAt(skin, middle, lod),
    s = skin.at(middle),
    d = Math.min(s.w, s.h),
    k = Math.min(2.2, Math.max(0.75, Math.sqrt(d))),
    [low, high] = [middle - long / 2, middle + long / 2],
    // Clear of the facets of the skin under it.
    clear = 0.0009 * d * [1, 2.8, 8][lod],
    free = (a: number, half = 0) => built.gaps.every(([at, wide]) => away(a, at) > wide + half);
  if (built.kind === 'strake') {
    strakeSheets(grid, skin, [low, high], built, lod);
    return;
  }
  /** Fittings a crane takes hold of, on a ring `out` proud. */
  const lugs = (y: number, out: number) => {
    for (const a of built.lugs ?? []) {
      block(grid, skin, y, a, [0.1 * k, 0.13 * k, out + 0.012 * k], ZONE.frame);
      stub(grid, skin, y, a, out + 0.012 * k, 0.034 * k, 0.03 * k, lod ? 8 : 16);
    }
  };
  if (built.kind === 'land' || built.kind === 'strap') {
    const out = (built.kind === 'land' ? 0.0045 * k : 0.005) + clear;
    const reach = 0.7 / d,
      beside = (a: number) => Math.min(9, ...built.gaps.map(([at, wide]) => away(a, at) - wide));
    band(grid, skin, thetas, [low, high], out, ZONE.fillet, a => smooth(0, reach, beside(a) - 0.1 / d));
    lugs(middle, out);
    return;
  }
  const rim = 0.05 * k,
    proud = 0.02 * k + clear;
  for (const y of [low + rim / 2, high - rim / 2]) {
    if (lod) band(grid, skin, thetas, [y - rim / 2, y + rim / 2], proud, ZONE.wall);
    else hoop(grid, skin, thetas, [y - rim / 2, y + rim / 2], proud, ZONE.wall);
    if (lod === 0) boltRow(grid, skin, y, proud, 4 * Math.round((Math.PI * d) / (0.13 * k) / 4), 0.0085 * k);
  }
  lugs(high - rim / 2, proud);
  const [from, to] = [low + rim, high - rim],
    door = built.door === undefined ? null : {a: built.door, ...doorSize(d, to - from)},
    beside = (a: number) => (door ? (away(a, door.a) * d) / 2 : Infinity);
  /** The wall ribs stand on is one piece with them: of their stuff, not of the tank's paint. */
  const wall = () =>
    grid.sheet(
      [from - 0.004, to + 0.004].map(y =>
        thetas.map(a => {
          const n = skin.normal(y, a);
          return {p: skin.point(y, a).addScaledVector(n, clear), n, seam: [9, 9] as const, ao: 0.8};
        })
      ),
      ZONE.wall
    );
  if (built.kind === 'corrugated') {
    const waves = Math.round((Math.PI * d) / (0.15 * k)),
      per = lod ? 4 : 8,
      deep = 0.02 * k,
      around = steps(Math.PI, -Math.PI, waves * per),
      taper = 0.035 * k,
      row = (y: number, share: number): SkinVertex[] =>
        around.map((a, i) => {
          const wave = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / per),
            flat = free(a, Math.PI / waves) && beside(a) > (door ? door.wide / 2 + 0.07 : 0) ? 1 : 0;
          return {
            p: skin
              .point(y, a)
              .addScaledVector(skin.normal(y, a), clear + 0.002 + share * flat * deep * wave),
            seam: [9, 9],
            ao: 1 - share * flat * 0.35 * (1 - wave)
          };
        });
    grid.sheet([row(from, 0), row(from + taper, 1), row(to - taper, 1), row(to, 0)], ZONE.wall);
  } else if (built.kind === 'ribbed') {
    wall();
    const w = 0.017 * k,
      h = 0.018 * k,
      hat = (
        lod
          ? [
              [-1.5 * w, 0],
              [-0.7 * w, h],
              [0.7 * w, h],
              [1.5 * w, 0]
            ]
          : [
              [-1.8 * w, 0],
              [-w, 0.2 * h],
              [-0.7 * w, h],
              [0.7 * w, h],
              [w, 0.2 * h],
              [1.8 * w, 0]
            ]
      ).map(([x, up]) => [x, up] as const),
      count = 4 * Math.max(5, Math.round((Math.PI * d) / (lod ? 0.2 : 0.13) / k / 4));
    for (let i = 0; i < count; i++) {
      const a = Math.PI * (1 - (2 * (i + 0.5)) / count);
      if (!free(a, (4 * w) / d)) continue;
      const pieces =
        door && beside(a) < door.wide / 2 + 2 * w + 0.03
          ? [
              [from, middle - door.long / 2 - 0.05],
              [middle + door.long / 2 + 0.05, to]
            ]
          : [[from, to]];
      for (const [y0, y1] of pieces)
        along(
          grid,
          skin,
          a,
          hat,
          {from: y0, to: y1, ends: {front: false, rear: false}, fade: 0.01},
          ZONE.wall,
          2
        );
    }
  } else {
    wall();
    // Triangles of ribs, their corners in rows half a step apart.
    const across = Math.max(8, Math.round((Math.PI * d) / ((lod ? 0.5 : 0.36) * k))),
      side = (Math.PI * d) / across,
      rows = Math.max(1, Math.round((to - from) / (0.866 * side))),
      // Short enough to follow the bend of the wall within two or three millimetres.
      cut = Math.ceil(side / 2 / Math.sqrt((lod ? 0.012 : 0.005) * d)),
      angle = (row: number, i: number) => Math.PI - (2 * Math.PI * (i + (row % 2) / 2)) / across,
      height = (row: number) => from + ((to - from) * row) / rows,
      line = (y0: number, a0: number, y1: number, a1: number) => {
        const m = (a0 + a1) / 2;
        if (
          !free(m, side / 2 / d) ||
          (Math.abs((y0 + y1) / 2 - middle) < (door ? door.long / 2 + 0.1 : 0) &&
            beside(m) < (door ? door.wide / 2 + 0.1 : 0))
        )
          return;
        rib(
          grid,
          skin,
          steps(0, 1, y0 === y1 ? 2 * cut : cut).map(t => [y0 + (y1 - y0) * t, a0 + (a1 - a0) * t] as const),
          0.013 * k,
          0.009 * k + clear,
          lod
        );
      },
      half = Math.PI / across;
    for (let r = 0; r <= rows; r++)
      for (let i = 0; i < across; i++) {
        const a = angle(r, i);
        if (r && r < rows) line(height(r), a, height(r), a - 2 * half);
        if (r < rows) {
          line(height(r), a, height(r + 1), a - half);
          line(height(r), a, height(r + 1), a + half);
        }
      }
  }
  if (!door) return;
  block(grid, skin, middle, door.a, [door.wide + 0.09, door.long + 0.09, 0.012 * k + clear], ZONE.wall);
  block(grid, skin, middle, door.a, [door.wide, door.long, 0.021 * k + clear], ZONE.wall);
  if (lod === 0)
    for (const [u, v] of rectangle(door.wide - 0.05, door.long - 0.05, 0.1)) {
      const a = door.a + (2 * u) / d,
        n = skin.normal(middle + v, a);
      bolt(grid, skin.point(middle + v, a).addScaledVector(n, 0.021 * k + clear), n, 0.009, 0.006);
    }
}
/** A frame standing on the skin round a door or a hatch, with rounded corners; `half`: round the body and along it. */
function frame(grid: Grid, skin: BodySkin, f: Place, wide: number, high: number, lod: Lod) {
  const corner = Math.min(0.14, 0.4 * Math.min(f.halfW, f.halfH)),
    turn = steps(0, Math.PI / 2, [5, 3, 1][lod]),
    side = steps(-1, 1, [8, 5, 2][lod]).slice(1, -1),
    // Round the opening: the place on its edge and the way out from it.
    path = [0, 1, 2, 3].flatMap((q): {u: number; v: number; du: number; dv: number}[] => {
      const [su, sv] = [q === 0 || q === 3 ? 1 : -1, q < 2 ? 1 : -1],
        arc = turn
          .map(t => (q % 2 ? Math.PI / 2 - t : t))
          .map(t => ({
            u: su * (f.halfW - corner + corner * Math.cos(t)),
            v: sv * (f.halfH - corner + corner * Math.sin(t)),
            du: su * Math.cos(t),
            dv: sv * Math.sin(t)
          })),
        across = q % 2 === 0;
      return [
        ...arc,
        ...side.map(t =>
          across
            ? {u: -su * t * (f.halfW - corner), v: sv * f.halfH, du: 0, dv: sv}
            : {u: su * f.halfW, v: -sv * t * (f.halfH - corner), du: su, dv: 0}
        )
      ];
    }),
    loop = [...path, path[0]],
    row = (out: number, up: number, ao: number): SkinVertex[] =>
      loop.map(({u, v, du, dv}) => {
        const y = f.y + v + dv * out,
          a = directionAt(skin, f.y, f.girth + u + du * out);
        return {p: skin.point(y, a).addScaledVector(skin.normal(y, a), up), ao, seam: [9, 9]};
      });
  grid.sheet([row(wide, -0.004, 0.6), row(wide, high - 0.003, 0.95)], ZONE.fillet, true);
  grid.sheet(
    [
      row(wide, high - 0.003, 0.95),
      row(wide - 0.004, high, 1),
      row(0.01, high, 1),
      row(0.006, high - 0.003, 0.9)
    ],
    ZONE.fillet,
    true
  );
  grid.sheet([row(0.006, high - 0.003, 0.5), row(0.004, -0.004, 0.2)], ZONE.cove, true);
}
/** What stands round the doors and hatches cut into a body's skin. */
export function fuselageSheets(grid: Grid, shape: BodyShape, lod: Lod) {
  if (lod > 1) return;
  const skin = bodySkin(shape);
  for (const f of bodyFeatures(shape))
    if (f.kind === 'door') doorSheets(grid, skin, f, lod);
    else if (f.kind === 'hatch') {
      frame(grid, skin, f, 0.045, 0.012, lod);
      if (lod === 0)
        for (const [u, v] of rectangle(2 * f.halfW + 0.05, 2 * f.halfH + 0.05, 0.075)) {
          const y = f.y + v,
            a = directionAt(skin, f.y, f.girth + u),
            n = skin.normal(y, a);
          bolt(grid, skin.point(y, a).addScaledVector(n, 0.012), n, 0.008, 0.005);
        }
    }
}
/** How far (m) what stands round a door reaches beyond it: its hinges, its gutter. */
export const DOOR_ROOM = 0.17;
/** What a door in a skin has round it: `f` says where it is and how large. */
export function doorSheets(grid: Grid, skin: BodySkin, f: Place, lod: Lod) {
  frame(grid, skin, f, 0.055, 0.012, lod);
  const at = (girth: number, y: number) => directionAt(skin, y, girth),
    up = -Math.sign(f.girth);
  // Two hinges on its forward side, their arms out over the frame.
  for (const s of [-0.55, 0.55])
    block(grid, skin, f.y + f.halfH + 0.02, at(f.girth + s * f.halfW, f.y), [0.07, 0.17, 0.03], ZONE.fillet);
  // The gutter over it: rain runs off to either side.
  along(
    grid,
    skin,
    at(f.girth + up * (f.halfW + 0.12), f.y),
    [
      [-0.03, 0],
      [-0.022, 0.03],
      [-0.004, 0.036],
      [0.012, 0.02],
      [0.03, 0]
    ],
    {from: f.y - f.halfH - 0.12, to: f.y + f.halfH + 0.12, ends: {front: false, rear: false}, fade: 0.06},
    ZONE.fillet,
    lod
  );
  // A worn sill to step on.
  block(grid, skin, f.y, at(f.girth - up * (f.halfW + 0.075), f.y), [0.05, 1.9 * f.halfH, 0.02], ZONE.frame);
}
