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
import {drawnBody} from './skin-tail.js';
import {DOOR_ROOM} from './skin-structure.js';
import {kitHalf, type Kit, type KitKind} from './skin-kits.js';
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
  kit?: Kit;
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
    for (const reach of [0, 0.08, 0.16, 0.26, 0.38, 0.52, 0.7, 0.9, 1.2, 1.6, 2.1]) {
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
          ...(w.kit && {kit: w.kit}),
          ...(trace && on.forward && {trace})
        });
        return {a, round};
      }
    }
    return null;
  }
  /** On one side of the hull at a height, whatever colours it lies across. */
  sideways(w: Wish, side: number, h: number) {
    for (const da of [0, 0.3, -0.3, 0.6, -0.6, 1]) {
      const a = w.a + da,
        level = this.hull.level(a);
      // The direction in which the side stands at that height.
      let round = 0;
      for (let k = 60; k < 175; k++) {
        const q = this.hull.at(a, (side * k * Math.PI) / 180);
        if (q && q.z <= h) {
          round = (side * k * Math.PI) / 180;
          break;
        }
      }
      const on = round && level !== undefined ? this.hull.onPart(a, round) : null;
      if (!on) continue;
      const list = this.out.get(on.part.id) ?? [];
      this.out.set(on.part.id, list);
      list.push({zone: w.zone, y: on.y, theta: on.theta, half: w.half});
      return;
    }
  }
  /** Radius (m) of the hull there. */
  hullOf = (a: number): number => this.hull.radius(a);
  /** Things that belong together, as one (skin-kits.ts). */
  kit(kind: KitKind, a: number, round: number, scale = 1, slack = 0.9) {
    const kit = {kind, scale};
    return this.put({zone: DETAIL.plate, a, round, half: kitHalf(kit), kit}, slack);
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
    // Where one works standing before a flight: oxygen and water behind the crew's door, the other side's a little farther aft.
    const wide = Math.min(1.35, 0.55 + 0.3 * size(nose + 3)),
      far = size(nose + 3) > 2 ? 2.1 : 0.9;
    fit.kit('service', nose + (far > 1 ? 4.6 : 3.4), 108 * DEGREE, wide, far);
    fit.kit('service', nose + 4.6, -112 * DEGREE, wide, far);
    // The cabin's air goes out ahead of the wing and behind it, low on the right.
    fit.kit('outflow', 0.31 * frame.length, -122 * DEGREE, wide, far);
    fit.kit('outflow', 0.76 * frame.length, 126 * DEGREE, wide, far);
    yield;
    // Behind the radome: ice and temperature probes, the doors of the avionics bay, one a side and one below.
    fit.both({zone: DETAIL.bare, a: 0.5 * nose, round: 96 * DEGREE, half: [0.05, 0.05], stands: 'vane'}, 0.3);
    fit.both({zone: DETAIL.hatch, a: 0.66 * nose, round: 132 * DEGREE, half: [0.2, 0.3], trace: 0.5}, 0.9);
    for (const side of [1, -1]) fit.kit('access', 0.95 * nose, side * 138 * DEGREE);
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
    yield;
    // Between the big shape and its rivets: where a system lies behind the skin its doors stand together, each with its
    // drain or its vent and what is written on it; calm skin from one such place to the next.
    const doors = (t: number, round: number, text: string, more: 'vent' | 'plates' | 'pair') => {
      const at = fit.put(
        {zone: DETAIL.hatch, a: t * frame.length, round, half: [0.24, 0.36], trace: 0.3},
        0.9
      );
      if (!at) return;
      const across = (m: number) => at.round + (Math.sign(round) * m) / size(at.a);
      if (more === 'pair')
        fit.put({zone: DETAIL.hatch, a: at.a + 0.82, round: at.round, half: [0.24, 0.3]}, 0.16);
      else if (more === 'vent')
        fit.put({zone: DETAIL.louvre, a: at.a + 0.68, round: at.round, half: [0.13, 0.18], trace: 0.6}, 0.26);
      else
        for (const da of [0.56, 0.84])
          fit.put({zone: DETAIL.plate, a: at.a + da, round: at.round, half: [0.07, 0.1]}, 0.16);
      fit.put({zone: DETAIL.plate, a: at.a - 0.2, round: across(0.46), half: [0.05, 0.05], trace: 0.5}, 0.26);
      fit.say(text, at.a - 0.1, across(-0.36), 0.032);
    };
    // (A smaller hull has no room between its windows.)
    for (const side of size(0.45 * frame.length) > 2 ? [1, -1] : []) {
      doors(0.19, side * 64 * DEGREE, 'OXYGEN', 'plates');
      doors(0.225, side * 106 * DEGREE, 'BATTERY/ISOLATE HERE', 'vent');
      yield;
      // The door by the hold for what does not go in over the ramp.
      for (const [at, scale] of [0.6, 0.63, 0.66, 0.57].flatMap(at => [1, 0.8].map(k => [at, k] as const)))
        if (
          fit.put(
            {
              zone: DETAIL.door,
              a: at * frame.length,
              round: side * 82 * DEGREE,
              half: [1.15 * scale, 0.75 * scale]
            },
            0.7
          )
        )
          break;
      doors(0.625, side * 66 * DEGREE, 'HYDRAULIC/TEST PORT', 'pair');
      doors(0.665, side * 100 * DEGREE, 'ACCESS 2L-14/TORQUE 9 NM', 'vent');
    }
    // On the crown the eyes a crane takes hold of, and more of its aerials.
    for (const t of [0.13, 0.67]) {
      const eye = fit.put(
        {zone: DETAIL.plate, a: t * frame.length, round: 24 * DEGREE, half: [0.08, 0.12]},
        0.7
      );
      if (eye) fit.say('HOIST HERE', eye.a + 0.42, eye.round, 0.036);
    }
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
  if (big) {
    // Hydraulics and fuel come together behind the wing; the air packs' own doors lie before it.
    fit.kit('service', behind + 0.9, 124 * DEGREE, 1.1);
    fit.kit('service', behind + 1.6, -126 * DEGREE, 1.1);
    for (const side of [1, -1]) fit.kit('access', ahead - 0.9, side * 140 * DEGREE);
    fit.put({zone: DETAIL.black, a: 0.3 * frame.length, round: 0, half: [0.3, 0.85], stands: 'dome'}, 0.9);
    yield;
    for (const at of [0.22, 0.71])
      fit.put(
        {
          zone: DETAIL.bare,
          a: at * frame.length,
          round: 172 * DEGREE,
          half: [0.013, 0.07],
          stands: 'mast',
          trace: 0.4
        },
        0.9
      );
  }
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
  if (big) fit.kit('access', tail, 150 * DEGREE, 1.15);
  else fit.put({zone: DETAIL.hatch, a: tail, round: 160 * DEGREE, half: [0.16 * k, 0.26 * k]}, 0.9);
  fit.put(
    {zone: DETAIL.louvre, a: tail - 0.5 * k, round: -115 * DEGREE, half: [0.09 * k, 0.15 * k], trace: 0.3},
    0.9
  );
  fit.say('!DANGER/HOT EXHAUST', tail - 0.8 * k, 100 * DEGREE, 0.024);
  yield;
  slung(fit, hull, k);
}
/** What a ship has on its deck and under water, what a submarine has low on its flanks. */
function* afloat(fit: Fitter, hull: CraftSurfaces, style: 'ship' | 'submarine'): Generator<void, void> {
  const {length} = hull.measured.frame,
    zinc = [0.3, 0.5, 0.7];
  if (style === 'ship') {
    // The working deck: a hatch down to the hold with its ventilators, a winch before the stern, and between them the pots
    // to which cargo is lashed.
    const middle = (a: number) => fit.hullOf(a) > 1.6;
    if (length > 9) {
      if (middle(0.93 * length)) fit.kit('winch', 0.93 * length, 0, 1, 0.7);
      if (middle(0.64 * length)) fit.kit('hatchway', 0.64 * length, 0, 1, 0.9);
      yield;
      if (middle(0.82 * length)) fit.kit('sockets', 0.82 * length, 0, 1, 0.7);
      if (middle(0.56 * length)) fit.kit('ventilators', 0.56 * length, 0, 1, 0.9);
      if (middle(0.14 * length)) fit.kit('hatchway', 0.17 * length, 0, 0.8, 0.9);
      yield;
    }
  }
  for (const t of zinc)
    for (const side of [1, -1]) fit.kit('anodes', t * length, side * 142 * DEGREE, length > 9 ? 1 : 0.6, 0.5);
  if (style === 'submarine')
    for (const side of [1, -1]) fit.kit('access', 0.36 * length, side * 62 * DEGREE, 0.9, 0.9);
}
/** Doors and vents on what is slung along a fuselage: an air duct, a sponson, a tank. On its outer side, where it is free. */
function slung(fit: Fitter, hull: CraftSurfaces, k: number) {
  const text = STENCILS.indexOf('ACCESS 2L-14/TORQUE 9 NM');
  for (const p of hull.parts) {
    const {shape: own} = spec(p);
    if (own?.kind !== 'body' || own.length < 2 || hull.measured.trunk.has(p.id)) continue;
    const shape = drawnBody(own);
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
  const last = skin.point(y, 0),
    next = new Vector3();
  for (let k = 1; k <= n; k++) {
    sum += skin.point(y, (round * k) / n, next).distanceTo(last);
    last.copy(next);
  }
  return Math.sign(round) * sum;
}
/** Where a fitting that is in the way may go instead (m): first along the body, then round it, over or under a row of windows. */
const MOVES: readonly (readonly [along: number, round: number])[] = [
  ...[0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.8, -0.8].map(along => [along, 0] as const),
  ...[0.35, -0.35, 0.6, -0.6].flatMap(round => [0, 0.4, -0.4].map(along => [along, round] as const))
];
/** On a round body also to the next free angle (radians), whichever side of it that is. */
const TURNS: readonly (readonly [along: number, turn: number])[] = [
  0.3, -0.3, 0.55, -0.55, 0.85, -0.85, 1.2, -1.2, 1.6, -1.6, 2.1, -2.1, 2.6, -2.6
].flatMap(turn => [0, 0.25, -0.25].map(along => [along, turn] as const));
/** Whether another part stands on a body there, a hand's breadth allowed: a duct, a strut, a thruster, a panel's hinge. */
function standing(hull: CraftSurfaces, p: Part): (q: Vector3) => boolean {
  const boxes = hull.parts
      .filter(o => o !== p && o.attachment?.mode === 'surface' && (o.parent === p.id || p.parent !== o.id))
      .filter(o => o.parent === p.id || !hull.measured.trunk.has(o.id))
      .map(o => {
        const {size, shape} = spec(o),
          at = hull.place(o),
          // A fin's root is a line on the skin, and what is let into it stands with it.
          air = shape?.kind === 'cover' ? 0.03 : 0.05;
        return {
          back: at.clone().invert(),
          half: size.map(c => c / 2 + air),
          middle: new Vector3().applyMatrix4(at),
          reach: Math.hypot(...size) / 2 + 0.1
        };
      }),
    v = new Vector3();
  return q =>
    boxes.some(b => {
      if (b.middle.distanceTo(q) > b.reach) return false;
      v.copy(q).applyMatrix4(b.back);
      return Math.abs(v.x) < b.half[0] && Math.abs(v.y) < b.half[1] && Math.abs(v.z) < b.half[2];
    });
}
/** Air (m) round a window, a door or a mark in which nothing else is put. */
const AIR = 0.05;
/**
 * The one rule for all that is put on a body, wherever it came from: nothing over a window, a door or a hatch cut
 * into it, over a mark, over another fitting, over what stands on it or runs along it. What is in the way moves along the
 * body to where it is free, on a round one to the next free angle, or goes, and its label with it.
 */
function tidy(
  hull: CraftSurfaces,
  p: Part,
  shape: BodyShape,
  wishes: readonly SkinDetailPatch[],
  marks: readonly PlacedMark[],
  runs = false
): SkinDetailPatch[] {
  const stood = standing(hull, p),
    skin = bodySkin(shape),
    m = hull.place(p),
    openings = bodyFeatures(shape).map(f => ({y: f.y, girth: f.girth, half: [f.halfW, f.halfH] as const})),
    own = hull.byHand(p),
    kept: SkinDetailPatch[] = [],
    // The tunnel of its cables and its feed line, from end to end (skin-body.ts).
    there: {y: number; girth: number; half: readonly [number, number]}[] = runs
      ? [RACEWAY, FEED].map(a => {
          const {w, h} = skin.at(0);
          return {
            y: 0,
            girth: girthAt(skin, 0, a),
            half: [Math.min(0.22, 0.018 * (w + h) + 0.05), shape.length / 2] as const
          };
        })
      : [],
    {w: wide, h: tall, n: square} = skin.at(0),
    wholes = new Map<number, number>(),
    wholeAt = (y: number): number => {
      let whole = wholes.get(y);
      if (whole === undefined) wholes.set(y, (whole = 2 * Math.abs(girthAt(skin, y, Math.PI))));
      return whole;
    },
    round_ = square < 2.6 && Math.abs(wide - tall) < 0.15 * tall,
    free = (at: SkinDetailPatch, moved = false): boolean => {
      // (Round a door stand its frame, its hinges and its gutter.)
      const room = at.zone === DETAIL.door ? DOOR_ROOM : 0,
        d = room ? {...at, half: [at.half[0] + room, at.half[1] + room] as const} : at,
        girth = girthAt(skin, d.y, d.theta),
        whole = wholeAt(d.y),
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
      // (Lane D: its middle, corners and edges first: what is in the way mostly shows there already.)
      for (const wide of [true, false])
        for (let i = -n[0]; i <= n[0]; i += wide ? n[0] : 1) {
          const theta = directionAt(skin, d.y, girth + (d.half[0] * i) / n[0]);
          for (let j = -n[1]; j <= n[1]; j += wide ? n[1] : 1) {
            const q = skin.point(d.y + (d.half[1] * j) / n[1], theta).applyMatrix4(m);
            // (Where it was wished the edges of colour have been asked already.)
            if (moved && hull.colourAt(q) !== ground) return false;
            if (marks.some(k => onMark(k, hull.livery, q, AIR))) return false;
            if (own.some(o => o.q.distanceTo(q) < o.room)) return false;
            if (stood(q)) return false;
          }
        }
      there.push({y: d.y, girth, half: d.half});
      return true;
    };
  /** Where the last fitting went from where it was wished: what is written about it goes along. */
  let shift: readonly [along: number, turn: number] | null = [0, 0];
  for (const wish of wishes) {
    const label = wish.zone >= DETAIL.stencil && wish.zone < DETAIL.bare && !wish.kit;
    if (label && !shift) continue;
    const d: SkinDetailPatch =
      label && shift && (shift[0] || shift[1])
        ? {...wish, y: wish.y + shift[0], theta: wish.theta + shift[1]}
        : wish;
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
    // (Lane D: each place is worked out when those before it were taken; most stay where they were wished.)
    const fits = (at: SkinDetailPatch): SkinDetailPatch | null =>
      at.y - at.half[1] > skin.y0 + 0.07 && at.y + at.half[1] < skin.y1 - 0.07 && free(at, at !== d)
        ? at
        : null;
    let moved: SkinDetailPatch | null = null;
    for (const [along, round] of MOVES) {
      moved = fits(
        along || round
          ? {
              ...d,
              y: d.y + along,
              ...(round && {theta: directionAt(skin, d.y, girthAt(skin, d.y, d.theta) + round)})
            }
          : d
      );
      if (moved) break;
    }
    if (!moved && round_ && !label)
      for (const [along, turn] of TURNS) {
        moved = fits({...d, y: d.y + along, theta: d.theta + turn});
        if (moved) break;
      }
    // (What is cut into a nose or a tail beyond the barrel's ends was put there on purpose.)
    const past = d.y - d.half[1] <= skin.y0 + 0.07 || d.y + d.half[1] >= skin.y1 - 0.07;
    const stays = moved ?? (past && free(d) ? d : null);
    if (stays) kept.push(stays);
    if (!label) shift = stays && [stays.y - wish.y, stays.theta - wish.theta];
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
    // Draught marks on either side at the bow and at the stern: they count from the keel up, down through the water's line.
    const {frame} = hull.measured,
      i = STENCILS.indexOf('#02468'),
      high = 0.12,
      half = [high * stencilAspect(i), high] as const,
      water = hull.waterline() ?? frame.bottom + 0.3 * (frame.height - frame.bottom);
    for (const a of [0.115 * frame.length, 0.93 * frame.length])
      for (const side of [1, -1])
        fit.sideways({zone: DETAIL.stencil + i, a, round: 0, half}, side, water + 0.12);
  }
  if (style === 'ship' || style === 'submarine') yield* afloat(fit, hull, style);
  if (style === 'aircraft') yield* aircraft(fit, hull);
  else {
    let n = 0;
    for (const p of hull.parts) {
      const {shape} = spec(p),
        seed = n++;
      if (shape?.kind !== 'body') continue;
      yield;
      const wishes = bodyDetails(shape, {
        style,
        seed: (seed % 7) * 7 + 3,
        bare: !trunk.has(p.id) && shape.use !== 'tank'
      });
      if (!trunk.has(p.id)) {
        // A booster, an outrigger, a house on deck: nothing is lettered there; labels stand where one can read them, not on
        // the side that looks at the hull.
        const place = hull.place(p),
          at = new Vector3().applyMatrix4(place),
          facing = (w: SkinDetailPatch) =>
            new Vector3(Math.sin(w.theta), 0, Math.cos(w.theta)).transformDirection(place);
        fit.out.set(p.id, [
          ...(fit.out.get(p.id) ?? []),
          ...wishes.filter(
            w =>
              w.zone < DETAIL.stencil ||
              w.zone >= DETAIL.bare ||
              style !== 'rocket' ||
              facing(w).dot(at.clone().setX(0).normalize()) > -0.1
          ),
          ...(style === 'ship' && shape.use === 'cabin' ? house(shape, hull.place(p)) : [])
        ]);
        continue;
      }
      const skin = bodySkin(shape),
        m = hull.place(p);
      /** What a label is about found no room: neither does the label. */
      let gone = false;
      for (const w of wishes) {
        const q = skin.point(w.y, w.theta).applyMatrix4(m),
          round = Math.atan2(q.y, q.z - hull.level(q.x)),
          label = w.zone >= DETAIL.stencil && w.zone < DETAIL.bare;
        if (label && gone) continue;
        if (w.kit) {
          const {kind, scale} = w.kit;
          gone = !fit.kit(kind, q.x, round, scale, 1.6) && !fit.kit(kind, q.x, round, 0.72 * scale, 2.1);
          continue;
        }
        const there = fit.put(
          {
            zone: w.zone,
            a: q.x,
            round,
            half: w.half,
            ...(w.stands && {stands: w.stands}),
            ...(w.couplings && {couplings: true as const}),
            ...(w.trace && {trace: w.trace})
          },
          label ? 0.17 : w.couplings ? 0.9 : style === 'rocket' ? 0.55 : 0.4
        );
        if (!label) gone = !there;
      }
    }
  }
  for (const p of hull.parts) {
    const list = fit.out.get(p.id),
      {shape} = spec(p);
    if (!list || shape?.kind !== 'body') continue;
    yield;
    fit.out.set(p.id, tidy(hull, p, shape, list, marks, style === 'rocket' && shape.use === 'tank'));
  }
  return fit.out;
}
