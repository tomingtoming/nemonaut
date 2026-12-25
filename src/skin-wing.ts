// The skins of wings and of the control surfaces cut from them: aerofoil panels with a real trailing edge, coves
// and rounded noses at the hinges, hinge canoes underneath, tips, and at the root a fillet onto the body with
// the blister of a belly fairing. Used by shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {Cut, CutShape, WingShape} from './shape.js';
import {foil, wingSkin, type WingSkin} from './shape-skin.js';
import {FOLD, foldEnd, foldSheet} from './skin-blend.js';
import {strakeSheets} from './skin-strake.js';
import {spoilerPlates, spoilerRun, spoilerWell} from './skin-spoiler.js';
import {Grid, ZONE, bolt, smooth, steps, type SkinVertex} from './skin-grid.js';
import {
  GAP,
  LEADING,
  TRAILING,
  besideRoot,
  normalAt,
  ordered,
  tipLength,
  type Lod,
  type Place
} from './skin-foil.js';
import {fairingSheet, filletSheet, rootClear, seatSheets, standing, type Footing} from './skin-root.js';

/** A stretch of a wing between two stations, the first one possibly slanting (it follows a fillet). */
interface Panel {
  from: (place: number) => number;
  to: number;
  /** End of the fixed skin in the chord: 1, or the front of a cut. */
  end: number;
}
const NONE = -2;
function panelSheet(
  grid: Grid,
  skin: WingSkin,
  {from, to, end}: Panel,
  line: readonly Place[],
  rows: number,
  shade: (s: number) => number,
  /** Left out: a stretch of the upper side's chord, over a well. */
  open?: {fore: number; aft: number}
) {
  const {span} = skin.panel,
    places = ordered(
      skin,
      line.map((p, i) => ({...p, start: from(i)}))
    ),
    sheet = steps(0, 1, rows).map(t =>
      places.map(({x, side, start}): SkinVertex => {
        const s = start + (to - start) * t,
          p = skin.point(s, x, side),
          c = skin.chord(s);
        return {
          p,
          n: normalAt(skin, s, {x, side}),
          skin: [s * span, p.y],
          seam: [x * c, Math.max(0, end - x) * c],
          girth: c,
          ao: shade(s)
        };
      })
    );
  // One sheet per zone: leading edge, sides, trailing edge.
  const zone = (a: Place, b: Place) => {
    const x = (a.x + b.x) / 2;
    if (open && a.side === 1 && b.side === 1 && x > open.fore && x < open.aft) return NONE;
    return x < LEADING ? ZONE.leading : x > TRAILING ? ZONE.trailing : ZONE.skin;
  };
  let start = 0;
  for (let j = 1; j < places.length; j++) {
    const here = zone(places[j - 1], places[j]),
      next = j + 1 < places.length ? zone(places[j], places[j + 1]) : -1;
    if (here === next) continue;
    if (here !== NONE)
      grid.sheet(
        sheet.map(row => row.slice(start, j + 1)),
        here
      );
    start = j;
  }
  if (end === 1) edgeStrip(grid, skin, from(0), from(line.length - 1), to);
}
/** The thin rear face of a trailing edge, from upper to lower side. */
function edgeStrip(grid: Grid, skin: WingSkin, upper: number, lower: number, to: number) {
  const {hand, span} = skin.panel,
    n = new T.Vector3(0, -1, 0),
    row = (a: number, b: number): SkinVertex[] => [
      {p: skin.point(a, 1, 1), n, skin: [a * span, 0], seam: [9, 0], girth: skin.chord(a)},
      {p: skin.point(b, 1, -1), n, skin: [b * span, 0], seam: [9, 0], girth: skin.chord(b)}
    ];
  grid.sheet([row(upper, lower), row(to, to)], ZONE.trailing, hand === 1);
}
/** A flat rib across the section between two places in the chord, looking root- (-1) or tipward (1). */
function rib(
  grid: Grid,
  skin: WingSkin,
  s: number,
  nose: number,
  end: number,
  look: 1 | -1,
  zone: number,
  ao = 1,
  count = 8
) {
  const n = new T.Vector3(look, 0, 0),
    xs = steps(0, 1, count).map(t => nose + (end - nose) * (nose > 0 ? t : 1 - Math.cos((t * Math.PI) / 2))),
    row = (side: 1 | -1) =>
      xs.map((x): SkinVertex => {
        const p = skin.point(s, x, side);
        return {p, n, skin: [p.z, p.y], ao};
      });
  grid.sheet([row(1), row(-1)], zone, look === skin.panel.hand);
}
/** Height of the camber line over the chord plane (part axes). */
const middle = (skin: WingSkin, s: number, x: number): T.Vector3 =>
  skin.point(s, x, 1).lerp(skin.point(s, x, -1), 0.5);
