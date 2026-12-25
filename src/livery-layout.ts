// Lays out the marks of a livery on a craft: where the name, the numbers and the flag really go. A design says
// where it would like them (livery-schemes.ts); this step knows what is there: joints, windows, doors, hatches,
// raceways, whatever stands on the hull, control surfaces, and the edges of the design's own colours. A mark is
// moved, made smaller, or left out; it is never cut, never crosses an edge of colour and is always painted in a
// colour that can be read there. On a hull it is wrapped round it. Pure (vector maths of three.js only).
import * as T from 'three';
import {spec, type Part} from './catalog.js';
import {partRotation} from './part-frame.js';
import {bodySkin, wingSkin} from './shape-skin.js';
import {DOOR_ROOM} from './skin-structure.js';
import {bodyFeatures, directionAt} from './skin-body.js';
import {drawnBody} from './skin-tail.js';
import {bulgesOn} from './gear-room.js';
import {steps} from './skin-grid.js';
import {seatWidth, standing} from './skin-root.js';
import type {WingShape} from './shape.js';
import {
  FAMILY,
  PLATE,
  linearColor,
  readLivery,
  slotAt,
  type Livery,
  type LiveryFrame,
  type LiveryMark,
  type PlacedMark
} from './livery-plan.js';
import {liveryPlan} from './livery-schemes.js';
import {STUFF, STUFF_COLOUR, byParts, liveryOf, stuffIn, takesLetters} from './skin-stuff.js';
import {measureCraft, paintMatrix, partFamily, type MeasuredCraft} from './livery-frame.js';
import {EMBLEM_ASPECT, letteringAspect} from './livery-atlas.js';
import {markAspect, markAxes, marksOf, outwardOf, roundSkin} from './marks.js';

type LayoutPart = Part;
const luminance = ([r, g, b]: readonly number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Contrast of two linear colours, 1 (none) to 21. */
export function contrast(a: readonly number[], b: readonly number[]): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}
/** Inks a mark may take: the colours of the livery, then white and black. */
const INK_WHITE = [0.72, 0.71, 0.68],
  INK_BLACK = [0.018, 0.019, 0.022],
  READABLE = 3.2;
const inksOf = (l: Livery): readonly (readonly number[])[] => [
  linearColor(l.base),
  linearColor(l.second),
  linearColor(l.accent),
  INK_WHITE,
  INK_BLACK
];
/** What a mark may stand on besides the three colours: a material (skin-stuff.ts) in place of the first one. */
const UNDER: readonly number[] = [
  STUFF.none,
  -1,
  -1,
  STUFF.foam,
  STUFF.carbon,
  STUFF.bare,
  STUFF.thermal,
  STUFF.wing,
  STUFF.steel,
  STUFF.tiles,
  STUFF.anodised
];
/** The colours of UNDER. */
const groundsOf = (l: Livery): readonly (readonly number[])[] =>
  UNDER.map((stuff, i) => STUFF_COLOUR.get(stuff) ?? inksOf(l)[i]);
const SLOT = {base: 0, second: 1, accent: 2} as const;
/** What is under a mark that is painted on two sides: the colour of each, as one number. */
const ground = (one: number, other = one) => one * 11 + other,
  coloursOf = (g: number): readonly number[] => [Math.floor(g / 11), g % 11];

/** Sums over rectangles of a grid in four look-ups. */
class Sums {
  private readonly sum: Int32Array;
  constructor(
    private readonly wide: number,
    high: number,
    of: (cell: number) => number
  ) {
    const w = wide + 1,
      sum = (this.sum = new Int32Array(w * (high + 1)));
    for (let j = 0; j < high; j++) {
      let row = 0;
      for (let i = 0; i < wide; i++) {
        row += of(j * wide + i);
        sum[(j + 1) * w + i + 1] = row + sum[j * w + i + 1];
      }
    }
  }
  over(i0: number, j0: number, i1: number, j1: number): number {
    const w = this.wide + 1;
    return this.sum[j1 * w + i1] - this.sum[j0 * w + i1] - this.sum[j1 * w + i0] + this.sum[j0 * w + i0];
  }
}
/**
 * A surface unrolled: `u` runs along what the lettering stands on, `v` across. Cells know whether they are taken,
 * and the colour they have; `v` of a hull is the angle round it.
 */
export class Field {
  readonly taken: Uint8Array;
  readonly slot: Int8Array;
  /** Cells taken, and changes of what is painted from a cell to the next one along and across. */
  private sums: {taken: Sums; along: Sums; across: Sums} | null = null;
  /** Rectangles of cells taken since they were summed: a few are quicker to ask than to sum again. */
  private later: number[] = [];
  constructor(
    readonly u0: number,
    readonly v0: number,
    readonly du: number,
    readonly dv: number,
    readonly wide: number,
    readonly high: number,
    /** `v` goes all round: what goes out at one end comes in at the other. */
    private readonly round = false
  ) {
    this.taken = new Uint8Array(wide * high);
    this.slot = new Int8Array(wide * high);
  }
  u = (i: number) => this.u0 + (i + 0.5) * this.du;
  v = (j: number) => this.v0 + (j + 0.5) * this.dv;
  /** Fills the cells, column by column: `at` gives what is painted at a place of its column, -1 for taken. */
  *filling(at: (u: number) => ((v: number) => number) | null): Generator<void, void> {
    for (let i = 0; i < this.wide; i++) {
      if (i % 30 === 29) yield;
      const column = at(this.u(i));
      for (let j = 0; j < this.high; j++) {
        const slot = column ? column(this.v(j)) : -1;
        if (slot < 0) this.taken[j * this.wide + i] = 1;
        else this.slot[j * this.wide + i] = slot;
      }
    }
    this.sums = null;
  }
  /** Takes a rectangle (half sizes) out of what is free. */
  block(u: number, v: number, hu: number, hv: number) {
    this.take(u, v, hu, hv);
    if (!this.round) return;
    const whole = this.high * this.dv;
    if (v + hv > this.v0 + whole) this.take(u, v - whole, hu, hv);
    if (v - hv < this.v0) this.take(u, v + whole, hu, hv);
  }
  private take(u: number, v: number, hu: number, hv: number) {
    const i0 = Math.max(0, Math.floor((u - hu - this.u0) / this.du)),
      i1 = Math.min(this.wide, Math.ceil((u + hu - this.u0) / this.du)),
      j0 = Math.max(0, Math.floor((v - hv - this.v0) / this.dv)),
      j1 = Math.min(this.high, Math.ceil((v + hv - this.v0) / this.dv));
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) this.taken[j * this.wide + i] = 1;
    if (this.sums) this.later.push(i0, i1, j0, j1);
  }
  /** What is under a free rectangle throughout (ground()); -1 when it is not free, or not of one colour. */
  clear(u: number, v: number, hu: number, hv: number, anyColour = false): number {
    const over = this.round ? Math.max(this.v0 - (v - hv), v + hv - (this.v0 + this.high * this.dv)) : 0;
    if (over <= 0 || hv >= (this.high * this.dv) / 2) return this.within(u, v, hu, hv, anyColour);
    // Across the line where the sheet is cut open: the piece on either side of it.
    const low = v - hv < this.v0,
      end = this.v0 + this.high * this.dv,
      edge = low ? this.v0 : end,
      near = Math.max(0, hv - over / 2 - 1e-6),
      here = this.within(u, low ? edge + near : edge - near, hu, near, anyColour),
      there = this.within(u, low ? end - over / 2 : this.v0 + over / 2, hu, over / 2 - 1e-6, anyColour);
    return here === there ? here : -1;
  }
  private within(u: number, v: number, hu: number, hv: number, anyColour: boolean): number {
    const i0 = Math.floor((u - hu - this.u0) / this.du),
      i1 = Math.ceil((u + hu - this.u0) / this.du),
      j0 = Math.floor((v - hv - this.v0) / this.dv),
      j1 = Math.ceil((v + hv - this.v0) / this.dv);
    if (i0 < 0 || j0 < 0 || i1 > this.wide || j1 > this.high) return -1;
    const {taken, slot, wide, later} = this;
    this.sums ??= {
      taken: new Sums(wide, this.high, c => taken[c]),
      along: new Sums(wide, this.high, c => (slot[c] === slot[c + 1] ? 0 : 1)),
      across: new Sums(wide, this.high, c => (slot[c] === slot[c + wide] ? 0 : 1))
    };
    for (let n = 0; n < later.length; n += 4)
      if (i0 < later[n + 1] && i1 > later[n] && j0 < later[n + 3] && j1 > later[n + 2]) return -1;
    if (this.sums.taken.over(i0, j0, i1, j1)) return -1;
    if (!anyColour && (this.sums.along.over(i0, j0, i1 - 1, j1) || this.sums.across.over(i0, j0, i1, j1 - 1)))
      return -1;
    return slot[j0 * wide + i0];
  }
}
/** A hull unrolled about the craft's axis, both of its two sides at once: a place is free if it is on both. */
export interface HullField {
  field: Field;
  /** Radius (m) and the height of the axis at a station. */
  radius(a: number): number;
  level(a: number): number;
  /** Direction of angle 0: the flanks, or front and back. */
  facing: 'flank' | 'front';
}
const REACH = 1.22;
interface Station {
  part: Part;
  toPaint: T.Matrix4;
  front: number;
  aft: number;
}
/** What of a craft does not change with its paint, kept while a livery is tried on it (the same parts, unmoved). */
export interface Terrain {
  measured?: MeasuredCraft;
  taken: Map<string, Uint8Array>;
  /** Where each part stands on the hull. */
  standing?: {q: T.Vector3; room: number}[];
}
/** The zones of a design that colour one family of parts. */
const zonesOn = (livery: Livery, frame: LiveryFrame, family: number) =>
  liveryPlan(livery, frame).zones.filter(z => z.on & family);
