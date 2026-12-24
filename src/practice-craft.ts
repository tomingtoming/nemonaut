// The craft of the practices, small and built of shapes like the samples (sample-craft.ts): each has what its practice
// needs and nothing more. They take the place of the practice craft of stock parts under the same ids; the builders of
// those stay in catalog.ts preset() for the tests of the physics that were measured with them.
import {CraftBuilder, body, cap, interstage, oval, round, skirt} from './craft-builder.js';
import {addPresets, type Part} from './catalog.js';
import {liveryScheme, schemeLivery} from './livery-schemes.js';
import {paintCraft} from './paint.js';
import {moonShip, returnPod} from './sample-craft.js';

const quad = (d: number) => oval(d, d, 3.6);
/** In the blankets and foil of what never flies through air. */
const foil = (parts: Part[]) => paintCraft(parts, schemeLivery(liveryScheme('regolith')));
/** Thrusters at the corners round a body, at a height of the craft. */
const thrusters = (c: CraftBuilder, on: Part, radius: number, at: number) =>
  c.mount(on, 'rcs', [radius * Math.SQRT1_2, at, radius * Math.SQRT1_2], [1, 0, 1], {copies: '4'});
const wings = (c: CraftBuilder, on: Part, radius: number, at: number) =>
  c.mount(on, 'solar', [radius, at, 0], [1, 0, 0], {copies: 'mirror'});

