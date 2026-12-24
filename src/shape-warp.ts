// A skin that follows a pull without being made anew: every point of the finished mesh keeps its place on the shape
// (which height, which way round, how far out; which span, which chord) and is put there again on the shape as it
// has become. Some microseconds where buildSkin takes milliseconds, at full detail; joints, fillets and openings are
// drawn afresh when the hand lets go (shape-edit.ts). Pure.
import * as T from 'three';
import type {BodyShape, CutShape, PartShape, ShellShape, WingPanel, WingShape} from './shape.js';
import {bodySkin, shellAxis, shellSkin, wingSkin, type BodySkin, type WingSkin} from './shape-skin.js';

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** What of a shape is not a matter of moving points: with another of these its skin has to be made. */
function pattern(shape: PartShape): unknown {
  if (shape.kind === 'body') {
    const {use, bay, intake, caps, sections, fillet, edges} = shape;
    return [
      'body',
      use,
      bay,
      intake,
      caps?.front && !!caps.front.face,
      caps?.rear && !!caps.rear.face,
      sections?.map(s => !!s.crease),
      fillet,
      edges
    ];
  }
  if (shape.kind === 'shell') return ['shell', shape.form];
  // A cover is made anew each time: how it lies depends on the hull.
  if (shape.kind === 'cover') return shape;
  if (shape.kind === 'cut') {
    const {panel, ...cut} = shape,
      {span: _s, root: _r, tip: _t, sweep: _w, thick: _k, ...form} = panel;
    return [cut, form];
  }
  const {span: _s, root: _r, tip: _t, sweep: _w, thick: _k, fill: _f, fillet: _e, ...rest} = shape;
  return rest;
}
export const canWarp = (from: PartShape, to: PartShape): boolean => same(pattern(from), pattern(to));

export interface Warp {
  /** Writes the points and their normals as they lie on `shape`. */
  to(shape: PartShape, position: Float32Array, normal: Float32Array): void;
}
type Stack = BodyShape | ShellShape;
const skinOf = (shape: Stack): BodySkin => (shape.kind === 'shell' ? shellSkin(shape) : bodySkin(shape)),
  axisOf = (shape: Stack): number => (shape.kind === 'shell' ? shellAxis(shape) : 0);
