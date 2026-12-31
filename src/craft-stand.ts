// What a craft stands on in the hall: its own wheels or legs, a launch stand that holds a rocket by the foot of its lowest
// body, or a cradle of two or three frames under whatever lies. Worked out from the parts, not from their drawings, and
// given as plain beams in the craft's axes (workshop-bay.ts draws them). Pure.
import * as T from 'three';
import {spec, type Part, type PartDefinition} from './catalog.js';
import {partPointToVessel, partRotation} from './part-frame.js';
import {bodySkin} from './shape-skin.js';
import {OPENING_VIEW} from './workshop-camera.js';
import type {Section} from './shape.js';
import {boundsOf, orientedBounds, overlapDepth, type OrientedBounds} from './assembly-interference.js';
import {coveredOn, type Covered} from './pad-room.js';
import {finish} from './livery-layout.js';
import {SKIN_RATIO} from './surface-mount.js';

export type StandKind = 'own' | 'launch' | 'cradle' | 'none';
/** Height (m) of a stand under a craft that is shown as it will be left standing. */
export const STAND_HEIGHT: Readonly<Record<StandKind, number>> = {own: 0, launch: 0.75, cradle: 0.5, none: 0};
export interface Beam {
  size: readonly [number, number, number];
  at: readonly [number, number, number];
  /** Turn about the upright, then the pitch across the craft and the lean about its length (rad). */
  turn?: number;
  pitch?: number;
  lean?: number;
  look: 'steel' | 'paint' | 'band' | 'pad';
  round?: true;
}
export const LEG = /^land(er|ing)Leg/;
/** What a craft stands on. */
export function standKind(parts: readonly Part[]): StandKind {
  if (!parts.length) return 'none';
  // All by the catalogue's boxes: the models' own reach a little farther, a leg's by a third of a metre.
  const foot = (p: Part) => orientedBounds(p, boundsOf(p)).aabb.min.y,
    isFoot = (p: Part) => !!spec(p).wheel || LEG.test(p.type),
    feet = parts.filter(isFoot);
  if (
    feet.length >= 3 &&
    Math.min(...feet.map(foot)) - Math.min(Infinity, ...parts.filter(p => !isFoot(p)).map(foot)) < 0.35
  )
    return 'own';
  let lying = 0;
  for (const p of parts)
    if (holds(p)) {
      const [w, h, d] = spec(p).size;
      lying += w * h * d * (Math.abs(wayUp(p).y) > 0.7 ? -1 : 1);
    }
  return lying > 0 ? 'cradle' : 'launch';
}
/** A body that can be held: what is not an engine, a wing, a wheel or a small fitting. */
const holds = (p: Part): boolean => {
  const d = spec(p);
  return (
    !(d.thrust || d.wing || d.wheel || d.rcsThrust || d.solarPower) && d.cat !== '装備' && !LEG.test(p.type)
  );
};
const wayUp = (p: Part) => new T.Vector3(0, 1, 0).applyQuaternion(partRotation(p));

/** A frame that carries several stacks under one: neither a wall to press on nor round. */
const spreads = ({size, stackDiameters}: PartDefinition): boolean =>
  Math.min(size[0], size[2]) > 1.3 * Math.max(...(stackDiameters ?? []).map(v => v ?? 0));

// ── What a stand must not touch ──────────────────────────────────────────────────────────────────
/** A part as the search sees it: a round one that stands upright as a cylinder, any other as its box. */
interface Solid {
  id: string;
  low: number;
  high: number;
  round: {x: number; z: number; r: number} | null;
  box: OrientedBounds;
}
/** Air left between a beam and a part it does not hold (m): the least, and what looks free. */
const AIR = 0.04,
  FREE = 0.18;
