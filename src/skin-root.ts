// How a wing stands on a body: the fillet round its root and the belly fairing (or the wing box on top) that two
// wings of a pair share. Used by skin-wing.ts. Pure geometry.
import * as T from 'three';
import type {WingShape} from './shape.js';
import {wingSkin, type WingSkin} from './shape-skin.js';
import {
  LEADING,
  besideRoot,
  contour,
  normalAt,
  ordered,
  tipLength,
  type Lod,
  type Place
} from './skin-foil.js';
import {spoilerRun} from './skin-spoiler.js';
import {Grid, ZONE, bolt, smooth, steps, type SkinVertex} from './skin-grid.js';
import type {Beside} from './skin-blend.js';
import {Hull, edgeOf, type HullBody} from './skin-hull.js';

// --- Roots ----------------------------------------------------------------------------------------------------
export interface Root {
  /** Span fraction at which each place of the contour leaves the hull, and where its skin begins. */
  cross: number[];
  start: number[];
  hull: Hull;
  fillet: number[];
}
/** Where a line along the span through a place leaves the hull; null where it is never inside. */
function leaves(skin: WingSkin, hull: Hull, {x, side}: Place): number | null {
  const {span, root} = skin.panel,
    out = (s: number) => hull.outside(skin.point(s, x, side)),
    low = -Math.min(1, (0.9 * root) / span),
    high = Math.min(0.6, (1.2 * root) / span),
    scan = steps(low, high, 28);
  let inside: number | null = null;
  for (const s of scan) {
    if (out(s) < 0) inside = s;
    else if (inside !== null) {
      let a = inside,
        b = s;
      for (let k = 0; k < 16; k++) {
        const m = (a + b) / 2;
        if (out(m) < 0) a = m;
        else b = m;
      }
      return b;
    }
  }
  return null;
}
/**
 * The blister that carries a low wing's roots together under the belly, or a high wing's over the top: from the
 * middle of that side out to the root, along the root chord and beyond. None for a wing that stands at mid height
 * or across (a fin).
 */
function fairing(skin: WingSkin, shape: WingShape, hull: Hull, lod: Lod) {
  const {root} = skin.panel,
    out = hull.direction(skin.point(0, 0.4)),
    // The hull's pole on the side the wing stands toward, square to its axis.
    // (An axis of the hull's own, so that the two wings of a pair have the same whatever their dihedral.)
    pole = hull.upright(out);
  const angle = Math.acos(Math.min(1, out.dot(pole)));
  if (angle > 1.12) return;
  const at = hull.project(skin.point(0, 0.4)),
    radius = hull.radius(at),
    bottom = hull.radius(hull.around(hull.along(at), 0, pole, out)),
    height = bottom + hull.radius(hull.around(hull.along(at), Math.PI, pole, out)),
    // Clear of the root and of the fillet on the side away from the pole.
    edge = Math.min(1.5, angle + (0.5 * skin.thickness(0) * root + 1.5 * shape.fillet + 0.1) / radius),
    side = hull.radius(hull.around(hull.along(at), edge, pole, toward(hull, pole, out)));
  hull.blister = {
    lip: hull.lip(lod),
    wide: side * Math.sin(edge),
    deep: bottom + Math.min(0.1 * height, 0.16 * root),
    front: hull.along(skin.point(0, 0)) + 0.04 * root,
    rear: hull.along(skin.point(0, 1)) - 0.02 * root,
    fadeRear: 0.46 * root,
    fadeFront: 0.42 * root,
    pole,
    edge
  };
}
/** Square to the pole, on the side the wing stands. */
const toward = (hull: Hull, pole: T.Vector3, out: T.Vector3): T.Vector3 =>
  out
    .clone()
    .addScaledVector(pole, -out.dot(pole))
    .addScaledVector(hull.axis, -out.dot(hull.axis))
    .normalize();
