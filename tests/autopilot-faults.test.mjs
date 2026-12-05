import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset, PARTS} from '../dist/catalog.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';
import {thrustSignature} from '../dist/cruise-pilot.js';
import {setPartAction} from '../dist/part-actions.js';

test('stopping one engine by hand changes the thrust the aircraft autopilots fly with', () => {
  const f = new Flight(preset('plane-large'), 'runway');
  try {
    f.stageNext();
    const before = thrustSignature(f),
      engine = f.parts.find(p => f.active.has(p.id) && PARTS[p.type].thrustMedium === 'air');
    assert.ok(before.split(',').length >= 2);
    assert.equal(setPartAction(f, engine.id, 'engine', false), true);
    assert.notEqual(thrustSignature(f), before);
    assert.equal(setPartAction(f, engine.id, 'engine', true), true);
    assert.equal(thrustSignature(f), before);
  } finally {
    f.dispose();
  }
});
test('the take-off autopilot abandons the climb when the aircraft is back on the ground', () => {
  const f = new Flight(preset('plane-large'), 'runway');
  try {
    f.stageNext();
    const t = new TakeoffPrototype(f, {
      speed: 150,
      altitude: 1500,
      rotation: 10,
      integral: true,
      handoff: 'attitude'
    });
    for (let i = 0; i < 120 * 60 && t.phase !== 'climb'; i++) f.step(1 / 120, t.update(f, 1 / 120));
    assert.equal(t.phase, 'climb');
    // Sinking back onto the ground (an engine lost in the climb) is reported, not held as 上昇.
    f.telemetry.contacts = 1;
    t.update(f, 1 / 120);
    assert.equal(t.phase, 'stopped');
    assert.equal(t.reason, '上昇中に接地');
  } finally {
    f.dispose();
  }
});