function solidsOf(parts: readonly Part[]): Solid[] {
  return parts.map(p => {
    const d = spec(p),
      // (A wing is drawn with a fillet round its root.)
      box = orientedBounds(p, boundsOf(p).expandByScalar(d.wing ? 0.1 : 0)),
      {shape} = p,
      upright = Math.abs(wayUp(p).y) > 0.99,
      width =
        shape?.kind === 'body' || (shape?.kind === 'shell' && shape.form !== 'fairing')
          ? Math.max(d.size[0], d.size[2])
          : d.stackDiameters && !shape && !spreads(d)
            ? Math.max(d.stackDiameters[0] ?? 0, d.stackDiameters[1] ?? 0, Math.min(d.size[0], d.size[2]))
            : null;
    // (A square body reaches farther out at its corners than a round one.)
    const square = shape?.kind === 'body' && Math.max(shape.front.n, shape.rear.n) > 2.5;
    return {
      id: p.id,
      low: box.aabb.min.y,
      high: box.aabb.max.y,
      round: upright && width !== null && !square ? {x: p.p[0], z: p.p[2], r: width / 2} : null,
      box
    };
  });
}
const beamTurn = ({turn = 0, pitch = 0, lean = 0}: Beam) => new T.Euler(pitch, turn, lean, 'YXZ');
/** Places on the pressing face of a pad, close enough together that nothing worth seeing lies between; `x` or `y`: which face. */
function faceOf(pad: Beam, face: 'x' | 'y'): T.Vector3[] {
  const q = new T.Quaternion().setFromEuler(beamTurn(pad)),
    [w, h, d] = pad.size,
    [along, across] = [face === 'x' ? h : w, d],
    [n, k] = [along, across].map(v => Math.max(1, Math.ceil(v / 0.06)));
  return Array.from({length: (n + 1) * (k + 1)}, (_, i) => {
    const u = ((i % (n + 1)) / n - 0.5) * along,
      v = (Math.floor(i / (n + 1)) / k - 0.5) * across;
    return (face === 'x' ? new T.Vector3(-w / 2, u, v) : new T.Vector3(u, h / 2, v))
      .applyQuaternion(q)
      .add(new T.Vector3(...pad.at));
  });
}
/** The first part a beam touches, but for those it may. */
function touched(beam: Beam, solids: readonly Solid[], but: ReadonlySet<string>, air = AIR): Solid | null {
  const [w, h, d] = beam.size,
    [x, y, z] = beam.at,
    reach = Math.hypot(w, h, d) / 2 + air,
    level = !beam.lean && !beam.pitch;
  let box: OrientedBounds | null = null;
  for (const solid of solids) {
    if (but.has(solid.id)) continue;
    if (level && (y + h / 2 + air < solid.low || y - h / 2 - air > solid.high)) continue;
    const {round} = solid;
    if (round && level) {
      // The circle's middle in the beam's own axes, seen from above.
      const {turn = 0} = beam,
        [dx, dz] = [round.x - x, round.z - z],
        along = Math.abs(dx * Math.cos(turn) - dz * Math.sin(turn)),
        across = Math.abs(dx * Math.sin(turn) + dz * Math.cos(turn)),
        r = beam.round ? w / 2 : 0,
        gap = beam.round
          ? Math.hypot(dx, dz) - r
          : Math.hypot(Math.max(0, along - w / 2), Math.max(0, across - d / 2));
      if (gap < round.r + air) return solid;
      continue;
    }
    if (solid.box.center.distanceTo(new T.Vector3(x, y, z)) > reach + solid.box.half.length()) continue;
    if (!box) {
      const half = new T.Vector3(w / 2 + air, h / 2 + air, d / 2 + air),
        r = new T.Euler().setFromQuaternion(new T.Quaternion().setFromEuler(beamTurn(beam)));
      box = orientedBounds({p: [x, y, z], r: [r.x, r.y, r.z]}, new T.Box3(half.clone().negate(), half));
    }
    if (overlapDepth(box, solid.box) > 0) return solid;
  }
  return null;
}

// ── The launch stand ─────────────────────────────────────────────────────────────────────────────
/** How far the wall of a section is from its middle; null at the corner of a square one, where a pad would tilt. */
function wallAt({w, h, n}: Section, angle: number): number | null {
  const [c, s] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  if (n > 2.5 && Math.min(c, s) > 0.05) return null;
  return ((c / (w / 2)) ** n + (s / (h / 2)) ** n) ** (-1 / n);
}
/** Bodies one over another, which one set of arms can hold. */
interface Column {
  x: number;
  z: number;
  low: number;
  /** `radius`: from the axis to the wall at a height and an angle of the hall; null where a pad would not lie flat. */
  bodies: {part: Part; low: number; high: number; radius(y: number, a: number): number | null}[];
}
function columnsOf(parts: readonly Part[]): Column[] {
  const columns: Column[] = [];
  for (const p of parts) {
    const {shape} = p,
      d = spec(p),
      way = wayUp(p).y;
    if (!holds(p) || Math.abs(way) < 0.99 || shape?.kind === 'wing' || shape?.kind === 'cut') continue;
    if (shape?.kind === 'shell' && shape.form === 'fairing') continue;
    const half = d.size[1] / 2,
      skin = shape?.kind === 'body' ? bodySkin(shape) : null,
      [top, bottom] = d.stackDiameters ?? [null, null];
    const angle = (a: number) => {
      const v = new T.Vector3(Math.cos(a), 0, Math.sin(a)).applyQuaternion(partRotation(p).invert());
      return Math.atan2(v.z, v.x);
    };
    let radius: (y: number, a: number) => number | null;
    if (skin)
      radius = (y, a) => {
        const s = skin.at((y - p.p[1]) * way);
        return Math.hypot(s.x, s.z) > 0.03 ? null : wallAt(s, angle(a));
      };
    else if (shape?.kind === 'shell') {
      const {front, rear} = shape;
      radius = (y, a) => {
        const t = 0.5 + ((y - p.p[1]) * way) / (2 * half),
          mix = (key: 'w' | 'h' | 'n') => T.MathUtils.lerp(rear[key], front[key], t);
        return wallAt({w: mix('w'), h: mix('h'), n: mix('n')}, angle(a));
      };
    } else {
      // Stock tanks and rings: straight ones, whose wall is where the catalogue says.
      if (top === null || bottom === null || top !== bottom || d.heatShield || spreads(d)) continue;
      radius = () => (top / 2) * SKIN_RATIO;
    }
    if (Math.min(d.size[0], d.size[2]) < 0.5) continue;
    let column = columns.find(c => Math.hypot(c.x - p.p[0], c.z - p.p[2]) < 0.05);
    if (!column) columns.push((column = {x: p.p[0], z: p.p[2], low: Infinity, bodies: []}));
    column.low = Math.min(column.low, p.p[1] - half);
    column.bodies.push({part: p, low: p.p[1] - half, high: p.p[1] + half, radius});
  }
  return columns;
}
// What the posts hide of the engines, as the hall's first camera sees the craft.
const TO_VIEWER = new T.Vector3(...OPENING_VIEW).normalize(),
  TO_RIGHT = new T.Vector3(0, 1, 0).cross(TO_VIEWER).normalize();