/** The blister's skin on this wing's side of the pole; its mirror image is the other wing's. */
export function fairingSheet(grid: Grid, skin: WingSkin, hull: Hull, lod: Lod) {
  const b = hull.blister;
  if (!b) return;
  const side = toward(hull, b.pole, hull.direction(skin.point(0, 0.4))),
    // Its sheets are as wide as the hull's.
    panels = 2 * Math.PI * Math.max(b.wide, b.deep),
    along = [40, 20, 11][lod],
    round = [26, 14, 8][lod],
    // Just inside the blister's edge, and that edge once more. Closer together at the ends, where it curves.
    inside = 0.008,
    low = b.rear - b.fadeRear + inside,
    high = b.front + b.fadeFront - inside,
    ys = steps(0, 1, along).map(
      t => low + (high - low) * (t - (0.9 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI))
    ),
    shares = steps(0, 1, round),
    rows = [ys[0], ...ys, ys[along]].map((y, row) => {
      let girth = 0;
      const points = [...shares, 1].map(t => hull.around(y, t * 0.985 * edgeOf(b, y), b.pole, side)),
        whole = points.reduce((sum, p, i) => sum + (i ? p.distanceTo(points[i - 1]) : 0), 0);
      return points.map((p, k): SkinVertex => {
        if (k) girth += p.distanceTo(points[k - 1]);
        const n = hull.normal(p),
          rim = row === 0 || row === along + 2 || k === round + 1,
          // It stands a finger's breadth off the hull along its edge (Blister.lip), with a rim turned down to it.
          v = p.clone().addScaledVector(n, rim ? -b.lip - 0.008 : 0);
        return {
          p: v,
          n,
          skin: [girth, y],
          girth: panels,
          seam: rim ? [0, 0] : [whole - girth, Math.min(y - low, high - y)]
        };
      });
    });
  // Which way round is outward depends on the wing's side of the body: ask the sheet's own middle.
  const row = rows[along >> 1],
    next = rows[(along >> 1) + 1],
    k = round >> 1,
    face = next[k].p
      .clone()
      .sub(row[k].p)
      .cross(row[k + 1].p.clone().sub(row[k].p));
  const turned = face.dot(row[k].n ?? face) < 0;
  grid.sheet(rows, ZONE.fillet, turned);
  // A flange all round its edge, screwed to the hull.
  const brim = [ys[0] - inside, ...ys, ys[along] + inside].map(y =>
      hull.around(y, edgeOf(b, y), b.pole, side)
    ),
    broad = Math.min(0.13, 0.03 + 0.02 * b.wide),
    high_ = b.lip + 0.004,
    // Square to the edge, away from the blister; at the ends the edge runs straight across the hull's middle.
    square = (i: number, n: T.Vector3) =>
      (i === 0
        ? side.clone()
        : i === brim.length - 1
          ? side.clone().negate()
          : brim[i + 1]
              .clone()
              .sub(brim[i - 1])
              .normalize()
      )
        .cross(n)
        .normalize(),
    middle = brim.length >> 1,
    way = square(middle, hull.normal(brim[middle])).dot(b.pole) < 0 ? 1 : -1;
  grid.sheet(
    [
      [broad, -0.012, 0],
      [broad, high_ - 0.004, 0.006],
      [broad - 0.004, high_, 0.01],
      [0, high_, broad],
      [-0.6 * broad, high_ + 0.002, broad]
    ].map(([out, up, from]) =>
      brim.map((p, i): SkinVertex => {
        const n = hull.normal(p),
          away = square(i, n).multiplyScalar(way),
          q = hull.project(p.clone().addScaledVector(away, out)),
          own = hull.normal(q);
        return {p: q.addScaledVector(own, up), n: from ? own : away, seam: [from, 9]};
      })
    ),
    ZONE.fillet,
    turned
  );
}
/** Finds how the wing meets its hull; null where it does not stand on it all round. */
function findRoot(
  skin: WingSkin,
  shape: WingShape,
  hull: Hull,
  line: readonly Place[],
  limit: number
): Root | null {
  const cross: number[] = [];
  for (const place of line) {
    const s = leaves(skin, hull, place);
    if (s === null) return null;
    cross.push(s);
  }
  const widest = Math.max(...cross);
  if (widest > limit - 1e-3) return null;
  const fillet = line.map(({x}) => {
      // Wider toward the trailing edge, where the flow needs it, and a tongue ahead of the nose.
      const tongue = x < 0.08 ? 0.7 * (1 - x / 0.08) ** 2 : 0;
      return shape.fillet * (1 + 0.9 * x * x + tongue);
    }),
    start = cross.map((s, i) => s + Math.min(fillet[i] / shape.span, (limit - s) * 0.85));
  return {cross, start, hull, fillet};
}
/** The fillet's curve at one place round the root: from the hull (b) by way of h into the wing's skin (q). */
export interface FilletCurve {
  b: T.Vector3;
  h: T.Vector3;
  q: T.Vector3;
  nb: T.Vector3;
  nq: T.Vector3;
  under: T.Vector3;
  /** Its place in the wing's chord. */
  x: number;
}
export const onFillet = ({b, h, q}: FilletCurve, t: number): T.Vector3 =>
  b
    .clone()
    .multiplyScalar((1 - t) ** 2)
    .addScaledVector(h, 2 * t * (1 - t))
    .addScaledVector(q, t * t);
