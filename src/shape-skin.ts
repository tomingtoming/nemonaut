// The surfaces of shapes (shape.ts), as functions of the shape alone: the skin of a body and the skin of a
// wing panel, in the part's own axes with the datum in the middle of the bounding box. Placement, the figures
// (shape-spec.ts), re-seating (reshape.ts) and the meshes (shape-mesh.ts) all read the same functions, so what is
// drawn, touched and flown agrees. Skins are kept per shape object. No catalogue import.
import * as T from 'three';
import type {
  BodyEnd,
  BodyShape,
  CoverShape,
  Cut,
  CutShape,
  EdgeLine,
  PartShape,
  Section,
  ShellShape,
  Slope,
  Station,
  WingPanel,
  WingShape
} from './shape.js';
import {Bow, camber} from './skin-bow.js';

/** A cross-section at a height of a body, with its centre [x, z] in the part's axes. */
export interface SectionAt extends Section {
  x: number;
  z: number;
}
/** A place on a body's skin that keeps its meaning when the body changes (see BodySkin.locate). */
export interface SkinPlace {
  /** Height as a fraction of the length, 0 the rear end … 1 the front end. */
  t: number;
  /** Direction round the section, in halves of its width and height: 0 toward +Z, a quarter turn toward +X. */
  angle: number;
  /** Distance (m) outside the skin along the section's plane; negative inside. */
  out: number;
}
/** Half the thickness (m) of a wing's trailing edge. */
const TRAILING = 0.002;
/** The section at a cap's very tip is this small (m), not zero: directions round it stay defined. */
const TIP = 1e-4;
/** How far (rad) from an edge along a body the skin beside it is drawn in. */
const BESIDE = 0.6;
/**
 * The four edges of a section (left, right, bottom, top) in place of its size and centre: what runs between two
 * sections is drawn edge by edge, so that no edge leaves the box of the two, however they are shifted.
 */
