// The skins of bodies: the lofted barrel and its caps, with patches for windows, doors and hatches, and what an
// open end shows: the flush edge of the wall and the domed bulkhead behind it. Used by shape-mesh.ts.
import * as T from 'three';
import {edgeOf} from './section-edge.js';
import {ductAt, ductDepth, lipOf} from './intake-duct.js';
import type {BodyEnd, BodyShape, EdgeLine, Section} from './shape.js';
import {bodySkin, type BodySkin} from './shape-skin.js';
import type {Bow} from './skin-bow.js';
import {Grid, ZONE, smooth, steps, type Pair, type SkinVertex} from './skin-grid.js';
import type {Lod} from './skin-foil.js';
import {deckHoles, deckPlan, deckRoom, deckSheets, without} from './skin-flightdeck.js';

/** Something let into a body's skin, in skin coordinates (metres round from the top centre line, and along Y). */
export interface SkinFeature {
  kind: 'window' | 'door' | 'hatch' | 'deck';
  /** Middle, half width round and half height along Y. */
  girth: number;
  y: number;
  halfW: number;
  halfH: number;
}
/** The patch of a feature reaches this far (m) beyond it, for its frame. */
const PATCH = 0.06;

/** A closed ring of directions round a section, dense where it turns; the same for equal sections. */
class Round {
  private readonly rear: readonly number[];
  private readonly front: readonly number[];
  /** The columns that keep to the edges along the body: which, toward which direction, and for which edge. */
  readonly keep: {column: number; angle: number; edge?: EdgeLine}[] = [];
  /** The column that keeps to the square edge of a ship's deck, to starboard. */
  private corner = 0;
  constructor(
    private readonly skin: BodySkin,
    readonly count: number
  ) {
    this.rear = Round.even(skin, skin.y0, count);
    this.front = Round.even(skin, skin.y1, count);
    for (const edge of skin.shape.edges ?? []) {
      const middle = ((edge.from + edge.to) / 2 - 0.5) * skin.shape.length,
        directions = this.led(middle);
      for (const angle of new Set([edge.angle, -edge.angle])) {
        let column = 0;
        for (const [i, a] of directions.entries())
          if (Math.abs(a - angle) < Math.abs(directions[column] - angle)) column = i;
        this.keep.push({column, angle, edge});
      }
    }
    if (skin.bow) {
      const y = skin.bow.from + skin.bow.slope,
        directions = this.led(y),
        angle = skin.bow.toward(y, 1);
      for (const [i, a] of directions.entries())
        if (Math.abs(a - angle) < Math.abs(directions[this.corner] - angle)) this.corner = i;
      for (const column of [this.corner, count - this.corner]) this.keep.push({column, angle});
    }
  }
  /** Directions at equal steps of girth and of turning, so that a tight corner has its share; from the bottom round by +X over the top to the bottom again. */
  private static even(skin: BodySkin, y: number, count: number): readonly number[] {
    const {w, h, n} = skin.at(y),
      key = [w, h, n, count].join(),
      known = Round.kept.get(key);
    if (known) return known;
    const made = Round.evenly({w, h, n}, count);
    Round.kept.set(key, made);
    if (Round.kept.size > 128) Round.kept.delete(Round.kept.keys().next().value ?? '');
    return made;
  }
  /** The rings of the last sections: both ends of a barrel, its levels and its neighbours often have the same. */
  private static readonly kept = new Map<string, readonly number[]>();
  private static evenly(s: Section, count: number): number[] {
    const fine = 360,
      lengths = [0],
      // (Of the plain section: an edge along the body has its columns by other means.)
      points = steps(0, Math.PI, fine).map(a => {
        const [sin, cos] = [Math.sin(a), Math.cos(a)],
          reach = (Math.abs((2 * sin) / s.w) ** s.n + Math.abs((2 * cos) / s.h) ** s.n) ** (-1 / s.n);
        return [reach * sin, reach * cos] as const;
      }),
      parts = points.slice(1).map(([x, z], k) => {
        const [dx, dz] = [x - points[k][0], z - points[k][1]];
        return {long: Math.hypot(dx, dz), way: Math.atan2(dx, dz)};
      }),
      whole = parts.reduce((sum, p) => sum + p.long, 0);
    for (const [k, {long, way}] of parts.entries()) {
      const before = parts[k - 1]?.way ?? way,
        after = parts[k + 1]?.way ?? way,
        turn = Math.abs(Math.atan2(Math.sin(after - before), Math.cos(after - before))) / 2;
      lengths.push(lengths[k] + long / whole + (0.7 * turn) / Math.PI);
    }
    const half = steps(0, lengths[fine], count / 2).map(l => {
      let k = 1;
      while (k < fine && lengths[k] < l) k++;
      const t = (l - lengths[k - 1]) / Math.max(1e-9, lengths[k] - lengths[k - 1]);
      return ((k - 1 + t) / fine) * Math.PI;
    });
    return [...half.slice(1).reverse(), ...half.map(a => -a)];
  }
  /** The column (a fraction between two of the ring's) at a place round the girth. */
  place(y: number, girth: number): number {
    const directions = this.at(y),
      target = directionAt(this.skin, y, girth);
    let i = 0;
    while (i + 2 < directions.length && directions[i + 1] > target) i++;
    return i + (directions[i] - target) / (directions[i] - directions[i + 1]);
  }
  /** The directions at a height: led over from the rear section's to the front one's, and on the edges there. */
  at(y: number): number[] {
    const out = this.led(y);
    for (const {column, angle, edge} of this.keep) {
      if (!edge) continue;
      const by = (angle - out[column]) * Math.min(1, 6 * this.skin.edgeAt(edge, y));
      // Its neighbours go along with it a little.
      for (const [near, share] of [
        [0, 1],
        [1, 0.6],
        [2, 0.25]
      ] as const)
        for (const i of near ? [column - near, column + near] : [column])
          if (i > 0 && i < out.length - 1) out[i] += by * share;
    }
    return out;
  }
  private led(y: number): number[] {
    const t = Math.min(1, Math.max(0, (y - this.skin.y0) / (this.skin.y1 - this.skin.y0)));
    const out = this.rear.map((a, i) => a + (this.front[i] - a) * t),
      {bow} = this.skin,
      square = bow && this.corner ? bow.side(y).square : 0;
    if (!bow || !square) return out;
    // The columns of the deck draw together with its edge, those of the side follow down to the middle.
    const own = out[this.corner],
      quarter = Math.PI / 2;
    return out.map(a => {
      const v = Math.abs(a);
      if (v >= quarter) return a;
      const to = bow.toward(y, v <= own ? v / own : 1 + (v - own) / (quarter - own));
      return Math.sign(a) * (v + (to - v) * square);
    });
  }
  /** The direction at a column between two of the ring's `directions`: hard by a deck's square edge, at that. */
  between(y: number, directions: readonly number[], column: number): number {
    const plain = directionOf(directions, column),
      {bow} = this.skin,
      off = Math.abs(plain) - Math.abs(directions[Math.round(column)]),
      close = this.keep.some(k => !k.edge && Math.abs(k.column - column) < 0.05);
    if (!bow || !close || !off) return plain;
    // Abaft the bulwark, where the edge is still round, the two stand on either side of the rounding.
    const {deck, square} = bow.side(y),
      round = square < 0.98 ? 1 - 0.25 ** (1 / (this.skin.at(y).n / (1 - square) - 1)) : 0,
      hair = Math.max(0.003 / deck, Math.min(round, 0.5 / Math.abs(this.count / 2 - this.corner)));
    return (
      plain + (Math.sign(plain) * bow.toward(y, 1 + Math.sign(off) * hair) - plain) * Math.min(1, 10 * square)
    );
  }
}
/** Columns round every body and shell: the same for all, so that two that meet share the points of their joint. */
const COLUMNS = [80, 48, 28] as const;
/** Their directions at a height, at equal steps of girth from the bottom round by +X. */
export const columnsAt = (skin: BodySkin, y: number, lod: Lod): number[] =>
  new Round(skin, COLUMNS[lod]).at(y);
