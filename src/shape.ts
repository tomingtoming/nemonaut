// The shape a part instance carries (`part.shape`): types, limits, validation and the canonical form.
// A shape is plain data in metres and radians, stored with the part in designs, files and flights. It is a
// VALUE: never change one in place (catalog.ts spec() freezes what it has resolved); make a new one, for a
// placed part through reshape() (reshape.ts), which also keeps joints and children in their places.
// No catalogue and no three.js here: the maths is in shape-skin.ts (surfaces) and shape-spec.ts (figures).
//
// Axes are the part's own: +Y nose or leading edge, X across (a wing's span, root at -X, tip at +X),
// Z height (a wing's lift direction). The datum, a part's `p`, is the centre of the shape's bounding box, as it
// is for every catalogue part.

/** A cross-section: full width (X) and height (Z), and the superellipse exponent (2 ellipse … 8 box). */
export interface Section {
  w: number;
  h: number;
  n: number;
}
/** How the wall of a rocket's tank is built, as it shows from outside; 'plain': nothing shows (skin-structure.ts). */
export const STRUCTURES = ['ribbed', 'corrugated', 'grid', 'welded', 'plain'] as const;
export type Structure = (typeof STRUCTURES)[number];
/** A closed, rounded end. It is part of the body's `length`; its base is the body's section at that end. */
export interface Cap {
  length: number;
  /** 0 a pointed ogive, 1 an ellipsoid. */
  blunt: number;
  /** How far (m) the tip lies below the middle of its base, toward the part's -Z (negative: above). */
  droop: number;
  /**
   * Not a rounded end but a flat one with its edge taken off: `length` is the radius of that edge, and the other two
   * say nothing.
   */
  face?: true;
}
/**
 * An edge that runs along a body, on both sides alike: a chine, a brow over the windscreen, the crease of a sponson. The
 * skin beside it is drawn in a little, hollow on both sides, and is smooth again where the edge has run out.
 */
export interface EdgeLine {
  /** Direction from the top centre line (rad, 0 the top itself … π the bottom). */
  angle: number;
  /** From where to where along the whole length: 0 the rear end … 1 the front end. */
  from: number;
  to: number;
  /** How far the skin beside it is drawn in, as a share of the body's radius there. */
  depth: number;
}
/** How a skin leaves a joint: change per metre along +Y of width, height and the section's centre. */
export interface Slope {
  w: number;
  h: number;
  x: number;
  z: number;
}
/** A hold's opening over its top (+Z), closed by two doors that swing out: a stretch of the length, and half its angle. */
export interface Bay {
  /** Fractions of the length, 0 the rear end … 1 the front end. */
  from: number;
  to: number;
  /** From the top centre line to each door's hinge (rad). */
  half: number;
}
/** A section between the two ends of a body; the skin runs through it in a smooth curve. */
export interface Station extends Section {
  /** Place along the barrel (between the caps): 0 at the rear section … 1 at the front one. */
  at: number;
  /** Its centre relative to the rear section's, [x, z], as a body's `shift` is for the front one. */
  shift?: readonly [number, number];
  /** The skin has an edge there instead of running on smoothly. */
  crease?: true;
}
export type BodyEnd = 'front' | 'rear';
export type JointMode = 'flow' | 'free';
/** What closes a fuselage behind the last frame that carries anything. */
export interface TailCone {
  /** How far (m) it reaches behind the body. */
  length: number;
  /** How far (m) its tip stands over the middle of the body's rear section. */
  lift: number;
  /** Radius (m) of the opening in its tip: an auxiliary unit's exhaust; 0 none. */
  mouth: number;
}
export const BODY_LOOKS = ['pod', 'spine', 'dorsal'] as const;
export type BodyLook = (typeof BODY_LOOKS)[number];
/**
 * Lane B: the family a rocket's fin belongs to, as it is drawn (skin-tail.ts); absent: a trapezoid with straps over its ribs.
 *  - 'plate': its rear edge square to the stage, a rudder let into its tip.
 *  - 'delta': run out to a narrow tip, smooth, a strake ahead of its root.
 *  - 'blade': slim and swept, smooth, a plate across its tip.
 */
