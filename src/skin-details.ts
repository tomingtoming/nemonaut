// What stands on a skin beyond its panels: louvres, service plates, handholds, hatches, stencils, and (until the
// skin itself cuts them) cabin windows, doors and the flight deck. Each is a small patch of the same surface, a
// millimetre and a half proud, that the skin's own material draws by its `feature` (eval note a2-attributes.md).
// They are placed by rule and by chance with a seed: near the ends and the lower third where hands and hoses
// reach, in one cluster and not all over, and never the same on neighbouring parts.
import * as T from 'three';
import type {BodyShape, PartShape, WingShape} from './shape.js';
import {bodySkin, wingSkin, type BodySkin} from './shape-skin.js';
import {Grid, ZONE} from './skin-grid.js';
import {builtSheets, couplingSheets, doorSheets, type Built} from './skin-structure.js';
import {kitHalf, kitPatches, kitSheets, kitTurn, type Kit, type KitKind} from './skin-kits.js';
import {directionAt as directionOf} from './skin-body.js';
import type {Lod} from './skin-foil.js';
import {STENCILS, stencilAspect} from './livery-atlas.js';
import {drawnBody} from './skin-tail.js';
import type {LaidCover} from './skin-cover.js';
import {MARK_KINDS, markAspect, markAxes, outwardOf, roundSkin, type Mark} from './marks.js';

