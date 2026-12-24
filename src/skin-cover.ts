// Covers: add-ons that lie on a hull and take its curve — a dorsal spine, an antenna blister, a cable duct, a strake.
// One sheet laid out along the hull's own surface: every point stands so high over the skin under it, along that
// skin's normal. Its edge ends just under the hull. Used by shape-mesh.ts. Pure geometry.
import * as T from 'three';
import type {CoverForm, CoverShape} from './shape.js';
import type {Lod} from './skin-foil.js';
import {Grid, ZONE, smooth, steps, type SkinVertex} from './skin-grid.js';
import {Hull, type HullBody} from './skin-hull.js';

interface Form {
  /** Height (0 … 1) across the cover: `u` from the middle line 0 to the edge 1. */
  across: (u: number) => number;
  /** Shares of the height and of the width a stretch `t` (0 … 1) from an end into its taper. */
  high: (t: number) => number;
  wide: (t: number) => number;
  /** Points from the middle to an edge, closer together where the section bends. */
  points: (n: number) => number[];
}
const FORMS: Record<CoverForm, Form> = {
  // A ridge that grows out of the hull: hollow at its foot, round on top, running out to a point.
  spine: {
    across: u => (0.5 + 0.5 * Math.cos(Math.PI * u)) ** 0.8,
    high: t => smooth(0, 1, t),
    wide: t => 0.05 + 0.95 * Math.sin((Math.PI / 2) * t) ** 0.8,
    points: n => steps(0, 1, n)
  },
  // A drop: round all over, its foot a short hollow.
  blister: {
    across: u => (1 - u ** 2.3) ** 0.72,
    high: t => Math.sqrt(1 - (1 - t) ** 2),
    wide: t => 0.02 + 0.98 * Math.sqrt(1 - (1 - t) ** 2),
    points: n => steps(0, Math.PI / 2, n).map(a => Math.sin(a))
  },
  // A flat lid with round shoulders, steep sides and a foot.
  duct: {
    across: u =>
      u < 0.62
        ? 1
        : u < 0.82
          ? 0.72 + 0.28 * Math.sqrt(1 - ((u - 0.62) / 0.2) ** 2)
          : u < 0.9
            ? 0.72 - ((u - 0.82) / 0.08) * 0.62
            : 0.1 * (1 - (u - 0.9) / 0.1),
    high: t => smooth(0, 1, t),
    wide: t => 0.72 + 0.28 * smooth(0, 1, t),
    points: n =>
      n > 7
        ? [0, 0.35, 0.62, 0.68, 0.74, 0.79, 0.82, 0.86, 0.9, 1]
        : n > 4
          ? [0, 0.62, 0.74, 0.82, 0.9, 1]
          : [0, 0.62, 0.82, 0.9, 1]
  },
  // A blade with a wide, hollow foot and a rounded edge.
  strake: {
    across: u => Math.min(1, 1.12 * Math.max(0, 1 - u) ** 2.6 * (1 + 0.6 * u)),
    high: t => t * (1.5 - 0.5 * t * t),
    wide: t => 0.08 + 0.92 * Math.sin((Math.PI / 2) * t) ** 0.8,
    points: n => steps(0, 1, n).map(t => t ** 1.7)
  }
};
/** How wide and high a cover is at `y` (its own axes, m), as shares of its full width and height. */
export function coverSection(shape: CoverShape, y: number): {wide: number; high: number} {
  const form = FORMS[shape.form],
    half = shape.length / 2,
    share = (left: number, taper: number) => (taper > 1e-6 ? Math.min(1, Math.max(0, left / taper)) : 1),
    front = share(half - y, shape.front),
    rear = share(y + half, shape.rear);
  return {
    wide: form.wide(front) * form.wide(rear),
    high: form.high(front) * form.high(rear)
  };
}
/** The hull under a cover as it is walked over: a point, its normal, and the way across from there. */
class Ground {
  private readonly hull: Hull | null;
  readonly lift: number;
  constructor(
    bodies: readonly HullBody[],
    private readonly base: number,
    lod: Lod
  ) {
    this.hull = bodies.length ? new Hull(bodies) : null;
    this.lift = this.hull ? 0.7 * this.hull.lip(lod) : 0;
  }
  private onto(p: T.Vector3): T.Vector3 {
    if (!this.hull) return p.setZ(this.base);
    const along = this.hull.along(p),
      at = this.hull.project(p);
    // Past the end of the hull the cover goes on as it lay there.
    return at.addScaledVector(this.hull.axis, along - this.hull.along(at));
  }
  normal(p: T.Vector3): T.Vector3 {
    return this.hull ? this.hull.normal(p) : new T.Vector3(0, 0, 1);
  }
  /** Straight under the cover's middle line at `y`. */
  middle(y: number): T.Vector3 {
    const p = new T.Vector3(0, y, this.base);
    // (The hull answers along its own radius: a few steps until that is straight below.)
    for (let k = 0; k < 6; k++) {
      const at = this.onto(p.clone());
      p.z = at.z;
    }
    return this.onto(p);
  }
  /** The points `ways` metres across (+X, each farther out than the last) from a point, along the skin. */
  across(from: T.Vector3, ways: readonly number[]): T.Vector3[] {
    const p = from.clone();
    let gone = 0;
    return ways.map(s => {
      const count = Math.ceil(Math.abs(s - gone) / 0.06);
      for (let k = 0; k < count; k++) {
        const n = this.normal(p),
          way = new T.Vector3(1, 0, 0).addScaledVector(n, -n.x).normalize();
        p.copy(this.onto(p.addScaledVector(way, (s - gone) / count)));
      }
      gone = s;
      return p.clone();
    });
  }
}
/** Lays the rows of a cover out over what is under it. */
function rowsOver(shape: CoverShape, bodies: readonly HullBody[], lod: Lod) {
  const form = FORMS[shape.form],
    half = shape.length / 2,
    ground = new Ground(bodies, -shape.height / 2, lod),
    us = form.points([12, 7, 4][lod]);
  /** A row across at `y`, from edge to edge; `extra`: so much farther out. */
  const across = (y: number, extra = 0): SkinVertex[] => {
    const {wide, high} = coverSection(shape, y),
      middle = ground.middle(y),
      up = ground.normal(middle),
      side = (hand: 1 | -1): SkinVertex[] => {
        const ways = us.map(u => (hand * u * wide * shape.width) / 2);
        return ground.across(middle, ways).map((foot, i) => {
          const n = ground.normal(foot),
            v = form.across(us[i]),
            // The foot leaves the skin square to it; what stands high stands up with the middle.
            out = n
              .clone()
              .lerp(up, 0.6 * v)
              .normalize();
          return {
            p: foot
              .clone()
              .addScaledVector(n, ground.lift)
              .addScaledVector(out, v * high * shape.height + extra),
            skin: [ways[i], y],
            ao: 0.8 + 0.2 * Math.min(1, (3 * v * high * shape.height) / Math.max(0.03, shape.height))
          };
        });
      };
    return [...side(-1).slice(1).reverse(), ...side(1)];
  };
  // Rows closer together in the tapers, and never far apart on a curved hull.
  return {half, ground, across, ys: rowsOf(shape, lod)};
}
/** The skin of a cover as it lies on its hull, as a surface: for the marks painted on it (marks.ts). */
export class LaidCover {
  /** How high (m) a mark is held over the skin: over the straps of a duct, which would cut its letters. */
  readonly over: number;
  private readonly ys: readonly number[];
  private readonly rows: readonly (readonly SkinVertex[])[];
  constructor(shape: CoverShape, bodies: readonly HullBody[], lod: Lod) {
    const {across, ys} = rowsOver(shape, bodies, lod);
    this.over = shape.form === 'duct' ? 0.0045 : 0;
    this.ys = ys;
    this.rows = ys.map(y => across(y));
  }
  /** The point at `y` along it, `s` metres (+X) across from its middle line, on the facets that are drawn. */
  point(y: number, s: number): T.Vector3 {
    const next = this.ys.findIndex(v => v > y),
      k = next < 0 ? this.ys.length - 2 : Math.max(0, next - 1),
      t = Math.min(1, Math.max(0, (y - this.ys[k]) / (this.ys[k + 1] - this.ys[k])));
    return on(this.rows[k], s).lerp(on(this.rows[k + 1], s), t);
  }
  normal(y: number, s: number): T.Vector3 {
    const e = 0.004;
    return this.point(y, s + e)
      .sub(this.point(y, s - e))
      .cross(this.point(y + e, s).sub(this.point(y - e, s)))
      .normalize();
  }
  /** Where on the skin a point of it is. */
  locate(p: T.Vector3): {y: number; s: number} {
    let y = p.y,
      s = this.nearest(p, y);
    // On a hull that narrows the skin leans: its points stand a little off their own `y`.
    for (let k = 0; k < 4; k++) {
      y += p.y - this.point(y, s).y;
      s = this.nearest(p, y);
    }
    return {y, s};
  }
  /** The place across at `y` that is nearest to a point. */
  private nearest(p: T.Vector3, y: number): number {
    const k = Math.max(
        1,
        this.ys.findIndex(v => v >= y)
      ),
      // Between two rows the skin across bends where either of them does.
      ways = [...this.rows[k - 1], ...this.rows[k]].map(v => v.skin?.[0] ?? 0).sort((a, b) => a - b),
      at = ways.map(s => this.point(y, s));
    let best = 0,
      least = Infinity;
    for (let i = 1; i < ways.length; i++) {
      const way = at[i].clone().sub(at[i - 1]),
        u = T.MathUtils.clamp(
          p
            .clone()
            .sub(at[i - 1])
            .dot(way) / Math.max(1e-12, way.lengthSq()),
          0,
          1
        ),
        off = at[i - 1].clone().addScaledVector(way, u).distanceTo(p);
      if (off < least) {
        least = off;
        best = T.MathUtils.lerp(ways[i - 1], ways[i], u);
      }
    }
    return best;
  }
}
/** The point of a row `s` metres across. */
function on(row: readonly SkinVertex[], s: number): T.Vector3 {
  let i = 1;
  while (i < row.length - 1 && (row[i].skin?.[0] ?? 0) < s) i++;
  const a = row[i - 1].skin?.[0] ?? 0,
    b = row[i].skin?.[0] ?? 0;
  return row[i - 1].p.clone().lerp(row[i].p, Math.min(1, Math.max(0, (s - a) / Math.max(1e-9, b - a))));
}
/** Which cover's model lies how: its marks follow it (a model's userData would not survive a clone). */
const lying = new WeakMap<T.Object3D, LaidCover>();
export const lieOn = (visual: T.Object3D, cover: LaidCover) => lying.set(visual, cover);
export const coverOf = (visual: T.Object3D): LaidCover | undefined => lying.get(visual);
/** How far from its middle line (m) a mark may reach at `y`: short of the edge, where the skin turns down. */
export const coverRoom = (shape: CoverShape, y: number): number =>
  (Math.abs(y) < shape.length / 2 ? coverSection(shape, y).wide : 0) *
  shape.width *
  (shape.form === 'strake' || shape.form === 'duct' ? 0.31 : 0.42);