export const FIN_LOOKS = ['plate', 'delta', 'blade'] as const;
export type FinLook = (typeof FIN_LOOKS)[number];
export interface BodyShape {
  kind: 'body';
  /** Overall length along Y, caps included. */
  length: number;
  front: Section;
  rear: Section;
  /** Centre of the front section relative to the rear section's, [x, z]. */
  shift?: readonly [number, number];
  /** Sections between the two, from the rear forward. */
  sections?: readonly Station[];
  edges?: readonly EdgeLine[];
  /**
   * Radius (m) of the fillet between this body, mounted on another body's side, and that body: 0 none, absent: one
   * that suits its size. Drawing only.
   */
  fillet?: number;
  caps?: {front?: Cap; rear?: Cap};
  /**
   * What fills it: propellant (`fill` of its volume), nothing, a furnished cabin, or a hold with doors (`bay`); or what
   * it is built as: the hull of a ship, or a pressure hull that dives by the ballast it takes in.
   */
  use: 'tank' | 'empty' | 'cabin' | 'bay' | 'hull' | 'dive';
  /** The doors of a hold, exactly when `use` is 'bay'. */
  bay?: Bay;
  /**
   * The front end is an air intake: a rounded lip and a dark duct behind it. `rake` (rad) leans its mouth, the
   * top (+Z) ahead of the bottom when positive.
   */
  intake?: {rake: number};
  /** An empty body built as a light aircraft's: thin skins that weigh a third and stand no heat. */
  light?: true;
  /** Share of the volume that holds propellant in a tank; 1 when absent. */
  fill?: number;
  /** Lane B: how a rocket's tank is built, as it shows outside; absent: by its measures (livery-structure.ts). Drawing only. */
  structure?: Structure;
  /**
   * Lane B: how its skin is drawn, whatever sections it is reckoned with (skin-tail.ts). Drawing only.
   *  - 'pod': as one long drop, its ends run out over a third of it each.
   *  - 'spine': the back of a fuselage behind a canopy: lower, its shoulders narrower. An end as wide as it is high keeps its
   *    section, for something round stands against it.
   *  - 'dorsal': a deck that carries a fin on such a back: its nose dips to it.
   */
  look?: BodyLook;
  /** Lane B: a cone runs on behind its rear end. Drawing only: nothing touches it, no air takes hold of it. */
  tail?: TailCone;
  /** Ends whose skin does not run on smoothly into a neighbour of the same section. */
  crease?: {front?: true; rear?: true};
  /**
   * Lane D: how an end goes with its neighbour where that is not left to itself. 'flow': it takes the slope of a
   * neighbour that has no shape to give way (a pod, a ring, a stage's shell); 'free': it neither shares a slope nor
   * follows the neighbour's size.
   */
  joint?: {front?: JointMode; rear?: JointMode};
  /**
   * DERIVED by reshape.ts (blendJoints) where a smooth joint meets a neighbour of the same section: the slope
   * both skins share there. Stored, so that a body's surface never depends on what else is still attached.
   * Absent: the straight line between the two sections.
   */
  slope?: {front?: Slope; rear?: Slope};
}
/** The surface a wing and the control surfaces cut from it have in common: a trapezoid with a section. */
export interface WingPanel {
  span: number;
  /** Chords at the root and at the tip. */
  root: number;
  tip: number;
  /** Sweep of the quarter-chord line, positive aft. */
  sweep: number;
  /** Thickness-to-chord ratio at the root and at the tip. */
  thick: readonly [number, number];
  /** Maximum camber over the chord, positive toward the upper side. */
  camber: number;
  /** Built as a light aircraft's: thin skins on light ribs. It weighs a third and bears a seventh. */
  light?: true;
  /**
   * Built as a solar aircraft's: film over light ribs, thin solar cells on the upper side. It weighs a tenth, breaks in any
   * hard turn, and makes electricity. Not with `light`.
   */
  film?: true;
  /** 'wedge': flat faces with a sharp edge ahead and behind, as rockets' fins have; an aerofoil when absent. */
  section?: 'wedge';
  /** Which way the upper side looks: 1 the part's +Z, -1 its -Z (the mirrored half of a pair). */
  hand: 1 | -1;
}
export type CutRole = 'aileron' | 'flap' | 'flaperon' | 'elevator' | 'rudder';
/** A control surface's place in its wing: a stretch of the trailing edge. */
export interface Cut {
  /** Names the cut within its wing (letters and digits): its control surface part carries the same one. */
  key: string;
  role: CutRole;
  /** Stretch of the span it takes, as fractions from the root (0) to the tip (1). */
  from: number;
  to: number;
  /** Share of the local chord behind the hinge. */
  chord: number;
}
export interface WingShape extends WingPanel {
  kind: 'wing';
  tipStyle: 'round' | 'cut' | 'raked';
  /** Radius (m) of the fairing between the root and the body it stands on; 0 none. */
  fillet: number;
  /** Lane B: only on a fin with a wedge section. Drawing only: air and contact take the panel as it is. */
  look?: FinLook;
  /** The control surfaces cut from it. Each is a child part (`CutShape`); the wing keeps the gap if it is lost. */
  cuts: readonly Cut[];
  /** The whole panel turns: about its rear spar as the pitch trim, or as an all-moving control surface. */
  moves?: 'trim' | 'all';
  spoilers?: true;
  /** Fuel between its spars, as a share of what fits there; none when absent. */
  fill?: number;
}
/** A control surface: its place, and a copy of the wing panel it is cut from (kept equal by reshape.ts). */
export interface CutShape extends Cut {
  kind: 'cut';
  panel: WingPanel;
}
export type ShellForm = 'interstage' | 'skirt' | 'fairing';
/**
 * A wall with nothing in it, made round something else.
 *  - interstage: open at both ends, separates from what it hangs under. Its front joint lies `inset` below its front
 *    edge, so that the wall reaches up round the engine that stands on it, to the stage above.
 *  - skirt: closed by a base plate that lies `inset` inside its rear edge; engines stand on the plate. A rear
 *    section smaller than the front one makes it a boat-tail.
 *  - fairing: one half of a payload fairing, split down the stack's axis. It widens from the rear section (what it
 *    stands on) to the front one over `inset`, and closes in `nose`. Two are placed as mirror images.
 */
