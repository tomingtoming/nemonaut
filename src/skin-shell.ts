// The skins of shells (interstage, engine skirt, half a fairing) and of holds with doors: walls with an inside,
// their edges, and what is fixed to them. Used by shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {Bay, BodyShape, ShellShape} from './shape.js';
import {bodySkin, shellAxis, shellSkin, type BodySkin} from './shape-skin.js';
import {holdFloor} from './shell-spec.js';
import {RACEWAY, along, columnsAt, quarterGirth, runSkins, type Runs} from './skin-body.js';
import {Grid, ZONE, bolt, rectangle, smooth, steps, type SkinVertex} from './skin-grid.js';
import {kitSheets, plateSheet} from './skin-kits.js';
import type {Lod} from './skin-foil.js';

/** An engine standing on a skirt's base plate, in the part's axes: a boot closes the plate round it. */
export interface Mount {
  x: number;
  z: number;
  radius: number;
}
/** Thickness (m) of a wall that is seen on edge. */
const wallOf = (skin: BodySkin): number => 0.012 * Math.sqrt(Math.min(skin.size[0], skin.size[2])) + 0.01;
/** A sheet between heights and directions of a skin, pushed `out` from it (inward when negative). */
function sheet(
  skin: BodySkin,
  ys: readonly number[],
  thetas: readonly number[],
  {out = 0, x = 0, ao = () => 1}: {out?: number; x?: number; ao?: (y: number, theta: number) => number} = {}
): SkinVertex[][] {
  const half = skin.size[1] / 2;
  return ys.map(y => {
    const whole = 4 * quarterGirth(skin, y);
    let girth = 0,
      last: T.Vector3 | null = null;
    const row = thetas.map((a): SkinVertex => {
      const p = skin.point(y, a),
        n = skin.normal(y, a);
      if (last) girth += p.distanceTo(last);
      last = p.clone();
      // (Across the axis only: the wall keeps its length.)
      p.x += Math.sin(a) * out + x;
      p.z += Math.cos(a) * out;
      return {
        p,
        n: out < 0 ? n.negate() : n,
        skin: [-girth, y],
        seam: [Math.max(0, half - y), Math.max(0, y + half)],
        girth: whole,
        ao: ao(y, a)
      };
    });
    // Measured from the top centre line, like a body's.
    const zero = thetas.findIndex(a => a <= 1e-9),
      at = zero < 0 ? 0 : (row[zero].skin?.[0] ?? 0);
    return row.map(v => ({...v, skin: [(v.skin?.[0] ?? 0) - at, v.skin?.[1] ?? 0] as const}));
  });
}
/** The flat ring at a wall's edge, looking along Y. */
function edge(
  grid: Grid,
  skin: BodySkin,
  y: number,
  thetas: readonly number[],
  wall: number,
  look: 1 | -1,
  x = 0
) {
  const n = new T.Vector3(0, look, 0),
    // Two millimetres back and in: at a joint it would show through between the two skins.
    at = y - 0.002 * look,
    [outer] = sheet(skin, [at], thetas, {out: -0.002, x}),
    [inner] = sheet(skin, [at], thetas, {out: -wall, x});
  grid.sheet([outer.map(v => ({...v, n})), inner.map(v => ({...v, n, ao: 0.8}))], ZONE.frame, look < 0);
}
/** A low rounded housing on a skin: `flat` at its rear end like a step, or running out at both. */
function housing(
  grid: Grid,
  skin: BodySkin,
  y: number,
  theta: number,
  size: {wide: number; long: number; high: number},
  zone: number,
  lod: Lod,
  tail = 0.8
) {
  const across = [8, 6, 4][lod],
    along = [8, 6, 4][lod],
    radius = skin.point(y, theta).setY(0).length(),
    rows = steps(-1, 1, along).map(v =>
      steps(1, -1, across).map((u): SkinVertex => {
        const a = theta + (u * size.wide) / 2 / radius,
          at = y + (v * size.long) / 2,
          // Round across; steep at one end, running out at the other.
          rise =
            Math.sqrt(Math.max(0, 1 - u ** 4)) *
            (v > 0 ? Math.sqrt(Math.max(0, 1 - v ** 4)) : 1 - Math.abs(v) ** (1.2 + tail)),
          p = skin.point(at, a).addScaledVector(skin.normal(at, a), size.high * rise - 0.003);
        return {p, skin: [a * radius, at], ao: 0.6 + 0.4 * rise};
      })
    );
  grid.sheet(rows, zone);
}
/** Columns round a skin, by its girth. */
const around = (skin: BodySkin, lod: Lod): number => {
  const girth = 1.6 * (skin.size[0] + skin.size[2]);
  return Math.min(
    [96, 56, 32][lod],
    Math.max([48, 32, 20][lod], 4 * Math.round(girth / [0.3, 0.55, 1][lod]))
  );
};
/** Heights that are few on a straight wall. */
const wallRows = (from: number, to: number, lod: Lod): number[] =>
  steps(from, to, Math.max(1, Math.ceil((to - from) / [2, 3, 6][lod])));

