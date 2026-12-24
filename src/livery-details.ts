// Where the fittings of a craft go: plates, vents, access doors, antennas, probes, lamps, and the stencils that say
// what they are. Each belongs to a system the craft has (its flight deck, a wheel well, a wing root, an engine, a
// tank), so they come in clusters where the work is, with calm skin between. A fitting is put down only where the
// hull is free: not on a joint, an opening, a mark, an edge of colour or something that stands there
// (livery-layout.ts). Pure (vector maths of three.js only).
import {Matrix4, Vector3} from 'three';
import type {BodyShape} from './shape.js';
import {spec, type Part} from './catalog.js';
import {STENCILS, stencilAspect} from './livery-atlas.js';
import type {PlacedMark} from './livery-plan.js';
import {finish, onMark, type CraftSurfaces, type Field} from './livery-layout.js';
import {FEED, RACEWAY, bodyFeatures, directionAt} from './skin-body.js';
import {structures} from './livery-structure.js';
import {DOOR_ROOM} from './skin-structure.js';
import {bodyDetails, DETAIL, type DetailStyle, type SkinDetailPatch} from './skin-details.js';
import {bodySkin, type BodySkin} from './shape-skin.js';

export type CraftDetails = ReadonlyMap<string, readonly SkinDetailPatch[]>;
const DEGREE = Math.PI / 180;
interface Wish {
  zone: number;
  /** Station and angle from the crown toward port (radians). */
  a: number;
  round: number;
  /** Half size round the hull and along it (m). */
  half: readonly [across: number, along: number];
  stands?: SkinDetailPatch['stands'];
  couplings?: true;
  trace?: number;
}
class Fitter {
  readonly out = new Map<string, SkinDetailPatch[]>();
  constructor(
    private readonly hull: CraftSurfaces,
    private readonly field: Field
  ) {}
  /** Puts a fitting down at its place or close to it; returns where, or null when there is no room. */
  put(w: Wish, slack = 0.5): {a: number; round: number} | null {
    const air = w.stands ? 0.05 : 0.07,
      [across, along] = w.half,
      trace = w.trace ?? 0;
    for (const reach of [0, 0.08, 0.16, 0.26, 0.38, 0.52, 0.7, 0.9]) {
      if (reach > slack) break;
      for (let k = 0; k < (reach ? 8 : 1); k++) {
        const turn = (k * Math.PI) / 4,
          a = w.a + reach * Math.cos(turn),
          r = this.hull.radius(a);
        if (r < 0.15) continue;
        let round = w.round + (reach * Math.sin(turn)) / r;
        if (round > Math.PI) round -= 2 * Math.PI;
        if (round < -Math.PI) round += 2 * Math.PI;
        // Its traces need no more than a hull that goes on.
        if (this.field.clear(a + trace / 2, round, along + air + trace / 2, (across + air) / r) < 0) continue;
        const on = this.hull.onPart(a, round);
        if (!on) continue;
        this.field.block(a + trace / 2, round, along + air + trace / 2, (across + air) / r);
        const list = this.out.get(on.part.id) ?? [];
        this.out.set(on.part.id, list);
        list.push({
          zone: w.zone,
          y: on.y,
          theta: on.theta,
          half: w.half,
          ...(w.stands && {stands: w.stands}),
          ...(w.couplings && {couplings: true as const}),
          ...(trace && on.forward && {trace})
        });
        return {a, round};
      }
    }
    return null;
  }
  /** A fitting on each side. */
  both(w: Wish, slack?: number) {
    for (const round of [w.round, -w.round]) this.put({...w, round}, slack);
  }
  /** Lettering beside something, read along the hull (`round` false) or round it. */
  say(text: string, a: number, round: number, height: number, across = false) {
    const i = STENCILS.indexOf(text),
      long = height * stencilAspect(i);
    if (i >= 0)
      this.put({zone: DETAIL.stencil + i, a, round, half: across ? [long, height] : [height, long]}, 0.27);
  }
}
/** The fittings of an aircraft, from the nose aft. */
function* aircraft(fit: Fitter, hull: CraftSurfaces): Generator<void, void> {
  const {frame} = hull.measured,
    size = (a: number) => hull.radius(a),
    big = size(frame.length * 0.45) > 1.1,
    // Hands and tools are the same size on every craft; a small one has fewer and smaller doors.
    k = big ? 1 : 0.72,
    nose = Math.max(0.5, frame.nose),
    wheels = hull.find((_, d) => !!d.wheel || !!d.leg),
    wings = hull.find(p => p.shape?.kind === 'wing' && hull.measured.wing === p.id),
    engines = hull.find((_, d) => !!d.thrust && d.thrustMedium === 'air'),
    noseWheel = [...wheels].sort((x, y) => x.at.x - y.at.x)[0],
    mains = wheels.filter(w => noseWheel && w.at.x > noseWheel.at.x + 0.2 * frame.length),
    root = wings.map(w => {
      const s = spec(w.part).shape;
      return s?.kind === 'wing' ? {a: w.at.x, chord: s.root} : null;
    })[0] ?? {a: 0.45 * frame.length, chord: 0.2 * frame.length};
  yield;
  // The nose: probes and vanes clear of the glass, the static ports behind them.
  fit.both({zone: DETAIL.bare, a: 0.42 * nose, round: 112 * DEGREE, half: [0.04, 0.16], stands: 'pitot'});
  if (big)
    fit.both({zone: DETAIL.bare, a: 0.58 * nose, round: 118 * DEGREE, half: [0.04, 0.16], stands: 'pitot'});
  fit.both({zone: DETAIL.bare, a: 0.8 * nose, round: 106 * DEGREE, half: [0.05, 0.05], stands: 'vane'});
  yield;
  if (big) {
    // Behind the radome: ice and temperature probes, the doors of the avionics bay, one a side and one below.
    fit.both({zone: DETAIL.bare, a: 0.5 * nose, round: 96 * DEGREE, half: [0.05, 0.05], stands: 'vane'}, 0.3);
    fit.both({zone: DETAIL.hatch, a: 0.66 * nose, round: 132 * DEGREE, half: [0.2, 0.3], trace: 0.5}, 0.9);
    fit.both({zone: DETAIL.hatch, a: 0.95 * nose, round: 138 * DEGREE, half: [0.26, 0.38]}, 0.9);
    fit.say('ACCESS 3R-07/AVIONICS', 0.95 * nose + 0.62, 138 * DEGREE, 0.03);
    fit.put({zone: DETAIL.hatch, a: 0.62 * nose, round: Math.PI - 0.02, half: [0.3, 0.36]}, 0.9);
    // No door cut into the hull: the crew's own, behind the flight deck.
    if (!hull.openings('door').length) {
      const door = {zone: DETAIL.door, a: nose + 1.5, half: [0.88, 0.42] as const};
      fit.both({...door, round: 88 * DEGREE}, 0.9);
      for (const side of [1, -1]) fit.say('>RESCUE', nose + 2.25, side * 70 * DEGREE, 0.045);
      // Where freight goes in on the right.
      fit.put({zone: DETAIL.door, a: 0.24 * frame.length, round: -86 * DEGREE, half: [1.15, 1.3]}, 0.9);
    }
    yield;
    // Along the lower flank, a door to every system on its frame.
    for (const [i, t] of [0.2, 0.27, 0.35, 0.58, 0.66, 0.73].entries())
      fit.both(
        {
          zone: i % 3 === 1 ? DETAIL.plate : DETAIL.hatch,
          a: t * frame.length,
          round: (i % 2 ? 118 : 134) * DEGREE,
          half: i % 3 === 1 ? [0.07, 0.11] : i % 2 ? [0.16, 0.22] : [0.24, 0.34],
          trace: i % 3 ? 0.8 : 0.4
        },
        0.7
      );
  }
  for (const side of [1, -1]) {
    const port = fit.put({
      zone: DETAIL.plate,
      a: nose + 0.55 * k,
      round: side * 112 * DEGREE,
      half: [0.035, 0.055]
    });
    if (port)
      fit.say('STATIC PORT/KEEP CLEAN', port.a, port.round + (side * 0.13) / size(port.a), 0.017 + 0.006 * k);
  }
  yield;
  // Doors that say how to open them.
  for (const d of hull.openings('door')) {
    fit.say('>RESCUE', d.a + d.half + 0.32, d.round + Math.sign(d.round) * 0.25, 0.04);
    fit.say('PUSH TO OPEN', d.a - d.half - 0.24, d.round, 0.018);
  }
  yield;
  if (noseWheel) {
    // Ground service gathers at the nose wheel: power, interphone, towing.
    const {a} = {a: noseWheel.at.x},
      power = fit.put({
        zone: DETAIL.hatch,
        a: a + 0.75 * k,
        round: -138 * DEGREE,
        half: [0.12 * k, 0.16 * k]
      });
    if (power) fit.say('EXT POWER/28 V DC', power.a + 0.16 * k + 0.22, power.round, 0.022);
    fit.say('^TIE DOWN', a + 0.45, 150 * DEGREE, 0.024);
    // Avionics bay behind it.
    const bay = fit.put(
      {zone: DETAIL.hatch, a: a + 1.5 * k, round: 150 * DEGREE, half: [0.2 * k, 0.28 * k]},
      0.9
    );
    if (bay) fit.say('ACCESS 3R-07/AVIONICS', bay.a - 0.28 * k - 0.2, bay.round, 0.022);
    if (big)
      fit.put(
        {zone: DETAIL.louvre, a: a + 1.5 * k, round: -152 * DEGREE, half: [0.1, 0.16], trace: 0.3},
        0.7
      );
  }
  yield;
  // Along the crown and the keel: radio, transponder, beacons.
  const crown = [0.24, 0.41, 0.6],
    keel = [0.33, 0.52];
  for (const [i, t] of crown.entries())
    if (big || i !== 1)
      fit.put({
        zone: DETAIL.black,
        a: t * frame.length,
        round: 0,
        half: [0.011 * k + 0.003, 0.15 * k],
        stands: 'blade'
      });
  for (const t of keel)
    fit.put(
      {
        zone: DETAIL.black,
        a: t * frame.length,
        round: Math.PI - 0.01,
        half: [0.01 * k + 0.003, 0.12 * k],
        stands: 'blade'
      },
      0.9
    );
  fit.put({zone: DETAIL.lamp, a: 0.47 * frame.length, round: 0, half: [0.045, 0.045], stands: 'beacon'}, 0.9);
  fit.put(
    {
      zone: DETAIL.lamp,
      a: 0.45 * frame.length,
      round: Math.PI - 0.02,
      half: [0.045, 0.045],
      stands: 'beacon'
    },
    0.9
  );
  yield;
  // The wing's root: air for the packs ahead of it, drains and panels behind, the hydraulics by the main wheels.
  const ahead = root.a - 0.62 * root.chord,
    behind = root.a + 0.72 * root.chord;
  fit.both(
    {zone: DETAIL.louvre, a: ahead, round: 128 * DEGREE, half: [0.09 * k + 0.02, 0.18 * k], trace: 0.35},
    0.9
  );
  const drain = fit.put({zone: DETAIL.plate, a: behind, round: 158 * DEGREE, half: [0.055, 0.08]}, 0.9);
  if (drain) fit.say('WATER DRAIN', drain.a + 0.24, drain.round, 0.018);
  const refuel = fit.put(
    {zone: DETAIL.hatch, a: behind + 0.2, round: -128 * DEGREE, half: [0.14 * k, 0.2 * k], trace: 0.3},
    0.9
  );
  if (refuel) fit.say('FUEL FILL/DRAIN', refuel.a + 0.2 * k + 0.2, refuel.round, 0.022);
  yield;
  if (mains.length) {
    const a = mains[0].at.x,
      jack = fit.put({zone: DETAIL.plate, a: a + 0.8, round: 146 * DEGREE, half: [0.045, 0.045]}, 0.9);
    if (jack) fit.say('^JACK POINT', jack.a + 0.24, jack.round, 0.024);
    const oil = fit.put(
      {zone: DETAIL.hatch, a: a + 1.3 * k, round: -150 * DEGREE, half: [0.12 * k, 0.17 * k]},
      0.9
    );
    if (oil) fit.say('HYDRAULIC/TEST PORT', oil.a + 0.17 * k + 0.2, oil.round, 0.02);
  }
  yield;
  // Engines on the body, or in it: cooling air and the doors to them, close by.
  const near = engines.filter(e => Math.hypot(e.at.y, e.at.z) < 3 * size(e.at.x));
  if (near.length) {
    const a = Math.min(near[0].at.x, frame.length - 1) - 0.3;
    fit.both(
      {zone: DETAIL.louvre, a: a - 1.6 * k, round: 48 * DEGREE, half: [0.1 * k, 0.2 * k], trace: 0.35},
      0.9
    );
    fit.both({zone: DETAIL.hatch, a: a - 1.1 * k, round: 122 * DEGREE, half: [0.16 * k, 0.24 * k]}, 0.9);
  }
  yield;
  // The tail cone: the auxiliary unit's door and its air.
  const tail = big ? 0.9 * frame.length : 0.74 * frame.length;
  fit.put({zone: DETAIL.hatch, a: tail, round: 160 * DEGREE, half: [0.16 * k, 0.26 * k]}, 0.9);
  fit.put(
    {zone: DETAIL.louvre, a: tail - 0.5 * k, round: -115 * DEGREE, half: [0.09 * k, 0.15 * k], trace: 0.3},
    0.9
  );
  fit.say('!DANGER/HOT EXHAUST', tail - 0.8 * k, 100 * DEGREE, 0.024);
  yield;
  slung(fit, hull, k);
}
/** Doors and vents on what is slung along a fuselage: an air duct, a sponson, a tank. On its outer side, where it is free. */
function slung(fit: Fitter, hull: CraftSurfaces, k: number) {
  const text = STENCILS.indexOf('ACCESS 2L-14/TORQUE 9 NM');
  for (const p of hull.parts) {
    const {shape} = spec(p);
    if (shape?.kind !== 'body' || shape.length < 2 || hull.measured.trunk.has(p.id)) continue;
    const m = hull.place(p),
      skin = bodySkin(shape),
      back = m.clone().invert(),
      middle = new Vector3().applyMatrix4(m),
      list: SkinDetailPatch[] = [],
      put = (zone: number, along: number, down: number, half: readonly [number, number]) => {
        const y = (0.5 - along) * shape.length,
          out = new Vector3(middle.x, middle.y + Math.sign(middle.y || 1), middle.z - down),
          theta = skin.theta(out.applyMatrix4(back)),
          {w, h} = skin.at(y),
          at = (x: number, v: number) =>
            skin.point(y + v * half[1], theta + (x * half[0]) / ((w + h) / 4)).applyMatrix4(m),
          corners = [-1, 0, 1].flatMap(x => [-1, 0, 1].map(v => at(x, v))),
          colour = hull.colourAt(corners[0]);
        if (corners.every(q => hull.colourAt(q) === colour && !hull.crowded(q, 0.05, p)))
          list.push({zone, y, theta, half});
      },
      forward = m.elements[4] < 0 ? 0 : 1,
      // From its front end aft, whichever way the part lies.
      place = (t: number) => Math.abs(forward - t);
    put(DETAIL.hatch, place(0.2), 0.45, [0.11 * k, 0.2 * k]);
    put(DETAIL.stencil + text, place(0.3), 0.3, [0.022, 0.022 * stencilAspect(text)]);
    put(DETAIL.hatch, place(0.44), 0.5, [0.15 * k, 0.28 * k]);
    put(DETAIL.louvre, place(0.56), 0.35, [0.08 * k, 0.15 * k]);
    put(DETAIL.plate, place(0.8), 0.4, [0.05, 0.07]);
    if (list.length) fit.out.set(p.id, list);
  }
}
/** The front and the back of a deck house: windows forward; a door, a vent and a port aft. */
function house(shape: BodyShape, m: Matrix4): SkinDetailPatch[] {
  const forward = m.elements[4] < 0 ? 1 : -1,
    skin = bodySkin(shape),
    list: SkinDetailPatch[] = [],
    put = (way: 1 | -1, zone: number, x: number, z: number, half: readonly [number, number]) =>
      list.push({zone, y: 0, theta: 0, half, end: {way, x, z}});
  for (const way of [1, -1] as const) {
    const {w, h, n, z} = skin.at(way > 0 ? skin.y1 - 0.2 : skin.y0 + 0.2);
    if (n < 6 || w < 2.4 || h < 1.9) continue;
    if (way === forward) {
      const count = Math.max(2, Math.floor((w - 0.8) / 0.95));
      for (let i = 0; i < count; i++)
        put(way, DETAIL.window, (i - (count - 1) / 2) * 0.95, z + 0.18 * h, [0.27, 0.27]);
    } else {
      const side = 0.24 * w;
      put(way, DETAIL.door, side, z - 0.5 * h + 1.1, [0.86, 0.36]);
      put(way, DETAIL.window, -side, z + 0.18 * h, [0.2, 0.2]);
      put(way, DETAIL.louvre, -0.05 * w, z + 0.2 * h, [0.2, 0.14]);
      put(way, DETAIL.plate, -side, z - 0.24 * h, [0.11, 0.07]);
    }
  }
  return list;
}
/** Metres round a section from its crown to a direction, + toward +X. */
function girthAt(skin: BodySkin, y: number, theta: number): number {
  const round = theta - 2 * Math.PI * Math.round(theta / (2 * Math.PI)),
    n = Math.max(1, Math.ceil(Math.abs(round) / (Math.PI / 60)));
  let sum = 0;
  for (let k = 1; k <= n; k++)
    sum += skin.point(y, (round * k) / n).distanceTo(skin.point(y, (round * (k - 1)) / n));
  return Math.sign(round) * sum;
}
/** Where a fitting that is in the way may go instead (m): first along the body, then round it, over or under a row of windows. */
const MOVES: readonly (readonly [along: number, round: number])[] = [
  ...[0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.8, -0.8].map(along => [along, 0] as const),
  ...[0.35, -0.35, 0.6, -0.6].flatMap(round => [0, 0.4, -0.4].map(along => [along, round] as const))
];
/** Air (m) round a window, a door or a mark in which nothing else is put. */
const AIR = 0.05;
/**
 * The one rule for all that is put on a body, wherever it came from: nothing over a window, a door or a hatch cut
 * into it, over a mark, or over another fitting. What is in the way moves along the body to where it is free, or goes.
 */