/**
 * A round bulge from the upper to the lower side at a place in the chord: the nose of a control surface
 * (`depth` forward), or the cove it stands in.
 */
function hingeRound(
  grid: Grid,
  skin: WingSkin,
  from: number,
  to: number,
  x: number,
  depth: (half: number) => number,
  hollow: boolean,
  count: number,
  ao: readonly [edge: number, middle: number]
) {
  const {span, hand} = skin.panel,
    rows = [from, to].map(s => {
      const top = skin.point(s, x, 1),
        low = skin.point(s, x, -1),
        half = top.distanceTo(low) / 2,
        mid = top.clone().lerp(low, 0.5),
        reach = depth(half);
      return steps(0, Math.PI, count).map((a): SkinVertex => {
        const p = mid
            .clone()
            .addScaledVector(top.clone().sub(mid), Math.cos(a))
            .add(new T.Vector3(0, reach * Math.sin(a), 0)),
          n = new T.Vector3(
            0,
            Math.sin(a) / Math.max(reach, 1e-3),
            (hand * Math.cos(a)) / Math.max(half, 1e-3)
          );
        return {
          p,
          n: n.normalize().multiplyScalar(hollow ? -1 : 1),
          skin: [s * span, p.y],
          seam: [0, 0],
          ao: ao[0] + (ao[1] - ao[0]) * Math.sin(a)
        };
      });
    });
  grid.sheet(rows, ZONE.cove, (hand === 1) === hollow);
}

// --- Hinge canoes ---------------------------------------------------------------------------------------------
/** Where the canoes of a cut stand (span fractions of the wing) and how wide they are (m). */
function canoes(skin: WingSkin, cut: Cut): {s: number; wide: number}[] {
  const length = (cut.to - cut.from) * skin.panel.span,
    big = cut.role === 'flap' || cut.role === 'flaperon';
  if (!big && cut.role !== 'aileron') return [];
  if (length < 0.8) return [];
  const count = big ? Math.min(4, Math.max(2, Math.round(length / 1.3))) : 2;
  return Array.from({length: count}, (_, i) => {
    const s = cut.from + ((cut.to - cut.from) * (i + (big ? 0.5 : 0.7))) / (count + (big ? 0 : 0.4)),
      c = skin.chord(s);
    return {s, wide: Math.min(0.17, Math.max(0.014, (big ? 0.026 : 0.014) * c))};
  });
}
/** Half a canoe: ahead of the hinge on the wing, behind it on the surface, whose movement it follows. */
function canoe(grid: Grid, skin: WingSkin, cut: Cut, s: number, wide: number, moving: boolean, lod: Lod) {
  const {span, hand} = skin.panel,
    hinge = 1 - cut.chord,
    nose = hinge - 0.5 * cut.chord - 0.06,
    tail = hinge + cut.chord * (cut.role === 'aileron' ? 0.94 : 1.07),
    at = (hinge - nose) / (tail - nose),
    across = [8, 6, 4][lod],
    along = [7, 5, 3][lod],
    // Behind the hinge the nose of the surface is round: the canoe starts past the gap.
    ts = moving
      ? steps(at + 0.012 / skin.chord(s) / (tail - nose), 1, along)
      : steps(0, 1, along).map(t => at * t * t),
    fat = (t: number) =>
      t < 0.35 ? Math.sqrt(Math.max(0, 1 - ((0.35 - t) / 0.35) ** 2)) : 1 - ((t - 0.35) / 0.65) ** 1.7,
    rows = ts.map(t => {
      const x = nose + (tail - nose) * t,
        f = Math.max(0.02, fat(t));
      return steps(0, Math.PI, across).map((a): SkinVertex => {
        const p = skin.point(s + (wide * f * Math.cos(a)) / span, Math.min(1, x), -1);
        // Sunk a little, so that its edge closes on the curved skin.
        p.z -= hand * (2.3 * wide * f * Math.sin(a) - 0.003);
        p.y -= Math.max(0, x - 1) * skin.chord(s);
        return {p, skin: [wide * a, p.y], ao: 0.65 + 0.35 * Math.sin(a)};
      });
    });
  grid.sheet(rows, ZONE.canoe, hand === 1);
}