export function filletCurves(skin: WingSkin, root: Root, line: readonly Place[], lod: Lod): FilletCurve[] {
  const {hull} = root,
    aft = new T.Vector3(0, -1, 0),
    lip = 0.7 * hull.lip(lod),
    ring: FilletCurve[] = [];
  // Behind the trailing edge the fillet runs out to a point on the hull: its upper and its lower side meet in one
  // edge that sweeps aft from the wing's own.
  const onHull = (p: T.Vector3) => hull.held(hull.project(p)),
    feet = line.map((place, i) => {
      const h = skin.point(root.cross[i], place.x, place.side),
        nh = hull.normal(h),
        n = normalAt(skin, root.start[i], place),
        d = n.addScaledVector(nh, -n.dot(nh)).normalize(),
        back = aft.clone().addScaledVector(nh, -aft.dot(nh)).normalize(),
        tail = smooth(0.62, 1, place.x);
      return {
        i,
        root: h,
        q: skin.point(root.start[i], place.x, place.side),
        b: onHull(
          h
            .clone()
            .addScaledVector(d, root.fillet[i] * (1 - tail))
            .addScaledVector(back, 1.5 * root.fillet[i] * tail)
        )
      };
    });
  // An even line on the hull, round the toe too, where the section turns within a few places.
  for (let pass = 0; pass < 8; pass++) {
    const before = feet.map(f => f.b);
    for (let k = 1; k + 1 < feet.length; k++)
      feet[k].b = onHull(
        before[k]
          .clone()
          .multiplyScalar(2)
          .add(before[k - 1])
          .add(before[k + 1])
          .multiplyScalar(0.25)
      );
  }
  for (const {i, root: h, q, b} of feet) {
    const nb = hull.normal(b);
    // It ends a few millimetres over the hull, more than the facets of the two skins differ: a clean edge.
    b.addScaledVector(nb, lip);
    // The curve leaves the hull in its tangent plane and runs into the wing along the span: its control point is
    // where the wing's line through the root meets that plane.
    const inward = h.clone().sub(q),
      down = inward.dot(nb),
      reach = Math.abs(down) > 1e-6 ? b.clone().sub(q).dot(nb) / down : 1,
      out = b.clone().sub(h).normalize();
    ring.push({
      b,
      h: q.clone().addScaledVector(inward, Math.min(1.25, Math.max(0.15, reach))),
      q,
      nb,
      nq: normalAt(skin, root.start[i], line[i]),
      // The rim, turned down into the hull's skin.
      under: b
        .clone()
        .addScaledVector(out, 0.003)
        .addScaledVector(nb, -lip - 0.01),
      x: line[i].x
    });
  }
  return ring;
}
/**
 * The fillet's curves with more of them where they stand far apart. On the wing's skin the new ones lie on the straight line
 * between their neighbours, as its facets do; on the hull they follow the bend of the line.
 */