export interface ShellShape {
  kind: 'shell';
  form: ShellForm;
  /** Overall length along Y, a fairing's nose included. */
  length: number;
  front: Section;
  rear: Section;
  inset: number;
  /** Only on a fairing. */
  nose?: Cap;
  /** (Lane F.) Only drawn, on an interstage: which way its access door looks (rad, from +Z toward +X; 0.32 left out). */
  hatch?: number;
}
export type CoverForm = 'spine' | 'blister' | 'duct' | 'strake';
/**
 * An add-on that lies on a hull and takes its curve: a ridge along the back, a drop over an antenna, a duct over
 * cables, a blade. +Z looks away from the hull. It is drawn over the bodies it stands on (skin-cover.ts); its figures
 * are those of the flat one.
 */
export interface CoverShape {
  kind: 'cover';
  form: CoverForm;
  length: number;
  width: number;
  height: number;
  /** Length (m) over which it runs out to the hull ahead and behind; nought: a blunt end. */
  front: number;
  rear: number;
}
export type PartShape = BodyShape | WingShape | CutShape | ShellShape | CoverShape;
export type ShapeKind = PartShape['kind'];
/**
 * What catalog.ts spec() takes. The `shape` key is required on purpose: an object that copies a part's type and
 * forgets its shape would silently be measured as another part, so it does not compile.
 */
export interface Shaped {
  type: string;
  shape: PartShape | undefined;
}

/** Inclusive limits (metres, radians, ratios) of every number of a shape. */
export const SHAPE_LIMITS = {
  section: {size: [0.2, 10], round: [2, 24], aspect: [0.25, 4]},
  /** Middle sections: how many, how near (share of the barrel) to one another and to the ends. */
  station: {count: 6, apart: 0.02},
  body: {length: [0.1, 20], shift: 0.75, fill: [0, 1], slope: 20},
  edge: {count: 3, depth: [0.005, 0.12], long: 0.05},
  /** The rounding of a flat end's edge against the smaller side of its section. */
  face: [0.01, 0.4],
  /** A cap's length against the larger side of its base, and its droop against the base's height. */
  cap: {length: [0.05, 4], blunt: [0, 1], droop: 0.5},
  /** Least length left between two caps. */
  barrel: 0.05,
  wing: {
    span: [0.2, 30],
    chord: [0.1, 15],
    taper: [0.05, 1.5],
    sweep: [-0.62, 1.23],
    thick: [0.03, 0.2],
    camber: [-0.05, 0.08],
    fillet: [0, 1.5]
  },
  cut: {count: 6, width: 0.05, chord: [0.08, 0.5]},
  intake: {rake: [-1, 1]},
  bay: {half: [0.5, 1.45], margin: 0.04, length: 0.3},
  cover: {length: [0.2, 20], width: [0.04, 3], height: [0.02, 1.5]},
  /** A shell's inset against its length. */
  shell: {inset: 0.9}
} as const;

const SQUAREST = 1 - 2 / SHAPE_LIMITS.section.round[1];
/** How square a section of exponent n is, 0 round … 1 as square as can be, and back. */
export const squareness = (n: number): number => (1 - 2 / n) / SQUAREST;
export const exponentOf = (square: number): number => 2 / (1 - square * SQUAREST);

