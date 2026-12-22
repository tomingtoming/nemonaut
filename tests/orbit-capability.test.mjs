import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset, PARTS} from '../dist/catalog.js';
import {examples, exampleGroups, BEGINNER_EXAMPLE} from '../dist/examples.js';
import {beginnerRocket} from '../dist/beginner-craft.js';
import {AscentSession} from '../dist/ascent-session.js';
import {engineMaxThrust, vacuumIsp} from '../dist/resources.js';
import {
  ASCENT_LOSSES,
  REFERENCE_ORBIT,
  idealOrbitDeltaV,
  orbitDeltaV,
  orbitCapability
} from '../dist/orbit-capability.js';

const craft = id => (id === BEGINNER_EXAMPLE ? beginnerRocket() : preset(id)),
  fuelOf = f => [...f.fuel.values()].reduce((a, b) => a + b, 0);

test('the figure follows from the planet: a loss-free ascent plus the losses of a flown one', () => {
  // Half of the transfer checked against vis-viva by hand: 2500.8 up, 72.4 to circularise, 174.9 for free.
  assert.ok(Math.abs(idealOrbitDeltaV() - 2398) < 2, String(idealOrbitDeltaV()));
  assert.ok(idealOrbitDeltaV(undefined, 200000) > idealOrbitDeltaV());
  assert.equal(orbitDeltaV(), 4000);
});
test('the ascent autopilot agrees with the ✓ and ✗ of every example that leaves the pad', () => {
  const spent = [];
  for (const id of exampleGroups.find(g => g.id === 'rocket').keys) {
    const answer = orbitCapability(craft(id), 'land'),
      f = new Flight(craft(id), 'land'),
      session = new AscentSession();
    let used = 0;
    try {
      session.start(f, {altitude: REFERENCE_ORBIT, inclination: 0});
      for (let i = 0; i < 900 * 120 && session.owner; i++) {
        session.step(f, 1 / 120);
        const mass = f.stats.mass,
          fuel = fuelOf(f),
          parts = f.parts.length;
        f.step(1 / 120);
        const burnt = fuelOf(f) - fuel;
        if (f.parts.length !== parts || burnt >= 0) continue;
        const engines = f.parts.filter(p => f.active.has(p.id) && PARTS[p.type].thrust),
          thrust = engines.reduce((s, p) => s + engineMaxThrust(p), 0),
          flow = engines.reduce((s, p) => s + engineMaxThrust(p) / vacuumIsp(p), 0);
        used += (thrust / flow) * 9.81 * Math.log(mass / (mass + burnt));
      }
      assert.equal(session.state === 'complete', answer.verdict === 'enough', id + ' ' + session.message);
      if (session.state === 'complete') spent.push(used);
    } finally {
      f.dispose();
    }
  }
  assert.equal(spent.length, 7);
  const losses = spent.map(v => v - idealOrbitDeltaV());
  assert.ok(Math.min(...losses) > 1200 && Math.max(...losses) < ASCENT_LOSSES + 50, losses.join(' '));
});
test('why a design falls short is told apart, and other craft are not asked', () => {
  assert.equal(orbitCapability(beginnerRocket(), 'land').verdict, 'short');
  assert.equal(orbitCapability(preset('orbiter'), 'land').verdict, 'drag');
  const loaded = preset('launcher').map(p => (p.stage === 0 ? {...p, thrustLimit: 0.3} : p));
  assert.equal(orbitCapability(loaded, 'land').verdict, 'heavy');
  assert.equal(orbitCapability(preset('launcher'), 'orbit'), null);
  assert.equal(orbitCapability(preset('plane'), 'runway'), null);
  assert.equal(orbitCapability(preset('rover'), examples.rover[3]), null);
  assert.equal(orbitCapability([], 'land'), null);
});