interface Bell {
  points: T.Vector3[];
  /** Its middle, and how far its points are from it to either side. */
  at: readonly number[];
  wide: number;
}
/** The faces that the engines a stand has to do with show to the viewer, as points; `under`: only below this height. */
function bellsOf(parts: readonly Part[], under = Infinity): Bell[] {
  return parts.flatMap(p => {
    const d = spec(p);
    if (!d.thrust || Math.abs(wayUp(p).y) < 0.9 || p.p[1] - d.size[1] / 2 > under) return [];
    const points: T.Vector3[] = [],
      // (And a hand's breadth beside it, that no post stands right at its edge.)
      half = 1.15 * (Math.min(d.size[0], d.size[2]) / 2);
    for (let i = -3; i <= 3; i++)
      for (let k = 0; k < 6; k++) {
        // (A bell is narrower at its head.)
        const high = (k + 0.5) / 6 - 0.5,
          wide = half * (0.95 - 0.45 * (high + 0.5));
        points.push(
          new T.Vector3(p.p[0], p.p[1] + high * d.size[1], p.p[2]).addScaledVector(TO_RIGHT, (i / 3) * wide)
        );
      }
    return [{points, at: p.p, wide: half}];
  });
}
/** A beam in its own axes against the line from a point to the viewer. */
function hides(b: Beam, q: T.Vector3): boolean {
  const {turn = 0} = b,
    [x, y, z] = [q.x - b.at[0], q.y - b.at[1], q.z - b.at[2]];
  // (Most stand beside the line: the distance across it, seen from above.)
  const aside = Math.abs(x * TO_RIGHT.x + z * TO_RIGHT.z);
  if (aside > (b.size[0] + b.size[2]) / 2) return false;
  const c = Math.cos(turn),
    s = Math.sin(turn),
    from = [x * c - z * s, y, x * s + z * c],
    way = [TO_VIEWER.x * c - TO_VIEWER.z * s, TO_VIEWER.y, TO_VIEWER.x * s + TO_VIEWER.z * c];
  let near = 0,
    far = Infinity;
  for (let i = 0; i < 3; i++) {
    const half = b.size[i] / 2;
    if (Math.abs(way[i]) < 1e-9) {
      if (Math.abs(from[i]) > half) return false;
      continue;
    }
    const one = (-half - from[i]) / way[i],
      two = (half - from[i]) / way[i];
    near = Math.max(near, Math.min(one, two));
    far = Math.min(far, Math.max(one, two));
  }
  return near < far;
}
/** Share of the engines that beams stand before, 0 to 1: of the one that is hidden most. */
function hidden(bells: readonly Bell[], beams: readonly Beam[]): number {
  return Math.max(
    0,
    ...bells.map(({points, at, wide}) => {
      // Few beams are near its line to the viewer, and on that side of it.
      const before = beams.filter(b => {
        const [x, z] = [b.at[0] - at[0], b.at[2] - at[2]],
          reach = (b.size[0] + b.size[2]) / 2 + wide;
        return (
          !b.round &&
          b.look !== 'band' &&
          Math.abs(x * TO_RIGHT.x + z * TO_RIGHT.z) < reach &&
          x * TO_VIEWER.x + z * TO_VIEWER.z > -reach
        );
      });
      return before.length ? points.filter(q => before.some(b => hides(b, q))).length / points.length : 0;
    })
  );
}
/** The same of a craft on its stand (for the tests, and whoever wants to know). */
export const enginesHidden = (parts: readonly Part[], beams: readonly Beam[]): number =>
  hidden(bellsOf(parts, Math.min(...parts.map(p => p.p[1] - spec(p).size[1] / 2)) + 1.5), beams);

