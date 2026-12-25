import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import '../dist/examples.js';
import {Flight} from '../dist/core.js';
import {FollowedPoint, viewPoint} from '../dist/view-point.js';

test('the view goes with the middle of the craft: through a separation it glides there, and it stays while the craft turns', () => {
  const f = new Flight(preset('crew-launcher'), 'orbit'),
    seen = new FollowedPoint(),
    off = () => seen.step(f, 1 / 60).distanceTo(viewPoint(f));
  try {
    assert.equal(off(), 0);
    f.stageNext();
    for (let i = 0; i < 30; i++) f.step(1 / 60, {});
    off();
    // The lower stage goes: metres lie between the middle of the whole and of the rest.
    const before = seen.step(f, 0),
      count = f.parts.length;
    f.throttle = 0;
    f.stageNext();
    assert.ok(f.parts.length < count);
    const first = seen.step(f, 1 / 60),
      way = before.distanceTo(viewPoint(f));
    assert.ok(way > 3, `${way} m to go`);
    assert.ok(first.distanceTo(before) < 0.1 * way, 'no jump in the first picture');
    let last = off();
    for (let i = 0; i < 180; i++) {
      f.step(1 / 60, {});
      const now = off();
      assert.ok(now <= last + 1e-6, 'never back');
      last = now;
    }
    assert.ok(last < 0.01, `${last} m beside it after three seconds`);
    f.q.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 2));
    assert.ok(off() < 0.01, 'turned, and still in the middle');
  } finally {
    f.dispose();
  }
});
