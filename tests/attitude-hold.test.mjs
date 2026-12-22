import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {AscentSession} from '../dist/ascent-session.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {createManeuverNode} from '../dist/maneuver-node.js';
import {maneuverPreview} from '../dist/maneuver.js';
import {holdAttitude} from '../dist/attitude-hold.js';
const DEG = 180 / Math.PI;
test('a craft given back while it turns is braked and held where it stops, not turned to its old direction', () => {
  for (const kind of ['launcher', 'returner', 'lunar-expedition', 'twin']) {
    const f = new Flight(preset(kind), 'orbit');
    try {
      f.sasMode = 'retrograde';
      f.step(1 / 120);
      f.omega.set(0.03, 0, 0.015).applyQuaternion(f.q);
      const q = f.q.clone();
      holdAttitude(f);
      for (let i = 0; i < 120 * 30; i++) f.step(1 / 120);
      assert.equal(f.sasMode, 'hold');
      assert.ok(f.omega.length() * DEG < 0.3, `${kind}: at rest`);
      assert.ok(f.q.angleTo(q) * DEG < 6, `${kind}: ${f.q.angleTo(q) * DEG}° from where it was stopped`);
    } finally {
      f.dispose();
    }
  }
});
test('a burn and an ascent that are stopped leave the SAS holding the attitude of that moment', () => {
  const f = new Flight(preset('orbiter'), 'orbit'),
    s = new ManeuverSession();
  try {
    f.throttle = 1;
    f.stageNext();
    f.throttle = 0;
    f.sas = false;
    f.sasMode = 'prograde';
    // Backwards: the burn wants the nose turned round, and the craft is on its way there.
    f.maneuver = createManeuverNode(
      maneuverPreview(centerOfMass(f), f.vel, {universalTime: 60}, -20, f.universalTime),
      f.time
    );
    s.start(f);
    for (let i = 0; i < 120 * 3; i++) {
      s.step(f, 1 / 120);
      f.step(1 / 120);
    }
    const nose = () => new T.Vector3(0, 1, 0).applyQuaternion(f.q),
      at = nose();
    s.stop();
    assert.deepEqual([f.sas, f.sasMode, f.throttle], [true, 'hold', 0]);
    for (let i = 0; i < 120 * 20; i++) f.step(1 / 120);
    assert.ok(nose().angleTo(at) * DEG < 25, 'it does not turn on to prograde or to the plan');
    assert.ok(f.omega.length() * DEG < 0.3);
  } finally {
    f.dispose();
  }
  const g = new Flight(preset('launcher'), 'land'),
    a = new AscentSession();
  try {
    g.sasMode = 'prograde';
    a.start(g, {altitude: 100000});
    while ((g.orbit?.altitude ?? 0) < 13000) {
      a.step(g, 1 / 120);
      g.step(1 / 120);
    }
    const nose = () => new T.Vector3(0, 1, 0).applyQuaternion(g.q),
      at = nose();
    a.stop();
    for (let i = 0; i < 120 * 10; i++) g.step(1 / 120);
    assert.equal(g.sasMode, 'hold');
    assert.ok(nose().angleTo(at) * DEG < 4, 'a rocket with fins keeps its pitch without thrust');
  } finally {
    g.dispose();
  }
});