/** How arms can stand round a column: from the first direction on, in steps of five degrees; its price, how far it turns. */
interface Ring {
  first: number;
  arms: readonly number[];
  price: number;
  turns: number;
}
const STEP = Math.PI / 36,
  /** Where the viewer stands, seen from above. */
  VIEWER = Math.atan2(TO_VIEWER.z, TO_VIEWER.x),
  // Four, and the viewer looks in between two; three; four but for the one before the viewer.
  ROUND: readonly Ring[] = [
    {first: 9, arms: [0, 18, 36, 54], price: 0, turns: 18},
    {first: 12, arms: [0, 24, 48], price: 1.5, turns: 24},
    {first: 0, arms: [18, 36, 54], price: 1.7, turns: 9}
  ],
  /** Where there is no room for more. */
  PAIR: readonly Ring[] = [{first: 18, arms: [0, 36], price: 0, turns: 36}],
  /** Of a column at the side only outward ones. */
  OUTWARD: readonly Ring[] = [
    {first: 0, arms: [-9, 9], price: 0, turns: 9},
    {first: 0, arms: [-15, 15], price: 0, turns: 9},
    {first: 0, arms: [-14, 0, 14], price: 0.5, turns: 9}
  ],
  /** One each is enough where there are many of them. */
  SINGLE: readonly Ring[] = [{first: 0, arms: [0], price: 0, turns: 9}],
  /** Lengths of an arm (m), steps up a body. */
  ARMS = [0.32, 0.55, 0.85, 1.3, 1.9, 2.6],
  RISE = 0.2,
  /** Never farther up than this from its foot. */
  HIGHEST = 4;
/** One post with its arm and its pad at an angle round a column. */
function armBeams(
  {x, z}: Column,
  r: number,
  y: number,
  a: number,
  long: number,
  deck: number,
  thick: number
) {
  const on = (d: number, h: number): [number, number, number] => [
      x + d * Math.cos(a),
      h,
      z + d * Math.sin(a)
    ],
    tall = y + 0.12 - deck,
    // Thicker on a wide body, whose frames and joints stand farther out.
    deep = 0.05 + 0.06 * Math.max(0.6, r),
    post: Beam = {
      size: [thick, tall, thick],
      at: on(r + long, deck + tall / 2),
      turn: -a,
      look: 'paint'
    },
    arm: Beam = {
      size: [long - deep, thick * 0.8, thick * 1.2],
      at: on(r + deep + (long - deep) / 2, y),
      turn: -a,
      look: 'steel'
    },
    pad: Beam = {
      size: [deep + 0.015, thick * 1.5, thick * 2],
      at: on(r + deep / 2 - 0.0075, y),
      turn: -a,
      look: 'pad'
    },
    foot: Beam = {
      size: [0.5, 0.12, thick * 1.8],
      at: on(r + long + 0.1, deck + 0.14),
      turn: -a,
      look: 'steel'
    };
  // So that nobody walks into it: one band low on a post that is else as quiet as the hall.
  const band: Beam = {
    size: [thick + 0.012, 0.16, thick + 0.012],
    at: on(r + long, deck + Math.min(0.9, 0.5 * tall)),
    turn: -a,
    look: 'band'
  };
  return {post, arm, pad, foot, band};
}
/** Whether a wing hangs over the head of a post. */
function stoodOver({low, high, box: {center, half, axes, aabb}}: Solid, {size, at}: Beam): boolean {
  const room = size[0] / 2;
  if (at[0] + size[0] < aabb.min.x || at[0] - size[0] > aabb.max.x) return false;
  if (at[2] + size[0] < aabb.min.z || at[2] - size[0] > aabb.max.z) return false;
  for (let y = Math.max(low, at[1] + size[1] / 2); y < high; y += 0.15) {
    const [x, up, z] = [at[0] - center.x, y - center.y, at[2] - center.z];
    if (axes.every((a, i) => Math.abs(x * a.x + up * a.y + z * a.z) < half.getComponent(i) + room))
      return true;
  }
  return false;
}
/** What a stand costs beside the metres up the column and of arm: posts before an engine, little air about it. */
const VEILED = 60,
  AMID = 2,
  TIGHT = 0.8;
/** A search that can stop between its steps, each a fraction of a millisecond long (stand-search.ts). */
type Search<V> = Generator<void, V>;
/**
 * The stand of one column: as low and as short as it stays clear of everything, and with the engines in sight of the
 * hall's first camera; null: nowhere.
 */
