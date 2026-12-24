import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';

const state = f => [f.pos, f.vel, f.q, f.omega].flatMap(v => v.toArray());
function fly(f, ticks) {
  for (let i = 0; i < ticks; i++) f.step(1 / 60);
  return state(f);
}
const launch = key => {
  const f = new Flight(preset(key), 'land');
  f.throttle = 1;
  f.stageNext();
  return f;
};

test('a page holds far more vessels than it could hold engine instances', () => {
  const made = Array.from({length: 400}, () => new Flight(preset('orbiter'), 'land'));
  assert.equal(made[0].world.body.numColliders(), made[399].world.body.numColliders());
  assert.equal(made[0].world.body.mass(), made[399].world.body.mass());
  assert.equal(made[0].world.exports.craft_open_count(), 400);
  assert.equal(made[0].world.exports.memory, made[399].world.exports.memory);
  for (const f of made) f.dispose();
  assert.equal(made[0].world.exports.craft_open_count(), 0);
});

test('vessels stepped in turn fly exactly as each does alone', () => {
  const keys = ['orbiter', 'orbital-tug'];
  const alone = keys.map(key => {
    const f = launch(key),
      end = fly(f, 240);
    f.dispose();
    return end;
  });
  const both = keys.map(launch);
  for (let i = 0; i < 240; i++) for (const f of both) f.step(1 / 60);
  assert.deepEqual(both.map(state), alone);
  // A vessel freed in between takes nothing from the others.
  both[0].dispose();
  assert.ok(fly(both[1], 5).every(Number.isFinite));
  both[1].dispose();
});

test('a freed vessel answers as nothing and does not touch the one in use', () => {
  const a = launch('orbiter'),
    b = launch('orbiter');
  fly(b, 10);
  const mass = b.world.body.mass();
  a.dispose();
  a.dispose();
  assert.notEqual(a.world.body.mass(), mass);
  assert.equal(b.world.body.mass(), mass);
  b.dispose();
});
