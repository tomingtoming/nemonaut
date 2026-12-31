// The sample craft made of shapes (shape.ts) and hero parts. Each follows a drawing of a real class of vehicle: its
// proportions first, then the masses and the controls that let the autopilots and a player fly it.
import {CraftBuilder, body, cap, flat, interstage, oval, panel, round, skirt} from './craft-builder.js';
import {addPresets, type Part} from './catalog.js';
import {liveryScheme, schemeLivery} from './livery-schemes.js';
import {liveryCode} from './livery-plan.js';
import {measureFrame} from './livery-frame.js';
import type {CoverShape, FinLook} from './shape.js';
import {paintCraft} from './paint.js';

/** A single-seat sport and trainer jet, 12 m long and 9 m across: Hawk and T-7 class. */
function sportJet(): Part[] {
  const c = new CraftBuilder('sph'),
    axis = 1.78,
    pod = c.root('cockpitFighter', [0, axis, 4.3]),
    // Waisted behind the cockpit where the intakes stand, its spine running level from the canopy to the fin.
    middle = c.join(
      pod,
      body(3.1, round(1.25), oval(1.1, 1.32, 2.2), {
        shift: [0, -0.035],
        // The spine stays under the pilot's eyes; the belly runs level.
        // (Lane B: drawn lower and narrower, a ridge behind the canopy.)
        look: 'spine',
        sections: [{at: 0.55, ...oval(1.2, 1.36, 2.2), shift: [0, 0.02]}]
      })
    ),
    rear = c.join(
      middle,
      body(3.9, oval(1.1, 1.32, 2.2), round(1.25), {
        use: 'tank',
        fill: 0.42,
        look: 'spine',
        shift: [0, 0.035],
        // Pinched where the wing is widest.
        sections: [{at: 0.55, ...oval(1.02, 1.28, 2.2), shift: [0, 0.015]}]
      })
    ),
    engine = c.join(rear, 'jetAfterburner', {thrustLimit: 0.5}),
    wingAt = -2.32,
    height = 0.08;
  c.mount(
    rear,
    panel(
      {
        span: 3.75,
        root: 3.2,
        tip: 1.25,
        lead: 32,
        thick: [0.09, 0.055],
        camber: 0.01,
        tipStyle: 'cut',
        fillet: 0.3
      },
      {f: ['flap', 0.05, 0.52, 0.25], a: ['aileron', 0.55, 0.94, 0.27]}
    ),
    c.flank(rear, wingAt, height),
    [1, 0, 0],
    {copies: 'mirror', sink: 0.05, dihedral: 3, incidence: 1}
  );
  // The air ducts along the sides, from the lip under the extension to the engine; the main legs hang under them.
  const [trunk] = c.place(
    middle,
    // They close in on the fuselage behind the wing and end in it, where the engine begins.
    // (Lane E: the mouth stands clear of the fuselage, so that the slow air along it passes between the two.)
    body(7, oval(0.42, 0.74, 5), oval(0.28, 0.56, 2.6), {
      edges: [{angle: 0.62, from: 0.3, to: 1, depth: 0.03}],
      shift: [-0.31, -0.04],
      intake: {rake: 0.55},
      sections: [
        {at: 0.24, ...oval(0.62, 0.76, 4), shift: [-0.28, -0.08]},
        {at: 0.65, ...oval(0.58, 0.86, 4), shift: [-0.33, -0.07]}
      ],
      caps: {rear: cap(0.7, 0.6)}
    }),
    [0.8, axis - 0.32, -1.3],
    {copies: 'mirror', lying: true}
  );
  // The leading-edge extension runs forward over the intakes to the shoulder behind the cockpit.
  c.mount(
    middle,
    panel({span: 0.62, root: 2.8, tip: 0.3, lead: 75, thick: [0.035, 0.05], tipStyle: 'cut', fillet: 0.1}),
    c.flank(middle, 0.5, height),
    [1, 0, 0],
    {copies: 'mirror', sink: 0.2, incidence: 1}
  );
  c.mount(
    engine,
    panel({span: 1.65, root: 1.7, tip: 0.8, lead: 40, thick: [0.06, 0.05], moves: 'all', tipStyle: 'cut'}),
    [0.6, axis - 0.05, -5.75],
    [1, 0, 0],
    {copies: 'mirror'}
  );
  // (Lane B: a deck runs from the spine over the engine, as long as the root of the fin it carries.)
  const [deck] = c.place(
    rear,
    body(3.9, oval(0.4, 0.46, 2.4), oval(0.32, 0.36, 2.2), {
      caps: {front: cap(1.5, 0.4), rear: cap(0.35, 0.4)},
      look: 'dorsal',
      // (It fades into the shroud of the nozzle.)
      tail: {length: 0.22, lift: -0.14, mouth: 0},
      fillet: 0.12
    }),
    [0, axis + 0.56, -3.97],
    {lying: true}
  );
  c.mount(
    deck,
    panel(
      {span: 2.15, root: 3, tip: 1.25, lead: 44, thick: [0.07, 0.06], tipStyle: 'cut', fillet: 0.1},
      {r: ['rudder', 0.06, 0.94, 0.32]}
    ),
    [0, axis + 0.72, -4.2],
    [0, 1, 0],
    {sink: 0.08}
  );
  // The long nose turns away from the wind: a tall fin and a pair of keels under the engine hold it, most of all at the
  // high angles of attack of an approach, where the ailerons drag the nose off.
  c.mount(
    engine,
    panel({span: 0.68, root: 1.7, tip: 1, lead: 45, thick: [0.06, 0.06], tipStyle: 'cut', fillet: 0.05}),
    [0.3, axis - 0.5, -5.3],
    [0.2, -0.98, 0],
    {copies: 'mirror', dihedral: 28}
  );
  c.place(middle, 'gearNoseLight', [0, 0.225, 2.6]);
  // Under the flat of the duct, which is wide enough there for the wheel's bay.
  c.place(trunk, 'gearMainLight', [c.middle(trunk, -2.72), 0.275, -2.72], {copies: 'mirror'});
  return c.done();
}
/**
 * A pod that comes home: the cap with its parachute on top, under a tower that pulls it away if the launch goes wrong,
 * the heat shield below, and the ring that lets it go. Returns the ring.
 */