export type Edges = readonly [left: number, right: number, bottom: number, top: number];
export const toEdges = ({w, h, x, z}: Slope): Edges => [x - w / 2, x + w / 2, z - h / 2, z + h / 2];
export const fromEdges = ([left, right, bottom, top]: Edges): Slope => ({
  w: right - left,
  h: top - bottom,
  x: (left + right) / 2,
  z: (bottom + top) / 2
});
/** Limits a Hermite end slope so that the curve never leaves the interval between its two values. */
function monotone(slope: number, chord: number): number {
  if (slope * chord <= 0) return 0;
  return Math.sign(chord) * Math.min(Math.abs(slope), 3 * Math.abs(chord));
}
const limited = (slope: Slope, chord: Slope): Slope => {
  const own = toEdges(slope),
    [left, right, bottom, top] = toEdges(chord);
  return fromEdges([
    monotone(own[0], left),
    monotone(own[1], right),
    monotone(own[2], bottom),
    monotone(own[3], top)
  ]);
};
/** A section the skin passes through, at its height. */
export interface Knot {
  y: number;
  section: SectionAt;
  crease: boolean;
}
/** The harmonic mean, edge by edge: no overshoot, and level where the two turn back on one another. */
const between = (a: Slope, b: Slope): Slope => {
  const mean = (m: number, n: number) => (m * n <= 0 ? 0 : (2 * m * n) / (m + n)),
    [p, q] = [toEdges(a), toEdges(b)];
  return fromEdges([mean(p[0], q[0]), mean(p[1], q[1]), mean(p[2], q[2]), mean(p[3], q[3])]);
};
export class BodySkin {
  readonly kind = 'body';
  /** The datum, from the middle of the rear section as the shape gives it. */
  readonly middle: readonly [number, number];
  readonly size: readonly [number, number, number];
  /** Heights between which the section runs from the rear to the front one; beyond them are the caps. */
  readonly y0: number;
  readonly y1: number;
  private readonly rear: SectionAt;
  private readonly front: SectionAt;
  /** Every section the skin passes through, from the rear one to the front one. */
  readonly knots: readonly Knot[];
  /** Slopes per metre behind and ahead of each knot. */
  private readonly runs: {behind: Slope; ahead: Slope}[];
  /** End slopes per metre, as drawn: the shared joint slope, or the straight line to the next section. */
  readonly slopes: Record<BodyEnd, Slope>;
  /** What a ship's bow has instead of its rounded upper edges. */
  readonly bow: Bow | null;
  /** `middle`: the datum it is drawn about, in place of the middle of its own box. */
  constructor(
    readonly shape: BodyShape,
    middle?: readonly [number, number]
  ) {
    const {length, front, rear, shift = [0, 0], caps, sections = []} = shape,
      low = [Math.min(-rear.w / 2, shift[0] - front.w / 2), Math.min(-rear.h / 2, shift[1] - front.h / 2)],
      high = [Math.max(rear.w / 2, shift[0] + front.w / 2), Math.max(rear.h / 2, shift[1] + front.h / 2)];
    for (const s of sections)
      for (const [i, half] of [s.w / 2, s.h / 2].entries()) {
        const middle = s.shift?.[i] ?? 0;
        low[i] = Math.min(low[i], middle - half);
        high[i] = Math.max(high[i], middle + half);
      }
    const [x, z] = (this.middle = middle ?? [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2]);
    this.size = [high[0] - low[0], length, high[1] - low[1]];
    this.y0 = -length / 2 + (caps?.rear?.length ?? 0);
    this.y1 = length / 2 - (caps?.front?.length ?? 0);
    // (0 - x, not -x: no negative zeros in positions that are saved.)
    this.rear = {...rear, x: 0 - x, z: 0 - z};
    this.front = {...front, x: shift[0] - x, z: shift[1] - z};
    this.knots = [
      {y: this.y0, section: this.rear, crease: false},
      ...sections.map(({at, w, h, n, shift: [sx, sz] = [0, 0], crease}): Knot => ({
        y: this.y0 + at * (this.y1 - this.y0),
        section: {w, h, n, x: sx - x, z: sz - z},
        crease: !!crease
      })),
      {y: this.y1, section: this.front, crease: false}
    ];
    const first = this.chord('rear'),
      last = this.chord('front');
    this.slopes = {
      rear: shape.slope?.rear ? limited(shape.slope.rear, first) : first,
      front: shape.slope?.front ? limited(shape.slope.front, last) : last
    };
    const end = this.knots.length - 1;
    this.runs = this.knots.map(({crease}, i) => {
      if (i === 0) return {behind: this.slopes.rear, ahead: this.slopes.rear};
      if (i === end) return {behind: this.slopes.front, ahead: this.slopes.front};
      const [behind, ahead] = [this.straight(i - 1), this.straight(i)];
      if (crease) return {behind, ahead};
      const both = between(behind, ahead);
      return {behind: both, ahead: both};
    });
    this.bow = Bow.of(shape, y => this.at(y));
  }
  /** Change per metre of the straight line from one knot to the next. */
  private straight(i: number): Slope {
    const {y: from, section: a} = this.knots[i],
      {y: to, section: b} = this.knots[i + 1],
      run = to - from,
      of = (key: keyof Slope) => (b[key] - a[key]) / run;
    return {w: of('w'), h: of('h'), x: of('x'), z: of('z')};
  }
  /** Change per metre of the straight line between the two sections next to an end. */
  chord(end: BodyEnd = 'rear'): Slope {
    return this.straight(end === 'rear' ? 0 : this.knots.length - 2);
  }
  /** The largest section by area. */
  get widest(): SectionAt {
    return this.knots.reduce((a, b) => (b.section.w * b.section.h > a.w * a.h ? b.section : a), this.rear);
  }
  /** How steeply (radius per metre) the skin opens at most behind an end, on its way to the widest section. */
  opening(end: BodyEnd): number {
    let most = 0;
    for (let i = 0; i + 1 < this.knots.length; i++) {
      const {y: from, section: a} = this.knots[i],
        {y: to, section: b} = this.knots[i + 1],
        [near, far] = end === 'front' ? [b, a] : [a, b],
        run = to - from;
      most = Math.max(most, (far.w - near.w) / 2 / run, (far.h - near.h) / 2 / run);
    }
    return most;
  }
  /** The last sections asked for: a ring of points and their normals ask for the same few again and again. */
  private readonly recent: {y: number; section: SectionAt}[] = [];
  /** The cross-section at height `y` (clamped to the body). */
  at(y: number): SectionAt {
    for (const r of this.recent) if (r.y === y) return r.section;
    const section = this.sectionAt(y);
    this.recent.unshift({y, section});
    if (this.recent.length > 4) this.recent.pop();
    return section;
  }
  protected sectionAt(y: number): SectionAt {
    if (y > this.y1) return this.capAt('front', y - this.y1);
    if (y < this.y0) return this.capAt('rear', y - this.y0);
    let i = 0;
    while (i + 2 < this.knots.length && y > this.knots[i + 1].y) i++;
    const {y: from, section: a} = this.knots[i],
      {y: to, section: b} = this.knots[i + 1],
      run = to - from,
      t = (y - from) / run,
      low = this.runs[i].ahead,
      high = this.runs[i + 1].behind,
      t2 = t * t,
      t3 = t2 * t,
      // (Written out: a skin asks for a hundred thousand of them.)
      p = 2 * t3 - 3 * t2 + 1,
      q = (t3 - 2 * t2 + t) * run,
      r = 3 * t2 - 2 * t3,
      s = (t3 - t2) * run;
    return {
      w: p * a.w + q * low.w + r * b.w + s * high.w,
      h: p * a.h + q * low.h + r * b.h + s * high.h,
      x: p * a.x + q * low.x + r * b.x + s * high.x,
      z: p * a.z + q * low.z + r * b.z + s * high.z,
      n: a.n + (b.n - a.n) * t
    };
  }
  /** A cap closes from its base, whose slope it takes over where that leads inward, to a point. */
  private capAt(end: BodyEnd, dy: number): SectionAt {
    const base = this[end],
      cap = this.shape.caps?.[end];
    if (!cap) return base;
    const u = Math.min(1, Math.abs(dy) / cap.length);
    if (cap.face) {
      // A quarter round into the flat face.
      const less = 2 * cap.length * (1 - Math.sqrt(1 - u * u));
      return {...base, w: base.w - less, h: base.h - less};
    }
    const slope = this.slopes[end],
      close = Math.pow(Math.max(0, 1 - u * u), 1 - 0.5 * cap.blunt),
      ease = dy * (1 - u),
      side = (key: 'w' | 'h') => Math.max(TIP, (base[key] + Math.min(0, slope[key] * ease)) * close);
    const w = side('w'),
      h = side('h'),
      // The middle runs on in the direction it came, levelling off toward the tip, and stays within the box.
      on = dy * (1 - u / 2),
      held = (v: number, size: number, across: number) =>
        Math.max((across - size) / 2, Math.min((size - across) / 2, v));
    return {
      w,
      h,
      n: 2 + (base.n - 2) * close,
      x: held(base.x + slope.x * on, this.size[0], w),
      z: held(base.z + slope.z * on - cap.droop * u * u, this.size[2], h)
    };
  }
  /** How far an edge along the body (EdgeLine) is out of the skin at a height: 0 not at all … 1 fully. */
  edgeAt({from, to}: EdgeLine, y: number): number {
    const at = y / this.shape.length + 0.5,
      run = 0.3 * (to - from),
      ease = (v: number) => {
        const t = Math.min(1, Math.max(0, v));
        return t * t * (3 - 2 * t);
      };
    return (from <= 0 ? 1 : ease((at - from) / run)) * (to >= 1 ? 1 : ease((to - at) / run));
  }
  /** What the skin's distance from the middle is multiplied by, for the edges that run along the body. */
  private edged(y: number, theta: number): number {
    const {edges, use} = this.shape,
      a = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta)));
    let share = 1;
    // A ship's deck is cambered: it stands higher amidships than at its edges.
    if (use === 'hull' && a < 1.4) {
      const {w, h} = this.at(y);
      share += camber(w, (Math.tan(a) * h) / w) / (h / 2);
    }
    if (!edges) return share;
    for (const e of edges) {
      const t = Math.abs(a - e.angle) / BESIDE;
      // Nought at the edge itself with a slope to either side, a third of the way out the deepest, then level.
      if (t < 1) share -= e.depth * this.edgeAt(e, y) * 6.75 * t * (1 - t) ** 2;
    }
    return share;
  }
  /** Distance from the middle of the section `s` at a height to the skin. */
  private reach(s: SectionAt, y: number, sin: number, cos: number): number {
    const square = this.bow && cos > 0 ? this.bow.side(y).square : 0;
    if (this.bow && square > 0.98) return this.bow.radius(y, sin, cos);
    // (Abaft the bulwark the corner of the section grows rounder to what was drawn.)
    const section = square ? {...s, n: s.n / (1 - square)} : s;
    const radius = sectionRadius(section, sin, cos),
      {edges, use} = this.shape;
    return edges || use === 'hull' ? radius * this.edged(y, Math.atan2(sin, cos)) : radius;
  }
  /** Whether an end is closed by a cap: it has no face to join. */
  capped(end: BodyEnd): boolean {
    return !!this.shape.caps?.[end];
  }
  /** Section and centre of an end's joint face. */
  end(end: BodyEnd): SectionAt {
    return this[end];
  }
  /** The point on the skin at height `y` in the polar direction `theta` (0 toward +Z, a quarter turn toward +X). */
  point(y: number, theta: number, target = new T.Vector3()): T.Vector3 {
    const s = this.at(y),
      sin = Math.sin(theta),
      cos = Math.cos(theta),
      reach = this.reach(s, y, sin, cos);
    return target.set(
      s.x + reach * sin,
      Math.max(-this.size[1] / 2, Math.min(this.size[1] / 2, y)),
      s.z + reach * cos
    );
  }
  /** The outward unit normal there. */
  normal(y: number, theta: number, target = new T.Vector3()): T.Vector3 {
    const half = this.size[1] / 2,
      step = Math.min(1e-3, this.shape.length * 1e-3),
      // Not across the break where a cap meets a creased slope, nor onto the very tip.
      inside = Math.max(-half + step, Math.min(half - step, y)),
      up = this.point(inside + step, theta).sub(this.point(inside - step, theta)),
      // (Closer where the deck has a square edge: each side of it keeps its own.)
      turn = this.bow ? 3e-5 : 1e-3,
      round = this.point(inside, theta + turn).sub(this.point(inside, theta - turn));
    target.crossVectors(round, up);
    return target.lengthSq() > 0 ? target.normalize() : target.set(Math.sin(theta), 0, Math.cos(theta));
  }
  /** Polar direction of a point round the section at its height. */
  theta(p: T.Vector3): number {
    const s = this.at(p.y);
    return Math.atan2(p.x - s.x, p.z - s.z);
  }
  /** Above 0 outside the skin, 0 on it, below 0 inside; per half section. */
  implicit(p: T.Vector3): number {
    const s = this.at(p.y);
    return (
      Math.pow(
        Math.pow(Math.abs(p.x - s.x) / (s.w / 2), s.n) + Math.pow(Math.abs(p.z - s.z) / (s.h / 2), s.n),
        1 / s.n
      ) - 1
    );
  }
  /** Where a point stands relative to the skin; place() finds it again on a changed body. */
  locate(p: T.Vector3): SkinPlace {
    const s = this.at(p.y),
      x = p.x - s.x,
      z = p.z - s.z,
      distance = Math.hypot(x, z),
      // On the axis every direction is as good as another: up.
      [sin, cos] = distance > 1e-9 ? [x / distance, z / distance] : [0, 1];
    return {
      t: p.y / this.shape.length + 0.5,
      angle: Math.atan2(sin / s.w, cos / s.h),
      out: distance - this.reach(s, p.y, sin, cos)
    };
  }
  place({t, angle, out}: SkinPlace): {point: T.Vector3; theta: number; y: number} {
    const y = (t - 0.5) * this.shape.length,
      s = this.at(y),
      theta = Math.atan2(Math.sin(angle) * s.w, Math.cos(angle) * s.h),
      reach = Math.max(0, this.reach(s, y, Math.sin(theta), Math.cos(theta)) + out);
    return {
      point: new T.Vector3(s.x + reach * Math.sin(theta), y, s.z + reach * Math.cos(theta)),
      theta,
      y
    };
  }
}
/** Distance from a section's centre to its edge in a direction. */
function sectionRadius({w, h, n}: Section, sin: number, cos: number): number {
  if (n === 2) return 1 / Math.sqrt(((2 * sin) / w) ** 2 + ((2 * cos) / h) ** 2);
  return Math.pow(Math.pow(Math.abs(sin) / (w / 2), n) + Math.pow(Math.abs(cos) / (h / 2), n), -1 / n);
}