/** Heights that points keep to: the ends, a body's sections, a shell's plate or shoulder. */
function levels(shape: Stack, skin: BodySkin): number[] {
  const half = shape.length / 2,
    inner =
      shape.kind === 'body'
        ? skin.knots.map(k => k.y)
        : shape.form === 'interstage'
          ? [half - shape.inset, half - shape.inset]
          : shape.form === 'skirt'
            ? [-half + shape.inset, -half + shape.inset]
            : [-half + shape.inset, skin.y1];
  return [-half, ...inner, half];
}
/** Numbers per height: width, height, exponent, middle, and what they change by per metre. */
const ROW = 9;
class StackWarp implements Warp {
  /** Index of the height, for every point. */
  private readonly row: Uint32Array;
  /** Each height as a stretch between two levels and the share of it. */
  private readonly stretch: number[] = [];
  private readonly share: number[] = [];
  /** Place in the section: across and up in half widths; how far out (1: the skin). */
  private readonly u: Float32Array;
  private readonly v: Float32Array;
  private readonly rho: Float32Array;
  /** 1 a point of the outer skin, -1 of the inner one, 0 of anything else: its normal stays. */
  private readonly side: Int8Array;
  private readonly was: Float32Array;
  private readonly exponent: number[] = [];
  constructor(
    base: Stack,
    position: Float32Array,
    private readonly normal: Float32Array
  ) {
    const count = position.length / 3,
      skin = skinOf(base),
      axis = axisOf(base),
      at = levels(base, skin),
      known = new Map<number, number>();
    this.row = new Uint32Array(count);
    this.u = new Float32Array(count);
    this.v = new Float32Array(count);
    this.rho = new Float32Array(count);
    this.side = new Int8Array(count);
    this.was = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const y = position[3 * i + 1],
        key = Math.round(y * 5e3);
      let row = known.get(key);
      if (row === undefined) {
        known.set(key, (row = this.stretch.length));
        let k = at.length - 2;
        while (k > 0 && y < at[k]) k--;
        const run = at[k + 1] - at[k];
        this.stretch.push(k);
        this.share.push(run > 1e-6 ? (y - at[k]) / run : 0);
      }
      this.row[i] = row;
    }
    const rows = this.rows(base);
    for (let i = 0; i < this.stretch.length; i++) this.exponent.push(rows[i * ROW + 2]);
    const g = new Float32Array(3);
    for (let i = 0; i < count; i++) {
      const o = this.row[i] * ROW,
        w = rows[o],
        h = rows[o + 1],
        n = rows[o + 2],
        u = w > 1e-3 ? (2 * (position[3 * i] - axis - rows[o + 3])) / w : 0,
        v = h > 1e-3 ? (2 * (position[3 * i + 2] - rows[o + 4])) / h : 0;
      this.u[i] = u;
      this.v[i] = v;
      this.rho[i] = Math.pow(Math.pow(Math.abs(u), n) + Math.pow(Math.abs(v), n), 1 / n);
      gradient(rows, o, u, v, g);
      const along = g[0] * normal[3 * i] + g[1] * normal[3 * i + 1] + g[2] * normal[3 * i + 2];
      this.side[i] = this.rho[i] < 0.5 ? 0 : along > 0.8 ? 1 : along < -0.8 ? -1 : 0;
      this.was.set(g, 3 * i);
    }
  }
  private rows(shape: Stack): Float32Array {
    const skin = skinOf(shape),
      at = levels(shape, skin),
      half = shape.length / 2,
      step = Math.min(2e-3, shape.length * 1e-3),
      out = new Float32Array(this.stretch.length * ROW);
    for (let i = 0; i < this.stretch.length; i++) {
      const k = this.stretch[i],
        y = at[k] + this.share[i] * (at[k + 1] - at[k]),
        // Not across the end of a cap, where it closes to a point.
        up = Math.min(half - step, y + step),
        down = Math.max(-half + step, y - step),
        s = skin.at(y),
        a = skin.at(up),
        b = skin.at(down),
        run = up - down;
      out.set(
        [
          s.w,
          s.h,
          s.n,
          s.x,
          s.z,
          run > 0 ? (a.w - b.w) / run / s.w : 0,
          run > 0 ? (a.h - b.h) / run / s.h : 0,
          run > 0 ? (a.x - b.x) / run : 0,
          run > 0 ? (a.z - b.z) / run : 0
        ],
        i * ROW
      );
    }
    return out;
  }
  to(shape: PartShape, position: Float32Array, normal: Float32Array) {
    if (shape.kind !== 'body' && shape.kind !== 'shell') return;
    const rows = this.rows(shape),
      at = levels(shape, skinOf(shape)),
      heights = this.stretch.map((k, i) => at[k] + this.share[i] * (at[k + 1] - at[k])),
      axis = axisOf(shape),
      g = new Float32Array(3);
    for (let i = 0; i < this.row.length; i++) {
      const row = this.row[i],
        o = row * ROW,
        n = rows[o + 2],
        a = 3 * i;
      let u = this.u[i],
        v = this.v[i];
      if (n !== this.exponent[row] && u && v) {
        // As far out on the new outline as it was on the old one.
        const k = this.rho[i] / Math.pow(Math.pow(Math.abs(u), n) + Math.pow(Math.abs(v), n), 1 / n);
        u *= k;
        v *= k;
      }
      position[a] = rows[o + 3] + axis + (u * rows[o]) / 2;
      position[a + 1] = heights[row];
      position[a + 2] = rows[o + 4] + (v * rows[o + 1]) / 2;
      const side = this.side[i];
      let x = this.normal[a],
        y = this.normal[a + 1],
        z = this.normal[a + 2];
      if (side) {
        gradient(rows, o, u, v, g);
        x += side * (g[0] - this.was[a]);
        y += side * (g[1] - this.was[a + 1]);
        z += side * (g[2] - this.was[a + 2]);
        const l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
        x *= l;
        y *= l;
        z *= l;
      }
      normal[a] = x;
      normal[a + 1] = y;
      normal[a + 2] = z;
    }
  }
}
/** The outward unit normal of the outline through a place of a section. */
function gradient(rows: Float32Array, o: number, u: number, v: number, out: Float32Array) {
  const n = rows[o + 2];
  let x = u,
    z = v;
  if (n !== 2) {
    x = Math.sign(u) * Math.pow(Math.abs(u), n - 1);
    z = Math.sign(v) * Math.pow(Math.abs(v), n - 1);
  }
  x /= rows[o] || 1;
  z /= rows[o + 1] || 1;
  // Where the outline widens or moves with the height, its skin leans.
  const y = -(
      x * (rows[o + 7] + (u * rows[o] * rows[o + 5]) / 2) +
      z * (rows[o + 8] + (v * rows[o + 1] * rows[o + 6]) / 2)
    ),
    l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
  out[0] = x * l;
  out[1] = y * l;
  out[2] = z * l;
}

