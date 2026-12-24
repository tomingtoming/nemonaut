// Measures a craft for its livery: which way it points, where its body, tail and stages are (livery-plan.ts
// LiveryFrame), what kind of craft it is, and which code each part wears. Pure (vector maths of three.js only).
import * as T from 'three';
import {spec, PARTS, type Part} from './catalog.js';
import {usesAxialControls, instrumentForward, instrumentRotation} from './command-frame.js';
import {boxCorners, partPointToVessel, partRotation} from './part-frame.js';
import {wingSkin} from './shape-skin.js';
import {
  readLivery,
  type Family,
  type Livery,
  type LiveryClass,
  type LiveryFrame,
  type ReadLivery
} from './livery-plan.js';
import {defaultScheme, liveryScheme, schemeLivery} from './livery-schemes.js';

type Placed = Pick<
  Part,
  'id' | 'type' | 'p' | 'r' | 'shape' | 'parent' | 'attachment' | 'paint' | 'paintPose'
>;
type FramePart = Placed & Part;

/** Rows of the turn from the craft's axes into paint space: which way a (aft), s and h point in the craft. */
export function frameAxes(axis: LiveryFrame['axis']): {a: T.Vector3; s: T.Vector3; h: T.Vector3} {
  if (axis === 'up')
    return {a: new T.Vector3(0, -1, 0), s: new T.Vector3(1, 0, 0), h: new T.Vector3(0, 0, 1)};
  const sign = axis[0] === '+' ? 1 : -1,
    forward = axis[1] === 'z' ? new T.Vector3(0, 0, sign) : new T.Vector3(sign, 0, 0),
    h = new T.Vector3(0, 1, 0);
  // Port side positive: with the nose to the viewer's left, lettering there reads aft.
  return {a: forward.clone().negate(), s: h.clone().cross(forward), h};
}
/** The matrix from a craft's axes into its paint space (x = a, y = s, z = h). */
export function paintMatrix(f: LiveryFrame): T.Matrix4 {
  const {a, s, h} = frameAxes(f.axis),
    turn = new T.Matrix4().set(a.x, a.y, a.z, 0, s.x, s.y, s.z, 0, h.x, h.y, h.z, 0, 0, 0, 0, 1);
  return turn.multiply(new T.Matrix4().makeTranslation(-f.origin[0], -f.origin[1], -f.origin[2]));
}
const isWing = (d: ReturnType<typeof spec>) =>
  !!d.wing || d.shape?.kind === 'wing' || d.shape?.kind === 'cut';
/** What a part's skin counts as for the zones of a design. */
export function partFamily(p: Pick<Part, 'type' | 'shape' | 'r'>, axis: LiveryFrame['axis']): Family {
  const d = spec(p);
  if (isWing(d)) {
    const {s, h} = frameAxes(axis),
      across = new T.Vector3(1, 0, 0).applyQuaternion(partRotation(p));
    return Math.abs(across.dot(s)) >= Math.abs(across.dot(h)) ? 'wing' : 'fin';
  }
  if (/^sail/.test(p.type)) return 'fin';
  if (d.thrust || /^radialDecoupler/.test(p.type)) return 'pod';
  if (d.shape || d.control || d.cat === '燃料' || d.cat === '船舶' || d.stackDiameters || d.cargoBay)
    return 'body';
  return 'pod';
}
/** Not much taller than its bodies are wide with their legs: a lander of two stages, not a launcher on legs. */
function squat(parts: readonly FramePart[]): boolean {
  const box = new T.Box3();
  for (const p of parts) {
    const at = new T.Vector3(...p.p),
      [w, h, d] = spec(p).size;
    box.expandByPoint(at.clone().add(new T.Vector3(w, h, d).divideScalar(2)));
    box.expandByPoint(at.sub(new T.Vector3(w, h, d).divideScalar(2)));
  }
  const {x, y, z} = box.getSize(new T.Vector3());
  return y < 2 * Math.max(x, z);
}
/** What kind of craft a set of parts is, for the design it wears first. */
export function craftKind(parts: readonly FramePart[]): LiveryClass {
  const specs = parts.map(p => ({type: p.type, d: spec(p)})),
    has = (test: (s: (typeof specs)[number]) => boolean) => specs.some(test);
  if (has(s => /pressureHull|ballast|^bow(Research|Sonar)/.test(s.type))) return 'submarine';
  // A screw or a tower is on either.
  if (has(s => s.d.cat === '船舶' && !s.d.thrust && !/^(sail|screw|rudder)/.test(s.type))) return 'ship';
  if (has(s => s.d.thrustMedium === 'water')) {
    // Hulls of their own shape: what is round all along goes under water.
    const hulls = specs.flatMap(s => (s.d.shape?.kind === 'body' ? [s.d.shape] : [])),
      round = (b: {w: number; h: number; n: number}) => b.n < 2.6 && b.w / b.h > 0.85 && b.w / b.h < 1.18;
    return hulls.length && hulls.every(b => round(b.front) || round(b.rear)) ? 'submarine' : 'ship';
  }
  if (has(s => !!s.d.wing) && !usesAxialControls(parts, PARTS)) {
    let low = Infinity,
      high = -Infinity;
    for (const p of parts)
      if (spec(p).wing) {
        low = Math.min(low, p.p[0]);
        high = Math.max(high, p.p[0]);
      }
    return high - low > 14 ? 'transport' : 'jet';
  }
  if (has(s => !!s.d.wheel)) return 'rover';
  if (has(s => /^(landingLeg|landerLeg)/.test(s.type)) && (!has(s => !!s.d.decoupler) || squat(parts)))
    return 'lander';
  return 'rocket';
}
/**
 * Forward of a craft that lies although its command part does not say so (a probe core built in nose up): along
 * its length, away from the tail, or from the engines where it has none.
 */
