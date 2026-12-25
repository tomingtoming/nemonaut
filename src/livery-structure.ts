// Where the raised structure of a craft goes (skin-structure.ts): how each tank of a rocket is built and where its section, its
// rings and its door stand; the straps of a fuselage. The lettering comes first: no section, ring or door lies under a mark. A
// section moves along the body or grows shorter until it is clear, or the tank has welded lands only. Pure.
import {Vector3} from 'three';
import type {BodyShape, Structure} from './shape.js';
import {spec, type Part} from './catalog.js';
import {paintMatrix, wearsFoil} from './livery-frame.js';
import {STUFF, liveryOf, stuffIn} from './skin-stuff.js';
import {liveryScheme} from './livery-schemes.js';
import {type Livery, type LiveryFrame, type PlacedMark} from './livery-plan.js';
import {onMark, type CraftSurfaces} from './livery-layout.js';
import {bodyFeatures} from './skin-body.js';
import {bodySkin, type BodySkin} from './shape-skin.js';
import {DETAIL, type SkinDetailPatch} from './skin-details.js';
import {doorSize, sideAt, type Built} from './skin-structure.js';

/** Room (m) between a mark and what stands out of the skin. */
export const MARK_ROOM = 0.05;
const STEP = 0.05,
  AROUND = 72;