function* holdColumn(
  column: Column,
  base: number,
  rings: readonly Ring[],
  solids: readonly Solid[],
  bells: readonly Bell[],
  deck: number,
  tall: number,
  /** Where no pad may press, and the wings under which no post may end. */
  covered: Covered | null,
  wings: readonly Solid[],
  fins: readonly Solid[]
): Search<Beam[] | null> {
  const tries = column.bodies
      .flatMap(body => {
        const list: {body: (typeof column.bodies)[number]; y: number; long: number; price: number}[] = [],
          // (Between fins one does not see what an arm holds: over them, where they do not reach too high.)
          amid = (y: number) => (fins.some(f => y > f.low - 0.15 && y < f.high + 0.1) ? AMID : 0);
        for (let y = body.low + 0.15; y < Math.min(body.high - 0.12, column.low + HIGHEST); y += RISE)
          if (y - deck > 0.3)
            for (const long of ARMS) list.push({body, y, long, price: y - column.low + 1.6 * long + amid(y)});
        return list;
      })
      .sort((a, b) => a.price - b.price),
    stacked = new Set(column.bodies.map(b => b.part.id)),
    none = new Set<string>(),
    pressed = new Map<string, boolean>();
  let best: {beams: Beam[]; price: number; veil: number} | null = null;
  for (const air of [FREE, AIR]) {
    // (With air about it and in nobody's view: no closer one is looked for.)
    if (best && best.veil < 0.03) break;
    // Where a post found something in its way a taller one there does too.
    const barred = new Set<string>();
    for (const {body, y, long, price} of tries) {
      const least = price + (air === FREE ? 0 : TIGHT);
      if (best && least >= best.price) break;
      const {size} = spec(body.part),
        // Stout ones under a tall craft.
        thick =
          0.17 * T.MathUtils.clamp(Math.max(Math.min(size[0], size[2]) / 2, tall / 12), 0.6, 2.4) ** 0.75,
        own = new Set([body.part.id]),
        known = new Map<number, {beams: Beam[]; veils: () => number[]} | null>(),
        make = (k: number) => {
          const a = base + k * STEP,
            r = body.radius(y, a);
          if (r === null) return null;
          const bar = [k, r.toFixed(2), long].join();
          if (barred.has(bar)) return null;
          const {post, arm, pad, foot, band} = armBeams(column, r, y, a, long, deck, thick);
          // The arm ends at the wall it holds; a pad may meet the body over or under a joint, and nothing else.
          // (The bodies over and under the one it holds may be as near as they are.)
          if (
            touched(post, solids, stacked, air) ||
            touched(post, solids, none) ||
            touched(foot, solids, none) ||
            wings.some(w => stoodOver(w, post))
          ) {
            barred.add(bar);
            return null;
          }
          if (touched(arm, solids, own) || touched(arm, solids, stacked, air) || touched(pad, solids, own))
            return null;
          if (covered) {
            // (The same for an arm of any length.)
            const place = [body.part.id, y, k].join();
            let on = pressed.get(place);
            if (on === undefined) pressed.set(place, (on = covered(body.part, faceOf(pad, 'x'))));
            if (on) return null;
          }
          const beams = [post, arm, pad, foot, band];
          let veils: number[] | null = null;
          // (Worked out for arms that are part of a whole stand only.)
          return {beams, veils: () => (veils ??= bells.map(bell => hidden([bell], beams)))};
        },
        armAt = (step: number) => {
          const k = ((step % 72) + 72) % 72;
          let made = known.get(k);
          if (made === undefined) known.set(k, (made = make(k)));
          return made;
        };
      for (const ring of rings)
        for (let i = 0; i < ring.turns; i++) {
          if (best && least + ring.price >= best.price) break;
          yield;
          // Round about from the best view on; of a column at the side to this and to that side of straight out.
          const from = ring.first + (i % 2 ? -1 : 1) * Math.ceil(i / 2),
            made: {beams: Beam[]; veils: () => number[]}[] = [];
          for (const k of ring.arms) {
            const one = armAt(from + k);
            if (!one) break;
            made.push(one);
          }
          if (made.length < ring.arms.length) continue;
          const veil = Math.max(0, ...bells.map((_, b) => made.reduce((sum, m) => sum + m.veils()[b], 0))),
            all = least + ring.price + VEILED * veil;
          if (!best || all < best.price - 1e-6) best = {beams: made.flatMap(m => m.beams), price: all, veil};
        }
    }
  }
  return best?.beams ?? null;
}
/** The columns that reach down to the lowest are each held where they are free: the core, and the boosters round it. */
function* launchStand(parts: readonly Part[], deck: number, covered: Covered): Search<Beam[]> {
  const solids = solidsOf(parts);
  yield;
  const columns = columnsOf(parts);
  yield;
  if (!columns.length) return [];
  const middle = {x: 0, z: 0, all: 0};
  for (const {x, z, bodies} of columns)
    for (const {part} of bodies) {
      const [w, h, d] = spec(part).size;
      middle.x += w * h * d * x;
      middle.z += w * h * d * z;
      middle.all += w * h * d;
    }
  const off = (c: Column) => Math.hypot(c.x - middle.x / middle.all, c.z - middle.z / middle.all),
    core = columns.reduce((a, b) => (off(b) < off(a) ? b : a)),
    central = off(core) < 0.4,
    low = Math.min(...columns.map(c => c.low)),
    engines = parts.filter(p => spec(p).thrust),
    finned = new Set(parts.filter(p => spec(p).wing).map(p => p.id)),
    wings = solids.filter(s => finned.has(s.id)),
    // (With an engine of their own: the fairings at the feet of fins are none.)
    boosters = columns.filter(
      c =>
        !(central && c === core) &&
        c.low < low + 1.2 &&
        c.bodies.some(b => b.high - b.low > 1.5) &&
        engines.some(p => Math.hypot(p.p[0] - c.x, p.p[2] - c.z) < 0.3)
    ),
    bells = bellsOf(parts, low + 1);
  yield;
  const tall = Math.max(...columns.flatMap(c => c.bodies.map(b => b.high))) - low,
    hold = function* (c: Column, base: number, rings: readonly Ring[]): Search<Beam[] | null> {
      const near = wings.filter(
        ({box: {aabb}}) =>
          Math.hypot(
            Math.max(aabb.min.x - c.x, 0, c.x - aabb.max.x),
            Math.max(aabb.min.z - c.z, 0, c.z - aabb.max.z)
          ) < 1.5
      );
      // Clear of what is written and what opens, and of the fins; then only of the one, then of neither.
      for (const [but, over] of [[covered, wings] as const, [covered, []] as const, [null, []] as const]) {
        const found = yield* holdColumn(c, base, rings, solids, bells, deck, tall, but, over, near);
        if (found) return found;
      }
      return null;
    },
    beams: Beam[] = [];
  for (const c of boosters) {
    const out = Math.atan2(c.z - middle.z / middle.all, c.x - middle.x / middle.all),
      single = boosters.length > 2 ? yield* hold(c, out, SINGLE) : null;
    beams.push(...(single ?? (yield* hold(c, out, OUTWARD)) ?? []));
  }
  // Among its boosters the core has two arms of its own where there is room; else it hangs on them.
  if (central) {
    const all = beams.length ? null : yield* hold(core, VIEWER, ROUND);
    beams.push(...(all ?? (yield* hold(core, VIEWER, PAIR)) ?? []));
  }
  if (!beams.length) return [];
  // One round sheet of steel under the craft and all posts.
  const posts = beams.filter(b => b.look === 'paint'),
    x = central ? core.x : middle.x / middle.all,
    z = central ? core.z : middle.z / middle.all,
    wide = 2 * Math.max(...posts.map(b => Math.hypot(b.at[0] - x, b.at[2] - z))) + 0.9;
  return [{size: [wide, 0.1, wide], at: [x, deck + 0.05, z], look: 'steel', round: true}, ...beams];
}
/** Under what no stand can hold, a capsule alone or a heap of small parts: a drum up to its lowest part. */
function seat(parts: readonly Part[], deck: number): Beam[] {
  const solids = solidsOf(parts);
  if (!solids.length) return [];
  const under = solids.reduce((a, b) => (b.low < a.low ? b : a)),
    {min, max} = under.box.aabb,
    tall = under.low - deck,
    wide = T.MathUtils.clamp(0.7 * Math.min(max.x - min.x, max.z - min.z), 0.2, 2),
    at = (y: number): [number, number, number] => [(min.x + max.x) / 2, y, (min.z + max.z) / 2];
  return tall < 0.1
    ? []
    : [
        {
          size: [wide * 0.8, tall - 0.05, wide * 0.8],
          at: at(deck + (tall - 0.05) / 2),
          look: 'paint',
          round: true
        },
        {size: [wide, 0.05, wide], at: at(under.low - 0.025), look: 'pad', round: true}
      ];
}
/** The lowest height of the bodies over a place of the ground plan; null: nothing there that could rest on a frame. */
export function underside(bodies: readonly Part[], x: number, z: number): number | null {
  let low: number | null = null;
  for (const p of bodies) {
    const at = (v: number | null) => {
      if (v !== null && (low === null || v < low)) low = v;
    };
    const {size} = spec(p),
      q = partRotation(p);
    if (p.shape?.kind === 'body') {
      const skin = bodySkin(p.shape),
        along = wayUp(p).z,
        y = (z - p.p[2]) * along;
      if (Math.abs(along) < 0.99 || Math.abs(y) > p.shape.length / 2) continue;
      const s = skin.at(y),
        middle = partPointToVessel(p, [s.x, y, s.z]),
        // Lying, its width is across and its height up, unless it lies on its side.
        side = Math.abs(new T.Vector3(1, 0, 0).applyQuaternion(q).x) > 0.7,
        [w, h] = side ? [s.w, s.h] : [s.h, s.w],
        t = Math.abs(x - middle.x) / (w / 2);
      if (t < 1) at(middle.y - (h / 2) * (1 - t ** s.n) ** (1 / s.n));
      continue;
    }
    const box = new T.Vector3(),
      half = [1, 2, 4].reduce((sum, _, i) => {
        box
          .set(0, 0, 0)
          .setComponent(i, size[i] / 2)
          .applyQuaternion(q);
        return sum.add(new T.Vector3(Math.abs(box.x), Math.abs(box.y), Math.abs(box.z)));
      }, new T.Vector3()),
      t = Math.abs(x - p.p[0]) / half.x;
    if (Math.abs(z - p.p[2]) > half.z || t >= 1) continue;
    // Round parts are round below too.
    const round = !!spec(p).stackDiameters || Math.abs(size[0] - size[2]) < 0.01;
    at(p.p[1] - half.y * (round ? Math.sqrt(1 - t * t) : 1));
  }
  return low;
}
/** What a hull rests on at a place: a bolster of short pieces that follow its round, on a head that a post carries. */
interface Saddle {
  post: Beam;
  head: Beam;
  pads: Beam[];
}
const PIECE = 0.09,
  THIN = 0.07,
  /** (A little into the hull, whose round leaves the ends of a flat piece.) */
  SUNK = 0.012;