/** Zone ids of the patches (a2-attributes.md). */
export const DETAIL = {
  window: 30,
  door: 31,
  hatch: 32,
  deck: 33,
  louvre: 34,
  plate: 35,
  hold: 36,
  slots: 37,
  roundHatch: 38,
  /** Things that stand on the skin, by what they are made of: black composite, bare metal, a red lamp. */
  black: 39,
  bare: 72,
  lamp: 73,
  stencil: 40
} as const;
/** Zone of the first kind of mark (marks.ts); the others follow. */
export const MARK_ZONE = 80;
export interface SkinDetailPatch {
  zone: number;
  /** Middle: height on the part, and direction round the section (0 the top line, a quarter turn toward +X). */
  y: number;
  theta: number;
  /** Half size across (along the girth) and along Y (m). */
  half: readonly [across: number, along: number];
  /** Length (m) of the traces it leaves on the skin behind it. */
  trace?: number;
  /** On the flat front (1) or rear (-1) end instead of the skin: then `half` is up and across, this its middle. */
  end?: {way: 1 | -1; x: number; z: number};
  /** A thing that stands on the skin instead of a patch in it: `half` is half its width and its length. */
  stands?: 'blade' | 'pitot' | 'beacon' | 'vane' | 'camera' | 'mast' | 'dome';
  /** Lane B: not a patch but what stands out all round there; `half` is half the girth and half its length. */
  built?: Built;
  /** Lane B: a plate with couplings that stand on it. */
  couplings?: true;
  /** Lane B: several things that belong together (skin-kits.ts); `half` is the room they take. */
  kit?: Kit;
  /** How far (m) it lies over the skin, on a plate of a kit. */
  on?: number;
}
/** A steady random number of a seed, 0…1. */
function dice(seed: number) {
  let s = Math.imul(seed + 1, 2654435761) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** The -Y way is aft unless the part stands the other way round. */
export type DetailStyle = 'rocket' | 'aircraft' | 'ship' | 'submarine' | 'rover' | 'lander' | 'none';
export interface DetailOptions {
  style: DetailStyle;
  seed: number;
  /** It holds nothing and hangs beside the hull: a fairing. */
  bare?: boolean;
}
/** Where the details of a body go. Pure: the same shape and seed give the same list. */
export function bodyDetails(shape: BodyShape, {style, seed, bare = false}: DetailOptions): SkinDetailPatch[] {
  const skin = bodySkin(shape),
    roll = dice(seed),
    from = skin.y0,
    to = skin.y1,
    run = to - from,
    middle = skin.at((from + to) / 2),
    size = Math.min(middle.w, middle.h),
    list: SkinDetailPatch[] = [],
    add = (zone: number, y: number, theta: number, across: number, along: number) =>
      list.push({zone, y, theta, half: [across, along]}),
    stencil = (text: string, y: number, theta: number, height: number, round = false) => {
      const i = STENCILS.indexOf(text),
        long = height * stencilAspect(i);
      if (i >= 0) add(DETAIL.stencil + i, y, theta, round ? long : height, round ? height : long);
    },
    radians = (metres: number) => metres / (size / 2);
  if (size < 0.5 || run < 0.6) return list;
  const kit = (kind: KitKind, y: number, theta: number, scale: number) => {
    const own = {kind, scale};
    list.push({zone: DETAIL.plate, y, theta, half: kitHalf(own), kit: own});
  };
  if (style === 'rocket' && bare) {
    // A fairing beside the hull: the door to what it covers.
    if (size > 0.9 && run > 2) kit('access', from + 0.42 * run, 0.42 * Math.PI, 0.8);
  } else if (style === 'rocket') {
    // Clear of the lettering (front and back), the raceway and the feed line (skin-body.ts, 114° and -66°) and B's
    // hatch (77°): low on the one side, high on the other.
    const low = (-0.6 - 0.06 * roll()) * Math.PI,
      high = (0.24 + 0.06 * roll()) * Math.PI,
      big = Math.min(1, size / 2),
      large = size > 1.1 && run > 1.6,
      y = from + Math.min(1.1, run * 0.22);
    // The way in, low on the side; it is the first to choose its place.
    if (shape.use === 'tank' && run > 1.6 && size > 0.9)
      kit('access', from + Math.max(0.42, Math.min(0.55, run * 0.22)), 0.43 * Math.PI, 0.72);
    if (large || roll() < 0.6) {
      // The umbilical: a plate with its couplings, a smaller one beside it, what they are for, a drain below.
      const half = [0.13 * big + 0.05, 0.2 * big + 0.06] as const,
        lox = roll() < 0.5;
      if (large) kit('umbilical', y + 0.1, low, 0.75 + 0.25 * big);
      else list.push({zone: DETAIL.plate, y, theta: low, half, couplings: true});
      stencil(
        lox ? 'LOX FILL/DRAIN' : 'FUEL FILL/DRAIN',
        y + (large ? 0.8 : half[1] + 0.13),
        low,
        0.07 * big + 0.02,
        true
      );
      if (large) {
        add(DETAIL.plate, y - 0.08, low - radians(0.56 + half[0]), 0.07, 0.1);
        stencil('N2 PURGE', y - 0.27, low - radians(0.56 + half[0]), 0.05, true);
        stencil('EXT POWER/28 V DC', y + 0.12, low - radians(0.56 + half[0]), 0.05, true);
      }
    }
    if (large) {
      // The vent under the upper dome, a hatch to its valves, and the cameras' targets.
      const top = to - Math.min(0.75, run * 0.2);
      add(DETAIL.louvre, top, high, 0.12, 0.16);
      stencil('VENT/KEEP CLEAR', top - 0.36, high, 0.075, true);
      if (roll() < 0.7) {
        kit('access', top - 0.05, high + radians(0.62), 0.9);
        for (const dy of [-0.12, 0.12]) add(DETAIL.hold, top - 0.05 + dy, high + radians(1.02), 0.07, 0.03);
        stencil('ACCESS 2L-14/TORQUE 9 NM', top - 0.44, high + radians(0.62), 0.062, true);
      }
      // Down a long tank a fitting every few metres, by turns on either side: a door to a sensor, a line's plate, a
      // vent, each with its label.
      for (let at = y + 2.1, n = 0; at < top - 1.5; at += 2.3, n++) {
        const side = n % 2 ? -0.36 * Math.PI : 0.4 * Math.PI,
          kind = n % 3;
        if (kind === 0) kit('access', at, side, 0.75 + 0.25 * big);
        else if (kind === 1) kit('valves', at, side, 0.75 + 0.25 * big);
        else add(DETAIL.louvre, at, side, 0.13, 0.17);
        stencil(
          ['ACCESS 2L-14/TORQUE 9 NM', 'N2 PURGE', 'VENT/KEEP CLEAR'][kind],
          at - 0.46,
          side,
          kind ? 0.07 : 0.062,
          true
        );
      }
      for (const theta of [0.8, -0.8]) stencil('@', to - 0.62, theta * Math.PI, 0.11 * big + 0.02, true);
      if (run > 4)
        for (const theta of [0.8, -0.8]) stencil('@', from + 0.62, theta * Math.PI, 0.11 * big + 0.02, true);
      stencil('Q1', to - 0.45, 0.14 * Math.PI, 0.1, true);
      stencil('Q3', to - 0.45, -0.86 * Math.PI, 0.1, true);
    }
    stencil('^TIE DOWN', from + 0.22, 0.7 * Math.PI, 0.045, true);
  } else if (style === 'submarine') {
    // Flood slots in two ordered rows along the casing, round hatches on the crown.
    const slots = Math.min(3, 0.5 * run - 0.4);
    if (size > 1.2 && slots > 0.5)
      for (const side of [1, -1]) add(DETAIL.slots, (from + to) / 2, side * 0.21 * Math.PI, 0.035, slots);
    if (size > 1.8 && run > 3) {
      add(DETAIL.roundHatch, from + run * 0.72, 0, 0.42, 0.42);
      stencil('>RESCUE', from + run * 0.72 - 0.75, 0.1 * Math.PI, 0.05, true);
    }
    for (const side of [1, -1])
      if (roll() < 0.6) {
        const at = from + run * (0.2 + 0.4 * roll());
        add(DETAIL.louvre, at, side * 0.72 * Math.PI, 0.1, 0.24);
        stencil('SEA CHEST', at - 0.42, side * 0.72 * Math.PI, 0.03);
      }
  } else if (style === 'ship') {
    if (shape.use === 'hull' && middle.w > 3) {
      // On deck: a hatch to the hold, a manhole to the tanks, eyes let into the plating to lash things to.
      // (Only where it is deck: a bow's section stands on its edge.)
      const lay = (zone: number, y: number, theta: number, half: number) => {
        if (skin.normal(y, theta * Math.PI).z > 0.95) add(zone, y, theta * Math.PI, half, half);
      };
      lay(DETAIL.hatch, from + run * 0.34, 0.06, 0.47);
      lay(DETAIL.roundHatch, from + run * 0.68, -0.2, 0.27);
      for (let y = from + 0.9; y < to - 0.6; y += 1.5)
        for (const side of [0.29, -0.29]) lay(DETAIL.hold, y, side, 0.06);
    }
    // Sea chests low, doors to the lockers. (Draught marks: livery-details.ts.)
    for (const side of [1, -1]) {
      const at = from + run * (0.3 + 0.4 * roll());
      add(DETAIL.louvre, at, side * 0.42 * Math.PI, 0.12, 0.3);
      if (roll() < 0.5) add(DETAIL.plate, at - 0.8, side * 0.45 * Math.PI, 0.07, 0.1);
    }
  } else if (style === 'rover') {
    // Lids of the battery and the electronics, tied down at their corners; what to grip and what to leave alone.
    const side = roll() < 0.5 ? 1 : -1;
    add(DETAIL.hatch, from + run * 0.3, side * 0.5 * Math.PI, Math.min(0.12, 0.2 * size), 0.2);
    stencil('BATTERY/ISOLATE HERE', from + run * 0.3 - 0.36, side * 0.5 * Math.PI, 0.02);
    add(DETAIL.louvre, from + run * 0.62, -side * 0.5 * Math.PI, Math.min(0.1, 0.18 * size), 0.16);
    stencil('NO STEP', from + run * 0.82, 0.02 * Math.PI, 0.025, true);
    // Along either edge of its deck: lids over connectors, eyes to lift it by, what they are for.
    for (const way of [1, -1])
      for (const [t, what] of [0.12, 0.27, 0.44, 0.6, 0.78, 0.9].entries())
        add(
          [DETAIL.hold, DETAIL.hatch, DETAIL.plate, DETAIL.louvre, DETAIL.hatch, DETAIL.hold][t],
          from + run * what,
          way * 0.36 * Math.PI,
          [0.045, 0.06, 0.045, 0.055, 0.06, 0.045][t],
          [0.045, 0.13, 0.07, 0.1, 0.1, 0.045][t]
        );
  } else {
    // (Nothing is lettered on blankets: on their folds a label falls to pieces.)
    return list;
  }
  // Nothing hangs over an end.
  return list.filter(
    d => d.zone === DETAIL.deck || (d.y - d.half[1] > from + 0.07 && d.y + d.half[1] < to - 0.07)
  );
}
/** A patch on the upper skin of a wing: middle at a share of the span and of the chord, half size along the span and along Y. */
export interface WingDetailPatch {
  zone: number;
  s: number;
  x: number;
  half: readonly [span: number, along: number];
}
/** Where no one may step, where the fuel goes in. */
export function wingDetails(shape: WingShape, seed: number): WingDetailPatch[] {
  const chord = (shape.root + shape.tip) / 2,
    roll = dice(seed),
    list: WingDetailPatch[] = [];
  if (shape.span < 1.5 || chord < 0.9) return list;
  const aft = shape.cuts.length ? 1 - Math.max(...shape.cuts.map(c => c.chord)) : 0.85,
    height = Math.min(0.045, 0.03 * chord),
    step = STENCILS.indexOf('NO STEP');
  for (const at of shape.span > 4 ? [0.2, 0.48, 0.78] : [0.45])
    list.push({
      zone: DETAIL.stencil + step,
      s: at,
      x: aft - 0.09,
      half: [height * stencilAspect(step), height]
    });
  if (shape.span > 3) list.push({zone: DETAIL.plate, s: 0.3 + 0.2 * roll(), x: 0.34, half: [0.08, 0.1]});
  return list;
}
/** The patches of a wing as one geometry, like detailGeometry(). */
export function wingDetailGeometry(
  shape: WingShape,
  details: readonly WingDetailPatch[]
): T.BufferGeometry | null {
  if (!details.length) return null;
  const skin = wingSkin(shape),
    side = shape.hand,
    data = new PatchData(),
    p = new T.Vector3(),
    at = (s: number, x: number) => skin.point(s, Math.max(1e-4, Math.min(1, x)), 1);
  for (const {zone, s, x, half} of details) {
    const wide = half[0] + MARGIN,
      long = half[1] + MARGIN,
      nx = 6,
      ny = 6,
      middle = skin.point(s, x, 0);
    data.sheet(
      nx,
      ny,
      (i, j) => {
        const u = spread(j, nx, wide),
          v = spread(i, ny, long),
          place = skin.locate(p.set(middle.x + u, middle.y + v, 0)),
          point = at(place.s, place.x),
          n = at(place.s + 0.002, place.x)
            .sub(at(place.s - 0.002, place.x))
            .cross(at(place.s, place.x - 0.005).sub(at(place.s, place.x + 0.005)))
            .normalize()
            .multiplyScalar(side),
          rim = i === 0 || i === ny || j === 0 || j === nx,
          chord = skin.chord(place.s);
        // Upward is the part's +Z on one hand, -Z on the other.
        if (n.z * side < 0) n.negate();
        return {
          point: point.addScaledVector(n, rim ? SUNK : PROUD),
          normal: n,
          skin: [place.s * shape.span, point.y],
          seam: [place.x * chord, (1 - place.x) * chord],
          feature: [u, v, half[0], half[1]],
          girth: chord,
          zone
        };
      },
      side
    );
  }
  return data.geometry();
}
/** A mark ready to be laid on a skin: the code its patch carries (skin-material.ts) and the shape of its words. */
export interface LaidMark {
  mark: Mark;
  aspect: number;
  code: number;
}
/** The marks of a part as one geometry over its skin, like detailGeometry(); `lift` stands them prouder (a ghost). */
export function markGeometry(
  shape: PartShape,
  marks: readonly LaidMark[],
  lift = 0.0009,
  /** Of a cover (lane E): how it lies. */
  cover?: LaidCover
): T.BufferGeometry | null {
  // (On the skin as it is drawn: a back that is drawn lower than it is reckoned would have its marks in the air.)
  const round = roundSkin(shape.kind === 'body' ? drawnBody(shape) : shape),
    data = new PatchData();
  let any = false;
  // Each lies over the ones put on before it, so that two that cross do not flicker into each other.
  let over = lift;
  for (const {mark, aspect, code} of marks) {
    const above = over;
    over += 0.0005;
    const half = [(markAspect(mark, aspect) * mark.size) / 2, mark.size / 2] as const,
      margin = Math.min(MARGIN, 0.03 + 0.1 * mark.size),
      wide = half[0] + margin,
      tall = half[1] + margin,
      cells = (long: number) => 2 + Math.min(64, Math.max(3, Math.ceil(long / 0.05))),
      nx = cells(wide),
      ny = cells(tall),
      zone = MARK_ZONE + MARK_KINDS.indexOf(mark.kind),
      place = {feature: half, zone, open: code};
    if (round && shape.kind !== 'wing' && shape.kind !== 'cut') {
      any = true;
      const {read, up} = markAxes(mark),
        [y0, theta0] = mark.at,
        reach = Math.abs(read[1]) * wide + Math.abs(up[1]) * tall,
        // How far round it is, at a few heights: between them it changes evenly.
        tables = [-1, -0.5, 0, 0.5, 1].map(t => girths(round, y0 + t * reach, AROUND)),
        middle = tables[2],
        at0 = at(middle, theta0),
        whole = middle[AROUND] - middle[0],
        end = shape.length / 2 - 0.001;
      data.sheet(nx, ny, (i, j) => {
        const u = spread(j, nx, wide),
          v = spread(i, ny, tall),
          across = u * read[0] + v * up[0],
          y = Math.max(-end, Math.min(end, y0 + u * read[1] + v * up[1]));
        // Round the part and on: the table ends at the bottom line.
        let g = at0 + across;
        const turns = Math.floor((g - middle[0]) / whole);
        g -= turns * whole;
        const direction = directionAt(placeOf(middle, g)) + turns * 2 * Math.PI,
          rim = i === 0 || i === ny || j === 0 || j === nx,
          normal = round.normal(y, direction),
          t = ((y - y0) / Math.max(reach, 1e-6) + 1) * 2,
          k = Math.max(0, Math.min(3, Math.floor(t))),
          along = (table: Float64Array) => at(table, placeAngle(direction)),
          own = along(tables[k]) + (along(tables[k + 1]) - along(tables[k])) * Math.min(1, t - k);
        return {
          point: round.point(y, direction).addScaledVector(normal, rim ? SUNK : PROUD + above),
          normal,
          skin: [own + turns * whole, y],
          seam: [shape.length / 2 - y, y + shape.length / 2],
          girth: whole,
          ...place,
          feature: [u, v, half[0], half[1]]
        };
      });
    } else if (cover) {
      any = true;
      const {read, up} = markAxes(mark),
        [y0, s0] = mark.at;
      data.sheet(nx, ny, (i, j) => {
        const u = spread(j, nx, wide),
          v = spread(i, ny, tall),
          s = s0 + u * read[0] + v * up[0],
          y = y0 + u * read[1] + v * up[1],
          rim = i === 0 || i === ny || j === 0 || j === nx,
          normal = cover.normal(y, s);
        return {
          point: cover.point(y, s).addScaledVector(normal, rim ? SUNK : PROUD + above + cover.over),
          normal,
          skin: [s, y],
          seam: [9, 9],
          girth: 0,
          ...place,
          feature: [u, v, half[0], half[1]]
        };
      });
    } else if (shape.kind === 'wing') {
      any = true;
      const skin = wingSkin(shape),
        outward = outwardOf(shape, mark.side),
        {read, up} = markAxes(mark, outward),
        middle = skin.point(mark.at[0], mark.at[1]),
        p = new T.Vector3(),
        spot = (s: number, x: number) => skin.point(s, Math.max(1e-4, Math.min(1, x)), mark.side);
      data.sheet(nx, ny, (i, j) => {
        const u = spread(j, nx, wide),
          v = spread(i, ny, tall),
          {s, x} = skin.locate(
            p.set(middle.x + u * read[0] + v * up[0], middle.y + u * read[1] + v * up[1], 0)
          ),
          n = spot(s + 0.002, x)
            .sub(spot(s - 0.002, x))
            .cross(spot(s, x - 0.005).sub(spot(s, x + 0.005)))
            .normalize(),
          rim = i === 0 || i === ny || j === 0 || j === nx,
          chord = skin.chord(s);
        if (n.z * outward < 0) n.negate();
        const point = spot(s, x);
        return {
          point: point.clone().addScaledVector(n, rim ? SUNK : PROUD + above),
          normal: n,
          skin: [s * shape.span, point.y],
          seam: [x * chord, (1 - x) * chord],
          girth: chord,
          ...place,
          feature: [u, v, half[0], half[1]]
        };
      });
    }
  }
  return any ? data.geometry() : null;
}
/** A direction as the tables of girths() count it, from -pi to pi. */
const placeAngle = (a: number): number => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
/** Collects patches with the attributes the skin's material reads. */
class PatchData {
  private readonly data: Record<(typeof PATCH_ATTRIBUTES)[number][0], number[]> = {
    position: [],
    normal: [],
    skin: [],
    seam: [],
    tone: [],
    feature: [],
    girth: []
  };
  private readonly index: number[] = [];
  /** A grid of nx by ny cells: rows run along Y, columns across; `hand` -1 where across x along looks inward. */
  sheet(
    nx: number,
    ny: number,
    at: (
      i: number,
      j: number
    ) => {
      point: T.Vector3;
      normal: T.Vector3;
      skin: readonly number[];
      seam: readonly number[];
      feature: readonly number[];
      girth: number;
      zone: number;
      /** Openness; for a mark what its patch carries. */
      open?: number;
    },
    hand: 1 | -1 = 1
  ) {
    const {data, index} = this,
      base = data.position.length / 3,
      w = nx + 1;
    for (let i = 0; i <= ny; i++)
      for (let j = 0; j <= nx; j++) {
        const v = at(i, j);
        data.position.push(...v.point.toArray());
        data.normal.push(...v.normal.toArray());
        data.skin.push(...v.skin);
        data.seam.push(...v.seam);
        data.tone.push(v.zone, v.open ?? 1);
        data.feature.push(...v.feature);
        data.girth.push(v.girth);
      }
    for (let i = 0; i < ny; i++)
      for (let j = 0; j < nx; j++) {
        const a = base + i * w + j;
        if (hand === 1) index.push(a, a + 1, a + w + 1, a, a + w + 1, a + w);
        else index.push(a, a + w + 1, a + 1, a, a + w, a + w + 1);
      }
  }
  /** Sheets made elsewhere. */
  take(sheets: Grid) {
    if (sheets.empty) return;
    const g = sheets.geometry(),
      base = this.data.position.length / 3,
      own = g.getIndex();
    for (const [name] of PATCH_ATTRIBUTES)
      if (name === 'feature')
        for (let i = 0; i < g.getAttribute('position').count; i++) this.data.feature.push(0, 0, 0, 1);
      else this.data[name].push(...g.getAttribute(name).array);
    if (own) for (let i = 0; i < own.count; i++) this.index.push(base + own.getX(i));
    g.dispose();
  }
  /** A closed solid from rings of points, smooth along and round, its creases where rings lie close together. */
  solid(rings: readonly (readonly T.Vector3[])[], zone: number) {
    const {data, index} = this,
      middle = new T.Vector3();
    for (const p of rings.flat()) middle.add(p);
    middle.divideScalar(rings.length * rings[0].length);
    for (let i = 0; i + 1 < rings.length; i++) {
      const base = data.position.length / 3,
        count = rings[i].length;
      for (const [k, ring] of [rings[i], rings[i + 1]].entries())
        for (let j = 0; j < count; j++) {
          const p = ring[j],
            round = ring[(j + 1) % (count - 1)].clone().sub(ring[(j + count - 2) % (count - 1)]),
            along = rings[i + 1][j].clone().sub(rings[i][j]),
            n = along.cross(round);
          if (n.lengthSq() < 1e-14) n.copy(p).sub(middle);
          n.normalize();
          data.position.push(...p.toArray());
          data.normal.push(...n.toArray());
          data.skin.push(j * 0.01, k * 0.01);
          data.seam.push(9, 9);
          data.tone.push(zone, 1);
          data.feature.push(0, 0, 0, 1);
          data.girth.push(0);
        }
      for (let j = 0; j + 1 < count; j++) {
        const a = base + j,
          b = base + count + j;
        index.push(a, b + 1, a + 1, a, b, b + 1);
      }
    }
  }
  geometry(): T.BufferGeometry {
    const g = new T.BufferGeometry();
    for (const [name, size] of PATCH_ATTRIBUTES)
      g.setAttribute(name, new T.Float32BufferAttribute(this.data[name], size));
    g.setIndex(this.index);
    return g;
  }
}
const PATCH_ATTRIBUTES = [
  ['position', 3],
  ['normal', 3],
  ['skin', 2],
  ['seam', 2],
  ['tone', 2],
  ['feature', 4],
  ['girth', 1]
] as const;
/** Girth from the top line at each of `around` + 1 directions from -π to π of a section. */
function girths(skin: BodySkin, y: number, around: number): Float64Array {
  const out = new Float64Array(around + 1),
    a = new T.Vector3(),
    b = new T.Vector3(),
    half = around / 2;
  for (const way of [1, -1]) {
    skin.point(y, 0, a);
    for (let j = 1; j <= half; j++) {
      skin.point(y, (way * j * 2 * Math.PI) / around, b);
      out[half + way * j] = out[half + way * (j - 1)] + way * a.distanceTo(b);
      a.copy(b);
    }
  }
  return out;
}
const AROUND = 96,
  MARGIN = 0.06,
  PROUD = 0.0012,
  /** The rim of a patch dips under the skin it lies on: no step for a shadow or an occlusion pass to find. */
  RIM = 0.045,
  SUNK = -0.0026;
/** Reads a table of rising values backwards: the place of a value, as an index with a fraction. */
function placeOf(table: Float64Array, value: number): number {
  let low = 0,
    high = table.length - 1;
  if (value <= table[0]) return 0;
  if (value >= table[high]) return high;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (table[mid] <= value) low = mid;
    else high = mid;
  }
  return low + (value - table[low]) / (table[high] - table[low]);
}
/** The i-th of n + 1 places from -half to half, the outermost two close together. */
const spread = (i: number, n: number, half: number) =>
  i === 0 ? -half : i === n ? half : (half - RIM) * ((2 * (i - 1)) / (n - 2) - 1);