// --- Tips -----------------------------------------------------------------------------------------------------
/** A section drawn in from its leading edge, its trailing edge and its thickness. */
function shrunk(
  skin: WingSkin,
  s: number,
  {x, side}: Place,
  lead: number,
  trail: number,
  thin: number
): T.Vector3 {
  const at = lead + x * (1 - lead - trail),
    p = skin.point(s, at, 0),
    {panel} = skin,
    c = skin.chord(s),
    camber = foil(at, 0, panel.camber, 1) * c,
    half = (foil(x, skin.thickness(s), 0, 1, panel.section) * (1 - lead - trail) * c + 0.002 * x) * thin;
  p.z += panel.hand * (camber + side * half);
  return p;
}
function tip(grid: Grid, skin: WingSkin, shape: WingShape, line: readonly Place[], lod: Lod) {
  const {span} = shape,
    length = tipLength(shape),
    s0 = 1 - length / span,
    places = ordered(skin, line),
    style = shape.tipStyle,
    count = style === 'cut' ? [5, 3, 2][lod] : [8, 5, 3][lod],
    row = (t: number): SkinVertex[] => {
      const a = (t * Math.PI) / 2,
        [out, lead, trail, thin] =
          style === 'cut'
            ? // Cut square, its edge rounded over the whole thickness.
              [Math.sin(a), 0.02 * (1 - Math.cos(a)), 0.008 * (1 - Math.cos(a)), Math.max(0.04, Math.cos(a))]
            : style === 'round'
              ? [Math.sin(a), 0.2 * (1 - Math.cos(a)), 0.07 * (1 - Math.cos(a)), Math.max(0.03, Math.cos(a))]
              : [t, 0.62 * t ** 1.9, 0.02 * t, Math.max(0.05, Math.sqrt(1 - t ** 3))],
        s = s0 + (out * length) / span;
      return places.map(place => {
        const p = shrunk(skin, s, place, lead, trail, thin);
        return {
          p,
          ...(t === 0 && {n: normalAt(skin, s0, place)}),
          skin: [s * span, p.y] as const,
          seam: [place.x * skin.chord(s), (1 - place.x) * skin.chord(s)] as const,
          girth: skin.chord(s)
        };
      });
    },
    rows = steps(0, 1, count).map(row);
  grid.sheet(rows, ZONE.tip);
  // What the last row leaves open: a flat rib, or a sliver.
  const last = rows[rows.length - 1],
    n = new T.Vector3(1, 0, 0),
    half = Math.floor(last.length / 2),
    upper = last.slice(0, half + 1).reverse(),
    lower = last.slice(half);
  grid.sheet([upper.map(v => ({...v, n})), lower.map(v => ({...v, n}))], ZONE.tip, true);
  // The trailing edge's strip runs on round the tip.
  const aft = new T.Vector3(0, -1, 0),
    first = shape.hand === 1 ? 0 : last.length - 1,
    other = last.length - 1 - first;
  grid.sheet(
    rows.map(r => [
      {...r[first], n: aft},
      {...r[other], n: aft}
    ]),
    ZONE.tip,
    shape.hand === 1
  );
}