type Panelled = WingShape | CutShape;
const panel = (shape: Panelled): WingPanel => (shape.kind === 'cut' ? shape.panel : shape);
/** Out from the root in metres, the share of the span (0 … 1), aft of the nose in chords, over the chord plane. */
class WingWarp implements Warp {
  private readonly s: Float32Array;
  private readonly beyond: Float32Array;
  private readonly x: Float32Array;
  private readonly z: Float32Array;
  constructor(
    base: Panelled,
    position: Float32Array,
    private readonly normal: Float32Array
  ) {
    const count = position.length / 3,
      skin: WingSkin = wingSkin(base),
      {span, sweep} = panel(base),
      lean = Math.tan(sweep);
    this.s = new Float32Array(count);
    this.beyond = new Float32Array(count);
    this.x = new Float32Array(count);
    this.z = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const out = position[3 * i] - skin.origin.x,
        s = T.MathUtils.clamp(out / span, 0, 1),
        c = skin.chord(s);
      this.s[i] = s;
      this.beyond[i] = out - s * span;
      this.x[i] = 0.25 - (position[3 * i + 1] - skin.origin.y + out * lean) / c;
      this.z[i] = (position[3 * i + 2] - skin.origin.z) / (c * skin.thickness(s));
    }
  }
  to(shape: PartShape, position: Float32Array, normal: Float32Array) {
    if (shape.kind !== 'wing' && shape.kind !== 'cut') return;
    const skin = wingSkin(shape),
      {span, sweep} = panel(shape),
      lean = Math.tan(sweep);
    for (let i = 0; i < this.s.length; i++) {
      const s = this.s[i],
        c = skin.chord(s),
        out = s * span + this.beyond[i];
      position[3 * i] = skin.origin.x + out;
      position[3 * i + 1] = skin.origin.y - out * lean + (0.25 - this.x[i]) * c;
      position[3 * i + 2] = skin.origin.z + this.z[i] * c * skin.thickness(s);
    }
    normal.set(this.normal);
  }
}
/** Points in the part's own axes, as they lie on the skin of `base`. */
export const warpFrom = (base: PartShape, position: Float32Array, normal: Float32Array): Warp =>
  base.kind === 'body' || base.kind === 'shell'
    ? new StackWarp(base, position, normal)
    : base.kind === 'cover'
      ? {to: (_shape, p, n) => (p.set(position), n.set(normal))}
      : new WingWarp(base, position, normal);