export function returnPod(
  c: CraftBuilder,
  at: number,
  ring: number,
  chute: number,
  tower?: number,
  type: 'capsule' | 'capsuleEarly' | 'capsuleWide' = 'capsule'
): Part {
  const pod = c.root(type, [0, at, 0]),
    nose = c.join(pod, 'capsuleNose', {stage: chute}, 0);
  if (tower !== undefined) c.join(nose, 'escapeTower', {stage: tower}, 0);
  return c.join(c.join(pod, 'heatShieldSmall'), 'capsuleRing', {stage: ring});
}
/** Clipped fins at the foot of a stage, nothing of them lower than `low`; `between`: on its diagonals, clear of what stands beside it. */
function fins(
  c: CraftBuilder,
  on: Part,
  radius: number,
  low: number,
  span: number,
  root: number,
  {
    between = false,
    steer = false,
    tip = 0.45,
    thick = [0.09, 0.045],
    look
  }: {
    between?: boolean;
    steer?: boolean;
    tip?: number;
    thick?: readonly [number, number];
    /** (Lane B: the family it is drawn as; drawing only.) */
    look?: FinLook;
  } = {}
) {
  // Their tips sweep back: the lowest point is the root's end or the tip's.
  const drop = Math.max(root / 2, Math.tan((40 * Math.PI) / 180) * span + tip * root - root / 2),
    turn = between ? Math.SQRT1_2 : 1,
    out: [number, number, number] = [turn, 0, between ? turn : 0];
  c.mount(
    on,
    panel({
      span,
      root,
      tip: tip * root,
      lead: 40,
      thick,
      section: 'wedge',
      tipStyle: 'cut',
      fillet: 0.08,
      ...(look && {look}),
      ...(steer && {moves: 'all' as const})
    }),
    [radius * out[0], low + drop + 0.02, radius * out[2]],
    out,
    {copies: '4', sink: 0.02}
  );
}
/** The covers of a stage: what runs down its side in a duct, and small pods. */
const duct = (length: number, width = 0.26): CoverShape => ({
    kind: 'cover',
    form: 'duct',
    length,
    width,
    height: 0.4 * width,
    front: 0.3,
    rear: 0.3
  }),
  pod = (length: number, width: number, height: number): CoverShape => ({
    kind: 'cover',
    form: 'blister',
    length,
    width,
    height,
    front: 0.45 * length,
    rear: 0.3 * length
  });
/** A two-stage crew launcher, 20 m tall, nine engines in its base: a small Falcon 9. */
function crewLauncher(): Part[] {
  const c = new CraftBuilder('vab'),
    ring = returnPod(c, 16.7, 2, 3, 1, 'capsuleWide'),
    neck = c.join(ring, body(0.9, round(1.25), round(1.6))),
    upper = c.join(neck, body(2.15, round(1.6), round(1.6), {use: 'tank', structure: 'plain'})),
    split = c.join(
      c.join(upper, 'engineVacMedium', {stage: 1}),
      interstage(2.2, round(1.6), round(1.74), 1.8),
      {
        stage: 1
      }
    ),
    lower = c.join(split, body(8.1, round(1.74), round(1.74), {use: 'tank'})),
    foot = c.join(lower, skirt(1.2, round(1.74), round(2.04), 0.1)),
    // (Lane E: the base plate near the edge, so that the engines stand out with their pumps, lines and boots.)
    plate = foot.p[1] - 0.5;
  // Nine that fill the base, as on Falcon or Electron.
  c.join(foot, 'engineCluster', {thrustLimit: 0.57});
  c.mount(foot, 'engineCluster', [0.71, plate, 0], [0, -1, 0], {
    copies: '8',
    gimbalEnabled: false,
    thrustLimit: 0.57
  });
  // The middle engine steers, and fins hold the course as a Saturn's do: it does not run away from a hand that taps
  // the keys, nor turn over from one that presses the wrong one.
  fins(c, foot, 0.89, foot.p[1] - 0.6, 1, 1.5, {tip: 0.36, thick: [0.095, 0.05], look: 'delta'});
  return c.done();
}
const quad = (d: number) => oval(d, d, 3.6);
export function moonShip(c: CraftBuilder, ring: Part, first: number): Part {
  const ascent = c.join(ring, body(0.85, round(1.25), round(1.95), {use: 'tank', fill: 0.68})),
    // (Its access door over the porch.)
    split = c.join(
      ascent,
      {...interstage(1.02, round(1.95), round(2.1), 0.02), hatch: (-141 * Math.PI) / 180},
      {stage: first + 1}
    ),
    // Square with bevelled edges, in foil, its propellant inside.
    descent = c.join(
      split,
      body(0.8, round(2.1), quad(2.5), {
        use: 'tank',
        fill: 0.8,
        sections: [{at: 0.8, ...quad(2.5), crease: true}]
      })
    ),
    // The engine stands in the foot; its bell hangs free between the legs.
    foot = c.join(descent, skirt(1.1, quad(2.5), quad(2.5), 0.94)),
    motor = c.join(foot, 'engineVacMedium', {stage: first}),
    side = 1.25,
    low = foot.p[1] - 0.55;
  c.mount(ascent, 'engineVacSmall', [0.5, ascent.p[1] - 0.425, 0], [0, -1, 0], {
    copies: '3',
    stage: first + 1
  });
  c.mount(foot, 'landerLeg', [side, low + 0.91, 0], [1, 0, 0], {copies: '4'});
  // Thrusters on its corners, between the legs.
  // (Two: none fires across the way down.)
  c.mount(foot, 'rcs', [1, low + 0.75, -1], [1, 0, -1], {copies: '2'});
  // The way down from the pod's hatch, which is in its back: step irons down from beside it over the tank and the drum,
  // each on its own stage, to the inner end of a porch at the deck's edge, and from there a ladder beside the leg, nearly to the
  // ground. The door to the engine bay is over the same porch.
  const climb = (type: 'rungs' | 'rungsShort', on: Part, radius: number, y: number, slope: number) =>
    c.mount(on, type, [-0.3 * radius, y, -0.954 * radius], [-0.3, slope, -0.954]);
  climb('rungsShort', ascent, 0.812, ascent.p[1] - 0.03, 0.41);
  climb('rungs', split, 1.0125, split.p[1], 0.074);
  // (Lane E: a porch of its own; a flat body there wore the foil like a cushion.)
  c.mount(descent, 'porch', [-0.8, low + 1.59, -side], [0, 0, -1]);
  c.mount(foot, 'ladder', [-0.8, low + 0.3, -side], [0, 0, -1]);
  c.mount(descent, 'dishSmall', [0.78, low + 1.45, side], [0, 0, 1]);
  return motor;
}
/** Blankets and foil without a word on them: for a ship under the shroud of another craft. */
const blankets = () => ({
  ...schemeLivery(liveryScheme('regolith')),
  shows: {name: false, number: false, emblem: false}
});
/** The Moon ship alone, as it arrives in its orbit. */
function moonLander(): Part[] {
  const c = new CraftBuilder('vab');
  moonShip(c, returnPod(c, 7.4, 2, 3), 0);
  // (Lane E: the foil begins at the ring under the split, not across the plates of the ring between the stages.)
  return paintCraft(c.done(), {...schemeLivery(liveryScheme('regolith')), places: [0.597, 0.5, 0.5]});
}
/** A three-stage launcher with a crewed Moon ship under its shroud, 27 m tall: there and back with one crew. */
function moonExpedition(): Part[] {
  const c = new CraftBuilder('vab'),
    wide = 4.2,
    base = 4.9,
    ship = moonShip(c, returnPod(c, 27, 4, 5, 1), 2),
    ascent = c.parts.find(p => p.shape?.kind === 'body') ?? ship,
    // The shroud: a cone that closes under the pod, over the whole ship, and a straight wall down past the legs.
    mouth = ascent.p[1] + 0.425,
    cone = 1.6,
    motor = ship.p[1] - 0.9,
    inset = mouth - cone - motor,
    shroud = c.join(ship, interstage(inset + 1.4, round(wide), round(wide), inset), {stage: 2}),
    upper = c.join(shroud, body(1.35, round(wide), round(wide), {use: 'tank', fill: 0.95})),
    // Wider at every step down.
    split = c.join(
      c.join(upper, 'engineVacLarge', {stage: 1}),
      interstage(3.6, round(wide), round(base), 3),
      {
        stage: 1
      }
    ),
    lower = c.join(split, body(8, round(base), round(base), {use: 'tank', fill: 0.56})),
    foot = c.join(lower, skirt(1.9, round(base), round(base - 0.1), 0.25)),
    plate = foot.p[1] - 0.7;
  c.place(shroud, skirt(cone, round(1.3), round(wide), 0), [0, mouth - cone / 2, 0]);
  // Nine engines, eight in a ring as on the first Saturns.
  c.join(foot, 'engineSeaMedium', {thrustLimit: 0.65});
  c.mount(foot, 'engineSeaMedium', [1.7, plate, 0], [0, -1, 0], {copies: '8', thrustLimit: 0.65});
  // Four fairings down its foot, as a Saturn's, carry the fins; those turn, for one engine cannot stop a roll.
  const [fairing] = c.place(
    lower,
    // (Lane B: longer than a fin's root, so that the fin stands on it with all of it.)
    body(5.6, round(1.3), round(1.7), {caps: {front: cap(1.9, 0.9)}}),
    [base / 2 - 0.05, foot.p[1] + 1.8, 0],
    {copies: '4'}
  );
  fins(c, fairing, base / 2 + 0.7, foot.p[1] - 0.95, 2.8, 3.6, {steer: true});
  // Under the shroud the ship wears its own blankets and foil, laid out over the ship alone.
  const parts = c.done(),
    cut = parts.findIndex(p => p.id === shroud.id),
    tower = parts.findIndex(p => p.type === 'escapeTower'),
    own = parts.slice(0, cut).filter((_, i) => i !== tower),
    paint = liveryCode(blankets(), true, measureFrame(own)),
    ids = new Set(own.map(p => p.id));
  return parts.map(p => (ids.has(p.id) ? {...p, paint} : p));
}
/**
 * What flies to Oboro: on top the probe between its parachute and its heat shield, on a small stage of its own that
 * takes it out of the orbit; below it the ship that brings it there on its solar wings and stays up as the relay.
 */