function lyingAxis(parts: readonly FramePart[]): LiveryFrame['axis'] {
  const bodies = parts.filter(p => !isWing(spec(p))),
    box = new T.Box3().setFromPoints((bodies.length ? bodies : parts).map(p => new T.Vector3(...p.p))),
    size = box.getSize(new T.Vector3()),
    middle = box.getCenter(new T.Vector3()),
    key = size.x > size.z ? 'x' : 'z',
    fins = parts.filter(p => isWing(spec(p)) && partFamily(p, key === 'x' ? '+x' : '+z') === 'fin'),
    aft = fins.length ? fins : parts.filter(p => spec(p).thrust),
    off = aft.reduce((sum, p) => sum + new T.Vector3(...p.p)[key] - middle[key], 0);
  if (Math.max(size.x, size.z) < size.y) return 'up';
  return key === 'x' ? (off > 0 ? '-x' : '+x') : off > 0 ? '-z' : '+z';
}
function forwardAxis(parts: readonly FramePart[]): LiveryFrame['axis'] {
  const axial = usesAxialControls(parts, PARTS);
  if (axial) return 'up';
  const v = instrumentForward(false, instrumentRotation([...parts], false, PARTS));
  if (Math.abs(v.y) > Math.max(Math.abs(v.x), Math.abs(v.z))) return lyingAxis(parts);
  return Math.abs(v.z) >= Math.abs(v.x) ? (v.z >= 0 ? '+z' : '-z') : v.x >= 0 ? '+x' : '-x';
}
/** A craft measured: the frame of its livery, and the parts its lettering can stand on. */
export interface MeasuredCraft {
  frame: LiveryFrame;
  /** The bodies that make its trunk; its largest fin and wing panel. */
  trunk: ReadonlySet<string>;
  fin: string | null;
  wing: string | null;
}
export const measureFrame = (parts: readonly FramePart[]): LiveryFrame => measureCraft(parts).frame;
/** Measures a complete craft. */
export function measureCraft(parts: readonly FramePart[]): MeasuredCraft {
  const axis = forwardAxis(parts),
    {a, s, h} = frameAxes(axis),
    boxes = parts.map(p => {
      const d = spec(p),
        q = partRotation(p),
        at = new T.Vector3(...p.p),
        box = new T.Box3();
      for (const c of boxCorners(d.size)) {
        c.applyQuaternion(q).add(at);
        box.expandByPoint(new T.Vector3(c.dot(a), c.dot(s), c.dot(h)));
      }
      return {p, d, box, family: partFamily(p, axis)};
    }),
    bodies = boxes.filter(b => b.family === 'body'),
    // The trunk: the largest bodies' middlemost and all that is joined to it end to end.
    largest = Math.max(0, ...bodies.map(b => volume(b.box))),
    centre = bodies
      .reduce(
        (sum, b) => sum.addScaledVector(b.box.getCenter(new T.Vector3()), volume(b.box)),
        new T.Vector3()
      )
      .divideScalar(bodies.reduce((sum, b) => sum + volume(b.box), 0) || 1),
    first =
      bodies
        .filter(b => volume(b.box) > 0.45 * largest)
        .map(b => ({
          b,
          off: Math.hypot(b.box.min.y + b.box.max.y - 2 * centre.y, b.box.min.z + b.box.max.z - 2 * centre.z)
        }))
        .sort((x, y) => x.off - y.off)[0]?.b ?? boxes[0],
    trunk = new Set([first.p.id]),
    axisAt = first.box.getCenter(new T.Vector3()),
    nearAxis = (b: T.Box3) => {
      const at = b.getCenter(new T.Vector3());
      return Math.hypot(at.y - axisAt.y, at.z - axisAt.z) < 0.3 * (b.max.y - b.min.y);
    };
  for (let grown = true; grown;) {
    grown = false;
    for (const {p, box} of boxes) {
      // Through an engine between two stages too, but not out along a wing or a boom.
      if (trunk.has(p.id) || !nearAxis(box)) continue;
      const joined =
        (p.parent !== null && trunk.has(p.parent) && p.attachment?.mode !== 'surface') ||
        boxes.some(b => b.p.parent === p.id && b.p.attachment?.mode !== 'surface' && trunk.has(b.p.id));
      if (joined) {
        trunk.add(p.id);
        grown = true;
      }
    }
  }
  const chain = bodies.filter(b => trunk.has(b.p.id)).concat(bodies.length ? [] : [first]),
    // Hulls side by side count as one body; elsewhere the body is as wide as most of its length.
    hulls = boxes.filter(b => b.d.volume && b.d.cat === '船舶'),
    fullest = hulls.length
      ? hulls.reduce((all, b) => all.union(b.box), new T.Box3())
      : prevailing(chain.map(b => b.box)),
    middle = fullest.getCenter(new T.Vector3()),
    size = fullest.getSize(new T.Vector3()),
    hull = bodies.length ? bodies : boxes,
    front = Math.min(...hull.map(b => b.box.min.x)),
    aft = Math.max(...boxes.map(b => b.box.max.x)),
    width = size.y / 2,
    // From the measured origin on: everything below is relative to it.
    station = (v: number) => v - front,
    full = (hulls.length ? hulls : chain).filter(
      b => b.box.max.y - b.box.min.y > (hulls.length ? 0.2 : 1.7) * width
    ),
    noseOf = (b: (typeof boxes)[number]) => {
      const run = b.box.max.x - b.box.min.x,
        cap = b.d.shape?.kind === 'body' ? (b.d.shape.caps?.front?.length ?? 0) : 0;
      return (
        b.box.min.x + (cap || (b.d.commandFrame === 'forward' && b.box.min.x <= front + 0.01 ? 0.7 * run : 0))
      );
    },
    span = Math.max(width, ...boxes.map(b => Math.max(b.box.max.y - middle.y, middle.y - b.box.min.y))),
    // Not the upright tips of a wing.
    fins = boxes.filter(
      b =>
        b.family === 'fin' &&
        Math.abs((b.box.min.y + b.box.max.y) / 2 - middle.y) < Math.max(width, 0.3 * span)
    ),
    fin = fins.length ? fins.reduce((x, y) => (side(y.box) > side(x.box) ? y : x)) : null,
    chainAft = Math.max(...chain.map(b => b.box.max.x)),
    decouplers = chain.filter(b => b.d.decoupler).map(b => (b.box.min.x + b.box.max.x) / 2),
    top = Math.max(...boxes.map(b => b.box.max.z)) - middle.z,
    length = station(aft),
    tail =
      axis === 'up' || !fins.length
        ? axis === 'up'
          ? station(chainAft)
          : 0.78 * length
        : station(Math.min(...fins.map(b => b.box.min.x))),
    origin = new T.Vector3()
      .addScaledVector(a, front)
      .addScaledVector(s, middle.y)
      .addScaledVector(h, middle.z);
  const wings = boxes.filter(b => b.family === 'wing'),
    wing = wings.length ? wings.reduce((x, y) => (plan(y.box) > plan(x.box) ? y : x)) : null,
    onFin = panelPlace(fin, 0.46, front, middle.z, a, h),
    onWing = panelPlace(wing, 0.56, front, middle.y, a, s);
  const frame: LiveryFrame = {
    axis,
    origin: [origin.x, origin.y, origin.z],
    length: Math.max(0.1, length),
    width: Math.max(0.05, width),
    height: Math.max(0.05, size.z / 2),
    top: Math.max(size.z / 2, top),
    span,
    nose: Math.max(0, station(Math.min(...full.map(noseOf)))),
    split: axis === 'up' && decouplers.length ? station(Math.max(...decouplers)) : 0,
    tail,
    bottom: Math.min(...boxes.map(b => b.box.min.z)) - middle.z,
    finA: onFin.a,
    finH: onFin.out,
    finChord: onFin.chord,
    wingA: onWing.a,
    wingS: Math.abs(onWing.out),
    wingChord: onWing.chord
  };
  return {frame, trunk: new Set(chain.map(b => b.p.id)), fin: fin?.p.id ?? null, wing: wing?.p.id ?? null};
}
/** Where lettering fits on a wing or a fin: at a share of its span, ahead of the control surfaces. */
function panelPlace(
  b: {p: FramePart; d: ReturnType<typeof spec>; box: T.Box3} | null,
  share: number,
  front: number,
  level: number,
  a: T.Vector3,
  out: T.Vector3
): {a: number; out: number; chord: number} {
  if (!b) return {a: 0, out: 0, chord: 0};
  const {shape} = b.d;
  if (shape?.kind === 'wing') {
    const skin = wingSkin(shape),
      fixed = 1 - Math.max(0, ...shape.cuts.map(c => c.chord)),
      at = partPointToVessel(b.p, skin.point(share, fixed / 2).toArray());
    return {a: at.dot(a) - front, out: at.dot(out) - level, chord: skin.chord(share) * fixed};
  }
  const at = partPointToVessel(b.p, [0, 0, 0]);
  return {a: at.dot(a) - front, out: at.dot(out) - level, chord: b.box.max.x - b.box.min.x};
}
const plan = (b: T.Box3) => (b.max.x - b.min.x) * (b.max.y - b.min.y);
const side = (b: T.Box3) => (b.max.x - b.min.x) * (b.max.z - b.min.z);
const volume = (b: T.Box3) => {
    const v = b.getSize(new T.Vector3());
    return v.x * v.y * v.z;
  },
  /** The box of the width that takes up the most length. */
  prevailing = (boxes: readonly T.Box3[]): T.Box3 => {
    const lengths = new Map<number, {length: number; box: T.Box3}>();
    for (const box of boxes) {
      const key = Math.round((box.max.y - box.min.y) * 5),
        known = lengths.get(key) ?? {length: 0, box};
      known.length += box.max.x - box.min.x;
      if (box.max.z - box.min.z > known.box.max.z - known.box.min.z) known.box = box;
      lengths.set(key, known);
    }
    return [...lengths.values()].reduce((x, y) => (y.length > x.length ? y : x)).box;
  };

/** The livery all parts of a craft share: what the first part without paint of its own wears, or none. */
export function craftLivery(parts: readonly {paint?: string}[]): ReadLivery | null {
  for (const p of parts) {
    const known = readLivery(p.paint);
    if (known && !known.own) return known;
  }
  return null;
}
/** The livery of a craft nobody has painted. */
export const unpainted = (parts: readonly FramePart[]): Livery =>
  schemeLivery(defaultScheme(craftKind(parts)));

/** Whether a body is wrapped in blankets of foil by the design it wears. */
export function wearsFoil(p: FramePart, parts: readonly FramePart[]): boolean {
  if (spec(p).shape?.kind !== 'body') return false;
  const worn = readLivery(p.paint)?.livery.scheme ?? defaultScheme(craftKind(parts)).id;
  return liveryScheme(worn).secondMaterial === 'foil';
}