/** A hoop round a skin between two heights, `out` proud, with chamfers wide enough to hold the light. */
export function hoop(
  grid: Grid,
  skin: BodySkin,
  thetas: readonly number[],
  [from, to]: readonly [number, number],
  out: number,
  zone: number
) {
  const bevel = Math.min(0.006, 0.3 * (to - from)),
    ring = (y: number, d: number, ao: number) =>
      sheet(skin, [y], thetas, {out: d, ao: () => ao})[0].map(({n: _, ...v}) => ({
        ...v,
        seam: [9, 9] as const
      }));
  for (const [a, b] of [
    [ring(from, -0.002, 0.5), ring(from + 0.4 * bevel, out - bevel, 0.8)],
    [ring(from + 0.4 * bevel, out - bevel, 0.8), ring(from + bevel, out, 1)],
    [ring(from + bevel, out, 1), ring(to - bevel, out, 1)],
    [ring(to - bevel, out, 1), ring(to - 0.4 * bevel, out - bevel, 0.8)],
    [ring(to - 0.4 * bevel, out - bevel, 0.8), ring(to, -0.002, 0.5)]
  ])
    grid.sheet([a, b], zone);
}
/** Bolt heads round a skin at a height, `out` from it. */
export function boltRow(grid: Grid, skin: BodySkin, y: number, out: number, count: number, size: number) {
  for (let i = 0; i < count; i++) {
    const a = Math.PI * (1 - (2 * (i + 0.5)) / count),
      n = skin.normal(y, a);
    bolt(grid, skin.point(y, a).addScaledVector(n, out), n, size, 0.7 * size);
  }
}
/** A block fixed on a skin, its edges bevelled: [width round, length along, height]. */
export function block(
  grid: Grid,
  skin: BodySkin,
  y: number,
  theta: number,
  [wide, long, high]: readonly [number, number, number],
  zone: number,
  at = 0
) {
  const radius = skin.point(y, theta).setY(0).length(),
    bevel = Math.min(0.22 * high, 0.007),
    // (Its face follows the skin: a flat one as wide as a door would sink into it.)
    across = steps(1, -1, Math.max(1, Math.ceil(wide / 0.08))),
    at3 = (u: number, v: number, inset: number, up: number, ao: number): SkinVertex => {
      const a = theta + (u * (wide / 2 - inset)) / radius,
        h = y + v * (long / 2 - inset);
      return {p: skin.point(h, a).addScaledVector(skin.normal(h, a), at + up), ao};
    },
    loops = [
      [0, -0.004, 0.5],
      [0, high - bevel, 0.95],
      [bevel, high, 1]
    ] as const;
  for (let l = 0; l < 2; l++) {
    const [low, up] = [loops[l], loops[l + 1]];
    for (const v of [-1, 1] as const)
      grid.sheet(
        [low, up].map(([inset, h, ao]) => across.map(u => at3(u, v, inset, h, ao))),
        zone,
        v > 0
      );
    for (const u of [-1, 1] as const)
      grid.sheet(
        [low, up].map(([inset, h, ao]) => [-1, 1].map(v => at3(u, v, inset, h, ao))),
        zone,
        u > 0
      );
  }
  grid.sheet(
    [-1, 1].map(v => across.map(u => at3(u, v, bevel, high, 1))),
    zone
  );
}
/** Directions on a rocket's skin that its raceway and feed line take: nothing else is fixed there. */
export const taken = (theta: number, reach: number): boolean =>
  [RACEWAY, RACEWAY - Math.PI].some(
    a => Math.abs(Math.atan2(Math.sin(theta - a), Math.cos(theta - a))) < reach
  );

/**
 * The wall between two stages: a skin on stringers between two bolted flanges, a hatch, vents, and at the top the
 * joint that parts: a dark gap held by clamps, each with its pusher. A short one is the adapter under a capsule.
 */