const SECTION_KEYS = ['w', 'h', 'n'],
  STATION_KEYS = [...SECTION_KEYS, 'at', 'shift', 'crease'],
  CAP_KEYS = ['length', 'blunt', 'droop', 'face'],
  EDGE_KEYS = ['angle', 'from', 'to', 'depth'],
  SLOPE_KEYS = ['w', 'h', 'x', 'z'],
  BODY_KEYS = [
    'kind',
    'length',
    'front',
    'rear',
    'shift',
    'caps',
    'use',
    'fill',
    'structure',
    'look',
    'tail',
    'crease',
    'joint',
    'slope',
    'bay',
    'intake',
    'sections',
    'edges',
    'fillet',
    'light'
  ],
  BAY_KEYS = ['from', 'to', 'half'],
  SHELL_KEYS = ['kind', 'form', 'length', 'front', 'rear', 'inset', 'nose', 'hatch'],
  PANEL_KEYS = ['span', 'root', 'tip', 'sweep', 'thick', 'camber', 'hand', 'section', 'light', 'film'],
  WING_KEYS = ['kind', ...PANEL_KEYS, 'tipStyle', 'fillet', 'cuts', 'moves', 'spoilers', 'fill', 'look'],
  COVER_KEYS = ['kind', 'form', 'length', 'width', 'height', 'front', 'rear'],
  COVER_FORMS: readonly unknown[] = ['spine', 'blister', 'duct', 'strake'],
  CUT_KEYS = ['key', 'role', 'from', 'to', 'chord'],
  ROLES: readonly unknown[] = ['aileron', 'flap', 'flaperon', 'elevator', 'rudder'];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/** Why a value cannot be a shape: one Japanese sentence, or null when it is one. */