function between(curves: readonly FilletCurve[], hull: Hull, lod: Lod): FilletCurve[] {
  const lip = 0.7 * hull.lip(lod),
    bend = (key: 'b' | 'h', i: number, t: number): T.Vector3 => {
      const at = (k: number) => curves[Math.min(curves.length - 1, Math.max(0, k))][key],
        [p, q, r, s] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      return new T.CatmullRomCurve3([p, q, r, s], false, 'centripetal').getPoint((1 + t) / 3);
    };
  return curves.flatMap((c, i) => {
    const next = curves[i + 1];
    if (!next) return [c];
    const count = Math.min(6, Math.ceil(c.b.distanceTo(next.b) / 0.07));
    return Array.from({length: count || 1}, (_, k): FilletCurve => {
      if (!k) return c;
      const t = k / count,
        foot = hull.project(bend('b', i, t)),
        nb = hull.normal(foot),
        b = foot.addScaledVector(nb, lip);
      return {
        b,
        h: bend('h', i, t),
        q: c.q.clone().lerp(next.q, t),
        nb,
        x: c.x + (next.x - c.x) * t,
        nq: c.nq.clone().lerp(next.nq, t).normalize(),
        under: b.clone().add(c.under.clone().sub(c.b).lerp(next.under.clone().sub(next.b), t))
      };
    });
  });
}
/** Width (m) of the strip a fillet so wide laps over the hull with. */
export const LAP = (wide: number): number => Math.min(0.06, 0.012 + 0.12 * wide);
/** The fillet: from the hull's skin round into the wing's, all round the root. */
export function filletSheet(grid: Grid, skin: WingSkin, root: Root, line: readonly Place[], lod: Lod) {
  const wide = Math.max(...root.fillet),
    // A wide one curves in full view, and the craft's lines run across it: more points both ways.
    rows = lod ? [8, 5, 3][lod] : Math.min(16, 8 + Math.floor(wide / 0.05)),
    curves = filletCurves(skin, root, line, lod),
    round = ordered(skin, lod ? curves : between(curves, root.hull, lod));
  let foot = 0;
  const run = round.map(({b}, i) => (foot += i ? b.distanceTo(round[i - 1].b) : 0)),
    sheet = steps(0, 1, rows).map(t =>
      round.map((curve, i): SkinVertex => {
        const p = onFillet(curve, t),
          {b, nb, nq} = curve;
        return {
          p,
          ...(t === 0 && {n: nb}),
          ...(t === 1 && {n: nq}),
          // From the edge on the hull, and along it.
          skin: [p.distanceTo(b), run[i]],
          seam: [LAP(wide) + p.distanceTo(b), 9],
          // Darkest in the hollow; open at the hull, where the body's own skin goes on.
          ao:
            1 -
            (1 - besideRoot(0, 0.5 * Math.max(0.12, 1.2 * root.fillet[Math.floor(line.length / 2)]))) *
              smooth(0, 0.7, t)
        };
      })
    );
  // It runs out into a flat strip that laps over the hull and is screwed down; its edge is let down into the skin.
  const lap = LAP(wide),
    lift = 1.05 * root.hull.lip(lod),
    /** The strip at a distance from the fillet's own edge, `up` over the hull. */
    beyond = (far: number, up: number, seam: number) =>
      round.map(({b, under, nb}, i): SkinVertex => {
        const away = under.clone().sub(b);
        away.addScaledVector(nb, -away.dot(nb)).normalize();
        const p = root.hull.project(b.clone().addScaledVector(away, far)),
          n = root.hull.normal(p);
        p.addScaledVector(n, up);
        return {...sheet[0][i], p, n, seam: [seam, 9]};
      });
  sheet[0] = sheet[0].map(v => ({...v, seam: [lap, 9] as const}));
  sheet.unshift(
    beyond(lap, -0.01, 0),
    beyond(lap, lift, 0.004),
    ...(lod > 1 ? [] : [beyond(lap / 2, lift, lap / 2)])
  );
  // The bare sheath of the leading edge runs on into the fillet and ends there, round the curve of the root.
  const front = round.map(({x}) => x <= LEADING + 1e-9),
    nose = [front.indexOf(true), front.lastIndexOf(true)],
    end = sheet.length - 1 - rows + Math.ceil(0.45 * rows),
    part = (from: number, to: number, left: number, right: number, zone: number) => {
      if (right > left)
        grid.sheet(
          sheet.slice(from, to + 1).map(row => row.slice(left, right + 1)),
          zone
        );
    };
  part(0, end, 0, round.length - 1, ZONE.fillet);
  part(end, sheet.length - 1, 0, nose[0], ZONE.fillet);
  part(end, sheet.length - 1, nose[0], nose[1], ZONE.leading);
  part(end, sheet.length - 1, nose[1], round.length - 1, ZONE.fillet);
  // The thin edge itself, between the two sides.
  const back = new T.Vector3(0, -1, 0);
  grid.sheet(
    sheet.map(row => [row[row.length - 1], row[0]].map(v => ({...v, n: back}))),
    ZONE.fillet
  );
}