/** The direction at a column between two of a ring's. */
function directionOf(directions: readonly number[], column: number): number {
  const i = Math.min(directions.length - 2, Math.floor(column));
  return directions[i] + (directions[i + 1] - directions[i]) * (column - i);
}
/** Metres round from the top centre line at each point of a ring, whose column `top` is that line. */
function girths(points: readonly T.Vector3[], top: number, columns: readonly number[]): number[] {
  const out = [0];
  let zero = 0;
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] - points[i].distanceTo(points[i - 1]));
  const k = columns.findIndex(c => c >= top - 1e-9);
  zero = out[Math.max(0, k)];
  return out.map(v => v - zero);
}
/** The mouth of an intake: how thick its lip is, and how far each height of its plane stands back for the rake. */
class Mouth {
  readonly lip: number;
  private readonly top: number;
  private readonly slope: number;
  private readonly zone: number;
  constructor(private readonly skin: BodySkin) {
    const s = skin.end('front'),
      long = skin.size[1],
      rake = skin.shape.intake?.rake ?? 0;
    this.lip = lipOf(skin.shape);
    // The skin behind gives way over twice the deepest step, so that no rings cross.
    const deep = Math.min(Math.tan(Math.abs(rake)) * s.h, 0.38 * long);
    this.slope = (Math.sign(rake) * deep) / s.h;
    this.top = s.z + (Math.sign(rake) * s.h) / 2;
    this.zone = Math.max(0.05, 2.2 * deep);
  }
  /** Where a ring's point at this height of the section comes to lie along the body. */
  lean(y: number, z: number): number {
    const half = this.skin.size[1] / 2;
    return y - Math.max(0, (this.top - z) * this.slope) * smooth(half - this.zone, half, y);
  }
}
/** The lip and the duct of an intake, back to the dark. */
function duct(grid: Grid, skin: BodySkin, mouth: Mouth, lod: Lod) {
  const {lip} = mouth,
    s = skin.end('front'),
    half = skin.size[1] / 2,
    from = half - 1.6 * lip,
    round = columnsAt(skin, from, lod),
    ring = (inward: number, y: number, ao: number): SkinVertex[] =>
      round.map(a => {
        // From the edge of the outer skin, wherever the lean of the mouth has left it.
        const edge = mouth.lean(from, skin.point(from, a).z),
          p = skin.point(edge, a),
          m = skin.at(edge),
          at = mouth.lean(y, p.z);
        p.x = m.x + (p.x - m.x) * (1 - (2 * inward) / s.w);
        p.z = m.z + (p.z - m.z) * (1 - (2 * inward) / s.h);
        return {p: p.setY(at), skin: [(-a / 2) * Math.min(s.w, s.h), at], ao};
      });
  grid.sheet(
    steps(0, Math.PI, [8, 6, 4][lod]).map(a =>
      ring(lip * (1 - Math.cos(a)), from + (half - from) * Math.sin(a), 0.75 + 0.25 * Math.cos(a / 2))
    ),
    ZONE.leading
  );
  // The wall follows the bend of the body to the compressor (intake-duct.ts); the light falls off with depth, and where
  // its frames are riveted together a line runs round it.
  const start = (half - from) / ductDepth(skin.shape),
    // (Lane E: into the dark before one sees its end.)
    light = (t: number) => 0.03 + 0.83 * (1 - t) ** 2,
    wall = (t: number): T.Vector3[] => {
      const {y, x, z, section} = ductAt(skin.shape, t);
      return round.map(a => {
        const out = edgeOf(section, Math.sin(a), Math.cos(a)),
          p = new T.Vector3(x + out * Math.sin(a), y, z + out * Math.cos(a));
        return p.setY(mouth.lean(y, p.z));
      });
    },
    // It begins at the very edge the lip ends with, and is its own a little way in.
    first = wall(start),
    joins = ring(2 * lip, from, 1).map(({p}, i) => p.clone().sub(first[i])),
    wallAt = (t: number, ao: number): SkinVertex[] =>
      wall(t).map((p, i) => ({
        p: p.addScaledVector(joins[i], 1 - smooth(start, start + 0.3, t)),
        skin: [(-round[i] / 2) * Math.min(s.w, s.h), p.y],
        ao
      })),
    seams = lod === 2 ? [] : [0.2, 0.4, 0.6, 0.8],
    places = [
      ...steps(start, 1, [16, 9, 5][lod]).map(t => ({t, ao: light(t)})),
      ...seams.flatMap(t => [
        {t: t - 0.006, ao: light(t)},
        {t: t - 0.002, ao: 0.4 * light(t)},
        {t: t + 0.002, ao: 0.4 * light(t)},
        {t: t + 0.006, ao: light(t)}
      ])
    ].sort((a, b) => a.t - b.t),
    back = places.filter(({t}, i) => !i || t - places[i - 1].t > 1e-4).map(({t, ao}) => wallAt(t, ao));
  grid.sheet(back, ZONE.boot);
  const last = back[back.length - 1],
    middle = last.reduce((sum, v) => sum.add(v.p), new T.Vector3()).divideScalar(last.length),
    n = new T.Vector3(0, 1, 0);
  grid.sheet([last.map(v => ({...v, n})), last.map(v => ({...v, n, p: middle.clone()}))], ZONE.cove);
}
/** Heights of the rings: few on a straight barrel, more where it is curved, closer toward the tip of a cap. */
function heights(shape: BodyShape, skin: BodySkin, lod: Lod, wrapped = false): number[] {
  const half = shape.length / 2,
    capped = (end: BodyEnd) => (shape.caps?.[end]?.face ? [5, 3, 2] : [14, 9, 5])[lod],
    bent = !!shape.slope || !!shape.sections || Math.abs(shape.front.n - shape.rear.n) > 0.01,
    barrel = Math.max(
      // Lane C: blankets stand out in lumps, which takes a ring every hand's breadth (seen from near only).
      wrapped && lod === 0 ? Math.min(60, Math.ceil((skin.y1 - skin.y0) / 0.07)) : 1,
      bent
        ? Math.max(
            4,
            Math.min(
              (shape.sections ? [44, 20, 7] : [24, 12, 7])[lod],
              Math.ceil(((skin.y1 - skin.y0) * [14, 6, 1.5][lod]) / skin.size[0]) + 4
            )
          )
        : // Long triangles shade badly in the vertex attributes: a ring every few metres.
          Math.max(1, Math.ceil((skin.y1 - skin.y0) / [2.5, 4, 8][lod]))
    ),
    // An intake's skin ends where its lip begins.
    ys = steps(skin.y0, shape.intake ? skin.y1 - 1.6 * new Mouth(skin).lip : skin.y1, barrel);
  if (shape.intake?.rake) ys.splice(-1, 0, ...steps(ys[ys.length - 2], ys[ys.length - 1], 6).slice(1, -1));
  if (skin.capped('rear')) {
    const cap = capped('rear');
    for (let i = cap - 1; i >= 0; i--)
      ys.unshift(skin.y0 - (skin.y0 + half) * Math.sin(((cap - i) / cap) * (Math.PI / 2)));
  }
  if (skin.capped('front')) {
    const cap = capped('front');
    for (let i = 1; i <= cap; i++) ys.push(skin.y1 + (half - skin.y1) * Math.sin((i / cap) * (Math.PI / 2)));
  }
  return ys;
}
/**
 * What a body's use puts in its skin: rows of windows and a door in a cabin, the glazing of the flight deck in the
 * nose of one. Sizes are
 * those of people, whatever the body's size.
 */
