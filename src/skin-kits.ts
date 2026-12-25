// Fittings that belong together, as one thing: the panels of a service point on their doubler, an access hatch in its bolted
// frame, a hatchway with its coaming and dogs, a winch. What a kit is made of stands here, in metres round the body (u, toward
// +X) and along it (v); where a craft has them is found in livery-details.ts. Flat pieces are patches of the skin
// (skin-details.ts), the rest are sheets on it. Pure geometry.
import * as T from 'three';
import type {BodySkin} from './shape-skin.js';
import {directionAt} from './skin-body.js';
import type {Lod} from './skin-foil.js';
import {ZONE, bolt, rectangle, steps, type Grid, type SkinVertex} from './skin-grid.js';

export type KitKind =
  | 'service'
  | 'access'
  | 'lid'
  | 'outflow'
  | 'umbilical'
  | 'valves'
  | 'hatchway'
  | 'ventilators'
  | 'sockets'
  | 'winch'
  | 'anodes';
export interface Kit {
  kind: KitKind;
  /** 1 on a large craft; hands and tools stay the same, so it is never far from that. */
  scale: number;
}
/** A flat piece of a kit: a patch of one of the zones of DETAIL, or lettering. */
export interface KitPatch {
  zone: 'hatch' | 'louvre' | 'plate' | 'hold' | 'roundHatch' | {says: string; high: number};
  u: number;
  v: number;
  half: readonly [across: number, along: number];
  /** How far (m) the plate it lies on stands proud. */
  on: number;
}
/** Doublers and plates (m) over the skin: more than the facets of the two differ. */
const PLATE = 0.006;
/** Half the room a kit takes, round the body and along it. */
const ROOM: Readonly<Record<KitKind, readonly [number, number]>> = {
  service: [0.36, 0.72],
  access: [0.31, 0.38],
  lid: [0.31, 0.38],
  outflow: [0.27, 0.36],
  umbilical: [0.3, 0.52],
  valves: [0.17, 0.42],
  hatchway: [0.62, 0.62],
  ventilators: [0.5, 0.24],
  sockets: [0.95, 1.25],
  winch: [0.85, 0.66],
  anodes: [0.09, 1.1]
};
export const kitHalf = ({kind, scale}: Kit): readonly [number, number] => [
  ROOM[kind][0] * scale,
  ROOM[kind][1] * scale
];
const FLAT: Readonly<Partial<Record<KitKind, readonly KitPatch[]>>> = {
  // A row of small doors behind which one works standing: fluids, power, a gauge.
  service: [
    {zone: 'hatch', u: 0.06, v: -0.4, half: [0.2, 0.2], on: PLATE},
    {zone: 'hatch', u: 0.12, v: 0.06, half: [0.13, 0.13], on: PLATE},
    {zone: 'plate', u: -0.16, v: 0.06, half: [0.055, 0.09], on: PLATE},
    {zone: 'louvre', u: 0.06, v: 0.45, half: [0.16, 0.13], on: PLATE},
    {zone: {says: 'HYDRAULIC/TEST PORT', high: 0.02}, u: -0.25, v: -0.42, half: [0, 0], on: PLATE}
  ],
  access: [{zone: 'hatch', u: 0, v: 0, half: [0.21, 0.28], on: 0}],
  outflow: [{zone: 'louvre', u: 0, v: 0, half: [0.15, 0.22], on: PLATE}],
  umbilical: [{zone: {says: 'EXT POWER/28 V DC', high: 0.026}, u: 0, v: 0.38, half: [0, 0], on: PLATE}]
};
/** The flat pieces of a kit, at its own size. */
export const kitPatches = ({kind, scale}: Kit): KitPatch[] =>
  (FLAT[kind] ?? []).map(p => ({
    ...p,
    zone: typeof p.zone === 'object' ? {...p.zone, high: p.zone.high * scale} : p.zone,
    u: p.u * scale,
    v: p.v * scale,
    half: [p.half[0] * scale, p.half[1] * scale]
  }));