/** The capsule alone, falling: pod, parachute and heat shield. */
function recovery(): Part[] {
  const c = new CraftBuilder('vab'),
    pod = c.root('capsule', [0, 0, 0]);
  c.join(pod, 'capsuleNose', {}, 0);
  c.join(pod, 'heatShieldSmall');
  return c.done();
}
/** An entry probe, as those sent to Mars: a wide shield, a cone behind it with the core inside, a parachute on top. */
function entryProbe(): Part[] {
  const c = new CraftBuilder('vab'),
    shell = c.root(body(0.95, round(0.8), round(1.94)), [0, 0, 0]);
  c.place(shell, 'probe', [0, -0.15, 0]);
  c.join(shell, 'heatShield');
  c.join(shell, 'parachute', {}, 0);
  return c.done();
}
/** A core on a short body: what the small satellites of the practices share. */
function bus(c: CraftBuilder, core: Part, length: number): Part {
  return c.join(core, body(length, round(1.25), quad(1.1), {caps: {rear: cap(0.08)}}));
}
/** A satellite that turns and moves by its thrusters alone. */
function attitudeLab(): Part[] {
  const c = new CraftBuilder('vab'),
    core = c.root('probe', [0, 0, 0], {reactionEnabled: false}),
    frame = bus(c, core, 1.2);
  thrusters(c, frame, 0.7, frame.p[1] + 0.32);
  thrusters(c, frame, 0.7, frame.p[1] - 0.36);
  wings(c, core, 0.62, 0);
  c.mount(core, 'dishSmall', [0, 0.2, 0], [0, 1, 0]);
  return foil(c.done());
}
/** Two satellites that hang together by their ports. */
function dockingLab(): Part[] {
  const c = new CraftBuilder('vab'),
    satellite = (core: Part) => {
      const frame = bus(c, core, 0.95);
      thrusters(c, frame, 0.7, frame.p[1]);
      wings(c, frame, 0.55, frame.p[1]);
    },
    first = c.root('probe', [0, 0, 0]),
    port = c.join(first, 'dockingPort', {}, 0),
    other = c.hang(port, 0, 'dockingPort', 0),
    second = c.join(other, 'probe');
  satellite(first);
  satellite(second);
  port.dockPartner = other.id;
  other.dockPartner = port.id;
  return foil(c.done());
}
/** Two probes on top of each other, each with an engine of its own: one press of Space parts them. */
function twinProbes(thrusting: boolean): Part[] {
  const c = new CraftBuilder('vab'),
    settings = thrusting ? {reactionEnabled: false} : {},
    probe = (core: Part, stage: number, centre: number) => {
      const tank = c.join(core, body(1.35, round(1.25), round(1.25), {use: 'tank', fill: 0.7}));
      wings(c, core, 0.62, core.p[1]);
      if (thrusting) {
        // As far above its mass centre as below it, so that turning does not push it away.
        for (const reach of [0.44, -0.44]) thrusters(c, tank, 0.625, tank.p[1] + centre + reach);
      }
      return c.join(tank, 'engineVacSmall', {stage});
    },
    first = c.root('probe', [0, 2, 0], settings),
    split = c.join(probe(first, 0, 0.065), interstage(1.3, round(1.25), round(1.25), 1.02));
  c.mount(first, 'dishSmall', [0, first.p[1] + 0.2, 0], [0, 1, 0]);
  probe(c.join(split, 'probe', settings), 1, 0.19);
  return foil(c.done());
}
/** The Moon ship on the ground, its descent done: one press of Space lifts the upper stage off the lower. */
function moonAscent(): Part[] {
  const c = new CraftBuilder('vab'),
    motor = moonShip(c, returnPod(c, 5.74, 2, 3), 0);
  // Without the engine that brought it down, the first stage is the way up.
  return foil(
    c
      .done()
      .filter(p => p.id !== motor.id)
      .map(p => ({...p, stage: Math.max(0, p.stage - 1)}))
  );
}
/** One stage on four legs that rises and comes down on its engine: a small DC-X. */
function hopper(): Part[] {
  const c = new CraftBuilder('vab'),
    nose = c.root(body(1.25, round(0.7), round(1.25), {caps: {front: cap(0.4)}}), [0, 5, 0]),
    core = c.join(nose, 'probe'),
    tank = c.join(core, body(1.8, round(1.25), quad(1.7), {use: 'tank', fill: 0.75})),
    foot = c.join(tank, skirt(0.95, quad(1.7), quad(1.7), 0.68));
  c.join(foot, 'engineCluster', {thrustLimit: 0.8});
  c.mount(foot, 'landerLegSmall', [0.85, foot.p[1] + 0.12, 0], [1, 0, 0], {copies: '4'});
  return c.done();
}
/** A rover that carries a station on its tail and sets it down: one press of Space. */
function courier(): Part[] {
  const c = new CraftBuilder('sph'),
    y = 0.98,
    back = -1.25,
    // The station is the craft that stays under the player's hand: it does the observing.
    station = c.root('probe', [0, y, back - 0.16 - 0.625]);
  station.r = [0, 0, 0];
  c.place(station, 'battery', [0, y - 0.35, station.p[2]]);
  c.place(station, 'solarDeck', [0, y + 0.26, station.p[2]], {lying: true});
  const [ring] = c.place(station, 'decouplerSmall', [0, y, back - 0.08], {lying: true}),
    ends = {front: cap(0.16), rear: cap(0.16)},
    [hull] = c.place(ring, body(2.5, oval(1.12, 0.42, 4), oval(1.24, 0.46, 4), {caps: ends}), [0, y, 0], {
      lying: true
    }),
    [deck] = c.place(
      hull,
      body(2, oval(1.4, 0.36, 6), oval(1.4, 0.36, 6), {caps: ends}),
      [0, y + 0.24, 0.3],
      {lying: true}
    ),
    top = y + 0.42;
  for (const [z, wheel] of [
    [1.12, {}],
    [0, {steeringEnabled: false}],
    [-1.12, {steeringReverse: true}]
  ] as const)
    c.mount(hull, 'roverWheel', [0.62, y - 0.02, z], [1, 0, 0], {copies: 'mirror', ...wheel});
  c.place(hull, 'probe', [0, y + 0.12, 0]);
  c.place(deck, 'solarDeck', [0, top + 0.06, 0.1], {lying: true});
  c.mount(deck, 'cameraMast', [0.42, top, 1.02], [0, 1, 0]);
  c.mount(deck, 'dishSmall', [-0.42, top, 0.95], [0, 1, 0]);
  return c.done().map(p => (p.type === 'probe' ? {...p, reactionEnabled: false} : p));
}
/** A small carrier with a hold: a satellite waits behind its doors. */
function cargoLab(): Part[] {
  const c = new CraftBuilder('vab'),
    tube = round(3.2),
    hold = c.root(body(6, tube, tube, {use: 'bay', bay: {from: 0.12, to: 0.88, half: 0.62}}), [0, 0, 0]),
    neck = c.join(hold, body(1.1, round(1.25), tube), {}, 0),
    core = c.join(neck, 'probe', {}, 0);
  c.join(core, 'dockingPort', {}, 0);
  const aft = c.join(hold, body(1.6, tube, round(2.2)));
  c.mount(aft, 'solarLarge', [1.35, aft.p[1], 0], [1, 0, 0], {copies: 'mirror'});
  thrusters(c, neck, 1.1, neck.p[1]);
  thrusters(c, aft, 1.4, aft.p[1]);
  const ring = c.hang(hold, 6, 'decoupler'),
    satellite = c.hang(ring, 0, 'probe');
  c.hang(satellite, 0, 'battery');
  // Its panels are folded, or it would not pass the doors.
  c.mount(satellite, 'solar', [0.625, satellite.p[1], satellite.p[2]], [1, 0, 0], {
    copies: 'mirror',
    solarOpen: false
  });
  return foil(c.done());
}
addPresets({
  recovery,
  reentry: entryProbe,
  rcs: attitudeLab,
  docking: dockingLab,
  twin: () => twinProbes(false),
  rendezvous: () => twinProbes(true),
  moonlander: moonAscent,
  hopper,
  courier,
  'cargo-lab': cargoLab
});