/** Whether a stretch of a body, all round it, is free of marks, and of hatches cut into it. */
function unmarked(hull: CraftSurfaces, marks: readonly PlacedMark[], p: Part, shape: BodyShape) {
  const skin = bodySkin(shape),
    m = hull.place(p),
    rows = Math.ceil(shape.length / STEP),
    height = (i: number) => (i / rows - 0.5) * shape.length,
    back = m.clone().invert(),
    byHand = hull.byHand(p).map(o => ({y: o.q.clone().applyMatrix4(back).y, room: o.room + MARK_ROOM})),
    hatches = bodyFeatures(shape).filter(f => f.kind === 'hatch'),
    q = new Vector3(),
    busy = Array.from({length: rows + 1}, (_, i) => {
      const y = height(i);
      if (byHand.some(o => Math.abs(o.y - y) < o.room)) return true;
      if (hatches.some(f => Math.abs(f.y - y) < f.halfH + 0.05)) return true;
      for (let k = 0; marks.length && k < AROUND; k++) {
        skin.point(y, (k / AROUND) * 2 * Math.PI, q).applyMatrix4(m);
        if (marks.some(mark => onMark(mark, hull.livery, q, MARK_ROOM + STEP / 2))) return true;
      }
      return false;
    });
  return (from: number, to: number): boolean => {
    if (from < skin.y0 + 0.12 || to > skin.y1 - 0.12) return false;
    const [a, b] = [from, to].map(y => (y / shape.length + 0.5) * rows);
    return !busy.slice(Math.max(0, Math.floor(a)), Math.ceil(b) + 1).includes(true);
  };
}
/** The ways a tank so wide and so long is built. */
function ways(d: number, length: number): readonly Structure[] {
  if (length < Math.max(2.2, 1.15 * d)) return length > 1 ? ['welded', 'grid'] : ['welded'];
  if (d < 1.2) return ['welded', 'corrugated'];
  return d < 2.4 ? ['ribbed', 'grid', 'corrugated', 'welded'] : ['corrugated', 'ribbed', 'grid'];
}
/** How a tank is built: as the player chose, or by its own measures, and not like the tank before it. */
export function structureOf(shape: BodyShape, before?: Structure): Structure {
  if (shape.structure) return shape.structure;
  const d = Math.min(shape.front.w, shape.rear.w),
    list = ways(d, shape.length),
    pick = ((Math.round(d * 100) * 6 + Math.round(shape.length * 10) * 38) % 89) % list.length;
  return list[pick] === before ? list[(pick + 1) % list.length] : list[pick];
}
/** Free: whether nothing else stands on the hull there (a height, a direction, half of each). */
type Free = (y: number, theta: number, halfY: number, halfTheta: number) => boolean;
const patch = (shape: BodyShape, y: number, long: number, built: Built): SkinDetailPatch => {
  const {w, h} = bodySkin(shape).at(y);
  return {zone: DETAIL.plate, y, theta: 0, half: [(Math.PI * (w + h)) / 4, long / 2], built};
};
function tank(
  shape: BodyShape,
  way: Structure,
  clear: (from: number, to: number) => boolean,
  free: Free
): SkinDetailPatch[] {
  const d = Math.min(shape.front.w, shape.front.h, shape.rear.w, shape.rear.h),
    k = Math.min(2.2, Math.max(0.75, Math.sqrt(d))),
    {length} = shape,
    half = length / 2,
    list: SkinDetailPatch[] = [],
    lugsAt = (y: number) =>
      [1, 3, 5, 7].map(q => (q * Math.PI) / 4).filter(a => free(y, a, 0.08 * k, (0.12 * k) / d));
  const cell = (2 * Math.PI) / AROUND,
    gapsAt = (y: number, long: number) =>
      Array.from({length: AROUND}, (_, i) => -Math.PI + (i + 0.5) * cell)
        .filter(a => !free(y, a, long / 2, cell / 2))
        .map((a): [number, number] => [a, cell / 2]);
  let ends: readonly number[] = [];
  if (way !== 'welded') {
    // Between the tanks, a little below the middle; a grid is what the wall itself is made of, and longer.
    const wanted =
        way === 'grid' ? Math.min(2.4, 0.42 * length, 1.3 * d) : Math.min(1.7, Math.max(0.5, 0.42 * d)),
      home = -0.12 * length,
      shifts = Array.from(
        {length: 2 * Math.ceil((0.36 * length) / 0.1) + 1},
        (_, i) => (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.1
      );
    // First where hardly anything stands in it, then where fins or struts still leave most of it to be seen.
    for (const [share, most] of [0.17, 0.3].flatMap(most =>
      [1, 0.8, 0.62, 0.48, 0.36, 0.27].map(share => [share, most] as const)
    )) {
      const long = share * wanted;
      if (long < 0.42) continue;
      const y = shifts
        .map(s => home + s)
        .find(at => clear(at - long / 2, at + long / 2) && gapsAt(at, long).length < most * AROUND);
      if (y === undefined) continue;
      const gaps = gapsAt(y, long),
        door = doorSize(d, long),
        lugs = lugsAt(y + long / 2),
        at = [0.32, -0.6, 1.1, 2.6, -2.4].find(a => free(y, a, door.long / 2 + 0.05, (door.wide + 0.12) / d));
      list.push(
        patch(shape, y, long, {
          kind: way === 'plain' ? 'ribbed' : way,
          gaps,
          ...(at !== undefined && way !== 'grid' && long > 0.55 && {door: at}),
          ...(lugs.length && {lugs})
        })
      );
      ends = [y - long / 2, y + long / 2];
      break;
    }
  }
  const [low, high] = ends,
    dome = 0.24 * d,
    wide = 0.07 * k,
    welds = Math.max(1, Math.min(6, Math.round(length / (0.62 * d)) - 1)),
    rings = ends.length
      ? [low - dome, high + dome, 1.25 * dome - half, half - 1.25 * dome]
      : Array.from({length: welds}, (_, i) => ((i + 1) / (welds + 1) - 0.5) * length);
  const there: [number, number][] = ends.length ? [[low, high]] : [];
  for (const y of rings) {
    // A ring that would cross a mark goes where the next free place is, not far.
    const shift = [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3].find(
      s =>
        clear(y + s - wide / 2, y + s + wide / 2) &&
        there.every(([a, b]) => y + s + 0.35 < a || y + s - 0.35 > b)
    );
    if (shift === undefined) continue;
    // (Of a ring that would stand between two fins in pieces nothing is left worth seeing.)
    // (Under a raceway or a pipe it goes on: only what is broader stops it.)
    const all = gapsAt(y + shift, wide),
      cells = new Set(all.map(([at]) => Math.round((at + Math.PI) / cell - 0.5))),
      run = (i: number, way: number): number =>
        cells.has((i + AROUND) % AROUND) && cells.size < AROUND
          ? 1 + run((i + way + AROUND) % AROUND, way)
          : 0,
      gaps = all.filter(([at]) => {
        const i = Math.round((at + Math.PI) / cell - 0.5);
        return ((run(i, 1) + run(i, -1) - 1) * cell * d) / 2 > 0.45;
      });
    if (gaps.length > 0.3 * AROUND) continue;
    there.push([y + shift - wide / 2, y + shift + wide / 2]);
    // (The uppermost of a wall without a section has the lugs.)
    const lugs = !ends.length && y === rings[rings.length - 1] ? lugsAt(y + shift) : [];
    list.push(patch(shape, y + shift, wide, {kind: 'land', gaps, ...(lugs.length && {lugs})}));
  }
  return list;
}
/** A body of a ship's hull, and how high the edge of its deck runs over the line all of them share. */
interface Sheer {
  p: Part;
  shape: BodyShape;
  skin: BodySkin;
  /** Height (m) of the edge of its deck over that line, at a place along it. */
  over: (y: number) => number;
}
/**
 * The line a ship's rubbing strake follows from stern to bow: the edge of the lowest deck, and on a body whose deck lies higher
 * on from there, rising with that deck's sheer, but less. One line, whatever step the decks make.
 */
function sheerLine(hull: CraftSurfaces, bodies: readonly (readonly [Part, BodyShape])[]): Sheer[] {
  const list = bodies
      .map(([p, shape]) => {
        const skin = bodySkin(shape),
          m = hull.place(p),
          edge = (y: number) => {
            const {x, z, h} = skin.at(y);
            return new Vector3(x, y, z + h / 2).applyMatrix4(m);
          },
          half = shape.length / 2;
        return {p, shape, skin, edge, ends: [-half, half].sort((a, b) => edge(a).x - edge(b).x)};
      })
      .sort((a, b) => a.edge(0).x - b.edge(0).x),
    low = list.reduce((best, b, i) => (b.edge(0).z < list[best].edge(0).z - 0.02 ? i : best), 0),
    out: Sheer[] = [];
  for (const way of [1, -1] as const) {
    let at = list[low].edge(list[low].ends[0]).z;
    for (let i = low + (way > 0 ? 0 : -1); i >= 0 && i < list.length; i += way) {
      const {p, shape, skin, edge, ends} = list[i],
        [near, far] = way > 0 ? ends : [ends[1], ends[0]],
        from = i === low ? edge(near).z : at,
        base = edge(near).z,
        share = Math.abs(base - from) < 0.1 ? 1 : 0.4,
        line = (y: number) => from + share * (edge(y).z - base);
      out.push({p, shape, skin, over: y => edge(y).z - line(y)});
      at = line(far);
    }
  }
  return out;
}
/**
 * The rubbing strake of a ship's hull, on both sides from the stern to where the bow closes: one fair line, as far under the
 * edge of the deck as it takes to pass the lettering. Where it cannot pass, it runs out before it and begins again behind it.
 */
function* strake(
  hull: CraftSurfaces,
  marks: readonly PlacedMark[],
  bodies: readonly (readonly [Part, BodyShape])[]
): Generator<void, Map<string, SkinDetailPatch[]>> {
  const line = sheerLine(hull, bodies),
    q = new Vector3(),
    // (Lane D: a body and a side at a time, each a step of its own.)
    lay = function* (under: number) {
      const all: {id: string; long: number; patch: SkinDetailPatch}[] = [];
      for (const {p, shape, skin, over} of line) {
        const m = hull.place(p),
          byHand = hull.byHand(p),
          half = shape.length / 2,
          // (Before the last section of a bow, from where its lines run together.)
          bend = shape.sections?.at(-1)?.at ?? 1,
          end = shape.caps?.front
            ? Math.min(half - 1.2, bend > 0.5 ? (bend - 0.5) * shape.length : half)
            : half,
          free = (y: number, side: 1 | -1) =>
            [-0.1, 0, 0.1].every(dz => {
              skin.point(y, sideAt(skin, y, side, over(y) + under + dz), q).applyMatrix4(m);
              return (
                !marks.some(k => onMark(k, hull.livery, q, MARK_ROOM)) &&
                byHand.every(o => o.q.distanceTo(q) > o.room)
              );
            }),
          ys = Array.from({length: Math.ceil(shape.length / 0.1) + 1}, (_, i) =>
            Math.min(end, i * 0.1 - half)
          );
        for (const side of [1, -1] as const) {
          yield;
          let start: number | null = null;
          for (const [i, y] of ys.entries()) {
            const last = i === ys.length - 1,
              on = free(y, side);
            if (on) start ??= y;
            if (start === null || (on && !last)) continue;
            const stop = on ? y : ys[i - 1],
              long = stop - start,
              low = start,
              /** Whether the next body carries it on from there. */
              onward = (end: number) =>
                Math.abs(Math.abs(end) - half) < 0.02 && line.some(o => o.p !== p && meets(hull, p, end, o));
            if (long > 1)
              all.push({
                id: p.id,
                long,
                patch: {
                  zone: DETAIL.plate,
                  y: (start + stop) / 2,
                  theta: sideAt(skin, (start + stop) / 2, side, over((start + stop) / 2) + under),
                  half: [0.08, long / 2],
                  built: {
                    kind: 'strake',
                    gaps: [],
                    side,
                    under: Array.from({length: 13}, (_, k) => over(low + (long * k) / 12) + under),
                    runs: [onward(start), onward(stop)]
                  }
                }
              });
            start = null;
          }
        }
      }
      return all;
    },
    whole = 2 * line.reduce((sum, b) => sum + b.shape.length, 0),
    /** Unbroken from end to end is best, then what leaves out least. */
    worth = (list: readonly {long: number}[]) =>
      list.reduce((sum, b) => sum + b.long, 0) / whole - 0.12 * (list.length - 2 * line.length);
  let best = yield* lay(0.42);
  for (const under of [0.34, 0.5, 0.58, 0.26, 0.66, 0.74, 0.82, 0.9]) {
    const list = yield* lay(under);
    if (worth(list) > worth(best) + 0.02) best = list;
  }
  const out = new Map<string, SkinDetailPatch[]>();
  for (const {id, patch} of best) out.set(id, [...(out.get(id) ?? []), patch]);
  return out;
}
/** Whether a body's end at `y` meets one of the ends of another. */
function meets(hull: CraftSurfaces, p: Part, y: number, other: Sheer): boolean {
  const at = new Vector3(0, y, 0).applyMatrix4(hull.place(p)),
    m = hull.place(other.p);
  return [-1, 1].some(
    e => Math.abs(new Vector3(0, (e * other.shape.length) / 2, 0).applyMatrix4(m).x - at.x) < 0.03
  );
}
/** Whether a tank is under sprayed foam. */
export const foamed = (p: Part, livery: Livery, frame: LiveryFrame): boolean =>
  stuffIn(livery, p, 'body', {
    upper: new Vector3(...p.p).applyMatrix4(paintMatrix(frame)).x < frame.split
  }) === STUFF.foam;
const foiled = (parts: readonly Part[], {scheme}: Livery, p: Part): boolean =>
  p.paint ? wearsFoil(p, parts) : liveryScheme(scheme).secondMaterial === 'foil';
/** Why a tank shows nothing of how it is built, whatever is chosen; null: it does, where there is room. (Lane D.) */
type Bare = 'sections' | 'slim' | 'foil';
function bareTank(shape: BodyShape, p: Part, parts: readonly Part[], livery: Livery): Bare | null {
  if (shape.sections) return 'sections';
  if (Math.min(shape.front.w, shape.front.h, shape.rear.w, shape.rear.h) < 0.9) return 'slim';
  // (Under a shroud a ship wears blankets of its own paint: nothing shows through those.)
  return foiled(parts, livery, p) ? 'foil' : null;
}
/**
 * What a tank shows of its structure, for the player who chooses it (shape-panel.ts): the way that is seen, or why none
 * is. `list`: what was laid out on it. (Lane D.)
 */
export function structureSeen(
  p: Part,
  parts: readonly Part[],
  livery: Livery,
  style: string,
  list: readonly SkinDetailPatch[]
): {way: Structure} | {why: Bare | 'craft' | 'room'} {
  const {shape} = p;
  if (shape?.kind !== 'body' || style !== 'rocket') return {why: 'craft'};
  const why = bareTank(shape, p, parts, livery);
  if (why) return {why};
  if (shape.structure === 'plain') return {way: 'plain'};
  const kinds = new Set(list.map(d => d.built?.kind)),
    raised = (['ribbed', 'corrugated', 'grid'] as const).find(way => kinds.has(way));
  if (raised) return {way: raised};
  const bands = kinds.has('land');
  // Bands alone are what is left of another way where the lettering leaves its section no room.
  return bands && (!shape.structure || shape.structure === 'welded') ? {way: 'welded'} : {why: 'room'};
}
/** The structure of each body of a craft. `free` asks for a body of the trunk what stands on it. */
export function* structures(
  hull: CraftSurfaces,
  marks: readonly PlacedMark[],
  style: 'rocket' | 'aircraft' | 'ship',
  free: (p: Part) => Free
): Generator<void, Map<string, SkinDetailPatch[]>> {
  const out = new Map<string, SkinDetailPatch[]>();
  /** The bodies of a ship's hull, one behind the other. */
  const decks: [Part, BodyShape][] = [];
  let before: Structure | undefined;
  for (const p of hull.parts) {
    const {shape} = spec(p);
    if (shape?.kind !== 'body') continue;
    const d = Math.min(shape.front.w, shape.front.h, shape.rear.w, shape.rear.h),
      trunk = hull.measured.trunk.has(p.id);
    if (style === 'rocket') {
      if (shape.use !== 'tank' || bareTank(shape, p, hull.parts, hull.livery)) continue;
      yield;
      // (Sprayed foam hides how the wall is built, unless its owner wants it seen.)
      if (!shape.structure && foamed(p, liveryOf(p, hull.livery), hull.measured.frame)) continue;
      // (A skin of steel stands by its pressure: it has rings, and no ribs.)
      const steel =
        !shape.structure &&
        stuffIn(liveryOf(p, hull.livery), p, 'body', {
          upper: new Vector3().applyMatrix4(hull.place(p)).x < hull.measured.frame.split,
          aside: !trunk
        }) === STUFF.steel;
      const way = steel ? 'welded' : structureOf(shape, trunk ? before : undefined);
      if (trunk) before = way;
      if (way !== 'plain') out.set(p.id, tank(shape, way, unmarked(hull, marks, p, shape), free(p)));
    } else if (style === 'ship') {
      if (shape.use === 'hull' && trunk && shape.length >= 3) decks.push([p, shape]);
    } else if (trunk && d > 1.4) {
      yield;
      // A strap over each joint of its sections (every third metre: skin-material.ts), clear of windows and doors.
      const skin = bodySkin(shape),
        clear = unmarked(hull, marks, p, shape),
        features = bodyFeatures(shape),
        list: SkinDetailPatch[] = [];
      for (let y = 3 * Math.ceil((skin.y0 + 0.6) / 3); y < skin.y1 - 0.6; y += 3)
        if (clear(y - 0.075, y + 0.075) && !features.some(f => Math.abs(f.y - y) < f.halfH + 0.2))
          list.push(patch(shape, y, 0.15, {kind: 'strap', gaps: []}));
      if (list.length) out.set(p.id, list);
    }
  }
  if (decks.length) {
    yield;
    for (const [id, list] of yield* strake(hull, marks, decks)) out.set(id, list);
  }
  return out;
}