/** Everything the layout asks of a craft; made once, for all its marks and details. */
export class CraftSurfaces {
  readonly measured: MeasuredCraft;
  private readonly toPaint: T.Matrix4;
  private readonly trunk: Station[];
  private readonly places = new Map<string, T.Matrix4>();
  /** Along the hull: how it lies at evenly spaced stations. */
  private readonly line: {r: number; level: number}[] = [];
  private readonly step: number;
  constructor(
    readonly parts: readonly LayoutPart[],
    readonly livery: Livery,
    measured: MeasuredCraft = measureCraft(parts),
    private readonly terrain: Terrain = {taken: new Map()}
  ) {
    this.measured = measured;
    const {frame, trunk} = measured;
    this.toPaint = paintMatrix(frame);
    for (const p of parts)
      this.places.set(
        p.id,
        new T.Matrix4()
          .compose(new T.Vector3(...p.p), partRotation(p), new T.Vector3(1, 1, 1))
          .premultiply(this.toPaint)
      );
    this.trunk = parts
      .filter(p => trunk.has(p.id))
      .map(part => {
        const toPaint = this.place(part),
          half = spec(part).size[1] / 2,
          ends = [half, -half].map(y => new T.Vector3(0, y, 0).applyMatrix4(toPaint).x);
        return {part, toPaint, front: Math.min(...ends), aft: Math.max(...ends)};
      });
    this.step = Math.max(0.04, frame.length / 240);
    for (let a = this.step / 2; a < frame.length; a += this.step) this.line.push(this.measureStation(a));
  }
  place(p: Part): T.Matrix4 {
    const m = this.places.get(p.id);
    if (!m) throw Error('機体にない部品です: ' + p.id);
    return m;
  }
  private stationAt(a: number): Station | undefined {
    return this.trunk.find(s => a >= s.front && a <= s.aft);
  }
  private measureStation(a: number) {
    const s = this.stationAt(a);
    if (!s) return {r: 0, level: 0};
    const {shape, size} = spec(s.part),
      y = new T.Vector3(a, 0, 0).applyMatrix4(s.toPaint.clone().invert()).y;
    if (shape?.kind === 'body') {
      const at = bodySkin(shape).at(y),
        level = new T.Vector3(at.x, y, at.z).applyMatrix4(s.toPaint).z;
      return {r: (at.w + at.h) / 4, level};
    }
    // (A loaded model that draws in from one end to the other: a stern, an adapter.)
    const [upper, lower] = spec(s.part).stackDiameters ?? [],
      wide = (size[0] + size[2]) / 2,
      share = Math.max(0, Math.min(1, 0.5 - y / size[1]));
    if (upper && lower && Math.abs(upper - lower) > 0.02 * wide)
      return {
        r: Math.min(wide, upper + (lower - upper) * share) / 2,
        level: new T.Vector3(0, y, 0).applyMatrix4(s.toPaint).z
      };
    return {r: (size[0] + size[2]) / 4, level: new T.Vector3(0, y, 0).applyMatrix4(s.toPaint).z};
  }
  private onLine(a: number) {
    return (
      this.line[Math.max(0, Math.min(this.line.length - 1, Math.floor(a / this.step)))] ?? {r: 0, level: 0}
    );
  }
  radius = (a: number) => this.onLine(a).r;
  level = (a: number) => this.onLine(a).level;
  /** Angle round the hull of a point of paint space, from the facing direction, on whichever side it is. */
  private angle(q: T.Vector3, facing: HullField['facing']): number {
    const h = q.z - this.level(q.x);
    return facing === 'flank'
      ? Math.atan2(h, Math.abs(q.y))
      : Math.atan2(q.y * Math.sign(h || 1), Math.abs(h));
  }
  *hull(facing: HullField['facing']): Generator<void, HullField> {
    const {frame} = this.measured,
      zones = zonesOn(this.livery, frame, FAMILY.body),
      // Both sides of the craft are painted alike, unless a colour goes by quarters.
      alike = facing === 'flank' && !zones.some(z => z.quarters),
      wide = this.line.length,
      high = 57,
      field = new Field(0, -REACH, this.step, (2 * REACH) / high, wide, high);
    yield* field.filling(a => {
      const {r, level} = this.onLine(a),
        s = this.stationAt(a);
      // A loaded model has panels and windows of its own that are not known here; old stock bodies are plain.
      // (Nor on a wall between stages: it is ribbed, and ends in rings and clamps.)
      const kind = s && spec(s.part).shape?.kind,
        base = s ? this.under(s) : -1;
      if (!s || r < 0.12 || kind === 'shell' || base < 0 || (kind !== 'body' && spec(s.part).control))
        return null;
      if (Math.min(a - s.front, s.aft - a) < this.edge(s)) return null;
      // Letters are wrapped round a tube only where there is one: elsewhere they would be cut off at its flats.
      if (!this.tube(a)) return null;
      return angle => {
        const across = r * (facing === 'front' ? Math.sin(angle) : Math.cos(angle)),
          up = r * (facing === 'front' ? Math.cos(angle) : Math.sin(angle)),
          colour = (side: 1 | -1) =>
            SLOT[
              slotAt(zones, FAMILY.body, a, side * across, level + (facing === 'front' ? side * up : up))
            ] || base;
        const one = colour(1);
        return ground(one, alike ? one : colour(-1));
      };
    });
    yield* this.known(facing, field, () => this.obstacles(field, 2 * REACH, q => this.angle(q, facing)));
    return {field, radius: this.radius, level: this.level, facing};
  }
  /**
   * What lies under the first colour of a part (UNDER): the paint itself, or the material its owner chose. -1: nobody letters
   * there, for it is of a stuff by itself (skin-stuff.ts).
   */
  private under({part, front, aft}: Station): number {
    const livery = liveryOf(part, this.livery),
      stuff = stuffIn(livery, part, 'body', {upper: (front + aft) / 2 < this.measured.frame.split});
    if (byParts(livery) && !takesLetters(stuff, livery)) return -1;
    return Math.max(0, UNDER.indexOf(stuff));
  }
  /** How much (m) of either end of a part is not painted: the ring its dome is welded to (skin-stuff.ts). */
  private edge({part, front, aft}: Station): number {
    const upper = (front + aft) / 2 < this.measured.frame.split;
    return stuffIn(liveryOf(part, this.livery), part, 'body', {upper}) === STUFF.topcoat ? 0.21 : 0;
  }
  /** Whether the section at a station is round enough to wrap letters round it. */
  private tube(a: number): boolean {
    const s = this.stationAt(a),
      shape = s && spec(s.part).shape;
    if (!s || shape?.kind !== 'body') return true;
    const {w, h, n} = bodySkin(shape).at(new T.Vector3(a, 0, 0).applyMatrix4(s.toPaint.clone().invert()).y);
    return n < 2.9 && Math.abs(w - h) < 0.22 * Math.max(w, h);
  }
  /** Whether most of the hull is no round tube but has sides: a ship, a box. */
  get sided(): boolean {
    let flat = 0,
      all = 0;
    for (const s of this.trunk) {
      all += s.aft - s.front;
      if (!this.tube((s.front + s.aft) / 2)) flat += s.aft - s.front;
    }
    return flat > 0.5 * all;
  }
  /**
   * The sides of a hull that has some, as they are seen from abeam, or its front and back: `u` the station, `v` the
   * height or the distance to starboard. Taken is what leans away: letters stand where the plating faces who reads
   * them, all of them or none, and run straight over what curve there is.
   */
  *side(facing: HullField['facing'] = 'flank'): Generator<void, HullField> {
    const {frame} = this.measured,
      zones = zonesOn(this.livery, frame, FAMILY.body),
      abeam = facing === 'flank',
      high = 60,
      top = abeam
        ? Math.max(...this.line.map(l => l.level + l.r)) + 0.2 * frame.height
        : 1.1 * Math.max(frame.width, ...this.line.map(l => l.r)),
      low = abeam ? Math.min(frame.bottom, ...this.line.map(l => l.level - l.r)) : -top,
      dv = (top - low) / high,
      field = new Field(0, low, this.step, dv, this.line.length, high),
      p = new T.Vector3(),
      n = new T.Vector3(),
      cell = (v: number) => Math.min(high - 1, Math.max(0, Math.floor((v - low) / dv)));
    yield* field.filling(a => {
      const s = this.stationAt(a),
        shape = s && spec(s.part).shape;
      if (!s || shape?.kind !== 'body') return null;
      const base = this.under(s);
      if (base < 0) return null;
      const skin = bodySkin(shape),
        y = p.set(a, 0, 0).applyMatrix4(s.toPaint.clone().invert()).y,
        {level} = this.onLine(a),
        stands = new Uint8Array(high);
      let before = -1;
      for (let k = 0; k <= 72; k++) {
        // One side is enough, both are alike; of a rocket the front, from starboard to port.
        const theta = abeam ? (k / 72) * Math.PI : (k / 72 - 0.5) * Math.PI;
        skin.point(y, theta, p).applyMatrix4(s.toPaint);
        skin.normal(y, theta, n).transformDirection(s.toPaint);
        const faces = Math.abs(abeam ? n.y : n.z) > 0.86,
          j = faces ? cell(abeam ? p.z : p.y) : -1;
        if (j >= 0) stands.fill(1, Math.min(j, before < 0 ? j : before), Math.max(j, before) + 1);
        before = j;
      }
      const {width, height} = frame,
        colour = (side: 1 | -1, v: number) =>
          SLOT[
            abeam
              ? slotAt(zones, FAMILY.body, a, 0.5 * side * width, v)
              : slotAt(zones, FAMILY.body, a, side * v, level + 0.5 * side * height)
          ] || base;
      return v => (stands[cell(v)] ? ground(colour(1, v), colour(-1, v)) : -1);
    });
    yield* this.known('side ' + facing, field, () =>
      this.obstacles(field, 2 * (top - low), q => (abeam ? q.z : q.y * Math.sign(q.z || 1)), facing)
    );
    return {field, radius: () => 1, level: () => 0, facing};
  }
  /** What is taken on a surface, worked out the first time and remembered with the terrain. */
  private *known(name: string, field: Field, work: () => Generator<void, void>): Generator<void, void> {
    const before = this.terrain.taken.get(name);
    if (before) field.taken.set(before);
    else {
      yield* work();
      this.terrain.taken.set(name, field.taken.slice());
    }
  }
  /**
   * Takes out of a field of the hull what is in the way on it: joints, openings, what stands on it. `side`: on a flat
   * side of it (side()), measured in metres, not round.
   */
  private *obstacles(
    field: Field,
    whole: number,
    angle: (q: T.Vector3) => number,
    side?: HullField['facing'],
    /** How fast (m a metre) a hull may draw in: for letters hardly at all, for a hatch or a probe more. */
    steep = 0.12
  ): Generator<void, void> {
    const {frame} = this.measured;
    const across = (a: number, metres: number) => (side ? metres : metres / Math.max(0.1, this.radius(a)));
    // Joints, and where a section changes too fast to letter.
    for (const s of this.trunk) for (const a of [s.front, s.aft]) field.block(a, 0, 0.05, whole);
    for (let i = 1; i < this.line.length; i++)
      if (!side && Math.abs(this.line[i].r - this.line[i - 1].r) > steep * this.step)
        field.block(i * this.step, 0, this.step, whole);
    // (Lane B: the wall between two stages and the skirt round the engines stand on ribs, rings and clamps.)
    for (const s of this.trunk) {
      const {shape} = spec(s.part);
      if (shape?.kind === 'shell' && shape.form !== 'fairing')
        field.block((s.front + s.aft) / 2, 0, (s.aft - s.front) / 2, whole);
    }
    // What a skin has cut into it, and what a rocket's tank carries along it.
    for (const s of this.trunk) {
      const {shape} = spec(s.part);
      if (shape?.kind !== 'body') continue;
      const skin = bodySkin(shape);
      for (const f of bodyFeatures(shape)) {
        const y = f.y,
          theta = directionAt(skin, y, f.girth),
          at = skin.point(y, theta).applyMatrix4(s.toPaint),
          // (Lane B: round a door stand its frame, its hinges and its gutter.)
          room = f.kind === 'door' ? DOOR_ROOM : 0.09,
          hv = across(at.x, f.halfW + room);
        field.block(at.x, angle(at), f.halfH + room, hv);
      }
      if (frame.axis === 'up')
        // Raceway and feed line (skin-body.ts).
        for (const theta of [Math.PI / 2 + 0.42, 0.42 - Math.PI / 2]) {
          const at = skin.point(0, theta).applyMatrix4(s.toPaint);
          field.block(at.x, angle(at), shape.length / 2, 0.12 + across(at.x, 0.03));
        }
    }
    // What the player put on by hand keeps its place: the design makes way.
    for (const s of this.trunk)
      for (const {q: at, room} of this.byHand(s.part)) field.block(at.x, angle(at), room, across(at.x, room));
    yield;
    if (!this.terrain.standing) {
      const standing: NonNullable<Terrain['standing']> = [];
      for (const p of this.parts) {
        if (this.measured.trunk.has(p.id) || !this.reaches(p)) continue;
        standing.push(...this.footprint(p));
        yield;
      }
      this.terrain.standing = standing;
    }
    let n = 0;
    for (const {q: at, room} of this.terrain.standing) {
      // Only what reaches the side is in the way there, not what stands on deck.
      if (side === 'flank' && Math.abs(at.y) < 0.98 * this.sideAt(at.x)) continue;
      if (side === 'front' && Math.abs(at.z - this.level(at.x)) < 0.6 * this.radius(at.x)) continue;
      field.block(at.x, angle(at), room, across(at.x, room));
      if (++n % 1500 === 0) yield;
    }
    // The bracket of a wheel's arm.
    if (side === 'flank')
      for (const p of this.parts)
        if (spec(p).wheel) field.block(new T.Vector3().applyMatrix4(this.place(p)).x, 0, 0.13, whole);
  }
  /** The hull all round, `v` from the crown (0) toward port: free where no mark is and nothing stands. */
  *round(marks: readonly PlacedMark[]): Generator<void, Field> {
    const {frame} = this.measured,
      zones = zonesOn(this.livery, frame, FAMILY.body),
      high = 120,
      field = new Field(0, -Math.PI, this.step, (2 * Math.PI) / high, this.line.length, high, true);
    yield* field.filling(a => {
      const {r, level} = this.onLine(a),
        s = this.stationAt(a);
      if (!s || r < 0.12 || spec(s.part).shape?.kind !== 'body') return null;
      const outline = this.outline(s, a, high);
      return round => {
        const j = Math.floor((round + Math.PI) / field.dv);
        return ground(
          SLOT[
            outline
              ? slotAt(zones, FAMILY.body, a, outline[2 * j], outline[2 * j + 1])
              : slotAt(zones, FAMILY.body, a, r * Math.sin(round), level + r * Math.cos(round))
          ]
        );
      };
    });
    yield* this.known('round', field, () =>
      this.obstacles(field, Math.PI, q => Math.atan2(q.y, q.z - this.level(q.x)), undefined, 0.32)
    );
    for (const m of marks) {
      if (!m.round) {
        // On the side of a ship: its place round the hull is where its height is.
        if (m.on & FAMILY.body && m.face === 'flank') {
          const {r, level} = this.onLine(m.a),
            wide = this.sideAt(m.a),
            long = (letteringAspect(m.what === 'name' ? this.livery.name : this.livery.number) * m.size) / 2;
          for (const side of [1, -1])
            field.block(m.a, Math.atan2(side * wide, m.v - level), long + 0.1, m.size / Math.max(0.1, r));
        }
        continue;
      }
      const t = m.v / m.round,
        wide =
          m.what === 'emblem'
            ? EMBLEM_ASPECT
            : letteringAspect(m.what === 'name' ? this.livery.name : this.livery.number),
        along = (m.face === 'upright' ? m.size : m.size * wide) / 2 + 0.08,
        across_ = (m.face === 'upright' ? m.size * wide : m.size) / 2 + 0.08;
      const sides =
        m.face === 'flank' ? [Math.PI / 2 - t, t - Math.PI / 2] : [t, t > 0 ? t - Math.PI : t + Math.PI];
      for (const v of sides) field.block(m.a, v, along, across_ / m.round);
    }
    return field;
  }
  private outlined: {part: Part; w: number; h: number; points: Float64Array} | null = null;
  /** Side and height of the skin round a hull that is not round, at `steps` angles from the crown; null for a round one. */
  private outline({part, toPaint}: Station, a: number, steps: number): Float64Array | null {
    const {shape} = spec(part);
    if (shape?.kind !== 'body') return null;
    const {r, level} = this.onLine(a),
      inverse = toPaint.clone().invert(),
      y = new T.Vector3(a, 0, level).applyMatrix4(inverse).y,
      skin = bodySkin(shape),
      {w, h, n} = skin.at(y);
    if (n < 2.4 && Math.abs(w - h) < 0.12 * h) return null;
    const before = this.outlined;
    // The same outline a little farther along: only its middle may have moved, by less than a hand.
    if (before?.part === part && Math.abs(before.w - w) < 0.01 * w && Math.abs(before.h - h) < 0.01 * h)
      return before.points;
    const points = new Float64Array(2 * steps);
    for (let j = 0; j < steps; j++) {
      const round = ((j + 0.5) / steps) * 2 * Math.PI - Math.PI,
        q = new T.Vector3(a, r * Math.sin(round), level + r * Math.cos(round)).applyMatrix4(inverse);
      const at = skin.point(y, skin.theta(q)).applyMatrix4(toPaint);
      points[2 * j] = at.y;
      points[2 * j + 1] = at.z;
    }
    this.outlined = {part, w, h, points};
    return points;
  }
  /** The part of the trunk at a station, and where on it a place of the hull is, in its own skin's terms. */
  onPart(a: number, round: number): {part: Part; y: number; theta: number; forward: boolean} | null {
    const s = this.stationAt(a),
      shape = s && spec(s.part).shape;
    if (!s || shape?.kind !== 'body') return null;
    const {r, level} = this.onLine(a),
      p = new T.Vector3(a, r * Math.sin(round), level + r * Math.cos(round)).applyMatrix4(
        s.toPaint.clone().invert()
      );
    return {part: s.part, y: p.y, theta: bodySkin(shape).theta(p), forward: s.toPaint.elements[4] < 0};
  }
  /** The point of the hull's skin at a station in a direction from the crown (paint space); null where it has none. */
  at(a: number, round: number): T.Vector3 | null {
    const on = this.onPart(a, round),
      shape = on && spec(on.part).shape;
    return on && shape?.kind === 'body'
      ? bodySkin(shape).point(on.y, on.theta).applyMatrix4(this.place(on.part))
      : null;
  }
  /** Height of the edge of what lies in the water, for a design that has one. */
  waterline(): number | undefined {
    const wet = zonesOn(this.livery, this.measured.frame, FAMILY.body).find(z => z.wet);
    return wet && wet.at + wet.half;
  }
  /** Doors, windows, hatches cut into the trunk's skins: where they are on the hull. */
  openings(kind: 'window' | 'door' | 'hatch' | 'deck'): {a: number; round: number; half: number}[] {
    return this.trunk.flatMap(s => {
      const {shape} = spec(s.part);
      if (shape?.kind !== 'body') return [];
      const skin = bodySkin(shape);
      return bodyFeatures(shape)
        .filter(f => f.kind === kind)
        .map(f => {
          const q = skin.point(f.y, directionAt(skin, f.y, f.girth)).applyMatrix4(s.toPaint);
          return {a: q.x, round: Math.atan2(q.y, q.z - this.level(q.x)), half: f.halfH};
        });
    });
  }
  /** Stations and sides of the parts that a test picks. */
  find(test: (p: Part, d: ReturnType<typeof spec>) => boolean): {part: Part; at: T.Vector3}[] {
    return this.parts
      .filter(p => test(p, spec(p)))
      .map(part => ({part, at: new T.Vector3().applyMatrix4(this.place(part))}));
  }
  /** Whether a point is within `room` of the hull or of a part other than `on`. */
  crowded(q: T.Vector3, room: number, on: Part): boolean {
    const {r, level} = this.onLine(q.x);
    if (r > 0 && Math.hypot(q.y, q.z - level) < r + room) return true;
    return this.parts.some(p => {
      if (p === on || this.measured.trunk.has(p.id)) return false;
      const {size} = spec(p),
        at = q.clone().applyMatrix4(this.place(p).clone().invert()).toArray();
      return at.every((c, i) => Math.abs(c) < size[i] / 2 + room);
    });
  }
  private design: ReturnType<typeof zonesOn> | null = null;
  /** Colour of the design at a point of a body. */
  colourAt(q: T.Vector3): number {
    this.design ??= zonesOn(this.livery, this.measured.frame, FAMILY.body);
    return SLOT[slotAt(this.design, FAMILY.body, q.x, q.y, q.z)];
  }
  /** Points over the marks on a part (marks.ts), in paint space. */
  byHand(p: Part): {q: T.Vector3; room: number}[] {
    const {shape} = spec(p),
      m = this.place(p),
      round = roundSkin(shape);
    return marksOf(p).flatMap(mark => {
      const {name, number} = this.livery,
        words = mark.text || (mark.kind === 'name' ? name : number),
        wide = markAspect(mark, letteringAspect(words)) * mark.size,
        out: {q: T.Vector3; room: number}[] = [],
        n = Math.ceil(wide / 0.16),
        k = Math.ceil(mark.size / 0.16);
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= k; j++) {
          const u = (i / n - 0.5) * wide,
            v = (j / k - 0.5) * mark.size;
          if (round) {
            const {read, up} = markAxes(mark),
              y = mark.at[0] + u * read[1] + v * up[1],
              {w, h} = round.at(y),
              theta = mark.at[1] + (u * read[0] + v * up[0]) / ((w + h) / 4);
            out.push({q: round.point(y, theta).applyMatrix4(m), room: 0.12});
          } else if (shape?.kind === 'wing') {
            const {read, up} = markAxes(mark, outwardOf(shape, mark.side)),
              q = wingSkin(shape).point(mark.at[0], mark.at[1]);
            q.x += u * read[0] + v * up[0];
            q.y += u * read[1] + v * up[1];
            out.push({q: q.applyMatrix4(m), room: 0.12});
          }
        }
      return out;
    });
  }
  /** Half the width of the hull at a station. */
  private sideAt(a: number): number {
    const s = this.stationAt(a),
      shape = s && spec(s.part).shape;
    if (!s || shape?.kind !== 'body') return Infinity;
    return bodySkin(shape).at(new T.Vector3(a, 0, 0).applyMatrix4(s.toPaint.clone().invert()).y).w / 2;
  }
  /** Whether any of a part can be on the hull at all: an engine out on a wing is not looked at point by point. */
  private reaches(p: Part): boolean {
    this.widest ??= Math.max(...this.line.map(l => l.r + Math.abs(l.level)));
    const at = new T.Vector3().applyMatrix4(this.place(p));
    return Math.hypot(at.y, at.z) - Math.hypot(...spec(p).size) / 2 < this.widest * 1.12 + 0.6;
  }
  private widest: number | null = null;
  /** Where a part stands on the hull or close over it: points in paint space, each with the room it takes. */
  private footprint(p: Part): {q: T.Vector3; room: number}[] {
    const {shape, size} = spec(p),
      m = this.place(p),
      out: {q: T.Vector3; room: number}[] = [],
      add = (v: T.Vector3, room: number) => {
        const q = v.applyMatrix4(m),
          {r, level} = this.onLine(q.x),
          off = Math.hypot(q.y, q.z - level);
        // Off the hull it hides nothing.
        if (r > 0 && off < r * 1.12 + 0.25 + room) out.push({q, room});
      };
    if (shape?.kind === 'cut') return out;
    if (shape?.kind === 'wing') {
      const skin = wingSkin(shape),
        reach = Math.max(0.12, 1.9 * shape.fillet);
      for (let s = 0; s <= 1; s += Math.min(0.2, 0.25 / shape.span))
        for (let x = -0.08; x <= 1.12; x += Math.min(0.1, 0.15 / shape.root))
          for (const side of [1, -1] as const) add(skin.point(s, Math.min(1, Math.max(0, x)), side), reach);
      // (Lane B: a fin that turns as a whole has a seat on its stage, wider than itself and longer.)
      if (shape.moves === 'all' && shape.section === 'wedge') {
        const wide = seatWidth(skin);
        for (let y = -0.6 * wide; y <= shape.root + 1.2 * wide; y += 0.12)
          add(skin.point(0, 1, 0).add(new T.Vector3(0, y, 0)), 2.2 * wide);
      }
      // The fairing laid over the hull from one wing to the other: a sheet of its own, whose edge cuts letters.
      for (const q of this.blister(p, shape)) out.push({q: q.applyMatrix4(m), room: 0.14});
      return out;
    }
    if (shape?.kind === 'body') {
      // A duct, a sponson, a tank slung beside: where its skin really is, not the box round it.
      const skin = bodySkin(drawnBody(shape)),
        rings = Math.max(2, Math.ceil(shape.length / 0.2)),
        steps = Math.max(12, Math.ceil((Math.PI * (size[0] + size[2])) / 2 / 0.2));
      for (let i = 0; i <= rings; i++)
        for (let j = 0; j < steps; j++)
          add(skin.point((i / rings - 0.5) * shape.length, (2 * Math.PI * j) / steps), 0.12);
      return out;
    }
    // Of a wheel on its arm only the arm is on the hull, not the wheel's whole width and length.
    const slim = spec(p).wheel && shape === undefined ? 0.36 : 1,
      n = [0, 1, 2].map(i => Math.max(1, Math.ceil(size[i] / 0.25)));
    for (let i = 0; i <= n[0]; i++)
      for (let j = 0; j <= n[1]; j++)
        for (let k = 0; k <= n[2]; k++)
          add(
            new T.Vector3(
              (i / n[0] - 0.5) * size[0],
              (j / n[1] - 0.5) * size[1],
              (k / n[2] - 0.5) * size[2] * slim
            ),
            0.14
          );
    return out;
  }
  /** Points of the fairing that a wing shares with its twin across the body, in the wing's axes. */
  private blister(p: Part, shape: WingShape): T.Vector3[] {
    const parent = this.trunk.find(s => s.part.id === p.parent),
      twin = this.parts.some(
        q =>
          q.id !== p.id &&
          q.parent === p.parent &&
          spec(q).shape?.kind === 'wing' &&
          Math.hypot(q.p[0] + p.p[0], q.p[1] - p.p[1], q.p[2] - p.p[2]) < 0.05
      );
    if (!parent || !twin) return [];
    const own = this.place(p),
      bodies = [parent, ...this.trunk.filter(s => s !== parent)].flatMap(s => {
        const {shape: hull} = spec(s.part);
        return hull?.kind === 'body' ? [{shape: hull, toBody: s.toPaint.clone().invert().multiply(own)}] : [];
      });
    if (!bodies.length) return [];
    const {hull} = standing(shape, {bodies, paired: true}, 2);
    return hull ? hull.covered(hull.direction(wingSkin(shape).point(0, 0.4)), 0.2) : [];
  }
  /** The flat of a fin (`v` its height) or of a wing (`v` the distance out), ahead of its control surfaces. */
  panel(id: string | null, up: 'h' | 's'): Field | null {
    const p = this.parts.find(q => q.id === id);
    if (!p) return null;
    const {frame} = this.measured,
      {zones} = liveryPlan(this.livery, frame),
      {shape, size} = spec(p),
      m = this.place(p),
      inverse = m.clone().invert(),
      kin = partFamily(p, frame.axis),
      family = FAMILY[kin],
      base = Math.max(0, UNDER.indexOf(stuffIn(liveryOf(p, this.livery), p, kin, {}))),
      box = new T.Box3();
    for (const x of [-1, 1])
      for (const y of [-1, 1])
        for (const z of [-1, 1])
          box.expandByPoint(
            new T.Vector3((x * size[0]) / 2, (y * size[1]) / 2, (z * size[2]) / 2).applyMatrix4(m)
          );
    const middle = box.getCenter(new T.Vector3()),
      sign = up === 's' && middle.y < 0 ? -1 : 1,
      low = up === 'h' ? box.min.z : Math.min(sign * box.min.y, sign * box.max.y),
      high = up === 'h' ? box.max.z : Math.max(sign * box.min.y, sign * box.max.y),
      cell = Math.max(0.025, Math.max(box.max.x - box.min.x, high - low) / 110),
      field = new Field(
        box.min.x,
        low,
        cell,
        cell,
        Math.max(1, Math.ceil((box.max.x - box.min.x) / cell)),
        Math.max(1, Math.ceil((high - low) / cell))
      ),
      q = new T.Vector3(),
      skin = shape?.kind === 'wing' ? wingSkin(shape) : null,
      // (Ahead of its flaps lie the spoilers, if it has any: another panel, another grey.)
      hinge =
        shape?.kind === 'wing' && shape.cuts.length
          ? Math.min(shape.spoilers ? 0.66 : 1, 1 - Math.max(...shape.cuts.map(c => c.chord)))
          : 0.96;
    const axis = new T.Vector3(...(up === 'h' ? [0, 1, 0] : [0, 0, 1])).transformDirection(inverse);
    finish(
      field.filling(a => v => {
        if (up === 'h') q.set(a, middle.y, v);
        else q.set(a, sign * v, middle.z);
        const slot = ground(SLOT[slotAt(zones, family, a, q.y, q.z)] || base);
        // Straight through the panel, which may lean: onto its own plane.
        const local = q.applyMatrix4(inverse);
        if (Math.abs(axis.z) > 0.2) local.addScaledVector(axis, -local.z / axis.z);
        if (skin && shape?.kind === 'wing') {
          const {s, x} = skin.locate(local),
            chord = skin.chord(s),
            foot = Math.min(0.4, (1.9 * shape.fillet + 0.08) / shape.span);
          // Clear of the polished edge, the gap ahead of the control surface, the root's fairing and the tip.
          return s < foot || s > 0.93 || x * chord < 0.09 * chord + 0.03 || x > hinge - 0.04 / chord - 0.015
            ? -1
            : slot;
        }
        return Math.abs(local.x) > 0.42 * size[0] || Math.abs(local.y) > 0.36 * size[1] ? -1 : slot;
      })
    );
    for (const {q: at, room} of this.byHand(p))
      field.block(at.x, up === 'h' ? at.z : Math.abs(at.y), room, room);
    // (Lane B: letters do not run over the bulge above a folded leg.)
    for (const {toLeg, humps} of up === 's' ? bulgesOn(p, this.parts) : []) {
      const back = m.clone().multiply(toLeg.clone().invert());
      for (const h of humps) {
        const at = new T.Vector3(h.x, 0, h.z).applyMatrix4(back);
        // (The leg's plane lies as the craft does: along it runs the leg's Z.)
        field.block(at.x, Math.abs(at.y), h.halfZ + 4 * h.high, h.halfX + 2.2 * h.high);
      }
    }
    // Another panel that stands on it: a tail plane at its tip, a strut.
    for (const other of this.parts) {
      if (other.parent !== p.id || spec(other).shape?.kind === 'cut') continue;
      const at = new T.Vector3().applyMatrix4(this.place(other)),
        root = spec(other).shape,
        where = root?.kind === 'wing' ? wingSkin(root).point(0, 0.5).applyMatrix4(this.place(other)) : at,
        long = root?.kind === 'wing' ? root.root / 2 : Math.max(...spec(other).size) / 2;
      field.block(where.x, up === 'h' ? where.z : Math.abs(where.y), long + 0.05, 0.25);
    }
    return field;
  }
}
/** Width over height of a placed mark. */
const aspectIn = (m: PlacedMark, l: Livery): number =>
  m.what === 'emblem' ? EMBLEM_ASPECT : letteringAspect(m.what === 'name' ? l.name : l.number);