/**
 * The root shoe of a rocket's fin: a flange bolted to the stage, a collar up the fin's sides, a thin gap round it.
 */
export function shoeSheets(grid: Grid, skin: WingSkin, root: Root, line: readonly Place[], lod: Lod) {
  const {hull} = root,
    size = Math.min(1.4, Math.max(0.6, skin.panel.root / 1.4)),
    flange = 0.085 * size,
    high = Math.max(0.009 * size, hull.lip(lod)),
    aft = new T.Vector3(0, -1, 0),
    // Round the section, with a quarter turn at each side of the blunt trailing edge.
    feet: {h: T.Vector3; d: T.Vector3}[] = [],
    add = (i: number, out: T.Vector3) => {
      const h = skin.point(root.cross[i], line[i].x, line[i].side),
        nh = hull.normal(h);
      feet.push({h, d: out.addScaledVector(nh, -out.dot(nh)).normalize()});
    },
    normal = (i: number) => normalAt(skin, root.cross[i], line[i]),
    last = line.length - 1,
    fan = [5, 3, 2][lod];
  for (let k = fan; k > 0; k--)
    add(
      0,
      normal(0)
        .lerp(aft, k / fan)
        .normalize()
    );
  for (let i = 0; i <= last; i++) add(i, normal(i));
  for (let k = 1; k <= fan; k++)
    add(
      last,
      normal(last)
        .lerp(aft, k / fan)
        .normalize()
    );
  const round = ordered(skin, feet),
    at = (d: number, up: number, ao = 1): SkinVertex[] =>
      round.map(f => {
        const p = hull.project(f.h.clone().addScaledVector(f.d, d));
        return {p: p.addScaledVector(hull.normal(p), up), ao, seam: [9, 9]};
      }),
    collar = 0.034 * size,
    bevel = 0.004;
  grid.sheet([at(flange, -0.012), at(flange, high - bevel), at(flange - bevel, high)], ZONE.fillet);
  grid.sheet([at(flange - bevel, high), at(0.02, high, 0.85), at(0.013, high + 0.005, 0.8)], ZONE.fillet);
  grid.sheet(
    [
      at(0.013, high + 0.005, 0.8),
      at(0.011, high + collar - bevel),
      at(0.008, high + collar),
      at(0.0035, high + collar - 0.001)
    ],
    ZONE.fillet
  );
  // The seal: dark, sunk between the collar and the fin.
  grid.sheet([at(0.0035, high + collar - 0.001, 0.4), at(-0.004, high + collar - 0.008, 0.3)], ZONE.cove);
  if (lod > 1) return;
  // Two rows of bolts, one between the other's.
  for (const [row, d] of [flange * 0.76, flange * 0.42].entries()) {
    if (lod && row) break;
    const path = at(d, high).map(v => v.p),
      pitch = 0.075 * size;
    let left = pitch * (0.35 + 0.5 * row);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i],
        length = a.distanceTo(b);
      for (; left < length; left += pitch) {
        const p = a.clone().lerp(b, left / length);
        bolt(grid, p, hull.normal(p), 0.0095 * size, 0.007 * size);
      }
      left -= length;
    }
  }
}
/** How far (m) the seat of a turning fin reaches beside it; its flange twice as far, and three times ahead. */
export const seatWidth = (skin: WingSkin): number =>
  Math.min(0.4, Math.max(0.03, 1.1 * skin.thickness(0) * skin.panel.root));
