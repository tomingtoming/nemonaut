import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, nodes, part, spec} from '../dist/catalog.js';
import {createBodyAerodynamics} from '../dist/body-drag.js';
import {displacedVolume} from '../dist/buoyancy.js';
import {craftSurfaceForces, neutralPoint} from '../dist/aero.js';
import {liftSlopeShare, wingAspects} from '../dist/wing-aspect.js';
import {deflected, wingSections} from '../dist/wing-section.js';
import {cutShape} from '../dist/shape.js';
import {usesAxialControls} from '../dist/command-frame.js';

const round = (d, n = 2) => ({w: d, h: d, n}),
  body = (length, front, rear = front, o = {}) => ({
    ...part('shapedBody'),
    shape: {kind: 'body', length, front, rear, use: 'tank', ...o}
  }),
  wing = o => ({
    ...part('shapedWing'),
    shape: {
      kind: 'wing',
      span: 4,
      root: 2,
      tip: 1,
      sweep: 0,
      thick: [0.12, 0.1],
      camber: 0,
      hand: 1,
      tipStyle: 'round',
      fillet: 0,
      cuts: [],
      ...o
    }
  }),
  stack = (...parts) => {
    for (const [i, p] of parts.entries()) {
      if (!i) continue;
      const above = parts[i - 1];
      p.parent = above.id;
      p.p = [0, above.p[1] - (spec(above).size[1] + spec(p).size[1]) / 2, 0];
    }
    return parts;
  },
  drag = (parts, direction = [0, 1, 0], mach = 0.3) => {
    const model = createBodyAerodynamics(parts);
    try {
      return model.dragArea(new T.Vector3(...direction), mach);
    } finally {
      model.dispose();
    }
  },
  nose = () =>
    body(2.5, round(1.25), round(1.25), {use: 'empty', caps: {front: {length: 2.4, blunt: 0.5, droop: 0}}}),
  near = (a, b, share, what) => assert.ok(Math.abs(a - b) <= share * b, `${what}: ${a} for ${b}`);

test('bodies weigh as the stock parts of their size do, and flat pressure vessels weigh more', () => {
  const empty = {use: 'empty'};
  near(spec(body(2, round(3.75), round(6), empty)).mass, PARTS.adapterXXL.mass, 0.15, 'the 6 m adapter');
  near(spec(body(1, round(1.25), round(2.5), empty)).mass, PARTS.adapterLarge.mass, 0.2, 'the 2.5 m adapter');
  near(spec(body(4.5, round(0.8), round(3.75), empty)).mass, PARTS.tailConeLarge.mass, 0.15, 'the tail cone');
  const flat = spec(body(4, {w: 4, h: 1, n: 2})),
    tube = spec(body(4, round(2)));
  near(flat.fuel, tube.fuel, 1e-3, 'the same volume');
  assert.ok(flat.mass > 1.2 * tube.mass);
});

test('a stage that widens smoothly pays for its shoulder, not for a step it does not have', () => {
  const straight = drag(stack(nose(), body(8, round(1.25)))),
    step = drag(stack(nose(), body(8, round(2)))),
    taper = drag(stack(nose(), body(4, round(1.25), round(2)), body(4, round(2)))),
    steep = drag(stack(nose(), body(0.4, round(1.25), round(2)), body(7.6, round(2))));
  assert.ok(taper < 0.45 * step, `${taper} of ${step}`);
  assert.ok(steep > 0.75 * step && steep <= step);
  assert.ok(taper > straight);
  // In how many pieces the same skin is built says nothing to the air.
  const pieces = Array.from({length: 4}, (_, i) =>
    body(1, round(1.25 + (i * 0.75) / 4), round(1.25 + ((i + 1) * 0.75) / 4))
  );
  near(drag(stack(nose(), ...pieces, body(4, round(2)))), taper, 0.15, 'four pieces');
});

test('a stern saves its base drag only where the flow can follow it', () => {
  const stern = (length, d) => drag(stack(nose(), body(6, round(1.25)), body(length, round(1.25), round(d))));
  assert.ok(stern(2, 0.4) < 0.85 * stern(2, 1.25), 'a slender tail cone does');
  assert.ok(stern(0.1, 0.2) > 0.97 * stern(0.1, 1.25), 'a lid does not');
});

test('a wing pays for its span with a spar, so that no sliver is free, and holds fuel', () => {
  near(
    spec(wing({span: 2, root: 1.3, tip: 0.8, thick: [0.08, 0.07]})).mass,
    PARTS.wing.mass,
    0.08,
    'the stock panel'
  );
  const areal = o => {
      const d = spec(wing(o));
      return d.mass / d.wing;
    },
    airliner = areal({span: 16, root: 7, tip: 1.6, sweep: 0.42, thick: [0.14, 0.1]}),
    sliver = areal({span: 30, root: 1, tip: 0.5});
  assert.ok(airliner > 40 && airliner < 70, String(airliner));
  assert.ok(sliver > 500, String(sliver));
  const wet = spec(wing({span: 16, root: 7, tip: 1.6, thick: [0.14, 0.1], fill: 1}));
  assert.ok(wet.fuel > 9000 && wet.fuel < 13000, String(wet.fuel));
  assert.equal(spec(wing()).fuel, undefined);
  assert.ok(wet.volume > wet.fuel / 733);
});

