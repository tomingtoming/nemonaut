import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {driftText, planDrift} from '../dist/vessel-forecast.js';
test('the flight screen hears of a turning burn that moved the orbit from under the plan', () => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    f.stageNext();
    f.step(1 / 60, {});
    f.maneuver = createManeuverNode(
      maneuverPreview(centerOfMass(f), f.vel, {universalTime: f.universalTime + 900}, 120, f.universalTime),
      f.time
    );
    assert.equal(planDrift(f), '');
    assert.equal(driftText(''), '');
    // Straight up from the ground of the nose: across the plan's direction.
    f.throttle = 1;
    for (let i = 0; i < 60 * 3; i++) f.step(1 / 60, {});
    f.throttle = 0;
    for (let i = 0; i < 90; i++) f.step(1 / 60, {});
    assert.notEqual(planDrift(f), '');
    assert.match(driftText(planDrift(f)), /軌道が変わりました.*軌道マップ/);
    f.maneuver = {...f.maneuver, complete: true};
    assert.equal(planDrift(f), '', 'a finished plan says nothing');
  } finally {
    f.dispose();
  }
});