export function bodyFeatures(shape: BodyShape): SkinFeature[] {
  const skin = bodySkin(shape),
    run = skin.y1 - skin.y0,
    s = skin.at(0),
    quarter = quarterGirth(skin, 0);
  const lean = Math.max(skin.opening('front'), skin.opening('rear')) * 2,
    // Rows of windows belong in a barrel, not in a nose or a tail that closes.
    level = lean < 0.08,
    deck: SkinFeature[] = [];
  const plan = deckPlan(shape);
  if (plan) deck.push(plan.feature);
  if (shape.use === 'cabin' && level && Math.min(s.w, s.h) >= 1.3 && run > 1) {
    const out = deck,
      door = run > 3.4,
      // Eye height: a little over the middle.
      height = quarter - 0.1 * s.h,
      from = skin.y0 + 0.45,
      to = skin.y1 - (door ? 1.55 : 0.45),
      count = Math.floor((to - from) / 0.8) + 1,
      pad = (to - from - (count - 1) * 0.8) / 2;
    for (const side of [1, -1]) {
      for (let i = 0; i < count; i++)
        out.push({kind: 'window', girth: side * height, y: from + pad + i * 0.8, halfW: 0.175, halfH: 0.125});
      if (door && side < 0)
        out.push({
          kind: 'door',
          girth: side * (quarter + 0.02 * s.h),
          y: skin.y1 - 0.85,
          halfW: Math.min(0.8, 0.4 * s.h),
          halfH: 0.38
        });
    }
    return out;
  }
  // (The service hatch of a tank is laid out with its fittings, clear of what stands on it: skin-details.ts.)
  return deck;
}
/** Metres round from the top centre line to the middle of the side. */
export function quarterGirth(skin: BodySkin, y: number): number {
  let sum = 0;
  for (let k = 1; k <= 24; k++)
    sum += skin.point(y, (k / 48) * Math.PI).distanceTo(skin.point(y, ((k - 1) / 48) * Math.PI));
  return sum;
}
/** Lane D: the last section that was paced out, a degree a step: a feature asks for many places on one ring. */
let paced: {skin: BodySkin; y: number; steps: number[]; last: T.Vector3} | null = null;
/** The direction (radians from the top) at a place round the girth. */
export function directionAt(skin: BodySkin, y: number, girth: number): number {
  let left = Math.abs(girth);
  const step = Math.PI / 180;
  if (paced?.skin !== skin || paced.y !== y) paced = {skin, y, steps: [], last: skin.point(y, 0)};
  const {steps: known, last} = paced;
  for (let k = 0; k < 180; k++) {
    if (k === known.length) {
      const next = skin.point(y, (k + 1) * step);
      known.push(next.distanceTo(last));
      last.copy(next);
    }
    const d = known[k];
    if (d >= left) return Math.sign(girth) * (k + left / d) * step;
    left -= d;
  }
  return Math.sign(girth) * Math.PI;
}
/** Heights with others let in, which take the place of what stands close to them. */
function withEdges(list: number[], edges: number[], near: number): number[] {
  const own = [...new Set(edges.map(v => Math.round(v * 1e5) / 1e5))];
  return [
    ...list.filter((v, i) => i === 0 || i === list.length - 1 || !own.some(e => Math.abs(e - v) < near)),
    ...own
  ].sort((a, b) => a - b);
}
/** A middle section has a ring of its own; one with an edge a ring on either side of it; the slope of a bulwark two. */
const ownRings = ({knots, bow}: BodySkin): number[] => [
  ...knots.slice(1, -1).flatMap(k => (k.crease ? [k.y - 0.0015, k.y + 0.0015] : [k.y])),
  // (And some abaft it, where the round edge of the deck turns into the square one.)
  ...(bow
    ? [...[0.8, 0.6, 0.4, 0.2, 0.08].map(t => bow.from - t * bow.turn), bow.from, bow.from + bow.slope]
    : [])
];
/** The rings of a ship's hull from the after end of its bulwark forward: the plate stands on the same ones. */
export const bowRings = (shape: BodyShape, bow: Bow, lod: Lod): number[] =>
  withEdges(heights(shape, bodySkin(shape), lod), ownRings(bodySkin(shape)), 0.03).filter(
    y => y > bow.from - 1e-4
  );