function tidy(
  hull: CraftSurfaces,
  p: Part,
  shape: BodyShape,
  wishes: readonly SkinDetailPatch[],
  marks: readonly PlacedMark[]
): SkinDetailPatch[] {
  const skin = bodySkin(shape),
    m = hull.place(p),
    openings = bodyFeatures(shape).map(f => ({y: f.y, girth: f.girth, half: [f.halfW, f.halfH] as const})),
    own = hull.byHand(p),
    kept: SkinDetailPatch[] = [],
    there: {y: number; girth: number; half: readonly [number, number]}[] = [],
    free = (at: SkinDetailPatch, moved = false): boolean => {
      // (Round a door stand its frame, its hinges and its gutter.)
      const room = at.zone === DETAIL.door ? DOOR_ROOM : 0,
        d = room ? {...at, half: [at.half[0] + room, at.half[1] + room] as const} : at,
        girth = girthAt(skin, d.y, d.theta),
        whole = 2 * Math.abs(girthAt(skin, d.y, Math.PI)),
        apart = (o: (typeof there)[number], air: number) => {
          const round = Math.abs(girth - o.girth);
          return (
            Math.abs(d.y - o.y) > d.half[1] + o.half[1] + air ||
            Math.min(round, whole - round) > d.half[0] + o.half[0] + air
          );
        };
      if (!openings.every(o => apart(o, AIR)) || !there.every(o => apart(o, 0.005))) return false;
      const n = [0, 1].map(i => Math.max(2, Math.ceil(d.half[i] / 0.05))),
        ground = hull.colourAt(skin.point(d.y, d.theta).applyMatrix4(m));
      for (let i = -n[0]; i <= n[0]; i++) {
        const theta = directionAt(skin, d.y, girth + (d.half[0] * i) / n[0]);
        for (let j = -n[1]; j <= n[1]; j++) {
          const q = skin.point(d.y + (d.half[1] * j) / n[1], theta).applyMatrix4(m);
          // (Where it was wished the edges of colour have been asked already.)
          if (moved && hull.colourAt(q) !== ground) return false;
          if (marks.some(k => onMark(k, hull.livery, q, AIR))) return false;
          if (own.some(o => o.q.distanceTo(q) < o.room)) return false;
        }
      }
      there.push({y: d.y, girth, half: d.half});
      return true;
    };
  for (const d of wishes) {
    if (d.end) {
      kept.push(d);
      continue;
    }
    if (d.built) {
      // (Its place was found clear of the marks: livery-structure.ts.)
      there.push({y: d.y, girth: girthAt(skin, d.y, d.theta), half: d.half});
      kept.push(d);
      continue;
    }
    const moved = MOVES.map(([along, round]): SkinDetailPatch =>
      along || round
        ? {
            ...d,
            y: d.y + along,
            ...(round && {theta: directionAt(skin, d.y, girthAt(skin, d.y, d.theta) + round)})
          }
        : d
    ).find(
      at => at.y - at.half[1] > skin.y0 + 0.07 && at.y + at.half[1] < skin.y1 - 0.07 && free(at, at !== d)
    );
    // (What is cut into a nose or a tail beyond the barrel's ends was put there on purpose.)
    const past = d.y - d.half[1] <= skin.y0 + 0.07 || d.y + d.half[1] >= skin.y1 - 0.07;
    if (moved) kept.push(moved);
    else if (past && free(d)) kept.push(d);
  }
  return kept;
}
/** Nothing but the windows its deck houses look ahead through (lane B: what a ship keeps of its fittings on low). */
export const windowsAhead = (hull: CraftSurfaces): CraftDetails =>
  new Map(
    hull.parts.flatMap((p): [string, readonly SkinDetailPatch[]][] => {
      const {shape} = spec(p);
      return shape?.kind === 'body' && shape.use === 'cabin'
        ? [[p.id, house(shape, hull.place(p)).filter(d => d.zone === DETAIL.window)]]
        : [];
    })
  );