function oboroShip(c: CraftBuilder, at: number, first: number, folded: boolean): Part {
  const wings = folded ? {solarOpen: false} : {},
    probe = c.root('probeDeep', [0, at, 0]);
  c.join(probe, 'parachute', {stage: first + 3}, 0);
  const ring = c.join(c.join(probe, 'heatShieldSmall'), 'capsuleRing', {stage: first + 2}),
    brake = c.join(ring, body(0.5, round(1.25), round(1.25), {use: 'tank', fill: 0.4}));
  const small = c.join(brake, 'engineVacSmall', {stage: first + 1}),
    split = c.join(small, interstage(1.3, round(1.25), round(1.25), 1.02), {stage: first + 1}),
    core = c.join(split, 'probe'),
    tank = c.join(core, body(1.7, round(1.25), round(1.5), {use: 'tank', fill: 0.75})),
    motor = c.join(tank, 'engineVacMedium', {stage: first}),
    low = tank.p[1];
  for (const y of [0.35, -0.67])
    c.mount(tank, 'solar', [0.72, low + y, 0], [1, 0, 0], {copies: 'mirror', ...wings});
  c.mount(tank, 'dishLarge', [0, low - 0.1, 0.72], [0, 0, 1]);
  c.mount(tank, 'battery', [0, low - 0.1, -0.72], [0, 0, -1]);
  for (const y of [0.55, -0.6]) c.mount(tank, 'rcs', [0.5, low + y, 0.5], [1, 0, 1], {copies: '4'});
  return motor;
}
/** The ship to Oboro alone, as it arrives in its orbit there. */
function oboroProbe(): Part[] {
  const c = new CraftBuilder('vab');
  const motor = oboroShip(c, 6, 0, false);
  // The first press lets the probe go, whoever presses, the player or the landing by itself; the ship's own engine
  // comes last, for whoever goes on flying the ship.
  return paintCraft(
    c.done().map(p => ({...p, stage: p.id === motor.id ? 3 : Math.max(0, p.stage - 1)})),
    blankets()
  );
}
/** The probe for Oboro on its launcher: two stages, twin engines in the base, the ship under a wide fairing. */
function oboroLauncher(): Part[] {
  const c = new CraftBuilder('vab'),
    wide = 2.2,
    motor = oboroShip(c, 25, 2, true),
    ship = [...c.parts],
    ring = c.join(motor, 'decoupler', {stage: 2}),
    // The launcher's own guidance, whose wheels hold it while it coasts, on the cone that carries the ship.
    guide = c.join(ring, 'probe'),
    seat = c.join(guide, body(0.5, round(1.25), round(wide))),
    upper = c.join(seat, body(2, round(wide), round(wide), {use: 'tank', fill: 0.55})),
    top = upper.p[1] + 1,
    split = c.join(
      c.join(upper, 'engineVacMedium', {stage: 1}),
      interstage(2.2, round(wide), round(wide), 1.8),
      {
        stage: 1
      }
    ),
    lower = c.join(split, body(9.2, round(wide), round(wide), {use: 'tank'})),
    foot = c.join(lower, skirt(1.3, round(wide), round(2.4), 0.1)),
    plate = foot.p[1] - 0.55;
  c.mount(foot, 'engineSeaMedium', [0.62, plate, 0], [0, -1, 0], {copies: '2', stage: 0});
  // (On the diagonals, clear of the ducts; large, for two engines side by side also roll it when a wrong key is pressed.)
  fins(c, lower, wide / 2, foot.p[1] - 0.6, 1.7, 2.5, {between: true});
  c.mount(lower, duct(8.2, 0.3), [0, lower.p[1] - 0.2, wide / 2], [0, 0, 1], {copies: '2'});
  c.mount(
    upper,
    {
      kind: 'shell',
      form: 'fairing',
      length: 9.6,
      front: round(3),
      rear: round(wide),
      inset: 0.8,
      nose: cap(3, 0.35)
    },
    [0.3, top, 0],
    [0, 1, 0],
    // (With the first stage: that high there is no air left to speak of.)
    {copies: '2', stage: 1}
  );
  const paint = liveryCode(blankets(), true, measureFrame(ship)),
    ids = new Set(ship.map(p => p.id));
  return c.done().map(p => (ids.has(p.id) ? {...p, paint} : p));
}
/** A six-wheeled scout, 3.2 m long: a flat body with a solar deck over it, a mast with eyes and a dish. */
function scoutRover(): Part[] {
  const c = new CraftBuilder('sph'),
    y = 1,
    box = oval(1.3, 0.44, 18),
    // A box of flat sheets with a bevel at each end; the solar deck lies on it and overhangs.
    hull = c.root(
      body(2.1, oval(1.16, 0.29, 18), oval(1.16, 0.3, 18), {
        sections: [
          {at: 0.1, ...box, shift: [0, 0.07], crease: true},
          {at: 0.88, ...box, shift: [0, 0.07], crease: true}
        ],
        shift: [0, 0.075],
        caps: {front: flat(0.03), rear: flat(0.03)}
      }),
      [0, y, 0]
    ),
    top = y + 0.22;
  for (const [z, wheel] of [
    [0.88, {}],
    [0, {steeringEnabled: false}],
    [-0.88, {steeringReverse: true}]
  ] as const)
    c.mount(hull, 'roverWheel', [0.65, y, z], [1, 0, 0], {copies: 'mirror', ...wheel});
  c.place(hull, 'probe', [0, y, 0]);
  // Along the box, all its feet on the deck.
  c.place(hull, 'solarDeck', [0, top + 0.05, -0.19], {lying: true, across: true});
  c.mount(hull, 'cameraMast', [0.36, top, 0.72], [0, 1, 0]);
  c.mount(hull, 'dishPost', [-0.4, top, 0.72], [0, 1, 0]);
  // (Lane E: arm and power unit on the flat of the ends, no plate over a round edge.)
  c.mount(hull, 'armFolded', [0, y + 0.04, 1.05], [0, 0, 1]);
  c.mount(hull, 'powerUnit', [0, y - 0.03, -1.05], [0, 0, -1]);
  return c.done();
}
/** The first rocket: one stage, up and down again under the parachute. Redstone class. */
/** A small unmanned aircraft on six batteries: three and a half minutes of level flight, and a long glide when they are down. */
function electricPlane(): Part[] {
  const c = new CraftBuilder('sph'),
    light = true,
    axis = 1.3,
    nose = c.root(body(1.2, round(0.625), round(1.25), {light}), [0, axis, 2]);
  c.hang(nose, 0, 'airscrewElectric', 1);
  const box = c.join(nose, body(1.5, round(1.25), round(1.25), {light})),
    core = c.join(box, 'probe'),
    tail = c.join(core, body(3.9, round(1.25), oval(0.24, 0.3), {shift: [0, 0.14], light}));
  for (const along of [1.05, 0.5, 0])
    for (const up of [-0.15, 0.15]) c.place(box, 'battery', [0, axis + up, along]);
  c.mount(
    box,
    panel(
      {span: 7.2, root: 1.4, tip: 0.85, lead: 1.5, thick: [0.14, 0.12], camber: 0.03, fillet: 0.12, light},
      {a: ['aileron', 0.55, 0.96, 0.22]}
    ),
    [0.5, axis + 0.36, -0.04],
    [1, 0, 0],
    {copies: 'mirror', dihedral: 3, incidence: 2}
  );
  c.mount(
    tail,
    panel(
      {span: 1.95, root: 0.95, tip: 0.62, lead: 6, thick: [0.09, 0.09], fillet: 0, light},
      {e: ['elevator', 0.04, 0.96, 0.4]}
    ),
    [0.1, axis + 0.1, -3.9],
    [1, 0, 0],
    {copies: 'mirror'}
  );
  c.mount(
    tail,
    panel(
      {span: 1.35, root: 1.15, tip: 0.6, lead: 28, thick: [0.09, 0.09], fillet: 0.06, light},
      {r: ['rudder', 0.04, 0.96, 0.4]}
    ),
    [0, axis + 0.2, -3.85],
    [0, 1, 0]
  );
  c.strut(nose, [0, 0.95, 1.75], [0, 0.3, 1.75], 0.2);
  c.strut(box, [0.42, 0.95, -0.21], [0.9, 0.27, -0.21], 0.2, 'mirror');
  c.place(nose, 'lightNosegear', [0, 0.225, 1.75]);
  c.place(box, 'lightMaingear', [0.95, 0.225, -0.21], {copies: 'mirror'});
  return c.done();
}
/** A solar aircraft, 33 m across and 0.57 t: once the sun stands some 20 degrees high its wings make more than it needs. */
function solarGlider(): Part[] {
  const c = new CraftBuilder('sph'),
    light = true,
    film = true,
    axis = 1.35,
    nose = c.root(body(1, round(0.625), round(1.25), {light}), [0, axis, 2.4]);
  c.hang(nose, 0, 'airscrewElectric', 1);
  const seat = c.join(nose, body(2.4, round(1.25), round(1.25), {light})),
    core = c.join(seat, 'probe'),
    boom = c.join(core, body(5, round(1.25), oval(0.22, 0.28), {shift: [0, 0.2], light}));
  for (const along of [1.5, 0.9]) c.place(seat, 'battery', [0, axis - 0.27, along]);
  c.mount(
    seat,
    panel(
      {span: 16, root: 2.4, tip: 1.3, lead: 1.5, thick: [0.14, 0.12], camber: 0.035, fillet: 0, film},
      {a: ['aileron', 0.62, 0.96, 0.2]}
    ),
    [0.45, axis + 0.42, -0.36],
    [1, 0, 0],
    {copies: 'mirror', dihedral: 5, incidence: 2}
  );
  c.mount(
    boom,
    panel(
      {span: 3, root: 1.3, tip: 0.975, lead: 4, thick: [0.1, 0.1], fillet: 0, film},
      {e: ['elevator', 0.03, 0.97, 0.4]}
    ),
    [0.1, axis + 0.17, -5.28],
    [1, 0, 0],
    {copies: 'mirror'}
  );
  c.mount(
    boom,
    panel(
      {span: 2.8, root: 1.7, tip: 1.1, lead: 15, thick: [0.1, 0.1], fillet: 0, film},
      {r: ['rudder', 0.04, 0.96, 0.42]}
    ),
    [0, axis + 0.3, -5.2],
    [0, 1, 0]
  );
  c.strut(nose, [0, 1, 2.1], [0, 0.3, 2.1], 0.2);
  c.strut(seat, [0.42, 0.95, -0.36], [0.9, 0.27, -0.36], 0.2, 'mirror');
  c.place(nose, 'lightNosegear', [0, 0.225, 2.1]);
  c.place(seat, 'lightMaingear', [0.95, 0.225, -0.36], {copies: 'mirror'});
  return c.done();
}
function firstRocket(): Part[] {
  const c = new CraftBuilder('vab'),
    ring = returnPod(c, 9.6, 1, 2, undefined, 'capsuleEarly'),
    bay = c.join(ring, body(1.9, round(1.25))),
    tank = c.join(bay, body(3.1, round(1.25), round(1.25), {use: 'tank', fill: 0.68})),
    foot = c.join(tank, skirt(1, round(1.25), round(1.25), 0.08));
  c.join(foot, 'engineCluster', {thrustLimit: 0.8});
  fins(c, foot, 0.62, foot.p[1] - 0.5, 0.75, 1.15, {look: 'plate'});
  return c.done();
}
/** A twin for regional and business routes, 28 m long and 25 m across, its engines on the tail: CRJ and Global class. */
function regionalTwin(): Part[] {
  const c = new CraftBuilder('sph'),
    axis = 2.95,
    tube = oval(2.9, 3, 2.1),
    // One crown line from the roof through the windscreen to the tip: the sections lie on it.
    // The crown runs on level over the flight deck; the windscreen stands right under it.
    eyes = oval(2.62, 2.74, 2.1),
    deck = c.root(
      body(5, eyes, tube, {
        use: 'cabin',
        caps: {front: cap(2.5, 0.72, 0.8)},
        shift: [0, 0.07]
      }),
      [0, axis - 0.04, 10.85]
    ),
    front = c.join(deck, body(6.1, tube, tube, {use: 'cabin'})),
    middle = c.join(front, body(5.6, tube, tube, {use: 'cabin'})),
    tail = c.join(
      middle,
      body(10, tube, oval(0.62, 0.7), {
        shift: [0, -0.92],
        sections: [{at: 0.42, ...oval(2, 2.05, 2.05), shift: [0, -0.5]}],
        caps: {rear: cap(0.7, 0.8)},
        tail: {length: 1.25, lift: 0.16, mouth: 0.12}
      })
    ),
    wingAt = 0.82,
    low = -1.05,
    [wing] = c.mount(
      middle,
      panel(
        {
          span: 11.3,
          root: 4.6,
          tip: 1.45,
          lead: 29,
          thick: [0.13, 0.1],
          camber: 0.015,
          fillet: 0.45,
          spoilers: true,
          fill: 0.9
        },
        {
          fi: ['flap', 0.14, 0.38, 0.25],
          fo: ['flap', 0.4, 0.67, 0.27],
          a: ['aileron', 0.69, 0.95, 0.27]
        }
      ),
      c.flank(middle, wingAt, low),
      [1, 0, 0],
      {copies: 'mirror', sink: 0.25, dihedral: 3.5, incidence: 2}
    );
  c.mount(
    wing,
    panel({span: 1.25, root: 1.4, tip: 0.5, lead: 38, thick: [0.09, 0.08], fillet: 0}),
    c.onWing(wing, 0.995, 0.52),
    [1, 0, 0],
    {copies: 'mirror', dihedral: 72}
  );
  const [pylon] = c.mount(
    tail,
    panel({span: 0.8, root: 2.7, tip: 2.4, lead: 20, thick: [0.11, 0.11], fillet: 0.15, tipStyle: 'cut'}),
    c.flank(tail, -6.9, 0.45),
    [1, 0, 0],
    {copies: 'mirror', sink: 0.05}
  );
  c.place(pylon, 'jetLarge', [2.62, axis + 0.55, -6.8], {copies: 'mirror', lying: true, thrustLimit: 0.7});
  const [fin] = c.mount(
    tail,
    panel(
      {span: 4.1, root: 4.3, tip: 2.7, lead: 41, thick: [0.11, 0.1], fillet: 0.35, tipStyle: 'cut'},
      {r: ['rudder', 0.06, 0.9, 0.3]}
    ),
    [0, axis + 1, -10.9],
    [0, 1, 0],
    {sink: 0.15}
  );
  c.mount(
    fin,
    panel(
      {span: 3.9, root: 1.85, tip: 0.85, lead: 31, thick: [0.1, 0.09], moves: 'trim', fillet: 0.1},
      {e: ['elevator', 0.05, 0.94, 0.32]}
    ),
    c.onWing(fin, 0.96, 0.5),
    [1, 0, 0],
    {copies: 'mirror'}
  );
  c.place(deck, 'gearNoseTwin', [0, 0.3783, 9.4]);
  c.place(wing, 'gearMainTwin', [1.95, 0.35, -0.93], {copies: 'mirror'});
  return c.done();
}
/**
 * A four-engine heavy lifter, 52 m long and 54 m across, with a high wing, a T-tail and belly doors under the wing:
 * C-17 class. A probe hangs in the hold.
 */