function interstage(grid: Grid, shape: ShellShape, runs: Runs | undefined, lod: Lod) {
  const skin = shellSkin(shape),
    thetas = columnsAt(skin, 0, lod),
    half = shape.length / 2,
    d = Math.min(shape.front.w, shape.front.h),
    k = Math.min(2, Math.max(0.75, Math.sqrt(d))),
    wall = wallOf(skin),
    rimHigh = Math.min(0.045 * k, shape.length * 0.16),
    gap = Math.min(0.012 * k, shape.length * 0.05),
    proud = 0.011 * k,
    // The joint: between the flange of this wall and the thin ring that stays with the stage above.
    joint = half - 0.6 * rimHigh,
    round = 2 * Math.PI,
    radius = d / 2;
  grid.sheet(sheet(skin, wallRows(-half, joint - gap, lod), thetas), ZONE.interstage);
  const deep = -0.02 * k,
    ring = (y: number, out: number, ao: number) =>
      sheet(skin, [y], thetas, {out, ao: () => ao})[0].map(({n: _, ...v}) => ({...v, seam: [9, 9] as const}));
  grid.sheet([ring(joint - gap, 0, 0.5), ring(joint - gap, deep, 0.2)], ZONE.cove);
  grid.sheet([ring(joint - gap, deep, 0.15), ring(joint, deep, 0.15)], ZONE.cove);
  grid.sheet([ring(joint, deep, 0.2), ring(joint, 0, 0.5)], ZONE.cove);
  grid.sheet(sheet(skin, [joint, half], thetas), ZONE.interstage);
  hoop(grid, skin, thetas, [joint - gap - rimHigh, joint - gap], proud, ZONE.interstage);
  hoop(grid, skin, thetas, [-half + 0.004, -half + 0.004 + rimHigh], proud, ZONE.interstage);
  // Inside: dark down to the stage below; a deck closes it where nothing stands deep in it.
  grid.sheet(
    sheet(skin, wallRows(-half, half, lod), thetas, {
      out: -wall,
      ao: y => 0.25 + 0.6 * smooth(-half, half, y)
    }),
    ZONE.inside,
    true
  );
  if (shape.inset < 0.35 * d) {
    const y = Math.min(half - shape.inset - 0.012, half - 0.012),
      [rim] = sheet(skin, [y], thetas, {out: -wall}),
      s = skin.at(y),
      up = new T.Vector3(0, 1, 0);
    grid.sheet(
      [1, 0.8, 0.4, 0].map((share, i): SkinVertex[] =>
        rim.map(v => ({
          p: new T.Vector3(s.x + (v.p.x - s.x) * share, y, s.z + (v.p.z - s.z) * share),
          n: up,
          ao: [0.25, 0.4, 0.5, 0.5][i]
        }))
      ),
      ZONE.inside
    );
  }
  edge(grid, skin, half, thetas, wall, 1);
  edge(grid, skin, -half, thetas, wall, -1);
  if (runs) runSkins(grid, skin, runs, lod);
  const low = -half + 0.004 + rimHigh,
    high = joint - gap - rimHigh,
    room = high - low,
    tall = room > 0.5;
  // Clamps over the gap, a bolt on either side of it.
  const clamps = Math.max(4, 2 * Math.round(1.3 * k + 0.6)),
    clampLong = Math.min(2.4 * rimHigh, 0.13 * k),
    places = Array.from({length: clamps}, (_, i) => Math.PI * (1 - (2 * (i + 0.5)) / clamps));
  for (const a of places) {
    block(grid, skin, joint - gap / 2, a, [0.062 * k, clampLong, proud + 0.014 * k], ZONE.frame);
    if (lod === 0)
      for (const v of [-0.31, 0.31]) {
        const y = joint - gap / 2 + v * clampLong,
          n = skin.normal(y, a);
        bolt(grid, skin.point(y, a).addScaledVector(n, proud + 0.014 * k), n, 0.011 * k, 0.008 * k);
      }
    // Its pusher and its motor in one slim housing below, drawn over the flange.
    // (Lane F: none before a door that was put there.)
    if (
      tall &&
      !(
        shape.hatch !== undefined &&
        Math.abs(Math.atan2(Math.sin(a - shape.hatch), Math.cos(a - shape.hatch))) * radius < 0.35
      )
    )
      housing(
        grid,
        skin,
        high - 0.1 * k,
        a,
        {wide: 0.07 * k, long: 0.2 * k, high: 0.032 * k},
        ZONE.interstage,
        lod
      );
  }
  if (lod < 2) {
    const count = 4 * Math.round((round * radius) / (0.11 * k) / 4),
      size = 0.0075 * k;
    if (lod === 0) {
      boltRow(grid, skin, joint - gap - 0.5 * rimHigh, proud, count, size);
      boltRow(grid, skin, -half + 0.004 + 0.5 * rimHigh, proud, count, size);
    }
    if (tall) {
      // Stringers every eight degrees or so, but for the bays of the hatch and the vents.
      const stringers = 4 * Math.max(6, Math.round((round * radius) / (lod ? 0.36 : 0.2) / 4)),
        hatch = {
          a: shape.hatch ?? 0.32,
          wide: Math.min(0.42, 0.55 * radius),
          long: Math.min(0.55, 0.62 * room)
        },
        vents = [hatch.a + 1.25, hatch.a - 1.75, hatch.a + Math.PI],
        ventWide = Math.min(0.26, 0.4 * radius),
        middle = low + 0.5 * room,
        beside = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * radius,
        w = 0.013 * k,
        h = 0.012 * k,
        profile = [
          [-1.7 * w, 0],
          [-w, 0.3 * h],
          [-0.75 * w, h],
          [0.75 * w, h],
          [w, 0.3 * h],
          [1.7 * w, 0]
        ] as const;
      for (let i = 0; i < stringers; i++) {
        const a = Math.PI * (1 - (2 * i) / stringers),
          stretch = (from: number, to: number) =>
            along(
              grid,
              skin,
              a,
              profile,
              {from, to, ends: {front: false, rear: false}, fade: 0.012},
              ZONE.interstage,
              2
            );
        if (runs && taken(a, 0.13 * (runs.size / d) + 0.05)) continue;
        const top = places.some(p => beside(a, p) < 0.06 * k) ? high - 0.24 * k : high - 0.004;
        const cut =
          beside(a, hatch.a) < hatch.wide / 2 + 0.05
            ? hatch.long / 2 + 0.05
            : vents.some(v => beside(a, v) < ventWide / 2 + 0.04)
              ? 0.15
              : 0;
        if (cut) {
          stretch(low + 0.004, middle - cut);
          stretch(middle + cut, top);
        } else stretch(low + 0.004, top);
      }
      // The hatch: a door on hinges in a frame bolted all round.
      kitSheets(
        grid,
        skin,
        middle,
        hatch.a * radius,
        {kind: 'lid', scale: Math.min(hatch.wide / 0.56, hatch.long / 0.72)},
        lod
      );
      // Vents: a framed plate with three slots.
      for (const a of vents) {
        if (runs && taken(a, 0.25)) continue;
        block(grid, skin, middle, a, [ventWide, 0.2, 0.009], ZONE.interstage);
        for (const v of [-0.055, 0, 0.055]) {
          block(grid, skin, middle + v, a, [ventWide - 0.06, 0.026, 0.0105], ZONE.cove);
          block(grid, skin, middle + v + 0.019, a, [ventWide - 0.05, 0.008, 0.02], ZONE.interstage);
        }
      }
    }
  }
}
/** A ring of an engine's boot: radius and way down in shares of the engine's radius, openness. */
type Boot = readonly [radius: number, down: number, ao: number];
/** Zone of bare metal (skin-details.ts DETAIL.bare). */
const STEEL = 72;
function skirt(grid: Grid, shape: ShellShape, mounts: readonly Mount[], runs: Runs | undefined, lod: Lod) {
  const skin = shellSkin(shape),
    thetas = columnsAt(skin, 0, lod),
    half = shape.length / 2,
    plate = -half + shape.inset,
    wall = wallOf(skin),
    k = Math.sqrt(Math.min(shape.rear.w, shape.rear.h));
  grid.sheet(sheet(skin, wallRows(-half, half, lod), thetas), ZONE.skirt);
  edge(grid, skin, -half, thetas, wall, -1);
  edge(grid, skin, half, thetas, wall, 1);
  if (shape.inset > 0.01)
    grid.sheet(
      sheet(skin, [-half, plate], thetas, {out: -wall, ao: y => 0.45 + 0.45 * smooth(plate, -half, y)}),
      ZONE.inside,
      true
    );
  // The base plate: from the wall to the middle, darkest in the corner.
  const s = skin.at(plate),
    down = new T.Vector3(0, -1, 0),
    [rim] = sheet(skin, [plate], thetas, {out: -wall}),
    rings = [1, 0.86, 0.5, 0].map((share, i): SkinVertex[] =>
      rim.map(v => ({
        p: new T.Vector3(s.x + (v.p.x - s.x) * share, plate, s.z + (v.p.z - s.z) * share),
        n: down,
        skin: [v.p.x * share, v.p.z * share],
        ao: [0.45, 0.8, 0.95, 1][i]
      }))
    );
  grid.sheet(rings, ZONE.base, true);
  // A flexible boot round each engine: a bellows of cloth between two steel rings, the upper one bolted to the plate.
  // (Lane E: narrow pleats with sharp valleys; two broad folds looked like wax.)
  // (Of a cluster each is small and one of many: a level plainer.)
  const plain = mounts.length > 4 ? ([1, 2, 2] as const)[lod] : lod;
  for (const {x, z, radius} of mounts) {
    const pleats = [5, 3, 2][plain],
      cloth: Boot[] = [[1.02, 0.02, 0.4]],
      top = 0.045,
      foot = 0.3;
    for (let i = 0; i < pleats; i++) {
      const at = (t: number) => top + ((foot - top) * (i + t)) / pleats,
        wide = (t: number) => 1 - (0.24 * (i + t)) / pleats;
      cloth.push([wide(0) - 0.075, at(0), 0.35], [wide(0.38), at(0.38), 0.95], [wide(0.62), at(0.62), 0.95]);
    }
    cloth.push([0.7, foot, 0.4]);
    const round = steps(0, 2 * Math.PI, [32, 18, 12][plain]),
      sleeve = (profile: readonly Boot[], zone: number) =>
        grid.sheet(
          profile.map(([r, y, ao]) =>
            round.map((a): SkinVertex => {
              const p = new T.Vector3(
                x + Math.cos(a) * r * radius,
                plate - y * radius,
                z + Math.sin(a) * r * radius
              );
              // An engine close to the wall: the cloth stays inside.
              const out = skin.locate(p).out + 1.5 * wall,
                home = skin.at(p.y);
              if (out > 0) {
                const from = new T.Vector3(p.x - home.x, 0, p.z - home.z);
                p.addScaledVector(from.normalize(), -out);
              }
              return {p, skin: [a * radius, y * radius], ao};
            })
          ),
          zone,
          true
        );
    sleeve(cloth, ZONE.boot);
    if (plain === 2) continue;
    sleeve(
      [
        [1.14, 0, 0.6],
        [1.14, 0.022, 0.9],
        [1.0, 0.03, 0.8],
        [0.97, 0.05, 0.6]
      ],
      STEEL
    );
    sleeve(
      [
        [0.74, foot - 0.02, 0.7],
        [0.75, foot, 0.9],
        [0.75, foot + 0.03, 0.9],
        [0.69, foot + 0.035, 0.8]
      ],
      STEEL
    );
  }
  if (runs) runSkins(grid, skin, runs, lod);
  if (shape.front.w < 0.6 * shape.rear.w && shape.length > 1) gores(grid, skin, shape.length, lod);
  // (Lane F.) Round a cluster of engines the heat shield comes out under the wall and is rolled up over its edge.
  if (mounts.length > 2) {
    const roll = Math.min(0.035 * k, 0.06),
      // (From the inside round below to the outside, as a wall is laid from its foot up.)
      round = steps(0.85 * Math.PI, -0.45 * Math.PI, [10, 7, 4][lod]);
    grid.sheet(
      round
        .map(
          a =>
            sheet(skin, [-half - 0.35 * roll - roll * Math.sin(a)], thetas, {
              out: 0.5 * roll + roll * Math.cos(a),
              ao: () => 0.9
            })[0]
        )
        .map(row => row.map(({n: _, ...v}) => ({...v, seam: [9, 9] as const}))),
      ZONE.base
    );
  }
  // A bolted hoop at the rim, and the four brackets it is held down by.
  const foot = Math.min(0.05 * k, 0.12 * shape.length);
  hoop(grid, skin, thetas, [-half + 0.004, -half + 0.004 + foot], 0.024 * k, ZONE.skirt);
  if (lod === 0)
    boltRow(
      grid,
      skin,
      -half + 0.004 + foot / 2,
      0.024 * k,
      4 * Math.round((9 * skin.size[0]) / k / 4) * 2,
      0.0075 * k
    );
  for (let i = 0; i < 4; i++) {
    const a = ((i + 0.5) * Math.PI) / 2 - Math.PI,
      y = -half + 0.004 + foot + 0.075 * k;
    block(grid, skin, y, a, [0.13 * k, 0.14 * k, 0.012 * k], ZONE.frame);
    for (const u of [-1, 1])
      block(
        grid,
        skin,
        y - 0.02 * k,
        a + (0.035 * k * u) / (skin.size[0] / 2),
        [0.014 * k, 0.16 * k, 0.055 * k],
        ZONE.frame
      );
    if (lod === 0)
      for (const [u, v] of [
        [-0.05, 0.05],
        [0.05, 0.05],
        [-0.05, 0],
        [0.05, 0]
      ]) {
        const b = a + (u * k) / (skin.size[0] / 2),
          n = skin.normal(y + v * k, b);
        bolt(grid, skin.point(y + v * k, b).addScaledVector(n, 0.012 * k), n, 0.009 * k, 0.006 * k);
      }
  }
}
/**
 * A wide cone is made of gores: a strap over each of its seams, one round its middle, and between them the doors to what
 * it covers and their valves.
 */