/**
 * Whether a point of a body lies within `room` of a mark as livery-look.ts paints it there: the way it is wrapped or
 * projected, on both of its sides.
 */
export function onMark(m: PlacedMark, livery: Livery, q: T.Vector3, room: number): boolean {
  if (!(m.on & FAMILY.body) || m.face === 'wing') return false;
  const up = q.z - m.level,
    across = m.round
      ? (m.face === 'flank'
          ? Math.atan2(up, Math.abs(q.y))
          : Math.atan2(q.y * Math.sign(up || 1), Math.abs(up))) * m.round
      : m.face === 'flank'
        ? q.z
        : q.y * Math.sign(q.z || 1);
  if (m.round && Math.hypot(q.y, up) > 1.2 * m.round + 0.08) return false;
  // (A plate under the letters is a margin larger.)
  const plate = m.ink >= PLATE ? 0.4 * m.size : 0,
    long = (aspectIn(m, livery) * m.size) / 2 + plate + room,
    tall = m.size / 2 + plate + room,
    upright = m.face === 'upright';
  return Math.abs(q.x - m.a) < (upright ? tall : long) && Math.abs(across - m.v) < (upright ? long : tall);
}
/** Least height (m) of letters on a plate: read from beside the craft. */
const PLATED = 0.055;
/** The name on a white plate screwed to the side, where there is no room for it on one colour. */
function onPlate({field}: HullField, m: LiveryMark, livery: Livery): PlacedMark | null {
  const aspect = aspectOf(m, livery),
    size = Math.min(0.16, m.fit / aspect);
  if (size < PLATED) return null;
  const found = settle(
    field,
    {u: m.a, v: field.v(field.high / 2)},
    size * (aspect + 1.1),
    size * 1.75,
    () => 1,
    PLATED / size,
    0.2,
    true
  );
  return (
    found && {
      what: m.what,
      face: 'flank',
      on: m.on,
      ink: PLATE + 4 * 6,
      a: found.u,
      v: found.v,
      size: size * found.scale,
      round: 0,
      level: 0
    }
  );
}
/** Runs a piece of work that can stop between its steps to its end. */
export function finish<V>(work: Generator<void, V>): V {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
/** The best free place for a rectangle near the one a design asks for. */
function settle(
  field: Field,
  want: {u: number; v: number},
  long: number,
  tall: number,
  across: (u: number) => number,
  smallest: number,
  /** What it costs to leave the wanted line. */
  aside = 0.8,
  /** For a plate, which brings its own ground. */
  anyColour = false
): {u: number; v: number; scale: number; slot: number} | null {
  let best: {u: number; v: number; scale: number; slot: number} | null = null,
    score = -Infinity;
  const length = field.wide * field.du,
    height = field.high * field.dv,
    nearest = (n: number, step: number, from: (i: number) => number) =>
      Array.from({length: Math.ceil(n / step)}, (_, i) => i * step).sort((x, y) => from(x) - from(y)),
    stations = nearest(field.wide, Math.max(1, Math.round(field.wide / 120)), i =>
      Math.abs(field.u(i) - want.u)
    ),
    rows = nearest(field.high, 1, j => Math.abs(field.v(j) - want.v));
  for (let scale = 1; scale >= smallest - 1e-6; scale -= 0.08) {
    // Smaller at its very best is no better than what there is.
    if (scale - 0.0001 < score) break;
    // From the wanted place outward: the first room there is, is the best, and what lies beyond need not be asked.
    for (const i of stations) {
      const u = field.u(i),
        far = scale - 1.6 * (Math.abs(u - want.u) / length);
      if (far <= score) break;
      const hu = (long * scale) / 2,
        hv = (tall * scale) / 2 / across(u);
      for (const j of rows) {
        const v = field.v(j),
          value = far - aside * (Math.abs(v - want.v) / height);
        if (value <= score) break;
        const slot = field.clear(u, v, hu, hv, anyColour);
        if (slot < 0) continue;
        score = value;
        best = {u, v, scale, slot};
        break;
      }
    }
  }
  return best;
}
/** Width over height of a mark as it is drawn. */
const aspectOf = (m: LiveryMark, l: Livery): number =>
  m.what === 'emblem' ? EMBLEM_ASPECT : letteringAspect(m.what === 'name' ? l.name : l.number);
/** Least height (m) a mark is worth painting at. */
const LEAST = {name: 0.09, number: 0.07, emblem: 0.09};
/**
 * The name on the side of a body that is carried on the hull, for a craft whose hull has no room for it (a rover's
 * between its arms): flat on both sides, as high as the side is, where it stands on one colour and nothing is over it.
 */
function onCarried(
  surfaces: CraftSurfaces,
  m: LiveryMark,
  inks: ReturnType<typeof inksOf>
): PlacedMark | null {
  const {livery, measured} = surfaces,
    aspect = aspectOf(m, livery);
  for (const p of surfaces.parts) {
    const {shape} = spec(p);
    if (shape?.kind !== 'body' || measured.trunk.has(p.id) || shape.length < 1.2) continue;
    const place = surfaces.place(p),
      skin = bodySkin(shape),
      middle = new T.Vector3().applyMatrix4(place),
      {w, h} = skin.at(0),
      size = Math.min(0.42 * h, (0.4 * shape.length) / aspect);
    // It must be the widest thing there, and lie along the craft.
    if (Math.abs(place.elements[4]) < 0.9 || Math.abs(middle.y) > 0.05 || size < LEAST.name) continue;
    for (const share of [0, -0.12, 0.12, -0.24, 0.24]) {
      const a = middle.x + share * shape.length,
        at = [-1, 0, 1].flatMap(x =>
          [-1, 0, 1].map(
            y => new T.Vector3(a + (x * aspect * size) / 2, middle.y + w / 2, middle.z + (y * size) / 2)
          )
        ),
        under = surfaces.colourAt(at[4]);
      if (at.some(q => surfaces.colourAt(q) !== under || surfaces.crowded(q, 0.03, p))) continue;
      return {
        what: m.what,
        face: 'flank',
        on: FAMILY.body,
        ink: inkFor(SLOT[m.slot], ground(under), inks),
        a,
        v: middle.z,
        size,
        round: 0,
        level: 0
      };
    }
  }
  return null;
}
/**
 * Lane B: the name on the outer wall of an air duct beside the hull, on both sides: flat, where the wall stands upright, is of one
 * colour and has nothing before it, as large as that allows and as near the mouth.
 */
function onDuct(surfaces: CraftSurfaces, m: LiveryMark, inks: ReturnType<typeof inksOf>): PlacedMark | null {
  const {livery, measured} = surfaces,
    aspect = aspectOf(m, livery);
  let best: PlacedMark | null = null,
    score = 0;
  for (const p of surfaces.parts) {
    const {shape} = spec(p);
    if (shape?.kind !== 'body' || !shape.intake || measured.trunk.has(p.id)) continue;
    const place = surfaces.place(p),
      back = place.clone().invert(),
      skin = bodySkin(shape),
      middle = new T.Vector3().applyMatrix4(place),
      // Each side has its own; the mark is the same on both.
      side = Math.sign(middle.y);
    if (Math.abs(place.elements[4]) < 0.9 || side <= 0) continue;
    const {h} = skin.at(0),
      /** The place on the wall straight out from the middle at a station and a height; null where the wall leans. */
      wall = (a: number, v: number): T.Vector3 | null => {
        // Straight across from there: to the skin, and again at its own distance until it lies at that height.
        const q = new T.Vector3(a, middle.y + side * h, v);
        for (let turn = 0; turn < 12; turn++) {
          const local = q.clone().applyMatrix4(back);
          if (Math.abs(local.y) > shape.length / 2 - 0.25) return null;
          const theta = skin.theta(local),
            on = skin.point(local.y, theta).applyMatrix4(place);
          if (Math.abs(on.z - v) < 0.004)
            return Math.abs(skin.normal(local.y, theta).transformDirection(place).y) < 0.86 ? null : on;
          q.y = on.y;
        }
        return null;
      };
    for (let size = Math.min(0.34 * h, m.fit / aspect); size >= LEAST.name; size -= 0.02)
      for (let share = -0.26; share <= 0.1; share += 0.04)
        for (const up of [0, -0.08, 0.08, -0.16, 0.16, -0.24, 0.24]) {
          const a = middle.x + share * shape.length,
            v = middle.z + up * h,
            value = size * (1 - 0.35 * (share + 0.26)) - 0.05 * Math.abs(up);
          if (value <= score) continue;
          const q = wall(a, v);
          if (!q) continue;
          const under = surfaces.colourAt(q),
            /** Whether the wall is whole, clear and of one colour all over the lettering, looked at so many times along and up it. */
            clear = (along: number, high: number) =>
              steps(-1, 1, along).every(x =>
                steps(-1, 1, high).every(y => {
                  const w = wall(a + (x * (aspect * size + 0.12)) / 2, v + (y * 1.5 * size) / 2);
                  return w && surfaces.colourAt(w) === under && !surfaces.crowded(w, 0.02, p);
                })
              );
          // (Roughly first: most places fall at once.)
          if (!clear(4, 2) || !clear(24, 10)) continue;
          score = value;
          best = {
            what: m.what,
            face: 'flank',
            on: FAMILY.body,
            ink: inkFor(SLOT[m.slot], ground(under), inks),
            a,
            v,
            size,
            round: 0,
            level: 0
          };
        }
  }
  return best;
}
/** The marks of a livery on a craft, each in its place. */
export const layoutMarks = (surfaces: CraftSurfaces): PlacedMark[] => finish(layingMarks(surfaces));
/** The same a step at a time: it stops after every mark, for whoever has a few milliseconds a frame to give. */
export function* layingMarks(surfaces: CraftSurfaces): Generator<void, PlacedMark[]> {
  const {livery, measured} = surfaces,
    {marks} = liveryPlan(livery, measured.frame),
    inks = inksOf(livery),
    grounds = groundsOf(livery),
    hulls = new Map<string, HullField>(),
    panels = new Map<string, Field | null>(),
    placed: PlacedMark[] = [],
    order = {name: 0, emblem: 1, number: 2};
  for (const wish of [...marks].sort((x, y) => order[x.what] - order[y.what])) {
    yield;
    const beside = wish.duct ? onDuct(surfaces, wish, inks) : null;
    if (beside) {
      placed.push(beside);
      continue;
    }
    const aspect = aspectOf(wish, livery),
      // Read round a tube a mark is whole only while no end of it goes over the horizon: 55 degrees at the most. A number
      // that is longer reads down, like the name.
      arc = 0.96 * surfaces.radius(wish.a),
      titled = placed.find(p => p.what === 'name' && p.face === 'rocket'),
      long_ =
        wish.face === 'upright' &&
        wish.what === 'number' &&
        Math.min(
          wish.size,
          wish.fit / aspect,
          titled ? Math.max(0.42 * titled.size, 0.12 * surfaces.radius(titled.a)) : Infinity
        ) *
          aspect >
          arc,
      m: LiveryMark = long_
        ? {...wish, face: 'rocket', fit: 1.6 * wish.fit}
        : wish.face === 'upright' && arc > 0
          ? {...wish, fit: Math.min(wish.fit, arc)}
          : wish,
      name = placed.find(p => p.what === 'name' && p.face === 'rocket'),
      // One scale for all the lettering of a rocket: the emblem as high as the name, the number under half of it.
      size = Math.min(
        m.size,
        m.fit / aspect,
        // (But never too small for a large hull.)
        (m.face === 'upright' || long_) && name
          ? Math.max(
              name.size * (m.what === 'emblem' ? 1.15 : 0.42),
              surfaces.radius(name.a) * (m.what === 'emblem' ? 0.42 : 0.12)
            )
          : Infinity
      ),
      wanted = SLOT[m.slot],
      // Room round it: a third of the letters' height, at least three fingers.
      air = Math.max(0.05, (m.what === 'emblem' ? 0.12 : 0.3) * size),
      upright = m.face === 'upright',
      hull = m.on & FAMILY.body && m.face !== 'wing',
      smallest = Math.max(0.3, LEAST[m.what] / size);
    if (smallest > 1) continue;
    if (hull) {
      const facing = m.face === 'flank' ? 'flank' : 'front',
        flag = placed.find(p => p.what === 'emblem' && p.face === 'upright'),
        // Upright on a rocket the letters' height runs along the craft.
        long = (upright ? size : size * aspect) + 2 * air,
        tall = (upright ? size * aspect : size) + 2 * air;
      // On a hull with sides letters stand flat on them, as they are read; on a tube they are wrapped round it. Where
      // the one finds no place the other may.
      for (const flat of surfaces.sided ? [true, false] : [false, true]) {
        const key = (flat ? 'side ' : '') + facing,
          surface = hulls.get(key) ?? (yield* flat ? surfaces.side(facing) : surfaces.hull(facing));
        hulls.set(key, surface);
        const {field, radius, level} = surface,
          v = facing === 'flank' ? m.v - level(m.a) : m.v,
          want = {
            // The number right under the emblem.
            u:
              m.what === 'number' && (upright || long_) && flag
                ? flag.a + flag.size / 2 + (long_ ? 0.5 * size * aspect + 0.5 * size : 1.1 * size)
                : m.a,
            v: flat ? v : Math.asin(Math.max(-0.95, Math.min(0.95, v / Math.max(0.1, radius(m.a)))))
          },
          // All that stands on a rocket stands on one line down its front.
          settled = (least: number, aside: number) =>
            settle(
              field,
              want,
              long,
              tall,
              u => Math.max(0.1, radius(u)),
              least,
              facing === 'front' ? aside : 0.8
            ),
          // A number or an emblem rather stands elsewhere than small: squeezed in, it is a smudge.
          found =
            (m.what === 'name' ? null : settled(Math.max(0.8, smallest), 60)) ??
            settled(smallest, long_ ? 60 : 9);
        if (!found) continue;
        const r = radius(found.u);
        placed.push({
          what: m.what,
          face: m.face,
          on: m.on,
          ink: inkFor(wanted, found.slot, inks, grounds),
          a: found.u,
          v: found.v * r,
          size: size * found.scale,
          round: flat ? 0 : r,
          level: flat ? 0 : level(found.u)
        });
        field.block(found.u, found.v, (long * found.scale) / 2, (tall * found.scale) / 2 / r);
        break;
      }
      continue;
    }
    const id = m.face === 'wing' ? measured.wing : measured.fin,
      key = m.face + id,
      field = panels.has(key) ? (panels.get(key) ?? null) : surfaces.panel(id, m.face === 'wing' ? 's' : 'h');
    panels.set(key, field);
    if (!field) continue;
    // On a wing the letters run outward: along v.
    const lies = m.face === 'wing',
      long = (lies ? size : size * aspect) + 2 * air * 0.6,
      tall = (lies ? size * aspect : size) + 2 * air * 0.6,
      found = settle(field, {u: m.a, v: m.v}, long, tall, () => 1, smallest);
    if (!found) continue;
    placed.push({
      what: m.what,
      face: m.face,
      on: m.on,
      // (A wing of its own material is grey, whatever the first colour is.)
      ink: inkFor(wanted, found.slot, inks, grounds),
      a: found.u,
      v: found.v,
      size: size * found.scale,
      round: 0,
      level: 0
    });
    field.block(found.u, found.v, (long * found.scale) / 2, (tall * found.scale) / 2);
  }
  const name = marks.find(m => m.what === 'name' && m.face === 'flank');
  if (name && !placed.some(m => m.what === 'name')) {
    const plate =
      onCarried(surfaces, name, inks) ??
      (surfaces.sided ? onPlate(yield* surfaces.side(), name, livery) : null);
    if (plate) placed.push(plate);
  }
  return placed;
}
/** The colour a mark is painted in on a ground: the design's own, if it can be read there. */
function inkOn(
  wanted: number,
  under: number,
  inks: readonly (readonly number[])[],
  grounds: readonly (readonly number[])[]
): number {
  const reads = (i: number) => contrast(inks[i], grounds[under]);
  if (reads(wanted) >= READABLE) return wanted;
  let best = wanted;
  for (const i of [1, 0, 2, 3, 4]) if (reads(i) > reads(best) * 1.15) best = i;
  return best;
}
/** The inks of a mark on its two sides, as one number (PlacedMark.ink). */
function inkFor(wanted: number, under: number, inks: readonly (readonly number[])[], grounds = inks): number {
  const [one, other] = coloursOf(under);
  return inkOn(wanted, one, inks, grounds) + 5 * inkOn(wanted, other, inks, grounds);
}