/**
 * The outer skin: rings along the length, columns round them. A feature's edges are rings and columns of the whole
 * body, so that nothing gapes where its patch meets the plain skin; the patch's vertices know where they are in it.
 */
function barrel(
  grid: Grid,
  shape: BodyShape,
  skin: BodySkin,
  lod: Lod,
  wrapped = false,
  /** Lane E: takes the panes of a flight deck, which then is let into the skin (skin-flightdeck.ts). */
  glass?: Grid
) {
  const half = shape.length / 2,
    around = COLUMNS[lod],
    ring = new Round(skin, around),
    features = bodyFeatures(shape).filter(
      f => (lod < 2 || f.kind !== 'hatch') && (glass || f.kind !== 'deck')
    ),
    mouth = shape.intake ? new Mouth(skin) : null,
    // A patch's edge that all but falls on a column is that column.
    near = (c: number) => (Math.abs(c - Math.round(c)) < 0.05 ? Math.round(c) : c),
    patches = features.map(f => ({
      f,
      low: f.y - f.halfH - PATCH,
      high: f.y + f.halfH + PATCH,
      left: near(ring.place(f.y, f.girth + f.halfW + PATCH)),
      right: near(ring.place(f.y, f.girth - f.halfW - PATCH))
    })),
    levels = withEdges(
      heights(shape, skin, lod, wrapped),
      [...patches.flatMap(p => [p.low, p.high]), ...ownRings(skin)],
      0.03
    ),
    // Every column of the ring stays, whatever is let in between: the neighbour at a joint has the same.
    // An edge along the body is two columns a hair apart, each with the normal of its own side.
    columns = [
      ...new Set([
        ...steps(0, around, around).filter(c => !ring.keep.some(k => k.column === c && c % around)),
        ...ring.keep.flatMap(k => (k.column % around ? [k.column - 0.04, k.column + 0.04] : [])),
        ...patches.flatMap(p => [p.left, p.right])
      ])
    ].sort((a, b) => a - b),
    // Across a patch counts at its middle: the glazing of a nose narrows with it.
    across = new Map(
      features.map(f => {
        const ys = ring.at(f.y);
        return [
          f,
          girths(
            columns.map(c => skin.point(f.y, directionOf(ys, c))),
            around / 2,
            columns
          )
        ];
      })
    ),
    rows = levels.map(y => {
      const directions = ring.at(y),
        thetas = columns.map(c => ring.between(y, directions, c)),
        // (Past the lean of an intake's mouth, each point lies on the skin where it comes to be.)
        places = thetas.map(a => (mouth ? mouth.lean(y, skin.point(y, a).z) : y)),
        points = thetas.map((a, i) => skin.point(places[i], a)),
        flat = columns.map((c, i) => {
          // Those let in lie on the straight line between the ring's own.
          if (ring.keep.some(k => Math.abs(k.column - c) < 0.05)) return points[i];
          const from = columns.findLastIndex((v, k) => k <= i && Number.isInteger(v)),
            to = columns.findIndex((v, k) => k >= i && Number.isInteger(v)),
            [a, b] = [columns[from], columns[to]];
          return from === to ? points[i] : points[from].clone().lerp(points[to], (c - a) / (b - a));
        }),
        us = girths(points, around / 2, columns),
        whole = us[0] - us[us.length - 1];
      return thetas.map((a, i): SkinVertex => ({
        p: flat[i],
        n: skin.normal(places[i], a),
        skin: [us[i], places[i]],
        seam: seams(shape, half, places[i]),
        girth: whole
      }));
    }),
    on = (v: number, a: number, b: number) => v > a - 1e-4 && v < b + 1e-4,
    // What a cell is: a patch, a cap or plain skin.
    patchOf = (i: number, j: number) =>
      patches.find(
        p =>
          on(levels[i], p.low, p.high) &&
          on(levels[i + 1], p.low, p.high) &&
          on(columns[j], p.left, p.right) &&
          on(columns[j + 1], p.left, p.right)
      ),
    capped = (i: number) => {
      const y = (levels[i] + levels[i + 1]) / 2;
      return (y > skin.y1 && skin.capped('front')) || (y < skin.y0 && skin.capped('rear'));
    };
  // (Lane E: the panes of a flight deck, and what of the skin they take away.)
  const plan = deckPlan(shape),
    deckAt = patches.find(p => p.f.kind === 'deck'),
    holes =
      glass && plan && deckAt
        ? deckHoles(
            plan,
            skin,
            p => {
              const us = across.get(deckAt.f) ?? [],
                directions = ring.at(p.y),
                theta = skin.theta(p);
              let k = 0;
              while (k + 2 < directions.length && directions[k + 1] > theta) k++;
              const c = k + (directions[k] - theta) / (directions[k] - directions[k + 1]);
              let j = 0;
              while (j + 2 < columns.length && columns[j + 1] < c) j++;
              const t = (c - columns[j]) / (columns[j + 1] - columns[j]);
              return [us[j] + (us[j + 1] - us[j]) * t, p.y - deckAt.f.y];
            },
            lod
          )
        : [];
  for (let i = 0; i + 1 < levels.length;) {
    // Rows without patches go together while they are of one kind.
    const plain = (k: number) =>
      !patches.some(p => on(levels[k], p.low, p.high) && on(levels[k + 1], p.low, p.high));
    if (plain(i)) {
      let end = i + 1;
      while (end + 1 < levels.length && plain(end) && capped(end) === capped(i)) end++;
      grid.sheet(rows.slice(i, end + 1), capped(i) ? ZONE.cap : ZONE.skin);
      i = end;
      continue;
    }
    for (let j = 0; j + 1 < columns.length;) {
      const patch = patchOf(i, j);
      let end = j + 1;
      while (end + 1 < columns.length && patchOf(i, end) === patch) end++;
      if (glass && patch?.f.kind === 'deck') {
        // Cell by cell, each without what lies under the frames.
        const {f} = patch,
          us = across.get(f) ?? [];
        for (let k = j; k < end; k++) {
          const [u0, u1, v0, v1] = [us[k], us[k + 1], levels[i] - f.y, levels[i + 1] - f.y];
          for (const piece of without(
            [
              [u0, v0],
              [u0, v1],
              [u1, v1],
              [u1, v0]
            ],
            holes
          ))
            grid.fan(
              piece.map(([u, v]) => between(rows, i, k, (v - v0) / (v1 - v0), (u - u0) / (u1 - u0))),
              capped(i) ? ZONE.cap : ZONE.skin
            );
        }
        j = end;
        continue;
      }
      const cells = [rows[i], rows[i + 1]].map(row =>
        row.slice(j, end + 1).map((v, k): SkinVertex => {
          if (!patch) return v;
          const {f} = patch;
          return {
            ...v,
            feature: [(across.get(f)?.[j + k] ?? 0) - f.girth, (v.skin?.[1] ?? 0) - f.y, f.halfW, f.halfH]
          };
        })
      );
      grid.sheet(cells, patch ? ZONE[patch.f.kind] : capped(i) ? ZONE.cap : ZONE.skin);
      j = end;
    }
    i++;
  }
  if (!plan) return;
  deckSheets(grid, glass, plan, skin, lod);
  if (glass) deckRoom(grid, skin, plan.feature, lod);
}
/** Which ends of a rocket's tank its raceway and its feed line run on over, into the next part of the stage. */
export interface Runs {
  front: boolean;
  rear: boolean;
  /** The ends its feed line runs on over (only into another tank); absent on a wall that carries no propellant. */
  feed?: {front: boolean; rear: boolean};
  /** Diameter (m) that sets the width of both, the same all along the craft. */
  size: number;
}
/** Directions of the two (from the top centre line), clear of parts set at the quarters. */
export const RACEWAY = Math.PI / 2 + 0.42,
  FEED = RACEWAY - Math.PI;