const directionAt = (place: number) => ((place - AROUND / 2) / AROUND) * 2 * Math.PI;
/** What stands on a skin: small solids in the frame of its normal (up), the part's Y (fore) and the girth. */
function standOn(
  data: PatchData,
  skin: BodySkin,
  what: NonNullable<SkinDetailPatch['stands']>,
  y: number,
  theta: number,
  [half, long]: readonly [number, number]
) {
  const foot = skin.point(y, theta),
    up = skin.normal(y, theta),
    fore = new T.Vector3(0, 1, 0).addScaledVector(up, -up.y).normalize(),
    side = fore.clone().cross(up),
    zone = {
      blade: DETAIL.black,
      pitot: DETAIL.bare,
      beacon: DETAIL.lamp,
      vane: DETAIL.bare,
      camera: DETAIL.black,
      mast: DETAIL.bare,
      dome: ZONE.fillet
    }[what],
    at = (x: number, z: number, h: number) =>
      foot.clone().addScaledVector(side, x).addScaledVector(fore, z).addScaledVector(up, h),
    // A skin of rings from the foot up: each a closed outline in (across, fore) at a height.
    loft = (
      rings: {h: number; outline: (t: number) => readonly [number, number]}[],
      count: number,
      own = zone
    ) =>
      data.solid(
        rings.map(({h, outline}) =>
          Array.from({length: count + 1}, (_, k) => {
            const [x, z] = outline((k / count) * 2 * Math.PI);
            return at(x, z, h);
          })
        ),
        own
      ),
    /** A lens-shaped section, thickest a third of the way back, drawn aft by `sweep`. */
    leaf = (w: number, l: number, sweep: number) => (t: number) =>
      [w * Math.sin(t) * (0.8 + 0.2 * Math.cos(t)), l * Math.cos(t) - sweep] as const,
    disc =
      (r: number, z = 0) =>
      (t: number) =>
        [r * Math.sin(t), z + r * Math.cos(t)] as const;
  if (what === 'blade') {
    const h = 1.15 * long;
    loft(
      [
        {h: -0.006, outline: leaf(half * 1.9, long * 1.12, 0)},
        {h: 0.008, outline: leaf(half * 1.7, long * 1.08, 0)},
        {h: 0.02, outline: leaf(half, long, 0)},
        {h: 0.85 * h, outline: leaf(half * 0.7, long * 0.62, long * 0.5)},
        {h, outline: leaf(half * 0.35, long * 0.45, long * 0.62)},
        {h: h + 0.002, outline: leaf(0.0005, long * 0.05, long * 0.62)}
      ],
      14
    );
  } else if (what === 'mast') {
    // A drain: a short mast leaned back, open at its foot's end.
    loft(
      [
        {h: -0.005, outline: leaf(0.035, 0.09, 0)},
        {h: 0.006, outline: leaf(0.034, 0.088, 0)},
        {h: 0.012, outline: leaf(half, long, 0)},
        {h: 1.7 * long, outline: leaf(0.7 * half, 0.6 * long, 0.8 * long)},
        {h: 1.72 * long, outline: leaf(0.0005, 0.02, 0.8 * long)}
      ],
      12
    );
  } else if (what === 'dome') {
    // The long low cover of an antenna that looks for satellites; its foot follows the skin.
    const drop = (x: number, z: number) => {
        const y1 = Math.max(skin.y0, Math.min(skin.y1, y + z)),
          r = Math.max(
            0.3,
            foot
              .clone()
              .sub(new T.Vector3(skin.at(y).x, foot.y, skin.at(y).z))
              .length()
          );
        return up.dot(skin.point(y1, theta + x / r).sub(foot));
      },
      high = 0.55 * half;
    data.solid(
      [0, 0.02, 0.3, 0.6, 0.82, 0.95, 1].map(t =>
        Array.from({length: 25}, (_, k) => {
          const a = (k / 24) * 2 * Math.PI,
            c = Math.cos(a),
            w = Math.sqrt(Math.max(1e-6, 1 - t * t)),
            x = half * w * Math.sin(a),
            // Blunt ahead, drawn out behind.
            z = (c > 0 ? 0.42 : 0.58) * 2 * long * w * c - 0.08 * long;
          return at(x, z, Math.max(-0.4, drop(x, z)) * (1 - 0.8 * t) + (t ? high * t : -0.03));
        })
      ),
      zone
    );
  } else if (what === 'beacon') {
    loft(
      [
        {h: -0.004, outline: disc(half * 1.35)},
        {h: 0.012, outline: disc(half * 1.3)},
        {h: 0.014, outline: disc(half)}
      ],
      14,
      DETAIL.bare
    );
    loft(
      [0, 0.35, 0.65, 0.88, 0.99].map(t => ({
        h: 0.012 + 1.3 * half * t,
        outline: disc(half * Math.sqrt(Math.max(0.0004, 1 - t * t)))
      })),
      14
    );
  } else if (what === 'vane') {
    loft(
      [
        {h: -0.004, outline: disc(0.035)},
        {h: 0.004, outline: disc(0.034)},
        {h: 0.005, outline: disc(0.0005)}
      ],
      12
    );
    loft(
      [
        {h: 0, outline: leaf(0.004, 0.02, 0)},
        {h: 0.05, outline: leaf(0.004, 0.035, 0.03)},
        {h: 0.052, outline: leaf(0.0005, 0.004, 0.03)}
      ],
      10
    );
  } else if (what === 'camera') {
    // A housing with a blunt front, looking aft.
    const box = (w: number, l: number, z: number) => (t: number) => {
      const c = Math.cos(t),
        s = Math.sin(t),
        k = (Math.abs(c) ** 5 + Math.abs(s) ** 5) ** -0.2;
      return [w * k * s, z + l * k * c] as const;
    };
    loft(
      [
        {h: -0.006, outline: box(half * 1.15, long * 1.1, 0)},
        {h: 0.01, outline: box(half * 1.1, long * 1.06, 0)},
        {h: 0.02, outline: box(half, long, 0)},
        {h: 1.1 * half, outline: box(half * 0.86, long * 0.8, -long * 0.16)},
        {h: 1.25 * half, outline: box(half * 0.6, long * 0.6, -long * 0.18)},
        {h: 1.26 * half, outline: box(0.0005, 0.0005, -long * 0.18)}
      ],
      20
    );
  } else {
    // A tube on a swept arm, its mouth forward.
    loft(
      [
        {h: -0.004, outline: leaf(0.03, 0.09, 0)},
        {h: 0.012, outline: leaf(0.02, 0.08, 0)},
        {h: 0.1, outline: leaf(0.008, 0.05, -0.05)},
        {h: 0.115, outline: leaf(0.004, 0.03, -0.05)}
      ],
      12
    );
    const r = 0.009,
      ring = (z: number, radius: number) =>
        Array.from({length: 11}, (_, k) => {
          const t = (k / 10) * 2 * Math.PI;
          return at(radius * Math.sin(t), z, 0.108 + radius * Math.cos(t));
        });
    data.solid(
      [ring(-0.04, 0.0005), ring(-0.04, r), ring(0.2, r), ring(0.27, 0.6 * r), ring(0.27, 0.0005)],
      zone
    );
  }
}
/** The flat pieces of a kit as patches of their own. */
function kitDetails(skin: BodySkin, {y, theta, kit}: SkinDetailPatch): SkinDetailPatch[] {
  if (!kit) return [];
  const table = girths(skin, y, AROUND),
    girth = at(table, theta) - at(table, 0),
    way = kitTurn(girth);
  return kitPatches(kit).flatMap(({zone, u, v, half, on}): SkinDetailPatch[] => {
    const place = {y: y + way * v, theta: directionOf(skin, y, girth + way * u), on};
    if (typeof zone === 'string') return [{...place, zone: DETAIL[zone], half}];
    const i = STENCILS.indexOf(zone.says);
    return i < 0
      ? []
      : [{...place, zone: DETAIL.stencil + i, half: [zone.high, zone.high * stencilAspect(i)]}];
  });
}
/** One geometry of all the patches of a body, with the attributes the skin's material reads; null without any. */
export function detailGeometry(
  shape: BodyShape,
  details: readonly SkinDetailPatch[],
  lod: Lod = 1
): T.BufferGeometry | null {
  if (!details.length) return null;
  const skin = bodySkin(shape),
    // (The flare of a ship's bow bends both ways: its facets stand a few millimetres off its own shape.)
    proud = shape.use === 'hull' ? 0.007 : PROUD,
    data = new PatchData();
  for (const {zone, y, theta, half, trace = 0, stands, end, built, couplings, kit, on = 0} of details.flatMap(
    d => [d, ...kitDetails(skin, d)]
  )) {
    if (built || couplings || kit) {
      const relief = new Grid();
      if (kit) {
        const table = girths(skin, y, AROUND);
        kitSheets(relief, skin, y, at(table, theta) - at(table, 0), kit, lod);
      } else if (built) builtSheets(relief, shape, y, 2 * half[1], built, lod);
      else couplingSheets(relief, skin, y, theta, half, lod);
      data.take(relief);
      continue;
    }
    if (end) {
      const flat = (end.way * shape.length) / 2,
        normal = new T.Vector3(0, end.way, 0),
        wide = half[1] + MARGIN,
        tall = half[0] + MARGIN,
        n = 6;
      data.sheet(
        n,
        n,
        (i, j) => {
          const across = spread(j, n, wide),
            up = spread(i, n, tall),
            rim = i === 0 || i === n || j === 0 || j === n;
          return {
            point: new T.Vector3(end.x + across, flat + end.way * (rim ? SUNK : PROUD), end.z + up),
            normal,
            // (Up is toward the top line, as on the skin's sides.)
            skin: [-3 + up, across],
            seam: [9, 9],
            feature: [up, across, half[0], half[1]],
            girth: 0,
            zone
          };
        },
        end.way > 0 ? -1 : 1
      );
      continue;
    }
    if (stands) {
      standOn(data, skin, stands, y, theta, half);
      continue;
    }
    const wide = half[0] + MARGIN,
      long = half[1] + MARGIN,
      // Its traces run on toward the rear end.
      tail = trace,
      nx = 2 + Math.max(3, Math.ceil(wide / 0.045)),
      ny = 2 + Math.max(2, Math.ceil((long + tail / 2) / 0.08)),
      row = (i: number) => spread(i, ny, long + tail / 2) - tail / 2,
      middle = girths(skin, y, AROUND),
      at0 = at(middle, theta),
      top = at(middle, 0),
      rows = Array.from({length: ny + 1}, (_, i) => girths(skin, y + row(i), AROUND));
    data.sheet(nx, ny, (i, j) => {
      const u = spread(j, nx, wide),
        v = row(i),
        table = rows[i],
        place = placeOf(middle, at0 + u),
        direction = directionAt(place),
        low = Math.floor(place),
        high = Math.min(AROUND, low + 1),
        rim = i === 0 || i === ny || j === 0 || j === nx,
        normal = skin.normal(y + v, direction),
        point = skin.point(y + v, direction).addScaledVector(normal, on + (rim ? SUNK : proud));
      return {
        point,
        normal,
        skin: [table[low] + (table[high] - table[low]) * (place - low), y + v],
        seam: [shape.length / 2 - y - v, y + v + shape.length / 2],
        feature: [u, v, half[0], half[1]],
        girth: table[AROUND] - table[0],
        zone,
        // What it leaves behind it, for the material to draw.
        open: 1 + trace
      };
    });
    if (zone === DETAIL.door) {
      const relief = new Grid();
      doorSheets(relief, skin, {y, girth: at0 - top, halfW: half[0], halfH: half[1]}, lod);
      data.take(relief);
    }
  }
  return data.geometry();
}
function at(table: Float64Array, theta: number): number {
  const place = (theta / (2 * Math.PI)) * AROUND + AROUND / 2,
    low = Math.max(0, Math.min(AROUND - 1, Math.floor(place)));
  return table[low] + (table[low + 1] - table[low]) * (place - low);
}
/**
 * Gives a skin's geometry the attributes it lacks (`seam`, `girth`), from the shape. Skins that bring their own
 * are left as they are.
 */