function gores(grid: Grid, skin: BodySkin, length: number, lod: Lod) {
  if (lod > 1) return;
  const count = 8,
    middle = -0.06 * length,
    round = 4 * quarterGirth(skin, middle),
    at = (share: number) => (((share + 1.5) % 1) - 0.5) * round;
  for (let i = 0; i < count; i++) plateSheet(grid, skin, middle, at(i / count), [0.04, 0.4 * length], lod);
  hoop(grid, skin, columnsAt(skin, 0, lod), [0.12 * length - 0.03, 0.12 * length + 0.03], 0.012, ZONE.wall);
  for (const [share, kind] of [
    [1.5, 'lid'],
    [3.5, 'valves'],
    [5.5, 'lid'],
    [7.5, 'valves']
  ] as const)
    kitSheets(grid, skin, -0.2 * length, at(share / count), {kind, scale: 0.9}, lod);
}
/**
 * What half a fairing carries outside: a flange along either edge of the split with its latches, a band where the nose begins,
 * vents above the foot, a bolted door to the payload.
 */
function fairingFittings(
  grid: Grid,
  skin: BodySkin,
  x: number,
  [low, high]: readonly [number, number],
  k: number,
  lod: Lod
) {
  const own = new Grid(),
    room = high - low,
    d = skin.size[0];
  if (room < 0.8) return;
  const w = 0.018 * k,
    edge = (2 * w + 0.012) / d,
    flange = [
      [-w, 0],
      [-0.8 * w, 0.0035 * k],
      [0.8 * w, 0.0035 * k],
      [w, 0]
    ] as const,
    latches = Math.max(2, Math.round(room / (1.1 * k)));
  for (const a of [edge, Math.PI - edge]) {
    along(
      own,
      skin,
      a,
      flange,
      {from: low, to: high, ends: {front: false, rear: false}, fade: 0.05},
      ZONE.fillet,
      2
    );
    // Latches let into the skin beside the split: a slot with its hook, flush.
    for (const y of steps(low + 0.12 * k, high - 0.12 * k, latches)) {
      const beside = a + ((a < 1 ? 1 : -1) * 0.075 * k) / (d / 2);
      block(own, skin, y, beside, [0.034 * k, 0.12 * k, 0.003 * k], ZONE.fillet);
      block(own, skin, y, beside, [0.018 * k, 0.1 * k, 0.0035 * k], ZONE.cove);
      block(own, skin, y, beside, [0.01 * k, 0.05 * k, 0.0045 * k], ZONE.frame);
    }
  }
  const middle = low + 0.16 * room,
    slots = lod ? [0] : [-0.045, 0, 0.045];
  for (const a of [Math.PI / 2 - 0.75, Math.PI / 2 + 0.75]) {
    block(own, skin, middle, a, [0.24 * k, 0.17 * k, 0.01 * k], ZONE.fillet);
    for (const v of slots) {
      block(own, skin, middle + v * k, a, [0.18 * k, (lod ? 0.1 : 0.022) * k, 0.012 * k], ZONE.cove);
      if (lod === 0)
        block(own, skin, middle + (v + 0.017) * k, a, [0.19 * k, 0.008 * k, 0.022 * k], ZONE.fillet);
    }
  }
  const door = [0.36 * k, 0.46 * k] as const,
    at = low + 0.42 * room;
  if (room > 1.6) {
    block(own, skin, at, Math.PI / 2, [door[0] + 0.06 * k, door[1] + 0.06 * k, 0.008 * k], ZONE.fillet);
    block(own, skin, at, Math.PI / 2, [door[0], door[1], 0.015 * k], ZONE.fillet);
    if (lod === 0)
      for (const [u, v] of rectangle(door[0] - 0.05 * k, door[1] - 0.05 * k, 0.09 * k)) {
        const a = Math.PI / 2 + (2 * u) / d,
          n = skin.normal(at + v, a);
        bolt(own, skin.point(at + v, a).addScaledVector(n, 0.015 * k), n, 0.009 * k, 0.006 * k);
      }
  }
  grid.add(own, new T.Matrix4().makeTranslation(x, 0, 0));
}
function fairing(grid: Grid, shape: ShellShape, lod: Lod) {
  const skin = shellSkin(shape),
    x = shellAxis(shape),
    half = shape.length / 2,
    nose = shape.nose?.length ?? 0,
    // The +X half, from below round by +X to the top.
    // Five millimetres short of the split plane: the line between the halves is a real gap.
    apart = 0.01 / shape.front.w,
    thetas = steps(Math.PI - apart, apart, around(skin, lod) / 2),
    wall = 1.6 * wallOf(skin),
    shoulder = -half + shape.inset,
    caps = [16, 10, 6][lod],
    ys = [
      ...steps(-half, shoulder, [8, 5, 3][lod]),
      ...wallRows(shoulder, half - nose, lod).slice(1),
      ...steps(0, 1, caps)
        .slice(1)
        .map(t => half - nose + nose * Math.sin((t * Math.PI) / 2))
    ],
    outer = sheet(skin, ys, thetas, {x}),
    // The inside follows at the wall's depth, and closes a little before the tip.
    inner = sheet(
      skin,
      ys.map(y => Math.min(y, half - wall * 1.5)),
      thetas,
      {out: -wall, x, ao: y => 0.45 + 0.4 * smooth(-half, half * 0.6, y)}
    ).map(row => row.map(v => (v.p.x < x ? {...v, p: v.p.clone().setX(x)} : v))),
    join = ys.findIndex(y => y >= half - nose - 1e-9);
  grid.sheet(outer.slice(0, join + 1), ZONE.skin);
  grid.sheet(outer.slice(join), ZONE.cap);
  grid.sheet(inner, ZONE.inside, true);
  edge(grid, skin, -half, thetas, wall, -1, x);
  // The two long edges of the split, from the foot over the nose.
  const split = new T.Vector3(-1, 0, 0);
  for (const [k, turned] of [
    [0, true],
    [thetas.length - 1, false]
  ] as const)
    grid.sheet(
      outer.map((row, i): SkinVertex[] => [
        {...row[k], n: split, ao: 1},
        {...inner[i][k], n: split, ao: 0.8}
      ]),
      ZONE.frame,
      turned
    );
  // Latches along the split, and the hinges at the foot.
  const k = Math.sqrt(shape.front.w);
  if (lod < 2) fairingFittings(grid, skin, x, [shoulder, half - nose], k, lod);
  // Where it lets go of the stage: two rings with a gap between them, held together by a band with its clamps.
  const foot = new Grid(),
    clamped = 0.045 * k;
  hoop(foot, skin, thetas, [-half + 0.002, -half + clamped], 0.022 * k, ZONE.frame);
  hoop(foot, skin, thetas, [-half + clamped, -half + clamped + 0.012 * k], 0.004 * k, ZONE.cove);
  hoop(foot, skin, thetas, [-half + clamped + 0.012 * k, -half + 2.3 * clamped], 0.014 * k, ZONE.fillet);
  if (lod < 2)
    for (let i = 0; i < 7; i++) {
      const a = (Math.PI * (i + 0.5)) / 7;
      block(foot, skin, -half + 0.55 * clamped, a, [0.06 * k, 1.5 * clamped, 0.032 * k], ZONE.frame);
    }
  grid.add(foot, new T.Matrix4().makeTranslation(x, 0, 0));
  if (lod < 2)
    for (const theta of [Math.PI / 2 - 0.9, Math.PI / 2, Math.PI / 2 + 0.9]) {
      const moved = new Grid();
      housing(
        moved,
        skin,
        -half + 0.22 * k,
        theta,
        {wide: 0.09 * k, long: 0.13 * k, high: 0.03 * k},
        ZONE.pusher,
        lod
      );
      grid.add(moved, new T.Matrix4().makeTranslation(x, 0, 0));
    }
}
export function shellSkins(
  shape: ShellShape,
  mounts: readonly Mount[],
  runs: Runs | undefined,
  lod: Lod
): Grid {
  const grid = new Grid();
  if (shape.form === 'interstage') interstage(grid, shape, runs, lod);
  else if (shape.form === 'skirt') skirt(grid, shape, mounts, runs, lod);
  else fairing(grid, shape, lod);
  return grid;
}