class Checker {
  constructor(readonly where = '') {}
  fail(what: string): never {
    throw Error('部品の形が不正です（' + this.where + what + '）');
  }
  record(v: unknown, keys: readonly string[], what: string): Record<string, unknown> {
    if (!isRecord(v)) return this.fail(what);
    for (const key of Object.keys(v)) if (!keys.includes(key)) this.fail(what);
    return v;
  }
  within(v: unknown, [low, high]: readonly [number, number], what: string): number {
    // The canonical form rounds (normalizeShape): a value on a limit may stand a rounding outside it.
    if (typeof v !== 'number' || !(v >= low - 1e-6 && v <= high + 1e-6)) return this.fail(what);
    return v;
  }
  section(v: unknown, what: string): {w: number; h: number} {
    const s = this.record(v, SECTION_KEYS, what),
      {size, round, aspect} = SHAPE_LIMITS.section,
      w = this.within(s.w, size, what),
      h = this.within(s.h, size, what);
    this.within(w / h, aspect, what);
    this.within(s.n, round, what);
    return {w, h};
  }
  slope(v: unknown, what: string) {
    const s = this.record(v, SLOPE_KEYS, what),
      limit = SHAPE_LIMITS.body.slope;
    for (const key of SLOPE_KEYS) this.within(s[key], [-limit, limit], what);
  }
  station(v: unknown, ends: Record<BodyEnd, {w: number; h: number}>): number {
    const {at, shift, crease, ...section} = this.record(v, STATION_KEYS, '途中の断面'),
      own = this.section(section, '途中の断面');
    if (crease !== undefined && crease !== true) this.fail('途中の断面');
    if (shift !== undefined) {
      if (!Array.isArray(shift) || shift.length !== 2) this.fail('断面のずれ');
      const most = SHAPE_LIMITS.body.shift,
        w = Math.max(ends.front.w, ends.rear.w, own.w) * most,
        h = Math.max(ends.front.h, ends.rear.h, own.h) * most;
      this.within(shift[0], [-w, w], '断面のずれ');
      this.within(shift[1], [-h, h], '断面のずれ');
    }
    return this.within(at, [0, 1], '途中の断面の位置');
  }
  body(v: Record<string, unknown>) {
    this.record(v, BODY_KEYS, '胴体');
    const {body, cap: capLimits, barrel} = SHAPE_LIMITS,
      length = this.within(v.length, body.length, '長さ'),
      ends = {front: this.section(v.front, '前の断面'), rear: this.section(v.rear, '後ろの断面')};
    if (v.shift !== undefined) {
      if (!Array.isArray(v.shift) || v.shift.length !== 2) this.fail('断面のずれ');
      const w = Math.max(ends.front.w, ends.rear.w) * body.shift,
        h = Math.max(ends.front.h, ends.rear.h) * body.shift;
      this.within(v.shift[0], [-w, w], '断面のずれ');
      this.within(v.shift[1], [-h, h], '断面のずれ');
    }
    if (v.fillet !== undefined) this.within(v.fillet, SHAPE_LIMITS.wing.fillet, '付け根の丸み');
    if (v.sections !== undefined) {
      const {count, apart} = SHAPE_LIMITS.station;
      if (!Array.isArray(v.sections) || !v.sections.length || v.sections.length > count)
        this.fail('途中の断面');
      let last = 0;
      for (const item of [...v.sections, null]) {
        const at = item === null ? 1 : this.station(item, ends);
        if (at - last < apart - 1e-6) this.fail('途中の断面の位置');
        last = at;
      }
    }
    if (v.edges !== undefined) {
      const {count, depth, long} = SHAPE_LIMITS.edge;
      if (!Array.isArray(v.edges) || !v.edges.length || v.edges.length > count) this.fail('稜線');
      for (const item of v.edges) {
        const e = this.record(item, EDGE_KEYS, '稜線'),
          from = this.within(e.from, [0, 1], '稜線'),
          to = this.within(e.to, [0, 1], '稜線');
        this.within(e.angle, [0, Math.PI], '稜線');
        this.within(e.depth, depth, '稜線');
        if (to - from < long - 1e-6) this.fail('稜線');
      }
    }
    let straight = length;
    if (v.caps !== undefined) {
      const caps = this.record(v.caps, ['front', 'rear'], '端の丸み');
      for (const end of ['front', 'rear'] as const) {
        if (caps[end] === undefined) continue;
        const c = this.record(caps[end], CAP_KEYS, '端の丸み'),
          {w, h} = ends[end],
          across = Math.max(w, h);
        if (c.face !== undefined && c.face !== true) this.fail('端の丸み');
        const [low, high] = SHAPE_LIMITS.face;
        straight -= this.within(
          c.length,
          c.face
            ? [low * Math.min(w, h), high * Math.min(w, h)]
            : [capLimits.length[0] * across, capLimits.length[1] * across],
          '端の長さ'
        );
        this.within(c.blunt, capLimits.blunt, '端の丸み');
        this.within(c.droop, [-capLimits.droop * h, capLimits.droop * h], '端の垂れ');
      }
    }
    if (straight < (v.caps === undefined ? 0 : barrel) - 1e-6) this.fail('端の長さ');
    if (typeof v.use !== 'string' || !['tank', 'empty', 'cabin', 'bay', 'hull', 'dive'].includes(v.use))
      this.fail('用途');
    if ((v.use === 'bay') !== (v.bay !== undefined)) this.fail('荷室の扉');
    if (v.bay !== undefined) {
      const bay = this.record(v.bay, BAY_KEYS, '荷室の扉'),
        {margin, length: least, half} = SHAPE_LIMITS.bay,
        from = this.within(bay.from, [margin, 1 - margin], '荷室の扉'),
        to = this.within(bay.to, [margin, 1 - margin], '荷室の扉');
      this.within(bay.half, half, '荷室の扉');
      if (to - from < least - 1e-6) this.fail('荷室の扉');
    }
    if (v.intake !== undefined) {
      const intake = this.record(v.intake, ['rake'], '空気取り入れ口');
      this.within(intake.rake, SHAPE_LIMITS.intake.rake, '空気取り入れ口');
      if ((v.use !== 'tank' && v.use !== 'empty') || (isRecord(v.caps) && v.caps.front !== undefined))
        this.fail('空気取り入れ口');
    }
    if (v.light !== undefined && (v.light !== true || v.use !== 'empty')) this.fail('造り');
    if (v.fill !== undefined) {
      if (v.use !== 'tank') this.fail('燃料の割合');
      this.within(v.fill, body.fill, '燃料の割合');
    }
    if (v.structure !== undefined && (v.use !== 'tank' || !STRUCTURES.some(way => way === v.structure)))
      this.fail('造り');
    if (v.look !== undefined && !BODY_LOOKS.some(look => look === v.look)) this.fail('造り');
    if (v.tail !== undefined) {
      const tail = this.record(v.tail, ['length', 'lift', 'mouth'], '端の丸み'),
        across = Math.max(ends.rear.w, ends.rear.h);
      this.within(tail.length, [0.05, 8], '端の長さ');
      this.within(tail.lift, [-2 * across, 2 * across], '端の丸み');
      this.within(tail.mouth, [0, 0.45 * across], '端の丸み');
    }
    if (v.crease !== undefined) {
      const crease = this.record(v.crease, ['front', 'rear'], '継ぎ目');
      for (const c of Object.values(crease)) if (c !== true) this.fail('継ぎ目');
    }
    if (v.joint !== undefined) {
      const joint = this.record(v.joint, ['front', 'rear'], '継ぎ目');
      for (const mode of Object.values(joint)) if (mode !== 'flow' && mode !== 'free') this.fail('継ぎ目');
    }
    if (v.slope !== undefined) {
      const slope = this.record(v.slope, ['front', 'rear'], '継ぎ目の傾き');
      for (const s of Object.values(slope)) this.slope(s, '継ぎ目の傾き');
    }
  }
  shell(v: Record<string, unknown>) {
    this.record(v, SHELL_KEYS, '外殻');
    if (v.form !== 'interstage' && v.form !== 'skirt' && v.form !== 'fairing') this.fail('外殻の種類');
    const length = this.within(v.length, SHAPE_LIMITS.body.length, '長さ'),
      front = this.section(v.front, '前の断面'),
      rear = this.section(v.rear, '後ろの断面'),
      inset = this.within(v.inset, [0, SHAPE_LIMITS.shell.inset * length], '外殻の奥行き');
    if ((v.form === 'fairing') !== (v.nose !== undefined)) this.fail('端の丸み');
    if (v.hatch !== undefined) {
      if (v.form !== 'interstage') this.fail('外殻の種類');
      this.within(v.hatch, [-Math.PI, Math.PI], '扉の向き');
    }
    if (v.nose === undefined) return;
    const nose = this.record(v.nose, CAP_KEYS, '端の丸み'),
      across = Math.max(front.w, front.h),
      {length: reach, blunt} = SHAPE_LIMITS.cap;
    this.within(nose.length, [reach[0] * across, reach[1] * across], '端の長さ');
    if (nose.face !== undefined) this.fail('端の丸み');
    this.within(nose.blunt, blunt, '端の丸み');
    this.within(nose.droop, [0, 0], '端の垂れ');
    if (Number(nose.length) + inset > length - SHAPE_LIMITS.barrel + 1e-6) this.fail('端の長さ');
    // It closes round its load: never narrower than what it stands on.
    if (front.w < rear.w - 1e-6 || front.h < rear.h - 1e-6) this.fail('前の断面');
  }
  panel(v: Record<string, unknown>) {
    const {wing} = SHAPE_LIMITS,
      root = this.within(v.root, wing.chord, '付け根の翼弦'),
      tip = this.within(v.tip, wing.chord, '翼端の翼弦');
    this.within(v.span, wing.span, '翼の長さ');
    this.within(tip / root, wing.taper, '翼の先細り');
    this.within(v.sweep, wing.sweep, '後退角');
    if (!Array.isArray(v.thick) || v.thick.length !== 2) this.fail('翼の厚さ');
    for (const t of v.thick) this.within(t, wing.thick, '翼の厚さ');
    this.within(v.camber, wing.camber, '翼の反り');
    if (v.hand !== 1 && v.hand !== -1) this.fail('翼の向き');
    if (v.section !== undefined && v.section !== 'wedge') this.fail('翼の断面');
    if (v.light !== undefined && v.light !== true) this.fail('造り');
    if (v.film !== undefined && (v.film !== true || v.light || v.section)) this.fail('造り');
  }
  cut(v: Record<string, unknown>) {
    const {cut} = SHAPE_LIMITS;
    if (typeof v.key !== 'string' || !/^[a-z0-9]{1,12}$/i.test(v.key)) this.fail('動翼の名前');
    if (!ROLES.includes(v.role)) this.fail('動翼の役目');
    const from = this.within(v.from, [0, 1], '動翼の範囲'),
      to = this.within(v.to, [0, 1], '動翼の範囲');
    if (to - from < cut.width - 1e-6) this.fail('動翼の範囲');
    this.within(v.chord, cut.chord, '動翼の翼弦');
  }
  cover(v: Record<string, unknown>) {
    this.record(v, COVER_KEYS, 'カバー');
    const {length, width, height} = SHAPE_LIMITS.cover,
      long = this.within(v.length, length, '長さ');
    if (!COVER_FORMS.includes(v.form)) this.fail('カバーの種類');
    this.within(v.width, width, '幅');
    this.within(v.height, height, '高さ');
    const front = this.within(v.front, [0, long], '先細り'),
      rear = this.within(v.rear, [0, long], '先細り');
    if (front + rear > long + 1e-6) this.fail('先細り');
  }
  shape(v: unknown): ShapeKind {
    if (!isRecord(v)) return this.fail('種類');
    if (v.kind === 'body') this.body(v);
    else if (v.kind === 'shell') this.shell(v);
    else if (v.kind === 'cover') this.cover(v);
    else if (v.kind === 'wing') {
      this.record(v, WING_KEYS, '翼');
      this.panel(v);
      if (v.tipStyle !== 'round' && v.tipStyle !== 'cut' && v.tipStyle !== 'raked') this.fail('翼端');
      this.within(v.fillet, SHAPE_LIMITS.wing.fillet, '付け根の丸み');
      if (v.moves !== undefined && v.moves !== 'trim' && v.moves !== 'all') this.fail('翼の動き');
      if (v.look !== undefined && (v.section !== 'wedge' || !FIN_LOOKS.some(look => look === v.look)))
        this.fail('造り');
      if (v.spoilers !== undefined && v.spoilers !== true) this.fail('スポイラー');
      if (v.fill !== undefined) this.within(v.fill, [0, 1], '燃料の割合');
      if (!Array.isArray(v.cuts) || v.cuts.length > SHAPE_LIMITS.cut.count) this.fail('動翼の数');
      const cuts = v.cuts.map((c: unknown) => {
        const cut = this.record(c, CUT_KEYS, '動翼');
        this.cut(cut);
        return {key: cut.key, from: Number(cut.from), to: Number(cut.to)};
      });
      if (new Set(cuts.map(c => c.key)).size !== cuts.length) this.fail('動翼の名前');
      cuts.sort((a, b) => a.from - b.from);
      if (cuts.some((c, i) => i > 0 && c.from < cuts[i - 1].to - 1e-6)) this.fail('動翼の重なり');
    } else if (v.kind === 'cut') {
      this.record(v, ['kind', ...CUT_KEYS, 'panel'], '動翼');
      this.cut(v);
      this.panel(this.record(v.panel, PANEL_KEYS, '動翼の翼'));
    } else return this.fail('種類');
    return v.kind;
  }
}
/** Throws (in the player's language) unless `value` is a complete shape within SHAPE_LIMITS. */
export function assertShape(value: unknown): asserts value is PartShape {
  new Checker().shape(value);
}
/** Whether `value` is a complete shape within the limits. */
export function isShape(value: unknown): value is PartShape {
  try {
    new Checker().shape(value);
    return true;
  } catch {
    return false;
  }
}