/** Section coordinates of a wing in chords: distance aft of the leading edge → height over the chord line. */
export function foil(
  x: number,
  thick: number,
  camber: number,
  side: 1 | -1,
  section?: WingPanel['section']
): number {
  const half =
      section === 'wedge'
        ? // A blunted edge, a flat ramp to 30 %, parallel faces, a flat ramp behind 70 % to an edge cut square.
          0.5 * thick * Math.min(1, 0.1 + 3 * x, 0.35 * Math.sqrt(x / 0.01), Math.max(0.17, (1 - x) / 0.3))
        : 5 *
          thick *
          (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4),
    p = 0.4,
    line =
      x < p
        ? (camber / p ** 2) * (2 * p * x - x * x)
        : (camber / (1 - p) ** 2) * (1 - 2 * p + 2 * p * x - x * x);
  return line + side * half;
}
/**
 * A wing panel. Its places are (s, x): the fraction of the span from the root and the fraction of the local
 * chord behind the leading edge. `stretch` narrows it to a control surface's piece of the trailing edge, with the
 * datum in the middle of that piece.
 */
export class WingSkin {
  readonly kind = 'wing';
  readonly size: readonly [number, number, number];
  /** The panel's own frame: the root's quarter chord, in the axes of the part. */
  readonly origin: T.Vector3;
  constructor(
    readonly panel: WingPanel,
    readonly stretch: Pick<Cut, 'from' | 'to' | 'chord'> | null = null
  ) {
    const from = stretch?.from ?? 0,
      to = stretch?.to ?? 1,
      nose = stretch ? 1 - stretch.chord : 0,
      ys = [from, to].flatMap(s => [this.line(s, nose), this.line(s, 1)]),
      low = Math.min(...ys),
      high = Math.max(...ys);
    let thickness = 0;
    for (const s of [from, to]) {
      // The section is thickest at 30 % of the chord; a control surface at its hinge.
      const at = Math.max(nose, 0.3),
        c = this.chord(s),
        t = this.thickness(s);
      for (const side of [1, -1] as const)
        thickness = Math.max(thickness, 2 * Math.abs(foil(at, t, panel.camber, side, panel.section)) * c);
    }
    this.size = [(to - from) * panel.span, high - low, thickness];
    this.origin = new T.Vector3(0 - ((from + to) / 2) * panel.span, 0 - (low + high) / 2, 0);
  }
  chord(s: number): number {
    return this.panel.root + (this.panel.tip - this.panel.root) * s;
  }
  thickness(s: number): number {
    return this.panel.thick[0] + (this.panel.thick[1] - this.panel.thick[0]) * s;
  }
  /** Height along Y of a place, from the root's quarter chord. */
  private line(s: number, x: number): number {
    return 0 - s * this.panel.span * Math.tan(this.panel.sweep) + (0.25 - x) * this.chord(s);
  }
  /** The place (s, x) on the chord plane, or on the upper (1) or lower (-1) skin. */
  point(s: number, x: number, side: 0 | 1 | -1 = 0, target = new T.Vector3()): T.Vector3 {
    const {panel, origin} = this,
      // (A real trailing edge is a few millimetres thick, whatever the chord.)
      z = side
        ? panel.hand *
          (foil(x, this.thickness(s), panel.camber, side, panel.section) * this.chord(s) +
            side * TRAILING * x)
        : 0;
    return target.set(origin.x + s * panel.span, origin.y + this.line(s, x), origin.z + z);
  }
  /** The (s, x) of a point, and its height over the chord plane. */
  locate(p: T.Vector3): {s: number; x: number; z: number} {
    const s = (p.x - this.origin.x) / this.panel.span,
      nose = this.line(s, 0);
    return {s, x: (nose - (p.y - this.origin.y)) / this.chord(s), z: p.z - this.origin.z};
  }
}
/** The outer skin of a fairing, whole: a rounded shoulder from its foot out to the barrel, the barrel and the nose. */
class FairingSkin extends BodySkin {
  private readonly foot: Section;
  private readonly wide: Section;
  private readonly shoulder: number;
  constructor({length, front, rear, inset, nose}: ShellShape) {
    super({kind: 'body', length, front, rear: front, use: 'empty', ...(nose && {caps: {front: nose}})});
    this.foot = rear;
    this.wide = front;
    this.shoulder = inset;
  }
  protected override sectionAt(y: number): SectionAt {
    const up = y + this.size[1] / 2;
    // (The constructor of the base class asks before this one has its numbers.)
    if (!(up < this.shoulder)) return super.sectionAt(y);
    // Straight in the middle, round at both edges.
    const t = up / this.shoulder,
      s = t + 0.55 * (t * t * (3 - 2 * t) - t),
      led = (a: number, b: number) => a + (b - a) * s;
    return {
      w: led(this.foot.w, this.wide.w),
      h: led(this.foot.h, this.wide.h),
      n: led(this.foot.n, this.wide.n),
      x: 0,
      z: 0
    };
  }
}
const shells = new WeakMap<ShellShape, BodySkin>();
/**
 * The outer skin of a shell. A fairing's is that of both halves together, about the stack's axis: the half's own
 * datum lies a quarter of its width beside it (shellAxis).
 */