test('stubby and swept wings lift less for their angle and stall later; stock wings are as ever', () => {
  const share = (o, aspect) => liftSlopeShare(wing(o), aspect);
  assert.equal(share({}, 6), 1);
  assert.ok(share({}, 1) < 0.4);
  assert.ok(share({sweep: 0.8}, 5) < share({}, 5));
  assert.equal(liftSlopeShare(part('wing'), 1), 1);
  assert.equal(wingSections([part('wing')], () => 0).size, 0);
  const stub = wing({span: 0.5, root: 5, tip: 5}),
    state = wingSections([stub], () => 0).get(stub.id);
  assert.ok(state.liftShare < 0.3 && state.stallShift > 0);
  assert.equal(wingAspects([stub]).get(stub.id), 0.5);
});

test('a shaped control surface cambers its section: it does not stall by its own deflection', () => {
  const elevator = {key: 'e', role: 'elevator', from: 0, to: 1, chord: 0.3},
    p = {...part('shapedSurface'), shape: cutShape(wing({cuts: [elevator]}).shape, elevator)},
    lift = angle =>
      craftSurfaceForces([p], {
        velocity: new T.Vector3(0, 80 * Math.cos(0.15), -80 * Math.sin(0.15)),
        density: 1.2,
        soundSpeed: 340,
        deflection: () => angle
      }).get(p.id);
  assert.ok(
    lift(0.4).force.z > 1.5 * lift(0.1).force.z,
    'more at 23 degrees than at 6, behind a wing at 8.6'
  );
  assert.equal(lift(0.4).stalled, false);
  assert.ok(lift(-0.4).force.z < 0);
  const clean = {camber: 0, stallShift: 0, extraDrag: 0, liftShare: 1};
  assert.deepEqual(deflected(part('elevator'), 0.2, clean), {angle: 0.2, section: clean}, 'stock ones turn');
});

test('a cabin with a closed nose is a flight deck, any other body commands nothing', () => {
  const deck = body(4, round(2), round(2.4), {
      use: 'cabin',
      caps: {front: {length: 2, blunt: 0.7, droop: 0.2}}
    }),
    cabin = body(4, round(2.4), round(2.4), {use: 'cabin'});
  assert.equal(spec(deck).control, true);
  assert.equal(spec(deck).commandFrame, 'forward');
  assert.ok(spec(deck).battery > 1000);
  assert.equal(spec(cabin).control, undefined);
  assert.equal(usesAxialControls([deck, part('engine')], PARTS), false);
  assert.ok(displacedVolume(deck) > 10);
  assert.equal(nodes(cabin).length, 6);
});

test('stock craft are analysed exactly as before: no shape, no section state', () => {
  const parts = [part('tank'), {...part('wing'), p: [1.6, 0, 0], r: [Math.PI / 2, 0, 0]}];
  assert.ok(neutralPoint(parts, new T.Vector3()));
  assert.equal(spec(parts[0]).ends, undefined);
});

test('the mouth of an air intake is no flat plate', () => {
  const o = {use: 'empty'},
    open = body(3, round(1), round(1), {...o, intake: {rake: 0.2}});
  assert.ok(drag([open]) < 0.6 * drag([body(3, round(1), round(1), o)]));
  assert.ok(drag([open], [0, 1, 0], 1.3) < 0.6 * drag([body(3, round(1), round(1), o)], [0, 1, 0], 1.3));
});

test('at speed a shaped control surface gives way before it breaks', () => {
  const aileron = {key: 'a', role: 'aileron', from: 0, to: 1, chord: 0.3},
    p = {...part('shapedSurface'), shape: cutShape(wing({cuts: [aileron]}).shape, aileron)},
    camber = pressure => deflected(p, 0.38, undefined, pressure).section.camber;
  assert.equal(camber(10000), camber(0), 'full travel at 130 m/s');
  assert.ok(camber(60000) < 0.4 * camber(0));
  for (const pressure of [10000, 30000, 60000, 90000])
    assert.ok(camber(pressure) * pressure < 0.5 * spec(p).breakPressure);
});

test('a hump between two equal ends pays for its slope: more than a straight body, less than a step', () => {
  const o = {use: 'empty', caps: {front: {length: 1.4, blunt: 0.4, droop: 0}}},
    straight = body(6, round(1), round(1), o),
    hump = d => body(6, round(1), round(1), {...o, sections: [{at: 0.5, ...round(d)}]}),
    step = stack(body(3.7, round(1), round(1), o), body(1.15, round(1.4)), body(1.15, round(1)));
  assert.ok(drag([hump(1.4)]) > 1.1 * drag([straight]));
  assert.ok(drag([hump(1.4)]) < 0.7 * drag(step), `${drag([hump(1.4)])} beside ${drag(step)}`);
  assert.ok(drag([hump(1.8)]) > drag([hump(1.4)]));
  assert.ok(spec(hump(1.4)).volume > spec(straight).volume && spec(hump(1.4)).mass > spec(straight).mass);
});