function heavyLifter(): Part[] {
  const c = new CraftBuilder('sph'),
    // (Lane E: high enough that the nose leg stands out of the belly in its full length.)
    axis = 5.2,
    tube = oval(5.8, 6.4, 2.35),
    eyes = oval(5.2, 5.7, 2.25),
    deck = c.root(
      body(9.2, eyes, tube, {
        use: 'cabin',
        caps: {front: cap(4.4, 0.72, 1.9)},
        shift: [0, 0.2]
      }),
      [0, axis - 0.16, 21.4]
    ),
    fore = c.join(deck, body(8.8, tube)),
    hold = c.join(fore, body(12, tube, tube, {use: 'bay', bay: {from: 0.12, to: 0.88, half: 0.62}}), {
      rolled: true
    }),
    aft = c.join(hold, body(3.4, tube), {rolled: true}),
    tail = c.join(
      aft,
      body(18.2, tube, oval(1.1, 1.5, 2), {
        shift: [0, -2.32],
        // The belly breaks upward where the loading ramp begins.
        sections: [
          {at: 0.44, ...oval(3.7, 4.1, 2.2), shift: [0, -1.2]},
          {at: 0.9, ...tube, shift: [0, -2.32], crease: true}
        ],
        caps: {rear: cap(1.1, 0.8)},
        tail: {length: 2.6, lift: 0.5, mouth: 0.17}
      })
    ),
    wingAt = 1.6,
    [wing] = c.mount(
      hold,
      panel(
        {
          span: 24.6,
          root: 9.4,
          tip: 2.6,
          lead: 27,
          thick: [0.13, 0.1],
          camber: 0.02,
          fillet: 0.6,
          spoilers: true,
          fill: 0.5
        },
        {
          fi: ['flap', 0.05, 0.35, 0.26],
          fo: ['flap', 0.37, 0.68, 0.27],
          a: ['aileron', 0.71, 0.96, 0.27]
        }
      ),
      c.flank(hold, wingAt, 2.55),
      [1, 0, 0],
      {copies: 'mirror', sink: 0.5, dihedral: -4, incidence: 3}
    );
  c.mount(
    wing,
    panel({span: 2.6, root: 2.5, tip: 0.9, lead: 40, thick: [0.09, 0.08], fillet: 0}),
    c.onWing(wing, 0.995, 0.52),
    [1, 0, 0],
    {copies: 'mirror', dihedral: 74}
  );
  for (const out of [0.27, 0.55]) {
    // The nacelle hangs ahead of the wing: the pylon's upper face on the wing's lower side, the engine under it.
    const at = c.onWing(wing, out, 0.3),
      // Its head stands a hand's breadth in the wing.
      under = at.y - c.underWing(wing, out) - 0.45 + 0.12;
    const [pylon] = c.place(wing, 'pylonSwept', [at.x, under, at.z + 0.75], {
      copies: 'mirror',
      lying: true
    });
    c.place(pylon, 'transportJet', [at.x, under - 0.45 - 1.24, at.z + 2.3], {
      copies: 'mirror',
      lying: true,
      thrustLimit: 0.85
    });
  }
  const [fin] = c.mount(
    tail,
    panel(
      {span: 8.2, root: 8.2, tip: 5.8, lead: 40, thick: [0.12, 0.11], fillet: 0.8, tipStyle: 'cut'},
      {r: ['rudder', 0.05, 0.48, 0.3], ru: ['rudder', 0.5, 0.93, 0.3]}
    ),
    [0, axis + 3, -20.2],
    [0, 1, 0],
    {sink: 0.4}
  );
  c.mount(
    fin,
    panel(
      {span: 8.8, root: 4.9, tip: 2.2, lead: 30, thick: [0.11, 0.1], moves: 'trim', fillet: 0.2},
      {e: ['elevator', 0.05, 0.95, 0.32]}
    ),
    c.onWing(fin, 0.95, 0.48),
    [1, 0, 0],
    {copies: 'mirror'}
  );
  // (Lane B: along the crown the cables run under a cover from the wing box to the flight deck.)
  c.mount(
    fore,
    {kind: 'cover', form: 'spine', length: 7.4, width: 0.7, height: 0.17, front: 1.6, rear: 0.6},
    [0, axis + 3.2, fore.p[2]],
    [0, 1, 0]
  );
  // Sponsons along the lower sides carry the bogies, two of four large wheels a side, clear of the belly doors.
  // (Lane E: full at the front bogie's bay already.)
  const [sponson] = c.place(
    hold,
    body(20, oval(1.8, 2.1, 2.5), oval(1.8, 2.1, 2.5), {
      sections: [
        {at: 0.1, ...oval(2.3, 2.6, 3.4)},
        {at: 0.9, ...oval(2.3, 2.6, 3.4)}
      ],
      caps: {front: cap(4.2, 0.55), rear: cap(5.2, 0.4)},
      // (Lane B: drawn as one long drop, close to the hull.)
      look: 'pod',
      fillet: 0.3
    }),
    [2.95, axis - 1.55, -2.4],
    {copies: 'mirror', lying: true}
  );
  // (Lane E: far enough apart that one sees two bogies.)
  for (const z of [0.7, -4]) c.place(sponson, 'gearBogieBody', [2.95, 0.6, z], {copies: 'mirror'});
  // Its tyres end level with the bogies': all three axles stand on one plane.
  c.place(deck, 'gearNoseHeavy', [0, 0.6273, 18]);
  // The payload hangs low at the front of the hold, on a rack that ends above the doors: let go, it is below the
  // fuselage before the wind has carried it to the hold's rear wall (cargo-drop.ts).
  const rack = c.hang(hold, 7, body(4, round(0.62))),
    ring = c.hang(rack, 0, 'decoupler', 1, {stage: 1}),
    probe = c.hang(ring, 0, 'probe', 1);
  c.hang(probe, 0, 'battery', 1);
  // Folded against its sides; opened once it is let go.
  c.mount(probe, 'solar', [0.625, probe.p[1], probe.p[2]], [1, 0, 0], {copies: 'mirror', solarOpen: false});
  return c.done();
}
/** A research ship, 25 m long: a high bow, the house forward, a long working deck with its crane, two screws. */
function researchShip(): Part[] {
  const c = new CraftBuilder('sph'),
    axis = 3.6,
    deck = axis + 1.5,
    amid = oval(5.8, 3, 7),
    middle = c.root(body(7.5, amid, amid, {use: 'hull'}), [0, axis, 0]),
    bow = c.join(
      middle,
      body(10, oval(0.9, 3.3, 3), amid, {
        use: 'hull',
        // The deck rises toward the stem while the keel runs level.
        shift: [0, 0.75],
        sections: [
          {at: 0.35, ...oval(5.3, 3.1, 6), shift: [0, 0.05]},
          {at: 0.7, ...oval(3.4, 3.3, 4), shift: [0, 0.3]}
        ],
        caps: {front: cap(1.9, 0.25, -1.3)}
      }),
      {},
      0
    ),
    stern = c.join(
      middle,
      body(7.5, amid, oval(5.4, 1.9, 8), {
        use: 'hull',
        shift: [0, -0.55],
        sections: [{at: 0.45, ...oval(5.7, 2.8, 7.5), shift: [0, -0.45]}],
        caps: {rear: flat(0.12)}
      })
    ),
    house = 2.5,
    [cabins] = c.place(
      bow,
      body(5.4, oval(3.9, house, 24), oval(4.3, house, 24), {
        use: 'cabin',
        caps: {front: flat(0.06), rear: flat(0.06)}
      }),
      [0, deck + house / 2 - 0.02, 4.4],
      {lying: true}
    ),
    roof = deck + house - 0.02;
  c.place(cabins, 'wheelhouse', [0, roof + 1.2, 5.2], {lying: true});
  // A rail round the roof behind the wheelhouse, one along each side deck.
  for (const [x, z] of [
    [1.98, 4.6],
    [2, 2.75]
  ])
    c.place(cabins, 'railing', [x, roof + 0.5, z], {copies: 'mirror', lying: true});
  c.place(cabins, 'searchlight', [1.3, roof + 0.25, 6.6]);
  c.place(cabins, 'funnel', [0, roof + 1, 2.7], {lying: true});
  c.place(cabins, 'shipMast', [0, roof + 2.4 + 1.33, 4.9], {lying: true});
  c.place(middle, 'rescueBoat', [1.6, deck + 1.2, -1.6], {lying: true});
  c.place(stern, 'deckCrane', [-1.5, deck + 1.13, -6], {lying: true});
  c.place(cabins, 'satDome', [-1.3, roof + 0.35, 2.2]);
  for (const z of [-9.2, -4]) c.place(stern, 'bollard', [2.2, deck + 0.13, z], {copies: 'mirror'});
  c.place(bow, 'windlass', [0, deck + 0.75, 10], {lying: true});
  // (Forward to the bulwark: the doors of the deck house open onto that side deck.)
  for (const z of [6.2, 4.2, 2.2, 0.2, -1.8, -2.8, -4.8, -6.8, -8.8])
    c.place(z > 3.7 ? bow : z > -3.7 ? middle : stern, 'railing', [2.72, deck + 0.5, z], {
      copies: 'mirror',
      lying: true
    });
  // Two screws on their shafts under the rising stern, a rudder in the wash of each.
  const under = (z: number) => c.keel(stern, z);
  c.place(stern, 'screwLarge', [1.45, under(-7.4) - 1.26, -8.35], {
    copies: 'mirror',
    lying: true,
    thrustLimit: 0.8
  });
  // Each shaft comes out of a bossing that runs down from the hull's bottom.
  const shaft = under(-7.4) - 1.26;
  c.strut(stern, [1.45, shaft, -5.75], [1.45, under(-4) + 0.12, -0.9], 0.5, 'mirror');
  c.mount(stern, 'rudderSpade', [1.45, under(-9.6), -9.6], [0, -1, 0], {copies: 'mirror'});
  return c.done();
}
/** A research submarine, 16 m long: two people behind a clear sphere, a sail, planes in an X round a shrouded screw. */
function researchSub(): Part[] {
  const c = new CraftBuilder('sph'),
    axis = 2.6,
    radius = 1.25,
    bow = c.root('bowResearch', [0, axis, 6]),
    hull = c.join(bow, body(8.4, round(2 * radius), round(2 * radius), {use: 'dive'})),
    stern = c.join(hull, 'sternSub');
  c.join(stern, 'screwShrouded', {thrustLimit: 0.6});
  c.place(hull, 'sailLarge', [0, axis + radius + 1.7, 1.2], {lying: true});
  const tail = stern.p[2] - 0.9;
  for (const rise of [1, -1])
    c.mount(stern, 'sternPlane', [0.45, axis + 0.45 * rise, tail], [1, rise, 0], {copies: 'mirror'});
  return c.done();
}
/** An unmanned tug: a docking port ahead, thrusters at both ends of its tank, one engine. Returns the engine. */
function tug(c: CraftBuilder, at: number, first: number): Part {
  const core = c.root('probe', [0, at, 0]),
    tank = c.join(core, body(2, round(1.25), round(1.25), {use: 'tank'})),
    motor = c.join(tank, 'engineVacMedium', {stage: first});
  c.join(core, 'dockingPort', {}, 0);
  // Thrusters as far above the mass centre as below it, so that they push it aside without turning it.
  // (Lane E: near enough that their saddles lie on the tank in full.)
  // The two rings stand 24 degrees apart, evenly to both sides of the diagonals: none fires onto another, nor onto the wings and the boxes.
  for (const [y, angle] of [
    [0.52, 33],
    [-0.77, 57]
  ]) {
    const [x, z] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    for (const side of [z, -z])
      c.mount(tank, 'rcs', [0.622 * x, tank.p[1] + y, 0.622 * side], [x, 0, side], {copies: '2'});
  }
  // (Lane D: two, or the mass centre leaves the engine's axis and a burn ends a little to the side.)
  c.mount(tank, 'battery', [0, tank.p[1], 0.62], [0, 0, 1], {copies: '2'});
  return motor;
}
/** The tug alone, in orbit, with two solar panels. */
function spaceTug(): Part[] {
  const c = new CraftBuilder('vab'),
    motor = tug(c, 5, 0),
    tank = c.parts[1];
  c.mount(tank, 'solar', [0.62, motor.p[1] + 1.9, 0], [1, 0, 0], {copies: 'mirror'});
  return c.done();
}
/** The tug on its way up, under a fairing on a booster with one engine. */
function tugLauncher(): Part[] {
  const c = new CraftBuilder('vab'),
    wide = 1.74,
    motor = tug(c, 17.2, 2),
    ring = c.join(motor, 'decoupler', {stage: 2}),
    lower = c.join(ring, body(8.4, round(wide), round(wide), {use: 'tank', fill: 0.84})),
    // A tail that narrows round its one engine, as Thor's and Black Arrow's.
    foot = c.join(lower, skirt(1.2, round(wide), round(1.36), 0.1)),
    top = lower.p[1] + 4.2;
  c.join(foot, 'engineSeaMedium', {stage: 0});
  fins(c, foot, 0.8, foot.p[1] - 0.6, 1, 1.5, {look: 'blade'});
  // Cable ducts down both sides of the tank.
  c.mount(lower, duct(7.2, 0.3), [wide / 2, lower.p[1] - 0.3, 0], [1, 0, 0], {copies: '2'});
  c.mount(
    lower,
    {
      kind: 'shell',
      form: 'fairing',
      length: 7.4,
      front: round(2.5),
      rear: round(wide),
      inset: 0.7,
      nose: cap(2.6, 0.35)
    },
    [0.3, top, 0],
    [0, 1, 0],
    {copies: '2', stage: 1}
  );
  return c.done();
}
/** A launcher whose two side stages feed the middle one: it lets them go empty while it is still full. */
function boosterLauncher(): Part[] {
  const c = new CraftBuilder('vab'),
    wide = 1.5,
    ring = returnPod(c, 17.6, 3, 4),
    neck = c.join(ring, body(0.8, round(1.25), round(wide))),
    upper = c.join(neck, body(1.8, round(wide), round(wide), {use: 'tank'})),
    split = c.join(
      c.join(upper, 'engineVacMedium', {stage: 2}),
      interstage(2.2, round(wide), round(wide), 1.8),
      {
        stage: 2
      }
    ),
    core = c.join(split, body(8.9, round(wide), round(wide), {use: 'tank'})),
    foot = c.join(core, skirt(1.3, round(wide), round(1.34), 0.1));
  c.join(foot, 'engineSeaMedium', {thrustLimit: 0.9});
  const [link] = c.mount(core, 'radialDecouplerPush', [wide / 2, core.p[1] - 3.2, 0], [1, 0, 0], {
      copies: '2',
      stage: 1,
      fuelCrossfeed: true
    }),
    out = wide / 2 + 0.3,
    [side] = c.mount(
      link,
      body(8.2, round(1.25), round(1.25), {use: 'tank', caps: {front: cap(2, 0.3, 0.3)}}),
      [out, core.p[1] - 0.35, 0],
      [1, 0, 0],
      {copies: '2'}
    );
  const boosters = c.parts.filter(p => p.parent === link.id || p.shape === side.shape);
  for (const b of boosters)
    if (b.type === 'shapedBody' && b.shape?.kind === 'body' && b.shape.caps?.front) {
      const foot = c.join(b, skirt(1.1, round(1.25), round(1.16), 0.08));
      c.join(foot, 'engineSeaMedium', {thrustLimit: 0.9});
    }
  // Fins on the boosters' far sides, and on the core in two pairs, turned away from where the boosters stand.
  const fin = (span: number, root: number) =>
      panel({
        span,
        root,
        tip: 0.45 * root,
        lead: 40,
        thick: [0.045, 0.05],
        section: 'wedge',
        tipStyle: 'cut',
        fillet: 0.08
      }),
    feet = c.parts.filter(p => p.shape?.kind === 'shell' && Math.abs(p.p[0]) > 1);
  // Two a booster, spread: empty and alone it still flies straight, and does not swing its nose into the core.
  for (const b of feet) {
    const away = Math.sign(b.p[0]);
    for (const z of [0.72, -0.72])
      c.mount(b, fin(1.3, 1.9), [b.p[0] + 0.63 * 0.69 * away, b.p[1] + 0.9, 0.63 * z], [0.69 * away, 0, z], {
        sink: 0.02
      });
  }
  // (Near enough to square to the boosters that these pass between them as they fall behind.)
  for (const x of [0.36, -0.36])
    c.mount(foot, fin(1.45, 2.1), [0.77 * x, foot.p[1] + 0.95, 0.77 * 0.93], [x, 0, 0.93], {
      copies: '2',
      sink: 0.02
    });
  // Ducts run down the core. (The motors that push the boosters off sit on the fitting that lets go.)
  // (Beside the name, which stands to the front.)
  c.mount(core, duct(6), [-0.88 * (wide / 2), core.p[1] + 1, 0.475 * (wide / 2)], [-0.88, 0, 0.475], {
    copies: '2'
  });
  // The thrust goes in low, at the fitting that lets go; a brace at the shoulder keeps each booster from swaying and
  // leaves with it.
  c.mount(side, 'boosterBrace', [out + 0.004, core.p[1] + 2.4, 0], [-1, 0, 0], {copies: '2'});
  return c.done();
}
/** The crew ship alone in space: the pod on a service stage with its engine, thrusters and panels. */
function crewShip(pod: 'capsule' | 'capsuleWide' = 'capsuleWide'): Part[] {
  const c = new CraftBuilder('vab'),
    ring = returnPod(c, 5.2, 1, 2, undefined, pod),
    service = c.join(ring, body(2.1, round(1.25), round(1.25), {use: 'tank'}));
  c.join(service, 'engineVacMedium', {stage: 0});
  c.mount(service, 'rcs', [0.44, service.p[1] + 0.6, 0.44], [1, 0, 1], {copies: '4'});
  // (Mirrored, so that both wings turn their cells to the same side.)
  c.mount(service, 'solar', [0.62, service.p[1] - 0.2, 0], [1, 0, 0], {copies: 'mirror'});
  return c.done();
}
const SAMPLES: Record<string, () => Part[]> = {
  'space-tug': spaceTug,
  'fairing-launcher': tugLauncher,
  'booster-launcher': boosterLauncher,
  'crew-ship': () => crewShip(),
  'crew-return': () => crewShip('capsule'),
  'moon-departure': moonLander,
  'research-sub': researchSub,
  'research-ship': researchShip,
  'sport-jet': sportJet,
  'regional-twin': regionalTwin,
  'electric-plane': electricPlane,
  'solar-glider': solarGlider,
  'heavy-lifter': heavyLifter,
  'moon-expedition': moonExpedition,
  'moon-lander': moonLander,
  'oboro-expedition': oboroLauncher,
  'oboro-probe': oboroProbe,
  'scout-rover': scoutRover,
  'crew-launcher': crewLauncher,
  'first-rocket': firstRocket
};
/** Lane C: designs of their own for the samples that would else wear the first one of their kind like another. */
const WEARS: Record<string, string> = {
  'regional-twin': 'jetliner',
  'first-rocket': 'terminator',
  'moon-expedition': 'column',
  'oboro-expedition': 'ember',
  'booster-launcher': 'signal',
  'fairing-launcher': 'bareline',
  'space-tug': 'bareline'
};
addPresets(
  Object.fromEntries(
    Object.entries(SAMPLES).map(([key, make]) => {
      const design = WEARS[key];
      return [key, design ? () => paintCraft(make(), schemeLivery(liveryScheme(design))) : make];
    })
  )
);
