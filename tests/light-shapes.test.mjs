// A light aircraft of shapes: what its parts weigh beside real ones, and that it flies and survives as one.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {part, spec} from '../dist/catalog.js';
import {CraftBuilder, body, oval, panel, round} from '../dist/craft-builder.js';
import {strengthOf, weightOf} from '../dist/craft-figures.js';
import {Flight} from '../dist/core.js';
import {normalizeShape, shapeKey, isShape} from '../dist/shape.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';

const wing = (span, root, tip, light) => ({
    ...part('shapedWing'),
    shape: panel({span, root, tip, lead: 2, thick: [0.12, 0.12], fillet: 0, ...(light && {light})})
  }),
  near = (a, b, share, what) => assert.ok(Math.abs(a - b) <= share * b, `${what}: ${a} for ${b}`);

test('light wings weigh as real ones do and pay for it in strength and heat', () => {
  near(spec(wing(5.5, 1.63, 1.2, true)).mass, 100, 0.12, 'Cessna 172, a side');
  near(spec(wing(2.5, 0.9, 0.9, true)).mass, 22, 0.2, 'Pitts, a panel');
  for (const size of [
    [5.5, 1.63, 1.2],
    [2.5, 0.9, 0.9],
    [11, 4, 1.4]
  ]) {
    const plain = spec(wing(...size)),
      light = spec(wing(...size, true));
    assert.ok(light.mass < 0.5 * plain.mass);
    assert.ok(
      light.breakPressure / light.mass < plain.breakPressure / plain.mass,
      'less strength per kg as well'
    );
    assert.ok(light.maxTemperature < 500);
  }
  const tail = {kind: 'body', length: 4, front: round(1.25), rear: oval(0.3, 0.46), use: 'empty'};
  assert.ok(spec({type: 'shapedBody', shape: {...tail, light: true}}).mass < 80);
  assert.equal(isShape({...tail, use: 'tank', light: true}), false);
  const s = {...tail, light: true};
  assert.equal(shapeKey(normalizeShape(s)), shapeKey(s));
  assert.notEqual(shapeKey(s), shapeKey(tail));
});

/** The stock cabin and engine with wings and tail of shapes, in the measures of the stock light aircraft. */
function lightAircraft() {
  const c = new CraftBuilder('sph'),
    light = true,
    cabin = c.root('lightCabin', [0, 1.3, 0]),
    tail = c.join(cabin, body(4, round(1.25), oval(0.3, 0.46), {shift: [0, -0.3], light}));
  c.hang(c.hang(cabin, 0, 'lightNose', 1), 0, 'airscrewSmall', 1);
  c.mount(
    cabin,
    panel(
      {span: 5.3, root: 1.6, tip: 1.15, lead: 2, thick: [0.13, 0.12], camber: 0.02, fill: 0.35, light},
      {f: ['flap', 0.06, 0.5, 0.24], a: ['aileron', 0.54, 0.95, 0.24]}
    ),
    [0.55, 1.93, -0.35],
    [1, 0, 0],
    {copies: 'mirror', dihedral: 1.5, incidence: 2}
  );
  c.mount(
    tail,
    panel(
      {span: 1.7, root: 1.05, tip: 0.75, lead: 8, thick: [0.09, 0.09], light},
      {e: ['elevator', 0.04, 0.96, 0.4]}
    ),
    [0.12, 1.5, -4.7],
    [1, 0, 0],
    {copies: 'mirror'}
  );
  c.mount(
    tail,
    panel(
      {span: 1.4, root: 1.2, tip: 0.65, lead: 35, thick: [0.09, 0.09], light},
      {r: ['rudder', 0.04, 0.96, 0.4]}
    ),
    [0, 1.7, -4.6],
    [0, 1, 0]
  );
  c.place(cabin, 'lightNosegear', [0, 0.225, 1.15]);
  c.place(cabin, 'lightMaingear', [0.9, 0.225, -0.75], {copies: 'mirror'});
  return c.done();
}
test('an aircraft of light shapes takes off, cruises at 45 m/s and bears hard pulls under SAS', () => {
  const parts = lightAircraft(),
    weight = weightOf(parts),
    f = new Flight(parts, 'runway', 161700),
    speed = () => surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length();
  try {
    assert.ok(weight.mass > 650 && weight.mass < 950, `${weight.mass} kg`);
    const {load, speed: from} = strengthOf(parts, weight);
    assert.ok(load > 5.7 && from > 60 && from < 110, `bears ${load} g, from ${from} m/s`);
    f.stageNext();
    const climb = new TakeoffPrototype(f, {
      speed: 45,
      altitude: 300,
      rotation: 10,
      integral: true,
      handoff: 'attitude'
    });
    for (let i = 0; i < 150 * 120 && !f.crashed; i++) f.step(1 / 120, climb.update(f, 1 / 120));
    assert.equal(climb.phase, 'cruise');
    assert.ok(Math.abs(speed() - 45) < 4, `${speed()} m/s`);
    const n = f.parts.length;
    f.sas = true;
    f.throttle = 1;
    f.vel.addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(f.q), 15);
    for (let i = 0; i < 4 * 120; i++) f.step(1 / 120, {pitch: -1, roll: i > 240 ? 1 : 0});
    assert.equal(f.crashed, false);
    assert.equal(f.parts.length, n);
  } finally {
    f.dispose();
  }
});
