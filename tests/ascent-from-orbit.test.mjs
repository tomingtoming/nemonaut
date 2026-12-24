// The automatic ascent started on a path that reaches too high: it ends its work at the lowest point, and says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {AscentSession} from '../dist/ascent-session.js';
import {ascentReadout} from '../dist/ascent-status.js';
import {PRIMARY} from '../dist/bodies.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import '../dist/examples.js';
import {place} from './fixtures/landing.mjs';

test('from a path of 467 by 48 km to an orbit of 120 km: the coast is one to the periapsis', () => {
  const f = new Flight(preset('crew-ship'), 'orbit'),
    low = PRIMARY.radius + 48000,
    high = PRIMARY.radius + 467000,
    s = new AscentSession();
  try {
    f.stageNext();
    // At the highest point: there the lowest one is raised first, and the highest one lowered half a turn later.
    place(
      f,
      PRIMARY,
      new T.Vector3(0, high, 0),
      new T.Vector3(0, 0, Math.sqrt((2 * PRIMARY.mu * low) / (high * (high + low))))
    );
    s.start(f, {altitude: 120000, inclination: 0});
    let told = null,
      coasted = 0;
    for (let i = 0; i < 9000 * 120 && s.owner; i++) {
      // Longer steps while it only waits.
      const dt = coasted > 600 && f.throttle === 0 && s.pilot.ignitionIn > 60 ? 1 / 10 : 1 / 120;
      s.step(f, dt);
      if (f.orbit.periapsis > 100000 && /慣性飛行/.test(s.pilot?.phase ?? '') && ++coasted === 600) {
        told = ascentReadout(s.pilot, f, 120000);
        assert.match(told.phase, /近点へ慣性飛行/);
        assert.match(told.next, /近点での噴射まで/);
        assert.equal(told.rows[1][0], '近点まで');
        assert.ok(parseFloat(told.rows[3][1]) > 100 && parseFloat(told.rows[3][1]) < 300, told.rows[3][1]);
      }
      f.step(dt);
    }
    assert.ok(told, 'it coasted');
    assert.equal(s.state, 'complete', s.message);
    assert.ok(Math.abs(f.orbit.apoapsis - 120000) < 3000 && Math.abs(f.orbit.periapsis - 120000) < 3000);
  } finally {
    f.dispose();
  }
});