/** On a side a kit's +u is up: there it stands the other way round. */
export const kitTurn = (girth: number): 1 | -1 => (girth > 0.4 ? -1 : 1);
/** Builds in metres about a place on a skin: u round it, v along it, `up` off it. */
class Bench {
  /** Its size, with its sign: turned by half a turn or not. */
  private readonly k: number;
  private readonly directions = new Map<number, number>();
  constructor(
    readonly grid: Grid,
    private readonly skin: BodySkin,
    private readonly y: number,
    private readonly girth: number,
    private readonly size: number,
    readonly lod: Lod
  ) {
    this.k = size * kitTurn(girth);
  }
  private direction(u: number): number {
    const known = this.directions.get(u);
    if (known !== undefined) return known;
    const a = directionAt(this.skin, this.y, this.girth + u * this.k);
    this.directions.set(u, a);
    return a;
  }
  normal(u: number, v: number): T.Vector3 {
    return this.skin.normal(this.y + v * this.k, this.direction(u));
  }
  /** A point over the skin itself, bent with it. */
  on(u: number, v: number, up: number): T.Vector3 {
    const a = this.direction(u),
      y = this.y + v * this.k;
    return this.skin.point(y, a).addScaledVector(this.skin.normal(y, a), up);
  }
  /** A point of something straight that stands at (u, v): `x` round, `z` along, `up` off the skin there (kit metres). */
  at(u: number, v: number, x: number, z: number, up: number): T.Vector3 {
    const n = this.normal(u, v),
      fore = new T.Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize(),
      side = fore.clone().cross(n);
    return this.on(u, v, 0)
      .addScaledVector(side, x * this.k)
      .addScaledVector(fore, z * this.k)
      .addScaledVector(n, up * this.size);
  }
  /** A plate that follows the skin, screwed down all round (the material draws screws where its edges are told). */
  plate(u: number, v: number, half: readonly [number, number], up: number) {
    const {grid, k, size} = this,
      us = steps(1, -1, Math.max(2, Math.ceil((2 * half[0] * size) / (this.lod ? 0.16 : 0.08)))),
      vs = steps(-1, 1, Math.max(2, Math.ceil((2 * half[1] * size) / (this.lod ? 0.4 : 0.2)))),
      place = (s: number, t: number, high: number, ao: number, n?: T.Vector3): SkinVertex => ({
        p: this.on(u + s * half[0], v + t * half[1], high),
        ...(n && {n}),
        skin: [(this.girth / k + u + s * half[0]) * k, this.y + (v + t * half[1]) * k],
        seam: [(1 - Math.abs(s)) * half[0] * size, (1 - Math.abs(t)) * half[1] * size],
        ao
      });
    grid.sheet(
      vs.map(t => us.map(s => place(s, t, up, 1, this.normal(u + s * half[0], v + t * half[1])))),
      ZONE.wall
    );
    const edge = (list: readonly (readonly [number, number])[], turned: boolean) =>
      grid.sheet(
        [-0.004, up].map((high, i) =>
          list.map(([s, t]) => ({...place(s, t, high, i ? 1 : 0.5), seam: [9, 9]}))
        ),
        ZONE.wall,
        turned
      );
    for (const t of [-1, 1])
      edge(
        us.map(s => [s, t]),
        t > 0
      );
    for (const s of [-1, 1])
      edge(
        vs.map(t => [s, t]),
        s > 0
      );
  }
  /** A straight box: half its size round and along, from `low` to `high`, its upper edges bevelled. */
  box(
    u: number,
    v: number,
    x: number,
    z: number,
    half: readonly [number, number],
    [low, high]: readonly [number, number],
    zone: number = ZONE.wall
  ) {
    const bevel = Math.min(0.01, 0.2 * Math.min(half[0], half[1], high - low)),
      ring = (inset: number, up: number, ao: number): SkinVertex[] =>
        [
          [1, 1],
          [-1, 1],
          [-1, -1],
          [1, -1],
          [1, 1]
        ].map(([a, b]) => ({p: this.at(u, v, x + a * (half[0] - inset), z + b * (half[1] - inset), up), ao}));
    // (Each side its own sheet: its edges are edges.)
    const rings = [ring(0, low, 0.55), ring(0, high - bevel, 1), ring(bevel, high, 1)];
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < 4; i++)
        this.grid.sheet([rings[r].slice(i, i + 2), rings[r + 1].slice(i, i + 2)], zone, true);
    const [a, b, c, d] = rings[2];
    this.grid.sheet(
      [
        [a, b],
        [d, c]
      ],
      zone,
      true
    );
  }
  /** What is turned on a lathe, standing at (u, v), or lying round (`lie`): radii at distances along its axis. */
  turned(
    u: number,
    v: number,
    x: number,
    z: number,
    profile: readonly (readonly [r: number, h: number])[],
    zone: number = ZONE.wall,
    lie?: number
  ) {
    const n = [18, 10, 6][this.lod],
      way = steps(0, 2 * Math.PI, n),
      // A direction there: outward from its axis, and along it.
      toward = (t: number, out: number, along: number): T.Vector3 =>
        (lie === undefined
          ? this.at(u, v, out * Math.cos(t), out * Math.sin(t), along)
          : this.at(u, v, along, out * Math.cos(t), out * Math.sin(t))
        )
          .sub(this.at(u, v, 0, 0, 0))
          .normalize(),
      ring = ([r, h]: readonly [number, number], [out, along]: readonly [number, number]): SkinVertex[] =>
        way.map(t => ({
          p:
            lie === undefined
              ? this.at(u, v, x + r * Math.cos(t), z + r * Math.sin(t), h)
              : this.at(u, v, x + h, z + r * Math.cos(t), lie + r * Math.sin(t)),
          n: toward(t, out, along)
        }));
    for (let i = 1; i < profile.length; i++) {
      const [a, b] = [profile[i - 1], profile[i]],
        slope = [b[1] - a[1], a[0] - b[0]] as const;
      this.grid.sheet([ring(a, slope), ring(b, slope)], zone, lie === undefined);
    }
  }
  /** Bolts along the edge of a rectangle about (u, v). */
  bolts(u: number, v: number, half: readonly [number, number], up: number, pitch: number, radius = 0.009) {
    if (this.lod) return;
    for (const [a, b] of rectangle(2 * half[0], 2 * half[1], pitch))
      bolt(this.grid, this.on(u + a, v + b, up), this.normal(u + a, v + b), radius, 0.7 * radius);
  }
}
/** A cap on a stub: a coupling under its cover. */
const cap = (r: number, h: number): [number, number][] => [
  [1.25 * r, 0],
  [1.25 * r, 0.012],
  [r, 0.012],
  [r, h - 0.008],
  [0.9 * r, h],
  [0, h]
];
/** A plain disc or roller for `turned`, `long` metres from `from`. */
const disc = (r: number, long: number, from = 0): [number, number][] => [
  [0, from],
  [r, from],
  [r, from + long],
  [0, from + long]
];
const BUILD: Readonly<Record<KitKind, (b: Bench) => void>> = {
  service(b) {
    b.plate(0, 0, [0.34, 0.7], PLATE);
    // Hinges on the upper edges, a cap to unscrew.
    for (const [u, v, half] of [
      [0.28, -0.4, 0.13],
      [0.27, 0.06, 0.08]
    ])
      for (const s of [-1, 1]) b.box(u, v + s * half, 0, 0, [0.012, 0.035], [0, 0.018]);
    b.turned(-0.2, 0.33, 0, 0, cap(0.045, 0.035), 72);
    b.turned(-0.2, 0.52, 0, 0, cap(0.03, 0.03), 72);
  },
  // (Where no patch can be laid, on a shell, the lid is a plate as well.)
  lid(b) {
    b.plate(0, 0, [0.205, 0.275], 0.005);
    BUILD.access(b);
  },
  access(b) {
    // The frame let into the skin round it, four strips bolted down.
    const [x, z] = [0.215, 0.285],
      wide = 0.045;
    for (const s of [-1, 1]) {
      b.plate(s * (x + wide), 0, [wide, z + 2 * wide], 0.009);
      b.plate(0, s * (z + wide), [x, wide], 0.009);
    }
    b.bolts(0, 0, [x + wide, z + wide], 0.009, 0.085);
    for (const s of [-0.5, 0.5]) b.box(x + 0.012, s * z, 0, 0, [0.03, 0.045], [0, 0.026]);
    b.box(-x + 0.05, 0, 0, 0, [0.02, 0.05], [0, 0.014], 72);
  },
  outflow(b) {
    b.plate(0, 0, [0.25, 0.34], PLATE);
    // Lips turn the air away.
    for (const s of [-1, 1]) b.box(0, 0.265 * s, 0, 0, [0.17, 0.02], [0, 0.035]);
    for (const s of [-1, 1]) b.box(s * 0.185, 0.02, 0, 0, [0.012, 0.23], [0, 0.03]);
  },
  umbilical(b) {
    b.plate(0, 0, [0.28, 0.5], PLATE);
    b.box(0, -0.1, 0, 0, [0.2, 0.3], [0, 0.03]);
    for (const [u, v, r] of [
      [-0.08, -0.24, 0.085],
      [0.09, -0.03, 0.065],
      [-0.09, 0.04, 0.05],
      [0.11, -0.29, 0.035],
      [0.02, 0.13, 0.03]
    ])
      b.turned(u, v, 0, 0, [[1.3 * r, 0.03], ...cap(r, 0.085).slice(1)], 72);
  },
  valves(b) {
    b.plate(0, 0, [0.15, 0.4], PLATE);
    for (const [v, r] of [
      [-0.24, 0.07],
      [0, 0.07],
      [0.22, 0.045]
    ])
      b.turned(0, v, 0, 0, cap(r, 0.05), 72);
    // The line they share, under a strap.
    b.box(0.105, -0.02, 0, 0, [0.016, 0.33], [0, 0.028]);
  },
  hatchway(b) {
    // A coaming to keep the sea out, the lid over it with its dogs, two hinges, a wheel in the middle.
    b.box(0, 0, 0, 0, [0.5, 0.5], [-0.05, 0.24]);
    b.box(0, 0, 0, 0, [0.55, 0.55], [0.24, 0.3]);
    b.box(0, 0, 0, 0, [0.42, 0.42], [0.3, 0.315]);
    for (const s of [-1, 1]) {
      b.box(0, 0, 0.3 * s, 0.57, [0.05, 0.06], [0.15, 0.32], 72);
      for (const t of [-0.3, 0.05, 0.35]) b.box(0, 0, 0.565 * s, t, [0.03, 0.022], [0.16, 0.33], 72);
    }
    b.turned(
      0,
      0,
      0,
      0,
      [
        [0.05, 0.31],
        [0.05, 0.36],
        [0.15, 0.36],
        [0.17, 0.372],
        [0.15, 0.385],
        [0, 0.385]
      ],
      72
    );
  },
  ventilators(b) {
    for (const s of [-1, 1])
      b.turned(0, 0, 0.27 * s, 0, [
        [0.13, -0.05],
        [0.13, 0.015],
        [0.085, 0.03],
        [0.085, 0.36],
        [0.19, 0.33],
        [0.2, 0.37],
        [0.16, 0.43],
        [0, 0.46]
      ]);
  },
  sockets(b) {
    // Where cargo is lashed: pots let into the deck, a bar across each, in a grid.
    for (const u of [-0.8, 0, 0.8])
      for (const v of [-1.1, 0, 1.1]) {
        b.turned(
          u,
          v,
          0,
          0,
          [
            [0.095, -0.004],
            [0.095, 0.008],
            [0.075, 0.012]
          ],
          72
        );
        b.turned(
          u,
          v,
          0,
          0,
          [
            [0.075, 0.012],
            [0.06, 0.003],
            [0, 0.003]
          ],
          ZONE.cove
        );
        b.box(u, v, 0, 0, [0.075, 0.009], [0, 0.014], 72);
      }
  },
  winch(b) {
    // On its bed two cheeks with a foot each; the drum between them, whose flanges stay clear inside, wound full of
    // wire that runs off low to a roller at the bed's edge; motor and gearbox outside, the brake's lever (lane E).
    b.box(0, 0, 0, 0, [0.7, 0.42], [-0.05, 0.05]);
    for (const s of [-1, 1]) {
      b.box(0, 0, 0.43 * s, 0, [0.022, 0.3], [0.05, 0.5]);
      b.box(0, 0, 0.43 * s, 0, [0.022, 0.16], [0.5, 0.62]);
      b.box(0, 0, 0.47 * s, 0, [0.03, 0.34], [0.05, 0.08]);
      b.turned(0, 0, s > 0 ? 0.452 : -0.482, 0, disc(0.075, 0.03), 72, 0.38);
    }
    const flange = (x: number): [number, number][] => [
        [0, x],
        [0.25, x],
        [0.25, x + 0.018],
        [0, x + 0.018]
      ],
      turns = b.lod === 0 ? 15 : 7,
      wide = 0.7 / turns,
      wire: [number, number][] = [];
    for (let i = 0; i < turns; i++) {
      const x = -0.35 + i * wide;
      wire.push(
        [0.172, x + 0.001],
        [0.19, x + 0.3 * wide],
        [0.19, x + 0.7 * wide],
        [0.172, x + 0.999 * wide]
      );
    }
    b.turned(0, 0, 0, 0, flange(-0.378), ZONE.wall, 0.38);
    b.turned(0, 0, 0, 0, flange(0.36), ZONE.wall, 0.38);
    b.turned(0, 0, 0, 0, wire, 72, 0.38);
    // The wire's end, and its roller.
    b.box(0, 0.33, 0.1, 0, [0.009, 0.25], [0.185, 0.203], 72);
    b.turned(0, 0.58, 0, 0, disc(0.05, 0.6, -0.3), 72, 0.14);
    for (const s of [-1, 1]) b.box(0, 0.58, 0.31 * s, 0, [0.014, 0.06], [-0.05, 0.2]);
    b.turned(
      0,
      0,
      0,
      0,
      [
        [0.13, 0.485],
        [0.15, 0.5],
        [0.15, 0.56],
        [0.105, 0.58],
        [0.105, 0.78],
        [0.09, 0.8],
        [0, 0.8]
      ],
      ZONE.wall,
      0.38
    );
    b.box(0, 0, 0.64, 0, [0.1, 0.09], [0.05, 0.28]);
    b.box(0, -0.12, -0.56, 0, [0.06, 0.1], [0.05, 0.3]);
    b.box(0, -0.12, -0.56, 0, [0.012, 0.012], [0.3, 0.58], 39);
  },
  anodes(b) {
    // Blocks of zinc that the sea eats in place of the hull.
    for (const v of [-0.75, 0, 0.75]) b.box(0, v, 0, 0, [0.055, 0.21], [0, 0.035], 72);
  }
};
/** What of a kit stands on the skin; `girth`: its middle, metres round the body from the crown. */
export const kitSheets = (grid: Grid, skin: BodySkin, y: number, girth: number, kit: Kit, lod: Lod) =>
  BUILD[kit.kind](new Bench(grid, skin, y, girth, kit.scale, lod));
/** One flat strip on a skin, screwed down: `half` round it and along it. */
export const plateSheet = (
  grid: Grid,
  skin: BodySkin,
  y: number,
  girth: number,
  half: readonly [number, number],
  lod: Lod
) => new Bench(grid, skin, y, girth, 1, lod).plate(0, 0, half, PLATE);