/** A vertex inside a cell of rows, level with its four corners. */
function between(
  rows: readonly (readonly SkinVertex[])[],
  i: number,
  j: number,
  t: number,
  s: number
): SkinVertex {
  const [a, b, c, d] = [rows[i][j], rows[i][j + 1], rows[i + 1][j], rows[i + 1][j + 1]],
    mix = (get: (v: SkinVertex) => number) =>
      (get(a) * (1 - s) + get(b) * s) * (1 - t) + (get(c) * (1 - s) + get(d) * s) * t,
    vector = (get: (v: SkinVertex) => T.Vector3) =>
      new T.Vector3(
        mix(v => get(v).x),
        mix(v => get(v).y),
        mix(v => get(v).z)
      ),
    pair = (get: (v: SkinVertex) => Pair | undefined): Pair => [
      mix(v => get(v)?.[0] ?? 0),
      mix(v => get(v)?.[1] ?? 0)
    ];
  return {
    p: vector(v => v.p),
    n: vector(v => v.n ?? v.p).normalize(),
    skin: pair(v => v.skin),
    seam: pair(v => v.seam),
    girth: mix(v => v.girth ?? 0)
  };
}
/** From where to where a strip reaches, and the ends that do not sink into the skin over `fade`. */
export interface Reach {
  from: number;
  to: number;
  ends: {front: boolean; rear: boolean};
  fade: number;
}
const reach = (skin: BodySkin, ends: Reach['ends'], fade: number): Reach => ({
  from: ends.rear ? -skin.size[1] / 2 : skin.y0 + 0.12 * skin.size[0],
  to: ends.front ? skin.size[1] / 2 : skin.y1 - 0.12 * skin.size[0],
  ends,
  fade
});
/** A strip fixed along a skin: a cross-section led from end to end, sinking into the skin where it stops. */
export function along(
  grid: Grid,
  skin: BodySkin,
  theta: number,
  profile: readonly (readonly [across: number, up: number])[],
  {from, to, ends, fade}: Reach,
  zone: number,
  lod: Lod,
  /** It narrows as it comes down, to a rounded point. */
  pointed = false
) {
  const half = skin.size[1] / 2;
  // (Where it runs on over an end it needs no room to come down in.)
  const down = (ends.front ? 0 : 1) + (ends.rear ? 0 : 1);
  if (to - from < 1.5 * down * fade + 0.02) return;
  fade = Math.min(fade, (to - from) / 3);
  const bent = !!skin.shape.sections || skin.slopes.front.w !== skin.slopes.rear.w,
    between = steps(from + fade, to - fade, Math.max(1, bent ? [16, 9, 5][lod] : Math.ceil((to - from) / 4))),
    ys = [
      ...steps(from, from + fade, [5, 3, 2][lod]).slice(0, -1),
      ...between,
      ...steps(to - fade, to, [5, 3, 2][lod]).slice(1)
    ],
    rows = ys.map(y => {
      const rise =
          (ends.rear ? 1 : smooth(from - 1e-6, from + fade, y)) *
          (ends.front ? 1 : 1 - smooth(to - fade, to + 1e-6, y)),
        s = skin.at(y),
        radius = skin
          .point(y, theta)
          .sub(new T.Vector3(s.x, y, s.z))
          .length();
      return profile.map(([wide, up]): SkinVertex => {
        const across = pointed ? wide * (0.12 + 0.88 * Math.sqrt(rise)) : wide,
          a = theta - across / radius,
          // Level with its joints, whatever the taper of the skin.
          n = skin.normal(y, a).setY(0).normalize();
        return {
          p: skin.point(y, a).addScaledVector(n, up * rise - 0.004),
          skin: [across, y],
          seam: [half - y, y + half],
          ao: 0.6 + 0.4 * Math.min(1, up / 0.02)
        };
      });
    });
  grid.sheet(rows, zone);
}
/** What a rocket's tank carries on its skin: the raceway of its cables, opposite it a feed line in its brackets. */
export function runSkins(grid: Grid, skin: BodySkin, runs: Runs, lod: Lod) {
  const d = runs.size,
    w = Math.min(0.22, 0.036 * d + 0.012),
    h = 0.42 * w + 0.004;
  along(
    grid,
    skin,
    RACEWAY,
    // A low duct with rounded shoulders.
    [
      [-w, 0],
      [-0.97 * w, 0.55 * h],
      [-0.8 * w, 0.9 * h],
      [-0.55 * w, h],
      [0.55 * w, h],
      [0.8 * w, 0.9 * h],
      [0.97 * w, 0.55 * h],
      [w, 0]
    ],
    reach(skin, runs, Math.min(0.16 * d, 3.2 * w)),
    ZONE.raceway,
    lod,
    true
  );
  if (!runs.feed || lod === 2) return;
  const r = 0.55 * w,
    line = reach(skin, runs.feed, 0.12 * d);
  along(
    grid,
    skin,
    FEED,
    // Two thirds of a pipe standing on the skin.
    steps(-0.25 * Math.PI, 1.25 * Math.PI, [10, 6, 4][lod]).map(
      a => [-Math.cos(a) * r, r * (1.05 + Math.sin(a))] as const
    ),
    line,
    ZONE.feed,
    lod
  );
  if (lod > 0) return;
  // The saddles that hold it, a hand's breadth from each joint and every metre or so between.
  const wide = 1.32 * r,
    first = line.from + (runs.feed.rear ? 0.18 : 0.2 * d),
    last = line.to - (runs.feed.front ? 0.18 : 0.2 * d);
  if (last - first < 0.4) return;
  for (const y of steps(first, last, Math.max(1, Math.round((last - first) / 1.1))))
    along(
      grid,
      skin,
      FEED,
      [
        [-1.75 * wide, 0],
        [-1.75 * wide, 0.012],
        [-wide, 0.02],
        [-wide, 1.5 * r],
        [-0.62 * wide, 2.18 * r],
        [0.62 * wide, 2.18 * r],
        [wide, 1.5 * r],
        [wide, 0.02],
        [1.75 * wide, 0.012],
        [1.75 * wide, 0]
      ],
      {from: y - 0.03, to: y + 0.03, ends: {front: false, rear: false}, fade: 0.004},
      ZONE.band,
      lod
    );
}
function seams(shape: BodyShape, half: number, y: number): Pair {
  return [shape.caps?.front ? 9 : Math.max(0, half - y), shape.caps?.rear ? 9 : Math.max(0, y + half)];
}
/**
 * An open end: the edge of the wall, the inside of the skirt behind it and the bulkhead: a tank's dome, which
 * comes back out almost to the edge, or a flat dish. What stands on the end hides it; nothing needs to change
 * when that leaves in flight.
 */