const mm = (v: number) => Math.round(v * 1000) / 1000 + 0,
  // Angles, ratios and slopes: 1e-5 is a tenth of a millimetre over ten metres.
  fine = (v: number) => Math.round(v * 1e5) / 1e5 + 0,
  section = ({w, h, n}: Section): Section => ({w: mm(w), h: mm(h), n: fine(n)}),
  slope = ({w, h, x, z}: Slope): Slope => ({w: fine(w), h: fine(h), x: fine(x), z: fine(z)}),
  cap = ({length, blunt, droop, face}: Cap): Cap =>
    face
      ? {length: mm(length), blunt: 0, droop: 0, face}
      : {length: mm(length), blunt: fine(blunt), droop: mm(droop)},
  edge = ({angle, from, to, depth}: EdgeLine): EdgeLine => ({
    angle: fine(angle),
    from: fine(from),
    to: fine(to),
    depth: fine(depth)
  }),
  cutOf = ({key, role, from, to, chord}: Cut): Cut => ({
    key,
    role,
    from: fine(from),
    to: fine(to),
    chord: fine(chord)
  });
const station = ({at, shift, crease, ...own}: Station): Station => ({
  at: fine(at),
  ...section(own),
  ...(shift && (mm(shift[0]) || mm(shift[1])) && {shift: [mm(shift[0]), mm(shift[1])] as const}),
  ...(crease && {crease})
});
/** A body with one more section, or without the i-th. */
export const withStation = (s: BodyShape, added: Station): BodyShape => ({
  ...s,
  sections: [...(s.sections ?? []), added].sort((a, b) => a.at - b.at)
});
export function withoutStation(s: BodyShape, i: number): BodyShape {
  const {sections = [], ...rest} = s,
    left = sections.filter((_, k) => k !== i);
  return left.length ? {...rest, sections: left} : rest;
}
/** An object with the two ends that have a value, or nothing. */
function ends<A, B>(
  v: {front?: A; rear?: A} | undefined,
  map: (a: A) => B
): {front?: B; rear?: B} | undefined {
  if (!v || (v.front === undefined && v.rear === undefined)) return undefined;
  return {
    ...(v.front !== undefined && {front: map(v.front)}),
    ...(v.rear !== undefined && {rear: map(v.rear)})
  };
}
/** The wing panel of a wing or of a control surface's own copy, alone and in canonical form. */
export const panelOf = ({
  span,
  root,
  tip,
  sweep,
  thick,
  camber,
  hand,
  section,
  light,
  film
}: WingPanel): WingPanel => ({
  span: mm(span),
  root: mm(root),
  tip: mm(tip),
  sweep: fine(sweep),
  thick: [fine(thick[0]), fine(thick[1])],
  camber: fine(camber),
  hand,
  ...(section && {section}),
  ...(light && {light}),
  ...(film && {film})
});
/**
 * The canonical form: millimetres and 1e-5, keys in a fixed order, what says nothing left out (no shift, a full
 * tank, no caps), cuts from the root outward. Equal shapes have equal canonical forms.
 */
