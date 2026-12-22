import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {PARTS, preset} from '../dist/catalog.js';
import {advanceCoastFleet, coastAnchor, coastFallback, coastProximity} from '../dist/coast-flight.js';
/** A craft in orbit with a dropped stage `gap` metres behind it that recedes at `apart` m/s. */
function pair(gap, apart) {
  const f = new Flight(preset('launcher'), 'orbit'),
    stage = new Flight(
      preset('launcher').filter(p => !PARTS[p.type].control && !PARTS[p.type].thrust),
      'orbit'
    ),
    along = f.vel.clone().normalize();
  stage.pos.addScaledVector(along, -gap);
  stage.vel.addScaledVector(along, -apart);
  f.detached = [stage];
  return f;
}
test('a dropped stage nearby leaves 50×, tells its distance and what is needed', () => {
  const f = pair(60, 0.5);
  try {
    const near = coastProximity(f);
    assert.equal(near.code, 'proximity');
    assert.ok(Math.abs(near.near.distance - 60) < 12, String(near.near.distance));
    assert.ok(near.near.clear > 105 && near.near.clear < 125);
    assert.ok(near.near.closing < 0, 'it recedes');
    const r = advanceCoastFleet(f, 1);
    assert.equal(r.blocker.code, 'proximity');
    assert.equal(coastFallback(r.blocker, coastAnchor(f)), 50);
  } finally {
    f.dispose();
  }
  const g = pair(200, 0.5);
  try {
    assert.equal(coastProximity(g), null);
    assert.equal(advanceCoastFleet(g, 1).reason, null);
  } finally {
    g.dispose();
  }
});
test('a craft that closes in is met at 1×', () => {
  const f = pair(105, -5);
  try {
    assert.equal(coastFallback(coastProximity(f), coastAnchor(f)), 1);
  } finally {
    f.dispose();
  }
});
test("another vessel's fall into the air leaves 50×, the flown craft's own does not", () => {
  const b = {code: 'surface', vesselId: 'stage'};
  assert.equal(coastFallback(b, 'mine'), 50);
  assert.equal(coastFallback(b, 'stage'), 1);
  assert.equal(coastFallback({code: 'maneuver', vesselId: 'stage'}, 'mine'), 1);
});
test('two dropped stages near each other do not hold up the craft that left them', () => {
  const f = pair(5000, 0),
    [first] = f.detached,
    second = new Flight(
      preset('launcher').filter(p => !PARTS[p.type].control && !PARTS[p.type].thrust),
      'orbit'
    );
  try {
    second.pos.copy(first.pos).addScaledVector(f.vel.clone().normalize(), -40);
    f.detached.push(second);
    assert.equal(coastProximity(f), null);
    const r = advanceCoastFleet(f, 20);
    assert.equal(r.reason, null);
    assert.ok(Math.abs(r.advanced - 20) < 1e-6);
  } finally {
    f.dispose();
  }
});