/** A door of a hold, closed, and the sill it swings about (a line along Y). */
export interface HoldDoor {
  side: 1 | -1;
  grid: Grid;
  hinge: T.Vector3;
}
/** A hold: its skin with the opening, the frame round that, the lined inside with its floor, and the two doors. */
export function holdSkins(shape: BodyShape, bay: Bay, lod: Lod): {grid: Grid; doors: HoldDoor[]} {
  const grid = new Grid(),
    skin = bodySkin(shape),
    half = shape.length / 2,
    wall = Math.max(0.05, 0.022 * Math.min(skin.size[0], skin.size[2])),
    gap = 0.012,
    count = around(skin, lod),
    from = (bay.from - 0.5) * shape.length,
    to = (bay.to - 0.5) * shape.length,
    whole = columnsAt(skin, 0, lod),
    // From one sill under the belly to the other, and over the top from sill to sill.
    below = steps(
      -bay.half,
      -2 * Math.PI + bay.half,
      Math.max(8, Math.round(count * (1 - bay.half / Math.PI)))
    ),
    over = (side: 1 | -1) => {
      const list = steps(
        bay.half - gap / skin.size[0],
        gap / skin.size[0],
        Math.max(5, Math.round((count * bay.half) / Math.PI / 2))
      );
      return side > 0 ? list : list.map(a => -a).reverse();
    },
    inside = (y: number) => 0.4 + 0.35 * smooth(0, 0.6, Math.min(y + half, half - y) / skin.size[0]);
  grid.sheet(sheet(skin, wallRows(-half, from, lod), whole), ZONE.skin);
  grid.sheet(sheet(skin, wallRows(from, to, lod), below), ZONE.skin);
  grid.sheet(sheet(skin, wallRows(to, half, lod), whole), ZONE.skin);
  // The lining, with ring frames standing in from it: they give the depth its scale.
  grid.sheet(sheet(skin, wallRows(-half, from, lod), whole, {out: -wall, ao: () => 0.4}), ZONE.inside, true);
  grid.sheet(sheet(skin, wallRows(from, to, lod), below, {out: -wall, ao: inside}), ZONE.inside, true);
  grid.sheet(sheet(skin, wallRows(to, half, lod), whole, {out: -wall, ao: () => 0.4}), ZONE.inside, true);
  if (lod < 2) {
    const frames = Math.max(1, Math.round((to - from) / [0.75, 1.2, 9][lod]) - 1);
    for (let i = 1; i <= frames; i++) {
      const y = from + ((to - from) * i) / (frames + 1),
        deep = -1.9 * wall,
        n = new T.Vector3(0, 1, 0),
        ring = (at: number, out: number) => sheet(skin, [at], below, {out, ao: () => 0.7})[0],
        w = 0.022;
      grid.sheet([ring(y - w, deep), ring(y + w, deep)], ZONE.inside, true);
      grid.sheet(
        [ring(y + w, -wall).map(v => ({...v, n})), ring(y + w, deep).map(v => ({...v, n}))],
        ZONE.inside
      );
      const back = n.clone().negate();
      grid.sheet(
        [ring(y - w, -wall).map(v => ({...v, n: back})), ring(y - w, deep).map(v => ({...v, n: back}))],
        ZONE.inside,
        true
      );
    }
  }
  // The sills and the ends of the opening.
  const arch = steps(bay.half, -bay.half, Math.max(8, Math.round((count * bay.half) / Math.PI)));
  edge(grid, skin, from, arch, wall, 1);
  edge(grid, skin, to, arch, wall, -1);
  for (const side of [1, -1] as const) {
    const a = side * bay.half,
      column = (out: number) => sheet(skin, wallRows(from, to, lod), [a], {out}).map(r => r[0]),
      outer = column(0),
      inner = column(-wall),
      n = new T.Vector3(-side * Math.cos(bay.half), 0, Math.sin(bay.half));
    grid.sheet(
      outer.map((v, i) => [
        {...v, n},
        {...inner[i], n, ao: 0.8}
      ]),
      ZONE.frame,
      side < 0
    );
  }
  // The bulkheads at both ends, as they look from inside.
  for (const look of [1, -1] as const) {
    const y = look * -(half - 0.06 * Math.min(skin.size[0], skin.size[2])),
      [rim] = sheet(skin, [y], whole, {out: -wall}),
      s = skin.at(y),
      n = new T.Vector3(0, look, 0);
    grid.sheet(
      [1, 0.6, 0].map((share, i) =>
        rim.map(v => ({
          p: new T.Vector3(s.x + (v.p.x - s.x) * share, y, s.z + (v.p.z - s.z) * share),
          n,
          skin: [v.p.x * share, v.p.z * share] as const,
          ao: [0.35, 0.6, 0.65][i]
        }))
      ),
      ZONE.inside,
      look < 0
    );
  }
  // The floor, from wall to wall.
  const height = holdFloor(shape),
    middle = skin.at(0),
    wide = (y: number) => {
      // Half its width where it meets the lining.
      let a = 0,
        b = skin.size[0] / 2;
      for (let i = 0; i < 20; i++) {
        const m = (a + b) / 2;
        if (skin.locate(new T.Vector3(middle.x + m, y, height)).out < -wall) a = m;
        else b = m;
      }
      return a;
    },
    up = new T.Vector3(0, 0, 1);
  grid.sheet(
    wallRows(-half, half, lod).map(y =>
      steps(1, -1, 4).map((u): SkinVertex => {
        const x = middle.x + u * wide(y);
        return {p: new T.Vector3(x, y, height), n: up, skin: [x, y], ao: 0.55 + 0.3 * (1 - u * u)};
      })
    ),
    ZONE.frame
  );
  const doors = ([1, -1] as const).map((side): HoldDoor => {
    const door = new Grid(),
      ys = wallRows(from + gap, to - gap, lod),
      thetas = over(side),
      thin = wall * 0.6,
      outer = sheet(skin, ys, thetas),
      inner = sheet(skin, ys, thetas, {out: -thin, ao: () => 0.75});
    door.sheet(outer, ZONE.skin);
    door.sheet(inner, ZONE.inside, true);
    for (const [i, look] of [
      [0, -1],
      [ys.length - 1, 1]
    ] as const) {
      const n = new T.Vector3(0, look, 0);
      door.sheet([outer[i].map(v => ({...v, n})), inner[i].map(v => ({...v, n}))], ZONE.frame, look < 0);
    }
    for (const [j, turned] of [
      [0, true],
      [thetas.length - 1, false]
    ] as const) {
      const a = thetas[j],
        n = new T.Vector3(Math.cos(a), 0, -Math.sin(a)).multiplyScalar(j ? -1 : 1);
      door.sheet(
        outer.map((r, i) => [
          {...r[j], n},
          {...inner[i][j], n}
        ]),
        ZONE.frame,
        turned
      );
    }
    return {side, grid: door, hinge: skin.point((from + to) / 2, side * bay.half)};
  });
  return {grid, doors};
}