export function normalizeShape(s: PartShape): PartShape {
  if (s.kind === 'body') {
    const caps = ends(s.caps, cap),
      crease = ends<true, true>(s.crease, () => true),
      joint = ends(s.joint, mode => mode),
      slopes = ends(s.slope, slope);
    return {
      kind: 'body',
      length: mm(s.length),
      front: section(s.front),
      rear: section(s.rear),
      ...(s.shift &&
        (mm(s.shift[0]) || mm(s.shift[1])) && {shift: [mm(s.shift[0]), mm(s.shift[1])] as const}),
      ...(s.sections?.length && {sections: s.sections.map(station).sort((a, b) => a.at - b.at)}),
      ...(s.edges?.length && {edges: s.edges.map(edge)}),
      ...(s.fillet !== undefined && {fillet: mm(s.fillet)}),
      ...(caps && {caps}),
      use: s.use,
      ...(s.light && {light: s.light}),
      ...(s.use === 'tank' && s.fill !== undefined && fine(s.fill) !== 1 && {fill: fine(s.fill)}),
      ...(s.use === 'tank' && s.structure && {structure: s.structure}),
      ...(s.look && {look: s.look}),
      ...(s.tail && {tail: {length: mm(s.tail.length), lift: mm(s.tail.lift), mouth: mm(s.tail.mouth)}}),
      ...(crease && {crease}),
      ...(joint && {joint}),
      ...(slopes && {slope: slopes}),
      ...(s.bay && {bay: {from: fine(s.bay.from), to: fine(s.bay.to), half: fine(s.bay.half)}}),
      ...(s.intake && {intake: {rake: fine(s.intake.rake)}})
    };
  }
  if (s.kind === 'cover')
    return {
      kind: 'cover',
      form: s.form,
      length: mm(s.length),
      width: mm(s.width),
      height: mm(s.height),
      front: mm(s.front),
      rear: mm(s.rear)
    };
  if (s.kind === 'shell')
    return {
      kind: 'shell',
      form: s.form,
      length: mm(s.length),
      front: section(s.front),
      rear: section(s.rear),
      inset: mm(s.inset),
      ...(s.nose && {nose: cap(s.nose)}),
      ...(s.hatch !== undefined && {hatch: fine(s.hatch)})
    };
  if (s.kind === 'wing')
    return {
      kind: 'wing',
      ...panelOf(s),
      tipStyle: s.tipStyle,
      fillet: mm(s.fillet),
      cuts: s.cuts.map(cutOf).sort((a, b) => a.from - b.from),
      ...(s.moves && {moves: s.moves}),
      ...(s.look && {look: s.look}),
      ...(s.spoilers && {spoilers: true as const}),
      ...(s.fill && fine(s.fill) && {fill: fine(s.fill)})
    };
  return {kind: 'cut', ...cutOf(s), panel: panelOf(s.panel)};
}
/** The canonical key: two shapes with the same key have the same surface and the same figures. */
export const shapeKey = (s: PartShape): string => JSON.stringify(normalizeShape(s));
export const sameShape = (a: PartShape | undefined, b: PartShape | undefined): boolean =>
  a === b || (!!a && !!b && shapeKey(a) === shapeKey(b));

