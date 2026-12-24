// What a craft stands on in the hall: its own wheels or legs, a launch stand that holds a rocket by the foot of its lowest
// body, or a cradle of two or three frames under whatever lies. Worked out from the parts, not from their drawings, and
// given as plain beams in the craft's axes (workshop-bay.ts draws them). Pure.
import * as T from 'three';
import {spec, type Part} from './catalog.js';
import {partPointToVessel, partRotation} from './part-frame.js';
import {bodySkin} from './shape-skin.js';
import type {Section} from './shape.js';
import {boundsOf, orientedBounds, overlapDepth, type OrientedBounds} from './assembly-interference.js';
import {SKIN_RATIO} from './surface-mount.js';

export type StandKind = 'own' | 'launch' | 'cradle' | 'none';
/** Height (m) of a stand under a craft that is shown as it will be left standing. */
export const STAND_HEIGHT: Readonly<Record<StandKind, number>> = {own: 0, launch: 0.75, cradle: 0.5, none: 0};
export interface Beam {
  size: readonly [number, number, number];
  at: readonly [number, number, number];
  /** Turn about the upright, then the lean about the craft's length (rad). */
  turn?: number;
  lean?: number;
  look: 'steel' | 'paint' | 'pad';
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
          : d.stackDiameters && !shape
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
const beamTurn = ({turn = 0, lean = 0}: Beam) => new T.Euler(0, turn, lean, 'YXZ');
/** The first part a beam touches, but for those it may. */
function touched(beam: Beam, solids: readonly Solid[], but: ReadonlySet<string>, air = AIR): Solid | null {
  const [w, h, d] = beam.size,
    [x, y, z] = beam.at,
    reach = Math.hypot(w, h, d) / 2 + air,
    level = !beam.lean;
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
      if (top === null || bottom === null || top !== bottom || d.heatShield) continue;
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
/** Arms: how many and how far apart; of a column at the side only outward ones. */
const ROUND = [4, 3, 2].map(n => Array.from({length: n}, (_, i) => (i * 2 * Math.PI) / n)),
  OUTWARD = [
    [-1.2, 0, 1.2],
    [-0.75, 0.75],
    [-1.3, 1.3]
  ],
  /** Lengths of an arm (m), steps up a body, turns of the whole. */
  ARMS = [0.32, 0.55, 0.85, 1.3, 1.9, 2.6],
  RISE = 0.2,
  /** Never farther up than this from its foot. */
  HIGHEST = 4,
  TURNS = 16;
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
  return {post, arm, pad, foot};
}
/** The stand of one column: as low and as short as it stays clear of everything; null: nowhere. */
const holdColumn = (
  column: Column,
  outward: number | null,
  solids: readonly Solid[],
  deck: number,
  /** The highest price it is worth: metres up the column, and of arm. */
  most = Infinity
): Beam[] | null =>
  holdWith(FREE, column, outward, solids, deck, most) ?? holdWith(AIR, column, outward, solids, deck, most);
function holdWith(
  air: number,
  column: Column,
  outward: number | null,
  solids: readonly Solid[],
  deck: number,
  /** The highest price it is worth: metres up the column, and of arm. */
  most = Infinity
): Beam[] | null {
  const places = column.bodies.flatMap(body => {
    const list: {body: (typeof column.bodies)[number]; y: number}[] = [];
    for (let y = body.low + 0.15; y < Math.min(body.high - 0.12, column.low + HIGHEST); y += RISE)
      list.push({body, y});
    return list;
  });
  const stacked = new Set(column.bodies.map(b => b.part.id)),
    tries = places
      .flatMap(place => ARMS.map(long => ({...place, long, price: place.y - column.low + 1.6 * long})))
      .filter(t => t.y - deck > 0.3 && t.price < most)
      .sort((a, b) => a.price - b.price);
  // Where a post found something in its way a taller one there does too.
  const barred = new Set<string>(),
    bars = (a: number, r: number, long: number) => [a.toFixed(3), r.toFixed(2), long].join();
  for (const angles of outward === null ? ROUND : OUTWARD)
    for (const {body, y, long} of tries) {
      const thick = 0.14 * Math.min(2.2, Math.max(0.7, Math.min(spec(body.part).size[0], 5) / 2)) ** 0.7,
        own = new Set([body.part.id]),
        none = new Set<string>(),
        turn = outward === null ? (angles[1] - angles[0]) / TURNS : 0.05;
      for (let i = 0; i < TURNS; i++) {
        // Of a column at the side to this and to that side of straight out.
        const from =
            outward === null ? Math.PI / 4 + i * turn : outward + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * turn,
          beams: Beam[] = [];
        for (const a of angles) {
          const r = body.radius(y, from + a);
          if (r === null || barred.has(bars(from + a, r, long))) break;
          const {post, arm, pad, foot} = armBeams(column, r, y, from + a, long, deck, thick);
          // The arm ends at the wall it holds; a pad may meet the body over or under a joint, and nothing else.
          // (The bodies over and under the one it holds may be as near as they are.)
          if (
            touched(post, solids, stacked, air) ||
            touched(post, solids, none) ||
            touched(foot, solids, none)
          ) {
            barred.add(bars(from + a, r, long));
            break;
          }
          if (touched(arm, solids, own) || touched(arm, solids, stacked, air)) break;
          if (touched(pad, solids, own)) break;
          beams.push(post, arm, pad, foot);
        }
        if (beams.length === 4 * angles.length) return beams;
      }
    }
  return null;
}
/** The columns that reach down to the lowest are each held where they are free: the core, and the boosters round it. */
function launchStand(parts: readonly Part[], deck: number): Beam[] {
  const solids = solidsOf(parts),
    columns = columnsOf(parts);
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
    boosters = columns.filter(
      c => !(central && c === core) && c.low < low + 1.2 && c.bodies.some(b => b.high - b.low > 1.5)
    );
  const beams = boosters.flatMap(
    c =>
      holdColumn(c, Math.atan2(c.z - middle.z / middle.all, c.x - middle.x / middle.all), solids, deck) ?? []
  );
  // Among its boosters the core hangs on them, unless there is an easy place for its own arms.
  if (central && (core.low < low + 1.2 || !beams.length))
    beams.push(...(holdColumn(core, null, solids, deck, beams.length ? 1.7 : Infinity) ?? []));
  if (!beams.length) return [];
  // One round sheet of steel under all posts.
  const posts = beams.filter(b => b.look === 'paint'),
    x = posts.reduce((sum, b) => sum + b.at[0], 0) / posts.length,
    z = posts.reduce((sum, b) => sum + b.at[2], 0) / posts.length,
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
/** One frame across the hull at a station: a beam, a block in the middle, a pad to either side. Null: no room there. */
function frame(
  bodies: readonly Part[],
  centre: number,
  z: number,
  deck: number,
  solids: readonly Solid[]
): Beam[] | null {
  const middle = underside(bodies, centre, z);
  if (middle === null || middle - deck < 0.12) return null;
  // How wide the hull is there: the last place from the middle that still has it above.
  let wide = 0;
  for (let d = 0.1; d < 6; d += 0.1) {
    if (underside(bodies, centre + d, z) === null) break;
    wide = d;
  }
  const thick = 0.14 * Math.min(2, Math.max(0.8, wide)) ** 0.6,
    /** The lowest the hull comes over a beam's own width and depth. */
    over = (x: number, w: number, d: number) =>
      Math.min(
        ...[-0.5, 0, 0.5].flatMap(i =>
          [-0.5, 0.5].map(k => underside(bodies, centre + x + i * w, z + k * d) ?? Infinity)
        )
      ),
    held = new Set(bodies.map(p => p.id)),
    base: Beam = {
      size: [2 * wide + 0.5, thick, 1.6 * thick],
      at: [centre, deck + thick / 2, z],
      look: 'steel'
    },
    beams: Beam[] = [base],
    block = over(0, 2.2 * thick, 2 * thick) - deck - thick;
  if (block > 0.03)
    beams.push({
      size: [2.2 * thick, block, 2 * thick],
      at: [centre, deck + thick + block / 2, z],
      look: 'pad'
    });
  // The pads as far out as there is room for them, and none where the hull is too narrow.
  for (const share of wide < 0.25 ? [] : [0.62, 0.5, 0.75, 0.4]) {
    const pair: Beam[] = [];
    for (const side of [1, -1]) {
      const d = share * wide,
        here = underside(bodies, centre + side * d, z),
        out = underside(bodies, centre + side * (d + 0.08), z);
      if (here === null || out === null) break;
      const lean = Math.atan2(out - here, 0.08),
        post = Math.min(over(side * d, thick, thick) - 0.05, here - 0.07 * Math.cos(lean)) - deck,
        long = Math.min(0.5, 0.5 * wide);
      if (post < 0.1) break;
      const column: Beam = {
          size: [thick, post, thick],
          at: [centre + side * d, deck + post / 2, z],
          look: 'paint'
        },
        pad: Beam = {
          size: [long, 0.07, 2.4 * thick],
          at: [centre + side * (d + 0.035 * Math.sin(lean)), here - 0.035 * Math.cos(lean), z],
          lean: side * lean,
          look: 'pad'
        };
      if (touched(column, solids, held) || touched(pad, solids, held)) break;
      pair.push(column, pad);
    }
    if (pair.length < 4) continue;
    beams.push(...pair);
    break;
  }
  return beams.some(b => b !== base && touched(b, solids, held)) || touched(base, solids, held)
    ? null
    : beams;
}
/** Two frames under a craft that lies, three under a long one, each at the nearest place where nothing hangs in its way. */
function cradle(parts: readonly Part[], deck: number): Beam[] {
  const bodies = parts.filter(p => holds(p) && Math.abs(wayUp(p).z) > 0.99 && spec(p).size[1] > 0.7);
  if (!bodies.length) return [];
  const solids = solidsOf(parts),
    ends = bodies.flatMap(p => [p.p[2] - spec(p).size[1] / 2, p.p[2] + spec(p).size[1] / 2]),
    [aft, fore] = [Math.min(...ends), Math.max(...ends)],
    long = fore - aft,
    weight = bodies.reduce((sum, p) => sum + spec(p).size[1], 0),
    centre = bodies.reduce((sum, p) => sum + p.p[0] * spec(p).size[1], 0) / weight,
    beams: Beam[] = [];
  for (const share of long > 14 ? [0.2, 0.5, 0.78] : long > 1.8 ? [0.24, 0.74] : [0.5])
    for (let i = 0; i < 25; i++) {
      const z = aft + share * long + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.012 * long,
        made = frame(bodies, centre, z, deck, solids);
      if (!made) continue;
      beams.push(...made);
      break;
    }
  return beams;
}
export function beamsOf(parts: readonly Part[], kind: StandKind, deck: number): Beam[] {
  if (kind === 'own' || kind === 'none') return [];
  const beams = kind === 'launch' ? launchStand(parts, deck) : cradle(parts, deck);
  return beams.length ? beams : seat(parts, deck);
}
/** A body that lies along the craft: something to stand on from below. */
export const holdsUp = (p: Part): boolean => holds(p) && Math.abs(wayUp(p).z) > 0.9 && spec(p).size[1] > 0.5;