function saddle(
  under: (x: number, z: number) => number | null,
  x: number,
  z: number,
  long: number,
  deep: number,
  thick: number,
  deck: number
): Saddle | null {
  /** A box whose upper face lies `off` metres outside the hull there, as steep as the hull is. */
  const lying = (
      at: number,
      reach: number,
      size: Beam['size'],
      off: number,
      look: Beam['look']
    ): Beam | null => {
      const here = under(at, z),
        [left, right] = [under(at - reach, z), under(at + reach, z)],
        [aft, fore] = [under(at, z - deep / 2), under(at, z + deep / 2)];
      if (here === null || left === null || right === null || aft === null || fore === null) return null;
      const fx = (right - left) / (2 * reach),
        fz = (fore - aft) / deep,
        n = Math.hypot(fx, 1, fz),
        out = off + size[1] / 2;
      return {
        size,
        at: [at + (fx / n) * out, here - out / n, z + (fz / n) * out],
        pitch: -Math.atan(fz),
        lean: Math.asin(fx / n),
        look
      };
    },
    // (An odd number: under a keel one lies level.)
    n = 2 * Math.max(1, Math.round(long / PIECE / 2)) + 1,
    piece = long / n,
    pads: Beam[] = [];
  for (let i = 0; i < n; i++) {
    const pad = lying(x + (i + 0.5 - n / 2) * piece, piece / 2, [piece, THIN, deep], -SUNK, 'pad');
    if (!pad) return null;
    // As long as its place in the row is on the slope, and a little over the next.
    const [, ...rest] = pad.size;
    pads.push({...pad, size: [piece / Math.cos(pad.lean ?? 0) + 0.012, ...rest]});
  }
  const head = lying(
    x,
    long / 3,
    [Math.min(2.2 * thick, 0.8 * long), 0.9 * thick, 0.7 * deep],
    THIN - SUNK - 0.02,
    'steel'
  );
  if (!head) return null;
  const tall = head.at[1] - deck;
  return tall < 0.06
    ? null
    : {
        post: {size: [thick, tall, thick], at: [head.at[0], deck + tall / 2, head.at[2]], look: 'paint'},
        head,
        pads
      };
}
/** One frame across the hull at a station: a beam, a saddle in the middle, one to either side. Null: no room there. */
function* frame(
  bodies: readonly Part[],
  centre: number,
  z: number,
  deck: number,
  solids: readonly Solid[],
  covered: Covered | null
): Search<Beam[] | null> {
  const under = (x: number, at: number) => underside(bodies, x, at),
    middle = under(centre, z);
  if (middle === null || middle - deck < 0.12) return null;
  // How wide the hull is there: the last place from the middle that still has it above.
  let wide = 0;
  for (let d = 0.1; d < 6; d += 0.1) {
    if (under(centre + d, z) === null) break;
    wide = d;
  }
  const thick = 0.14 * Math.min(2, Math.max(0.8, wide)) ** 0.6,
    deep = 2.4 * thick,
    held = new Set(bodies.map(p => p.id)),
    base: Beam = {
      size: [2 * wide + 0.5, thick, 1.6 * thick],
      at: [centre, deck + thick / 2, z],
      look: 'steel'
    },
    beams: Beam[] = [base],
    long = Math.min(0.7, 0.5 * wide),
    here = bodies.filter(p => Math.abs(p.p[2] - z) < spec(p).size[1] / 2 + deep),
    clear = function* ({post, head, pads}: Saddle): Search<boolean> {
      if ([post, head, ...pads].some(b => touched(b, solids, held))) return false;
      if (!covered) return true;
      for (const b of pads) {
        yield;
        if (here.some(p => covered(p, faceOf(b, 'y')))) return false;
      }
      return true;
    },
    keel = saddle(under, centre, z, Math.min(long, 3 * thick), deep, 1.5 * thick, deck);
  if (touched(base, solids, held)) return null;
  if (keel) {
    if (!(yield* clear(keel))) return null;
    beams.push({...keel.post, look: 'steel'}, keel.head, ...keel.pads);
  }
  // None where the hull is too narrow.
  for (const share of wide < 0.25 ? [] : [0.42, 0.5, 0.62, 0.75]) {
    const pair: Beam[] = [];
    for (const side of [1, -1]) {
      yield;
      const on = saddle(under, centre + side * share * wide, z, long, deep, thick, deck);
      if (!on || !(yield* clear(on))) break;
      pair.push(on.post, on.head, ...on.pads);
      if (side < 0) return [...beams, ...pair];
    }
  }
  // (Where they would press on something the frame goes elsewhere.)
  return covered && wide >= 0.25 ? null : keel ? beams : null;
}
/** Two frames under a craft that lies, three under a long one, each at the nearest place where nothing hangs in its way. */
function* cradle(parts: readonly Part[], deck: number, covered: Covered): Search<Beam[]> {
  const bodies = parts.filter(p => holds(p) && Math.abs(wayUp(p).z) > 0.99 && spec(p).size[1] > 0.7);
  if (!bodies.length) return [];
  const solids = solidsOf(parts),
    ends = bodies.flatMap(p => [p.p[2] - spec(p).size[1] / 2, p.p[2] + spec(p).size[1] / 2]),
    [aft, fore] = [Math.min(...ends), Math.max(...ends)],
    long = fore - aft,
    weight = bodies.reduce((sum, p) => sum + spec(p).size[1], 0),
    centre = bodies.reduce((sum, p) => sum + p.p[0] * spec(p).size[1], 0) / weight,
    beams: Beam[] = [];
  for (const share of long > 14 ? [0.2, 0.5, 0.78] : long > 1.8 ? [0.24, 0.74] : [0.5]) {
    const near = function* (but: Covered | null): Search<Beam[] | null> {
      for (let i = 0; i < 25; i++) {
        yield;
        const z = aft + share * long + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.012 * long,
          made = yield* frame(bodies, centre, z, deck, solids, but);
        if (made) return made;
      }
      return null;
    };
    beams.push(...((yield* near(covered)) ?? (yield* near(null)) ?? []));
  }
  return beams;
}
/** `covered`: where no pad may press; of the shapes alone, as long as it is not known what the craft wears. */
export const beamsOf = (
  parts: readonly Part[],
  kind: StandKind,
  deck: number,
  covered: Covered = coveredOn(parts)
): Beam[] => finish(findingBeams(parts, kind, deck, covered));
/** The same a step at a time, for whoever has a few milliseconds a frame to give. */
export function* findingBeams(
  parts: readonly Part[],
  kind: StandKind,
  deck: number,
  covered: Covered
): Search<Beam[]> {
  if (kind === 'own' || kind === 'none') return [];
  const beams = yield* kind === 'launch' ? launchStand(parts, deck, covered) : cradle(parts, deck, covered);
  return beams.length ? beams : seat(parts, deck);
}
/**
 * Whether the stand of a craft can stay under it for the moment after it was changed: nothing new is where it stands,
 * and what its pads press on is as it was.
 */