/**
 * The shape of the mirrored copy of a part. A mirrored pose keeps parts right-handed (symmetry-placement.ts
 * framePose): a body is reflected across its own YZ plane, and a wing or control surface, whose
 * `mirrorRotation` is half a turn about Y, stands on its other face, so its upper side changes hands.
 */
export function mirrorShape(s: PartShape): PartShape {
  if (s.kind === 'body')
    return normalizeShape({
      ...s,
      shift: s.shift && [-s.shift[0], s.shift[1]],
      sections: s.sections?.map(v => ({...v, shift: v.shift && ([-v.shift[0], v.shift[1]] as const)})),
      slope: ends(s.slope, v => ({...v, x: -v.x}))
    });
  // A shell is its own mirror image: the other half of a fairing is this one turned half round.
  if (s.kind === 'shell' || s.kind === 'cover') return s;
  const hand = (h: 1 | -1) => (h === 1 ? -1 : 1);
  return normalizeShape(
    s.kind === 'wing' ? {...s, hand: hand(s.hand)} : {...s, panel: {...s.panel, hand: hand(s.panel.hand)}}
  );
}
/** The control surface a wing's cut makes. */
export function cutShape(wing: WingPanel, cut: Cut): CutShape {
  return {kind: 'cut', ...cutOf(cut), panel: panelOf(wing)};
}
/** Whether a control surface's shape is what its wing's cut of that name makes. */
export function fitsWing(wing: WingShape, surface: CutShape): boolean {
  const cut = wing.cuts.find(c => c.key === surface.key);
  return !!cut && sameShape(cutShape(wing, cut), surface);
}
/** Whether a surface is of the light build or of film: made for one load each m², whatever its size. */
export function builtLight(p: Shaped | undefined): boolean {
  const s = p?.shape,
    panel = s?.kind === 'cut' ? s.panel : s?.kind === 'wing' ? s : null;
  return !!(panel?.light || panel?.film);
}
