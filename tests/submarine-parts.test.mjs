// The submarine's parts make a boat that floats, goes down level on its own tanks and steers with its X tail.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {bodyAltitude} from '../dist/celestial.js';
import {part} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';

const LYING = [Math.PI / 2, Math.PI, 0];
function submarine() {
  const parts = [part('pressureHull', [0, 0, 2], LYING)],
    add = (type, p, parent, r = LYING, stage = 0) =>
      parts.push(part(type, p, r, parts[parent].id, stage)) - 1,
    hull = add('pressureHull', [0, 0, -2], 0);
  add('bowSonar', [0, 0, 5.8], 0);
  add('sailLarge', [0, 2.94, 0.6], 0);
  const stern = add('sternSub', [0, 0, -5.75], hull);
  add('screwShrouded', [0, 0, -7.9], stern, LYING, 1);
  for (const [x, y] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1]
  ]) {
    const out = new T.Vector3(x, y, 0).normalize(),
      ahead = new T.Vector3(0, 0, 1),
      e = new T.Euler().setFromRotationMatrix(
        new T.Matrix4().makeBasis(out, ahead, out.clone().cross(ahead))
      );
    add('sternPlane', [out.x * 1.23, out.y * 1.23, -6.75], stern, [e.x, e.y, e.z]);
  }
  return parts;
}
const run = (f, seconds, input = {}) => {
    for (let i = 0; i < seconds * 120; i++) f.step(1 / 120, input);
  },
  depth = f => -bodyAltitude(f.pos, f.universalTime),
  bow = f => new T.Vector3(0, 0, 1).applyQuaternion(f.q);

test('it floats, sinks level with full tanks and comes up again', () => {
  const f = new Flight(submarine(), 'water');
  try {
    run(f, 10);
    const afloat = depth(f);
    assert.ok(afloat < 1.2, `afloat ${afloat}`);
    f.ballast = 1;
    run(f, 20);
    assert.ok(depth(f) > afloat + 5, `sunk ${depth(f)}`);
    assert.ok(Math.abs(bow(f).y) < 0.2, `bow ${bow(f).y}`);
    const deep = depth(f);
    f.ballast = 0;
    run(f, 15);
    assert.ok(depth(f) < deep - 3);
    assert.equal(f.crashed, false);
  } finally {
    f.dispose();
  }
});
test('its screw drives it and the X tail turns it to the side', () => {
  const f = new Flight(submarine(), 'water');
  try {
    run(f, 5);
    f.throttle = 0.6;
    f.stageNext();
    f.stageNext();
    run(f, 20);
    const before = bow(f);
    run(f, 10, {yaw: 0.6});
    assert.ok(before.angleTo(bow(f)) > 0.3, String(before.angleTo(bow(f))));
    assert.equal(f.crashed, false);
  } finally {
    f.dispose();
  }
});