export function stillHolds(beams: readonly Beam[], before: readonly Part[], after: readonly Part[]): boolean {
  if (before === after) return true;
  const code = (p: Part) => JSON.stringify([p.type, p.p, p.r, p.shape]),
    was = new Set(before.map(code)),
    is = new Set(after.map(code)),
    come = solidsOf(after.filter(p => !was.has(code(p)))),
    gone = solidsOf(before.filter(p => !is.has(code(p)))),
    none = new Set<string>();
  return !beams.some(
    b =>
      (come.length > 0 && touched(b, come, none, 0)) ||
      (b.look === 'pad' && gone.length > 0 && touched(b, gone, none))
  );
}
/** A stand on a floor that lies elsewhere now: what stands on it goes along, posts reach down to it. */
export function onDeck(beams: readonly Beam[], from: number, to: number): readonly Beam[] {
  const by = to - from;
  if (!by) return beams;
  return beams.map((b): Beam => {
    const [w, h, d] = b.size,
      [x, y, z] = b.at;
    if (b.look === 'band') return {...b, at: [x, y + by, z]};
    if (b.look === 'pad' || b.lean || b.pitch || y - h / 2 > from + 0.2) return b;
    return h < 0.35 || h - by < 0.05
      ? {...b, at: [x, y + by, z]}
      : {...b, size: [w, h - by, d], at: [x, y + by / 2, z]};
  });
}
/** The faces of the pads of a stand, each as places on it (for the tests). */
export const padFaces = (beams: readonly Beam[], kind: StandKind): T.Vector3[][] =>
  beams.filter(b => b.look === 'pad' && !b.round).map(b => faceOf(b, kind === 'launch' ? 'x' : 'y'));
/** A body that lies along the craft: something to stand on from below. */
export const holdsUp = (p: Part): boolean => holds(p) && Math.abs(wayUp(p).z) > 0.9 && spec(p).size[1] > 0.5;