/** What stands on a body, for its structure: on the trunk all that is in the field, on a booster the runs of its tank. */
const standsOn = (hull: CraftSurfaces, field: Field, p: Part) => {
  const {shape} = spec(p),
    m = hull.place(p),
    q = new Vector3();
  if (shape?.kind !== 'body' || !hull.measured.trunk.has(p.id))
    return (_: number, theta: number, __: number, half: number) =>
      [RACEWAY, FEED].every(a => Math.abs(Math.atan2(Math.sin(theta - a), Math.cos(theta - a))) > 0.2 + half);
  const skin = bodySkin(shape);
  return (y: number, theta: number, halfY: number, half: number) => {
    skin.point(y, theta, q).applyMatrix4(m);
    return field.clear(q.x, Math.atan2(q.y, q.z - hull.level(q.x)), halfY, half, true) >= 0;
  };
};
/** The fittings of every body of the craft. */
export const layoutDetails = (
  hull: CraftSurfaces,
  marks: readonly PlacedMark[],
  style: DetailStyle
): CraftDetails => finish(fitting(hull, marks, style));
/** The same a step at a time (layingMarks). */
export function* fitting(
  hull: CraftSurfaces,
  marks: readonly PlacedMark[],
  style: DetailStyle
): Generator<void, CraftDetails> {
  const field = yield* hull.round(marks),
    fit = new Fitter(hull, field),
    {trunk} = hull.measured;
  yield;
  // Lane B: first how it is built, where no mark is; the fittings find their places round that.
  if (style === 'rocket' || style === 'aircraft' || style === 'ship')
    for (const [id, list] of yield* structures(hull, marks, style, p => standsOn(hull, field, p))) {
      const p = hull.parts.find(q => q.id === id);
      if (p && trunk.has(id) && style !== 'ship')
        for (const {y, half} of list)
          field.block(new Vector3(0, y, 0).applyMatrix4(hull.place(p)).x, 0, half[1] + 0.03, Math.PI);
      fit.out.set(id, [...list]);
    }
  if (style === 'ship') {
    // Draught marks on either side at the bow and at the stern, where the side is of one colour.
    const {frame} = hull.measured,
      i = STENCILS.indexOf('#02468'),
      high = 0.11;
    for (const a of [0.1 * frame.length, 0.94 * frame.length])
      fit.both({zone: DETAIL.stencil + i, a, round: 98 * DEGREE, half: [high * stencilAspect(i), high]}, 0.9);
  }
  if (style === 'aircraft') yield* aircraft(fit, hull);
  else {
    let n = 0;
    for (const p of hull.parts) {
      const {shape} = spec(p),
        seed = n++;
      if (shape?.kind !== 'body') continue;
      yield;
      const wishes = bodyDetails(shape, {style, seed: (seed % 7) * 7 + 3});
      if (!trunk.has(p.id)) {
        // A booster, an outrigger, a house on deck: nothing is lettered there.
        fit.out.set(p.id, [
          ...(fit.out.get(p.id) ?? []),
          ...wishes,
          ...(style === 'ship' && shape.use === 'cabin' ? house(shape, hull.place(p)) : [])
        ]);
        continue;
      }
      const skin = bodySkin(shape),
        m = hull.place(p);
      for (const w of wishes) {
        const q = skin.point(w.y, w.theta).applyMatrix4(m);
        fit.put(
          {
            zone: w.zone,
            a: q.x,
            round: Math.atan2(q.y, q.z - hull.level(q.x)),
            half: w.half,
            ...(w.stands && {stands: w.stands}),
            ...(w.couplings && {couplings: true as const}),
            ...(w.trace && {trace: w.trace})
          },
          w.zone >= DETAIL.stencil ? 0.17 : w.couplings ? 0.9 : style === 'rocket' ? 0.55 : 0.4
        );
      }
    }
  }
  for (const p of hull.parts) {
    const list = fit.out.get(p.id),
      {shape} = spec(p);
    if (!list || shape?.kind !== 'body') continue;
    yield;
    fit.out.set(p.id, tidy(hull, p, shape, list, marks));
  }
  return fit.out;
}