/** Lays a cover on the bodies under it (flat, as its card shows it, without any). */
export function coverSheets(grid: Grid, shape: CoverShape, bodies: readonly HullBody[], lod: Lod) {
  const {half, ground, across, ys} = rowsOver(shape, bodies, lod);
  /** A row across with its two ends put under the hull's skin. */
  const sunk = (row: SkinVertex[]): SkinVertex[] => {
      const under = (v: SkinVertex): SkinVertex => {
        const n = ground.normal(v.p);
        return {...v, p: v.p.clone().addScaledVector(n, -ground.lift - 0.012), n, ao: 0.7};
      };
      return [under(row[0]), ...row, under(row[row.length - 1])];
    },
    rows = ys.map(y => sunk(across(y)));
  // The two ends close down into the hull: a taper runs in under the skin, a blunt end has a wall.
  const down = (row: SkinVertex[], y: number): SkinVertex[] => {
    const {high} = coverSection(shape, y),
      out = Math.sign(y) * 0.03 * (1 - high),
      n = ground.normal(ground.middle(y));
    return row.map(v => {
      const foot = v.p.clone().addScaledVector(n, -(high * shape.height + ground.lift + 0.02));
      foot.y += out;
      return {...v, p: foot};
    });
  };
  rows.push(down(rows[rows.length - 1], half));
  rows.unshift(down(rows[0], -half));
  grid.sheet(rows, ZONE.fillet, true);
  if (lod < 2) fittings(grid, shape, (y, extra) => sunk(across(y, extra)), lod);
}
function rowsOf({length, front, rear, form}: CoverShape, lod: Lod): number[] {
  const half = length / 2,
    taper = [10, 6, 3][lod],
    barrel = Math.max(1, Math.round((length - front - rear) / [0.25, 0.5, 1.2][lod])),
    ease = (t: number) => (form === 'strake' ? t : 1 - Math.cos((Math.PI / 2) * t)),
    out = [
      ...(rear > 0.01 ? steps(0, 1, taper).map(t => -half + rear * ease(t)) : [-half]),
      ...steps(-half + rear, half - front, barrel).slice(1),
      ...(front > 0.01
        ? steps(1, 0, taper)
            .slice(1)
            .map(t => half - front * ease(t))
        : [])
    ];
  return out.filter((y, i) => !i || y - out[i - 1] > 1e-4);
}
/** What shows that somebody has built it: straps over a duct, a joint every metre or so on a spine. */
function fittings(
  grid: Grid,
  shape: CoverShape,
  across: (y: number, extra: number) => SkinVertex[],
  lod: Lod
) {
  const from = -shape.length / 2 + shape.rear,
    to = shape.length / 2 - shape.front,
    strip = (y: number, wide: number, high: number, zone: number) => {
      const row = (dy: number, up: number) => across(y + dy, up).map(v => ({...v, ao: 0.9}));
      grid.sheet(
        [row(-wide / 2, -0.002), row(-wide / 2, high), row(wide / 2, high), row(wide / 2, -0.002)],
        zone,
        true
      );
    };
  if (shape.form === 'duct') {
    const count = Math.max(2, Math.round((to - from) / 0.7) + 1);
    if (to - from > 0.1)
      for (const y of steps(from + 0.03, to - 0.03, count - 1)) strip(y, 0.03, 0.004, ZONE.band);
  } else if (shape.form === 'spine' && lod === 0) {
    const count = Math.floor((to - from) / 1.2);
    for (let i = 1; i <= count; i++) strip(from + ((to - from) * i) / (count + 1), 0.006, 0.0008, ZONE.cove);
  }
}