/**
 * The seat of a rocket's fin that turns as a whole: a streamlined block on the stage, bolted down by a flange, with a flat top
 * the fin turns over. Gives the span fraction the fin itself begins at; 0 where there is no seat.
 */
export function seatSheets(
  grid: Grid,
  skin: WingSkin,
  bodies: readonly HullBody[],
  line: readonly Place[],
  lod: Lod
): number {
  const hull = new Hull(bodies),
    {span, root} = skin.panel,
    cross = line.map(place => leaves(skin, hull, place)).filter(s => s !== null);
  if (cross.length < line.length) return 0;
  const high = 0.075 * root,
    low = Math.max(...cross),
    top = low + high / span,
    wide = seatWidth(skin),
    lip = hull.lip(lod),
    xs = steps(0, 1, [14, 8, 4][lod]),
    turn = steps(0, Math.PI / 2, [7, 4, 2][lod]),
    /** Round the fin's section at a height, `d` clear of it, drawn out ahead of it and behind; `flat`: only its middle line. */
    outline = (s: number, d: number, flat = false): T.Vector3[] => {
      const middle = (x: number) => skin.point(s, x, 1).lerp(skin.point(s, x, -1), 0.5),
        across = skin
          .point(s, 0.4, 1)
          .sub(skin.point(s, 0.4, -1))
          .normalize(),
        half = (x: number) => 0.5 * skin.point(s, x, 1).distanceTo(skin.point(s, x, -1)),
        at = (x: number, along: number, out: number) =>
          middle(x)
            .add(new T.Vector3(0, along, 0))
            .addScaledVector(across, flat ? 0 : out),
        oneSide = (way: number) => [
          ...turn.map(t => at(0, 1.6 * d * Math.cos(t), way * (half(0.02) + d) * Math.sin(t))),
          ...xs.slice(1, -1).map(x => at(x, 0, way * (half(x) + d))),
          ...turn.map(t => at(1, -1.3 * d * Math.sin(t), way * (half(1) + d) * Math.cos(t)))
        ];
      return [...oneSide(1), ...oneSide(-1).reverse().slice(1)];
    },
    onHull = (d: number, up: number): T.Vector3[] =>
      outline(low, d).map(p => {
        const q = hull.project(p);
        return q.addScaledVector(hull.normal(q), up);
      }),
    // From the flange up a hollow foot into the side, over a rounded edge onto the top.
    row = (d: number, share: number, ao: number): SkinVertex[] => {
      const foot = onHull(d, lip + 0.012),
        head = outline(top, d);
      return foot.map((p, i) => ({p: p.lerp(head[i], share), ao, seam: [9, 9]}));
    },
    plain = (points: readonly T.Vector3[], ao = 1): SkinVertex[] => points.map(p => ({p, ao, seam: [9, 9]})),
    hand = skin.panel.hand === 1,
    foot = row(1.12 * wide, 0, 0.8),
    side = [
      foot,
      ...(lod > 1
        ? [row(0.75 * wide, 0.3, 0.9)]
        : [row(0.95 * wide, 0.06, 0.8), row(0.82 * wide, 0.18, 0.85), row(0.74 * wide, 0.36, 0.95)]),
      row(0.64 * wide, 0.9, 1),
      ...(lod > 1 ? [] : [row(0.61 * wide, 0.975, 1)]),
      row(0.52 * wide, 1, 1)
    ];
  grid.sheet([plain(onHull(2 * wide, -0.012)), plain(onHull(2 * wide, lip + 0.008))], ZONE.fillet, !hand);
  grid.sheet(
    [plain(onHull(2 * wide, lip + 0.008)), plain(onHull(1.96 * wide, lip + 0.012)), foot],
    ZONE.fillet,
    !hand
  );
  grid.sheet(side, ZONE.fillet, !hand);
  // The top, darker under the fin.
  grid.sheet(
    [side[side.length - 1], row(0.12 * wide, 1, 0.55), plain(outline(top, 0, true), 0.3)],
    ZONE.fillet,
    !hand
  );
  if (lod < 2) {
    const path = onHull(1.55 * wide, lip + 0.012),
      pitch = Math.max(0.07, 0.55 * wide);
    let left = pitch / 2;
    for (let i = 1; i < path.length; i++) {
      const length = path[i].distanceTo(path[i - 1]);
      for (; left < length; left += pitch) {
        const p = path[i - 1].clone().lerp(path[i], left / length);
        bolt(grid, p, hull.normal(p), 0.075 * wide, 0.05 * wide);
      }
      left -= length;
    }
  }
  return top + Math.max(0.008, 0.06 * wide) / span;
}
/** The wing a strake runs into, and how that stands on the craft. */
export interface Behind extends Beside {
  on: Footing;
}
/** What a wing's root meets (shape-mesh.ts SkinSurroundings). */
export interface Footing {
  bodies?: readonly HullBody[];
  paired?: boolean;
  /** The first of the bodies is a fairing made for this joint: the fillet stays small on it. */
  bullet?: boolean;
  /** The wing this winglet is bent out of. */
  bend?: Beside;
  /** The wing whose leading edge this strake runs into. */
  behind?: Behind;
  /** The winglet that is bent out of this wing's tip. */
  folded?: WingShape;
  /** The root stands in a bolted shoe instead of a fillet: a rocket's fin. */
  shoe?: boolean;
}
const spoilerFronts = (shape: WingShape): number[] => {
  const run = spoilerRun(shape, 0);
  return run ? [run.fore, run.aft] : [];
};
/** How a wing stands on its hull: the places round its section, and where they leave the hull and its fillet. */
export function standing(shape: WingShape, {bodies = [], paired, shoe, bullet}: Footing, lod: Lod) {
  const skin = wingSkin(shape),
    line = contour(
      [18, 11, 7][lod],
      [...shape.cuts.map(c => 1 - c.chord), ...spoilerFronts(shape)],
      shape.section
    ),
    hull = bodies.length && !shape.moves ? new Hull(bodies) : null,
    // The fillet takes at most half of the innermost control surface.
    inner = shape.cuts.reduce((least, c) => Math.min(least, (c.from + c.to) / 2), 1),
    limit = Math.min(1 - tipLength(shape) / shape.span, inner);
  let root: Root | null = null;
  const own =
    bullet && bodies.length
      ? {...shape, fillet: Math.min(shape.fillet, 0.45 * bodies[0].shape.front.w)}
      : shape;
  if (hull) {
    if (paired) fairing(skin, shape, hull, lod);
    root = findRoot(skin, own, hull, line, limit) ?? retry(skin, own, hull, line, limit);
    if (root && (shoe || shape.fillet <= 0.004)) root.start = root.cross;
  }
  return {line, hull, root};
}
/**
 * The span fraction from which control surfaces are free of the fillet: they are drawn from there, so that they
 * move clear of the body, whatever part of the span they are reckoned with.
 */
export function rootClear(shape: WingShape, on: Footing): number {
  if (!shape.cuts.length) return 0;
  // Clear at every level of detail: the coarser ones stand off the hull a little farther.
  const lods: Lod[] = [0, 1, 2],
    ends = lods.flatMap(lod => standing(shape, on, lod).root?.start ?? []);
  return ends.length ? Math.max(...ends) + 0.012 / shape.span : 0;
}
/** Without the blister, or with a smaller fillet, where the first try does not close. */
function retry(
  skin: WingSkin,
  shape: WingShape,
  hull: Hull,
  line: readonly Place[],
  limit: number
): Root | null {
  if (!hull.blister) return null;
  hull.blister = null;
  return findRoot(skin, shape, hull, line, limit);
}