/**
 * How a rocket's fin is built: along its two spars, where its flat faces break, and over two ribs its plates are held by straps
 * with a row of bolts, on either side.
 */
function finStraps(grid: Grid, skin: WingSkin, from: number, to: number, lod: Lod) {
  const {span} = skin.panel,
    long = (to - from) * span,
    root = skin.chord(from);
  if (long < 0.45 || root < 0.6) return;
  const wide = Math.min(0.03, 0.022 * root),
    high = 0.0025 + 0.0015 * root,
    /** Lines over the fin, from the root out and from the front aft. */
    lines: ((t: number) => readonly [s: number, x: number])[] = [
      t => [from + 0.01 + (to - from - 0.03) * t, 0.3],
      t => [from + 0.01 + (to - from - 0.03) * t, 0.7],
      ...[0.34, 0.67].map(
        share => (t: number) => [from + (to - from) * share, LEADING + 0.06 + (0.88 - LEADING) * t] as const
      )
    ];
  for (const side of [1, -1] as const)
    for (const line of lines) {
      const place = (t: number) => {
          const [s, x] = line(t);
          return {s, x, p: skin.point(s, x, side), n: normalAt(skin, s, {x, side})};
        },
        length = place(0).p.distanceTo(place(1).p),
        rows = steps(0, 1, lod ? 4 : 8).map(t => {
          const {s, x, p, n} = place(t),
            run = place(Math.min(1, t + 0.01))
              .p.sub(place(Math.max(0, t - 0.01)).p)
              .normalize(),
            across = run.cross(n).normalize(),
            c = skin.chord(s);
          return [
            [-1, -0.001],
            [-0.88, high],
            [0.88, high],
            [1, -0.001]
          ].map(([u, up]): SkinVertex => ({
            p: p
              .clone()
              .addScaledVector(across, u * wide)
              .addScaledVector(n, up),
            n: n
              .clone()
              .addScaledVector(across, up > 0 ? 0 : 1.2 * u)
              .normalize(),
            skin: [s * span, p.y],
            seam: [x * c, (1 - x) * c],
            girth: c,
            ao: up > 0 ? 1 : 0.7
          }));
        }),
        face = rows[1][1].p.clone().sub(rows[0][1].p).cross(rows[0][2].p.clone().sub(rows[0][1].p));
      grid.sheet(rows, ZONE.skin, face.dot(place(0).n) < 0);
      if (lod) continue;
      const count = Math.max(2, Math.round(length / 0.09));
      for (let i = 0; i < count; i++) {
        const {p, n} = place((i + 0.5) / count);
        bolt(grid, p.addScaledVector(n, high), n, 0.003, 0.0014);
      }
    }
}
/** A rudder let into the rear corner of a fin's tip, as the first big rockets had: its gap on either face, its axle's cap. */
function tipRudder(grid: Grid, skin: WingSkin, from: number, to: number, lod: Lod) {
  const [low, high] = [from + 0.52 * (to - from), to - 0.02],
    front = 0.74,
    wide = 0.007;
  for (const side of [1, -1] as const) {
    const place = (s: number, x: number): SkinVertex => {
        const n = normalAt(skin, s, {x, side});
        return {p: skin.point(s, x, side).addScaledVector(n, 0.0025), n, ao: 0.4};
      },
      ribbon = (rows: SkinVertex[][]) => {
        const face = rows[1][0].p.clone().sub(rows[0][0].p).cross(rows[0][1].p.clone().sub(rows[0][0].p));
        grid.sheet(rows, ZONE.cove, face.dot(rows[0][0].n ?? face) < 0);
      },
      ds = wide / skin.panel.span;
    ribbon(
      steps(low, high, 4).map(s => {
        const dx = wide / skin.chord(s);
        return [place(s, front - dx), place(s, front + dx)];
      })
    );
    ribbon(steps(front, 0.985, lod ? 3 : 6).map(x => [place(low - ds, x), place(low + ds, x)]));
    if (lod) continue;
    const at = place(low + 0.2 * (high - low), front);
    if (at.n) bolt(grid, at.p, at.n, 0.02, 0.008);
  }
}
/** A plate across a fin's tip that keeps the air from running round it. */
function tipPlate(grid: Grid, skin: WingSkin, lod: Lod) {
  const {span} = skin.panel,
    c = skin.chord(1),
    tall = Math.min(0.11, 0.2 * c),
    thick = 0.012 + 0.004 * c,
    middle = skin.point(1, 0.5),
    // Its outline: a long leaf, blunt ahead and cut behind.
    outline = steps(0, 1, lod ? 8 : 16).map((t): [number, number] => {
      const y = 0.62 - 1.2 * t;
      return [y * c, tall * Math.min(1, Math.sqrt(Math.max(0, t) * 3.2)) * (1 - 0.35 * Math.max(0, t - 0.4))];
    }),
    ring = [...outline, ...outline.toReversed().map(([y, z]): [number, number] => [y, -z])],
    face = (out: number, inset: number) =>
      ring.map(([y, z]) => new T.Vector3(middle.x + out, middle.y + y, middle.z + z * inset)),
    [inner, outer] = [face(-0.4 * thick, 1), face(0.6 * thick, 1)],
    half = outline.length,
    flat = (points: T.Vector3[], way: 1 | -1) =>
      grid.sheet(
        [points.slice(0, half), points.slice(half).toReversed()].map(row =>
          row.map((p): SkinVertex => ({
            p,
            n: new T.Vector3(way, 0, 0),
            skin: [span, p.y],
            seam: [9, 9],
            girth: c
          }))
        ),
        ZONE.tip,
        way > 0
      );
  flat(outer, 1);
  flat(inner, -1);
  const closed = (points: T.Vector3[]) =>
    [...points, points[0]].map((p): SkinVertex => ({p, skin: [span, p.y], seam: [9, 9], girth: c}));
  grid.sheet([closed(inner), closed(outer)], ZONE.tip, true);
}
export interface WingGrids {
  skin: Grid;
  fillet: Grid;
  spoilers?: {grid: Grid; pivot: T.Vector3; axis: T.Vector3};
}
/** The fixed skin of a wing, and what joins it to the bodies it stands on. */
export function wingSkins(shape: WingShape, on: Footing, lod: Lod): WingGrids {
  const grid = new Grid(),
    fillet = new Grid(),
    skin = wingSkin(shape),
    tipStart = on.folded ? foldEnd(shape, on.folded) : 1 - tipLength(shape) / shape.span,
    {line, root, hull} = standing(shape, on, lod),
    clear = rootClear(shape, on),
    cuts = [...shape.cuts].map(c => ({...c, from: Math.max(c.from, clear)})).sort((a, b) => a.from - b.from);
  if (on.behind && strakeSheets(fillet, shape, on.bodies ?? [], on.behind, lod)) return {skin: grid, fillet};
  let first = 0;
  if (on.bend) {
    foldSheet(grid, shape, line, on.bend, lod);
    first = FOLD;
  }
  if (root && hull) {
    fairingSheet(fillet, skin, hull, lod);
    if (on.shoe || shape.fillet > 0.004)
      filletSheet(fillet, skin, root, line, lod, on.shoe ? Math.min(0.06, 0.03 + 0.012 * shape.root) : 0);
    first = Math.max(...root.start);
  }
  // (All-moving: only what the fin turns over is fixed to the stage.)
  const seat =
    on.shoe && shape.moves && on.bodies?.length ? seatSheets(fillet, skin, on.bodies, line, lod) : 0;
  if (seat) first = seat;
  const spoilers = spoilerRun(shape, Math.max(clear, first)),
    {span} = shape,
    reach = Math.max(0.12, 1.2 * shape.fillet),
    shade = (s: number) => (root ? besideRoot((s - first) * span + 0.4 * reach, 1.4 * reach) : 1),
    edges = [
      first,
      ...cuts.flatMap(c => [c.from, c.to]).filter(s => s > first + 1e-4),
      tipStart,
      ...(spoilers ? [spoilers.from, spoilers.to] : [])
    ]
      .filter((s, i, all) => s <= tipStart + 1e-9 && all.indexOf(s) === i)
      .sort((a, b) => a - b);
  // From the slanting edge of the fillet to the first straight station.
  const rowsFor = (from: number, to: number) =>
    Math.max(1, Math.ceil(((to - from) * span) / [0.7, 1.4, 3][lod]));
  for (const [i, to] of edges.slice(1).entries()) {
    const from = edges[i],
      cut = cuts.find(c => c.from <= from + 1e-6 && c.to >= to - 1e-6),
      end = cut ? 1 - cut.chord : 1,
      places = cut ? line.filter(p => p.x <= end) : line,
      own = root && i === 0 && !cut ? root.start : null,
      open = spoilers && from > spoilers.from - 1e-6 && to < spoilers.to + 1e-6 ? spoilers : undefined;
    panelSheet(grid, skin, {from: k => own?.[k] ?? from, to, end}, places, rowsFor(from, to), shade, open);
    if (cut) {
      hingeRound(grid, skin, from, to, end, h => 1.15 * h + GAP, true, [8, 6, 4][lod], [0.35, 0.12]);
      if (Math.abs(from - cut.from) < 1e-6 || i === 0) rib(grid, skin, from, end, 1, 1, ZONE.cove, 0.5, 4);
      if (Math.abs(to - cut.to) < 1e-6) rib(grid, skin, to, end, 1, -1, ZONE.cove, 0.5, 4);
    }
  }
  if (spoilers) spoilerWell(grid, shape, spoilers, rowsFor(spoilers.from, spoilers.to));
  if (!root && !on.bend) rib(grid, skin, seat, 0, 1, -1, ZONE.rib);
  // (A winglet is bent out of the end: a rib behind it closes the wing should it break off.)
  if (on.folded) rib(grid, skin, tipStart, 0, 1, 1, ZONE.skin);
  else tip(grid, skin, shape, line, lod);
  if (shape.section === 'wedge' && lod < 2 && !cuts.length && (!shape.look || shape.look === 'plate'))
    finStraps(grid, skin, first, tipStart, lod);
  if (shape.look === 'plate' && !shape.moves) tipRudder(grid, skin, first, tipStart, lod);
  if (shape.look === 'blade' && !shape.moves) tipPlate(grid, skin, lod);
  if (lod < 2)
    for (const cut of cuts)
      for (const {s, wide} of canoes(skin, cut)) canoe(grid, skin, cut, s, wide, false, lod);
  return {skin: grid, fillet, ...(spoilers && {spoilers: spoilerPlates(shape, spoilers, lod)})};
}
/** The trim tab in a control surface's trailing edge: its stretch of the span and its front; not in small ones. */
function trimTab(shape: CutShape, from: number, to: number, skin: WingSkin) {
  const long = (to - from) * shape.panel.span,
    deep = shape.chord * skin.chord((from + to) / 2);
  if (shape.role === 'flap' || shape.role === 'flaperon' || long < 0.9 || deep < 0.22) return null;
  const at = (t: number) => from + (to - from) * t;
  return {a: at(0.1), b: at(0.1 + Math.min(0.45, 1.1 / long)), x: 1 - 0.3 * shape.chord};
}
/** A control surface: its two sides behind a rounded nose, closed at both ends. */
export function cutSkin(own: CutShape, lod: Lod, clear = 0): {grid: Grid; pivot: T.Vector3; axis: T.Vector3} {
  const grid = new Grid(),
    skin = wingSkin(own),
    // (Drawn from where the fillet at the wing's root ends: rootClear().)
    shape = clear > own.from ? {...own, from: Math.min(clear, own.to - 0.02)} : own,
    {span} = shape.panel,
    side = Math.min(GAP / span, (shape.to - shape.from) / 8),
    from = shape.from + side,
    to = shape.to - side,
    hinge = 1 - shape.chord,
    nose = hinge + GAP / skin.chord((from + to) / 2),
    count = [9, 6, 4][lod],
    sheet = (a: number, b: number, front: number, end: number, at: 1 | -1) =>
      steps(a, b, Math.max(1, Math.ceil(((b - a) * span) / [0.7, 1.4, 3][lod]))).map(s =>
        steps(0, 1, end < 1 || front > nose ? 5 : count).map((t): SkinVertex => {
          const x = front + (end - front) * t,
            p = skin.point(s, x, at),
            c = skin.chord(s);
          return {
            p,
            n: normalAt(skin, s, {x, side: at}),
            skin: [s * span, p.y],
            seam: [(x - nose) * c, (1 - x) * c],
            girth: c,
            ao: 0.75 + 0.25 * smooth(0, 0.05, (x - front) * c)
          };
        })
      ),
    // Down the span × aft looks down on the wing's +Z side.
    piece = (a: number, b: number, front: number, end: number) => {
      grid.sheet(sheet(a, b, front, end, 1), ZONE.skin, skin.panel.hand === 1);
      grid.sheet(sheet(a, b, front, end, -1), ZONE.skin, skin.panel.hand !== 1);
      if (end === 1) edgeStrip(grid, skin, a, a, b);
    },
    tab = lod < 2 ? trimTab(shape, from, to, skin) : null;
  if (tab) {
    const {a, b, x} = tab,
      gap = 0.6 * GAP,
      c = skin.chord((a + b) / 2);
    piece(from, a, nose, 1);
    piece(a, b, nose, x);
    piece(b, to, nose, 1);
    hingeRound(grid, skin, a, b, x, h => 1.2 * h + gap, true, 4, [0.35, 0.12]);
    rib(grid, skin, a, x, 1, 1, ZONE.cove, 0.5, 2);
    rib(grid, skin, b, x, 1, -1, ZONE.cove, 0.5, 2);
    piece(a + gap / span, b - gap / span, x + gap / c, 1);
    hingeRound(grid, skin, a + gap / span, b - gap / span, x + gap / c, h => h, false, 4, [0.3, 0.5]);
    rib(grid, skin, a + gap / span, x + gap / c, 1, -1, ZONE.skin, 0.45, 2);
    rib(grid, skin, b - gap / span, x + gap / c, 1, 1, ZONE.skin, 0.45, 2);
  } else piece(from, to, nose, 1);
  hingeRound(grid, skin, from, to, nose, h => 1.05 * h, false, [8, 6, 4][lod], [0.3, 0.5]);
  rib(grid, skin, from, nose, 1, -1, ZONE.skin, 0.45, 4);
  rib(grid, skin, to, nose, 1, 1, ZONE.skin, 0.45, 4);
  if (lod < 2) for (const {s, wide} of canoes(skin, shape)) canoe(grid, skin, shape, s, wide, true, lod);
  const a = middle(skin, own.from, hinge),
    b = middle(skin, own.to, hinge);
  return {grid, pivot: a.clone().lerp(b, 0.5), axis: b.sub(a).normalize()};
}