export function completeSkin(geometry: T.BufferGeometry, shape: PartShape) {
  const position = geometry.getAttribute('position'),
    count = position.count,
    p = new T.Vector3();
  if (geometry.getAttribute('seam') && geometry.getAttribute('girth')) return;
  const seam = new Float32Array(count * 2),
    girth = new Float32Array(count);
  if (shape.kind === 'body') {
    const skin = bodySkin(shape),
      known = new Map<string, number>();
    for (let i = 0; i < count; i++) {
      p.fromBufferAttribute(position, i);
      seam[i * 2] = Math.max(0, shape.length / 2 - p.y);
      seam[i * 2 + 1] = Math.max(0, p.y + shape.length / 2);
      const key = p.y.toFixed(4);
      let whole = known.get(key);
      if (whole === undefined) {
        const table = girths(skin, p.y, 48);
        known.set(key, (whole = table[48] - table[0]));
      }
      girth[i] = whole;
    }
  } else if (shape.kind === 'wing' || shape.kind === 'cut') {
    const skin = wingSkin(shape);
    for (let i = 0; i < count; i++) {
      const {s, x} = skin.locate(p.fromBufferAttribute(position, i)),
        chord = skin.chord(s);
      seam[i * 2] = Math.max(0, x * chord);
      seam[i * 2 + 1] = Math.max(0, (1 - x) * chord);
      girth[i] = chord;
    }
  }
  if (!geometry.getAttribute('seam')) geometry.setAttribute('seam', new T.BufferAttribute(seam, 2));
  if (!geometry.getAttribute('girth')) geometry.setAttribute('girth', new T.BufferAttribute(girth, 1));
}