export function shellSkin(shape: ShellShape): BodySkin {
  let skin = shells.get(shape);
  if (!skin) {
    const {length, front, rear} = shape;
    skin =
      shape.form === 'fairing'
        ? new FairingSkin(shape)
        : new BodySkin({kind: 'body', length, front, rear, use: 'empty'});
    shells.set(shape, skin);
  }
  return skin;
}
/** Where the stack's axis lies in the part's own axes (X). */
export const shellAxis = (shape: ShellShape): number => (shape.form === 'fairing' ? -shape.front.w / 4 : 0);
/** The section a body has at a place of its barrel now, as a station: putting it in hardly changes the skin. */
export function stationAt(shape: BodyShape, at: number): Station {
  const skin = bodySkin(shape),
    {w, h, n, x, z} = skin.at(skin.y0 + at * (skin.y1 - skin.y0)),
    rear = skin.end('rear');
  return {at, w, h, n, shift: [x - rear.x, z - rear.z]};
}
const bodies = new WeakMap<BodyShape, BodySkin>(),
  wings = new WeakMap<WingShape | CutShape, WingSkin>();
export function bodySkin(shape: BodyShape): BodySkin {
  let skin = bodies.get(shape);
  if (!skin) bodies.set(shape, (skin = new BodySkin(shape)));
  return skin;
}
/** A body drawn otherwise than it is reckoned with, about the same datum; `lift`: how far (m) its rear section's middle was moved. */
export function drawBodyAs(own: BodyShape, drawn: BodyShape, lift = 0): BodyShape {
  const [x, z] = bodySkin(own).middle;
  bodies.set(drawn, new BodySkin(drawn, [x, z - lift]));
  return drawn;
}
/** The same for a panel with the same root. */
export function drawWingAs(own: WingShape, drawn: WingShape): WingShape {
  const skin = new WingSkin(drawn);
  skin.origin.copy(wingSkin(own).origin);
  wings.set(drawn, skin);
  return drawn;
}
/** The skin of a wing, or of the piece of its wing that a control surface is. */
export function wingSkin(shape: WingShape | CutShape): WingSkin {
  let skin = wings.get(shape);
  if (!skin)
    wings.set(shape, (skin = shape.kind === 'wing' ? new WingSkin(shape) : new WingSkin(shape.panel, shape)));
  return skin;
}
function coverBody({length, width, height}: CoverShape): BodyShape {
  const section = {w: width, h: height, n: 2};
  return {kind: 'body', length, front: section, rear: section, use: 'empty'};
}
/** The skin of any shape. */
export function shapeSkin(shape: PartShape): BodySkin | WingSkin {
  if (shape.kind === 'shell') return shellSkin(shape);
  // (A cover's own skin depends on what it lies on: skin-cover.ts. Its measures are those of a flat ellipse.)
  if (shape.kind === 'cover') return bodySkin(coverBody(shape));
  return shape.kind === 'body' ? bodySkin(shape) : wingSkin(shape);
}
/** Where the datum of a wing's control surface lies in the wing's own axes (their axes are parallel). */
export function cutOffset(wing: WingShape, surface: CutShape): T.Vector3 {
  return wingSkin(wing).origin.clone().sub(wingSkin(surface).origin);
}
/** Area of a superellipse over that of its box (π/4 for an ellipse, 1 for a box). */
export function sectionShare(n: number): number {
  let sum = 0;
  const N = 64;
  // Quarter of the unit section: the integral of (1 - x^n)^(1/n), in the angle that flattens its steep end.
  for (let i = 0; i < N; i++) {
    const a = ((i + 0.5) / N) * (Math.PI / 2),
      x = Math.sin(a);
    sum += Math.pow(1 - Math.pow(x, n), 1 / n) * Math.cos(a);
  }
  return (sum * Math.PI) / 2 / N;
}
