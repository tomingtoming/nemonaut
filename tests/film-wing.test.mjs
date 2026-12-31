// Wings of film with solar cells: what they weigh, bear and give, and that the solar glider flies by itself from the morning on.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {createBodyAerodynamics} from '../dist/body-drag.js';
import {part, preset, spec} from '../dist/catalog.js';
import {bodyUp, sunward} from '../dist/celestial.js';
import {panel} from '../dist/craft-builder.js';
import {strengthOf, weightOf} from '../dist/craft-figures.js';
import {Flight} from '../dist/core.js';
import {staysUp} from '../dist/electric-range.js';
import {motorDemand} from '../dist/electric-motor.js';
import {filmOf} from '../dist/film-wing.js';
import {powerTotals, solarGeneration} from '../dist/power.js';
import {isShape, normalizeShape, shapeKey} from '../dist/shape.js';
import {partName} from '../dist/shape-names.js';
import {panelNormal} from '../dist/solar-wings.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';

const wing = (more, size = {span: 12, root: 2.2, tip: 1.3}) => ({
  ...part('shapedWing'),
  shape: normalizeShape(panel({...size, lead: 1.5, thick: [0.14, 0.12], fillet: 0, ...more}))
});
test('it weighs what real ones do, is far weaker than any other, and gives by its area', () => {
  const film = spec(wing({film: true})),
    light = spec(wing({light: true})),
    per = film.mass / film.wing;
  assert.ok(per > 2 && per < 3, `${per} kg/m²`);
  assert.ok(film.mass < 0.2 * light.mass);
  assert.ok(film.breakPressure < 0.1 * light.breakPressure);
  assert.ok(
    Math.abs(film.solarPower / film.wing - 0.2946) < 1e-3,
    `${film.solarPower / film.wing} EC/s per m²`
  );
  assert.equal(light.solarPower, undefined);
  assert.equal(spec(wing({film: true, fill: 0.5})).fuel, undefined);
  assert.equal(partName(wing({film: true})), '太陽電池の翼');
});
test('a shape says it, keeps it, and cannot be light or a wedge as well', () => {
  const {shape} = wing({film: true});
  assert.equal(shape.film, true);
  assert.equal(shapeKey(normalizeShape(shape)), shapeKey(shape));
  assert.ok(isShape(shape));
  assert.equal(isShape({...shape, light: true}), false);
  assert.equal(isShape({...shape, section: 'wedge'}), false);
  assert.equal(filmOf(wing({}).shape), null);
  // The control surfaces cut from it are film too.
  const cuts = preset('solar-glider').filter(p => p.shape?.kind === 'cut');
  assert.ok(cuts.length >= 5 && cuts.every(p => p.shape.panel.film));
});
test('the cells of both wings look up, and give nothing from below or at night', () => {
  const parts = preset('solar-glider'),
    wings = parts.filter(p => p.shape?.kind === 'wing' && p.shape.span > 10),
    level = new T.Quaternion(),
    sun = new T.Vector3(0, 1, 0);
  assert.equal(wings.length, 2);
  for (const p of wings) assert.ok(panelNormal(p, level, sun).y > 0.98);
  const f = new Flight(parts, 'runway', 20500);
  try {
    const up = bodyUp(f.pos, 20500),
      high = Math.asin(up.dot(sunward(f.pos, 20500))),
      made = solarGeneration(f.parts, f.pos, f.q, 20500),
      most = wings.reduce((sum, p) => sum + spec(p).solarPower, 0);
    assert.ok(high > 0.4, 'by day');
    assert.ok(Math.abs(made / (most * Math.sin(high)) - 1) < 0.15, `${made} of ${most} EC/s`);
    const over = f.q.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI));
    assert.ok(solarGeneration(f.parts, f.pos, over, 20500) < 0.1 * made);
  } finally {
    f.dispose();
  }
  const dark = new Flight(parts, 'runway', 11700);
  try {
    assert.equal(solarGeneration(dark.parts, dark.pos, dark.q, 11700), 0);
  } finally {
    dark.dispose();
  }
});
test('the hall says from which height of the sun on it stays up, and at what speed it breaks', () => {
  const parts = preset('solar-glider'),
    weight = weightOf(parts),
    aero = createBodyAerodynamics(parts, true);
  try {
    const up = staysUp(parts, weight, aero);
    assert.ok(weight.mass > 500 && weight.mass < 650, `${weight.mass} kg`);
    assert.ok(up.sunFrom > 15 && up.sunFrom < 30, `${up.sunFrom} degrees`);
    assert.ok(up.draw < 0.5 * up.noon);
    const {speed} = strengthOf(parts, weight);
    assert.ok(speed > 22 && speed < 30, `${speed} m/s`);
  } finally {
    aero.dispose();
  }
});
test('it takes off by itself in the morning, climbs on the sun alone and flies on level with charge to spare', () => {
  const f = new Flight(preset('solar-glider'), 'runway', 600);
  f.stageNext();
  f.brake = false;
  const pilot = new TakeoffPrototype(f, {
      ...{speed: 15, altitude: 300, rotation: 8, integral: true, handoff: 'attitude'}
    }),
    parts = f.parts.length;
  try {
    let bank = 0;
    for (let i = 0; i < 700 * 120; i++) {
      // (The game's own step: with longer ones so light a craft is damped too much.)
      f.step(1 / 120, pilot.update(f, 1 / 120));
      if (f.time > 60)
        bank = Math.max(
          bank,
          Math.abs(new T.Vector3(1, 0, 0).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime)))
        );
    }
    const speed = surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length(),
      {stored, capacity} = powerTotals(f.parts, f.charge);
    assert.equal(f.crashed, false);
    assert.equal(f.parts.length, parts);
    assert.equal(pilot.phase, 'cruise');
    assert.ok(Math.abs(f.orbit.altitude - 300) < 15, `${f.orbit.altitude} m`);
    assert.ok(Math.abs(speed - 15) < 1, `${speed} m/s`);
    assert.ok(bank < 0.1, `leaned over by ${bank}`);
    assert.ok(motorDemand(f.engineThrust) < f.telemetry.power.generation);
    assert.ok(stored > 0.3 * capacity, `${stored} of ${capacity} EC`);
  } finally {
    f.dispose();
  }
});