function openEnd(grid: Grid, shape: BodyShape, skin: BodySkin, end: BodyEnd, lod: Lod) {
  const s = skin.end(end),
    out = end === 'front' ? 1 : -1,
    y = out * shape.length * 0.5,
    across = Math.min(s.w, s.h),
    wall = Math.min(0.03, 0.03 * across),
    tank = shape.use === 'tank',
    directions = new Round(skin, [40, 28, 16][lod]).at(out * shape.length * 0.5),
    count = directions.length - 1,
    face = new T.Vector3(0, out, 0),
    // At `share` of the end's section, or of the one at `from` where the body is slimmer there.
    ring = (share: number, at: number, ao: number, n?: T.Vector3, from = at) =>
      steps(0, 1, count).map((t): SkinVertex => {
        const a = directions[Math.round(t * count)],
          p = skin.point(y, a).sub(new T.Vector3(s.x, y, s.z)),
          m = skin.at(from),
          slim = skin.point(from, a).sub(new T.Vector3(m.x, from, m.z)),
          closer = slim.lengthSq() < p.lengthSq();
        if (closer) p.copy(slim);
        p.multiplyScalar(share).add(closer ? new T.Vector3(m.x, 0, m.z) : new T.Vector3(s.x, 0, s.z));
        p.y = at;
        return {p, ...(n && {n}), skin: [(t - 0.5) * Math.PI * across, at], seam: [9, 9], ao};
      }),
    inner = 1 - (2 * wall) / across,
    turned = end === 'rear';
  // (Lane E: no deeper than its wall stays in the skin, where a short body leans or widens steeply.)
  let depth = Math.min(shape.length * 0.45, (tank ? 0.26 : 0.1) * across);
  for (let i = 0; i < 9; i++) {
    if ([0.5, 1].every(t => ring(inner, y - out * t * depth, 1).every(({p}) => skin.locate(p).out < 0)))
      break;
    depth *= 0.6;
  }
  const rise = tank ? depth * 0.9 : depth * 0.25;
  // The wall's face stands two millimetres back: at a joint it would show through between the two skins.
  const edge = y - 0.002 * out;
  grid.sheet([ring(1 - 0.004 / across, edge, 1, face), ring(inner, edge, 1, face)], ZONE.frame, turned);
  grid.sheet([ring(inner, edge, 0.7), ring(inner, y - out * depth, 0.2)], ZONE.inside, turned);
  const rows = steps(0, 1, [6, 4, 2][lod]).map(t => {
    const share = Math.cos((t * Math.PI) / 2);
    return ring(
      inner * share,
      y - out * (depth - rise * Math.sin((t * Math.PI) / 2)),
      0.25 + 0.65 * smooth(0, 0.8, t),
      t === 1 ? face : undefined,
      y - out * depth
    );
  });
  grid.sheet(rows, tank ? ZONE.dome : ZONE.inside, turned);
}
/** The flat face of a closed end, inside its rounded edge. */
function flatEnd(grid: Grid, skin: BodySkin, end: BodyEnd, lod: Lod) {
  const y = ((end === 'front' ? 1 : -1) * skin.size[1]) / 2,
    n = new T.Vector3(0, Math.sign(y), 0),
    s = skin.at(y),
    rim = new Round(skin, COLUMNS[lod]).at(y).map(a => skin.point(y, a)),
    row = (share: number): SkinVertex[] =>
      rim.map(p => ({
        p: new T.Vector3(s.x + (p.x - s.x) * share, y, s.z + (p.z - s.z) * share),
        n,
        skin: [s.x - p.x * share, p.z * share],
        seam: [9, 9]
      }));
  grid.sheet([row(1), row(0)], ZONE.cap, end === 'rear');
}
export function bodySkins(
  shape: BodyShape,
  lod: Lod,
  runs?: Runs,
  grid = new Grid(),
  wrapped = false,
  glass?: Grid
): Grid {
  const skin = bodySkin(shape);
  // (A hold brings its own wall: skin-shell.ts.)
  if (!shape.bay) barrel(grid, shape, skin, lod, wrapped, glass);
  if (runs) runSkins(grid, skin, runs, lod);
  for (const end of ['front', 'rear'] as const)
    if (!skin.capped(end) && !(end === 'front' && shape.intake)) openEnd(grid, shape, skin, end, lod);
  if (shape.intake) duct(grid, skin, new Mouth(skin), lod);
  for (const end of ['front', 'rear'] as const) if (shape.caps?.[end]?.face) flatEnd(grid, skin, end, lod);
  return grid;
}
