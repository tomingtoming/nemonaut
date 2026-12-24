import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {failureEnvelope} from '../dist/failure-visuals.js';
import {BurstPieces, burstPuffs, fireLight, fireRadius} from '../dist/burst-fx.js';
import {FxParticles} from '../dist/fx-particles.js';

const event = (effect = 'fuel-burst') => ({effect, time: 10, fuel: effect === 'fuel-burst' ? 1800 : 0});
const burst = more => ({
  at: new T.Vector3(0, 600, 0),
  velocity: new T.Vector3(),
  fuel: 1800,
  reach: 2,
  girth: 1,
  thick: 1,
  up: new T.Vector3(0, 1, 0),
  height: 500,
  colors: [new T.Color('red')],
  share: 1,
  ...more
});
const puffs = (tier, b) => {
  const p = new FxParticles(2048);
  burstPuffs(p, tier, b);
  const d = p.mesh.geometry.getAttribute('aStart').data.array,
    all = [];
  for (let i = 0; i < 2048 && d[24 * i + 3] < 1e8; i++) all.push(d.slice(24 * i, 24 * i + 24));
  p.dispose();
  return all;
};
const still = new T.Vector3();

test('the light of a failure lasts as long as its fire; a dry part gives none', () => {
  assert.equal(failureEnvelope(event(), 10.2).alive, true);
  assert.equal(failureEnvelope(event(), 9.9).alive, false);
  assert.equal(failureEnvelope(event(), 19).alive, false);
  assert.equal(failureEnvelope(event('fragments'), 10.1).flash, 0);
  assert.equal(failureEnvelope(event('fragments'), 10.5).smoke, 0);
  assert.equal(fireLight(0, 0), 0);
  assert.ok(fireLight(1800, 0) > 5 * fireLight(1800, 0.2), 'a flash of a picture or two');
  assert.ok(fireRadius(20000) > 1.8 * fireRadius(1800) && fireRadius(1e9) < 50);
});

test('a burst is fire that turns to smoke in air, a cloud that is soon gone in none, and costs less on a phone', () => {
  const air = puffs('high', burst({})),
    none = puffs('high', burst({thick: 0}));
  assert.ok(
    air.some(p => p[23] > 0 && p[15] > 0.8 && p[10] > 3),
    'burning gas with soot in it'
  );
  assert.ok(
    none.every(p => p[23] <= 0 && p[10] < 2.1),
    'without air nothing burns and nothing hangs'
  );
  assert.ok(puffs('medium', burst({})).length < 0.75 * air.length);
  assert.ok(puffs('high', burst({share: 0.25})).length < 0.6 * air.length, 'many at once share');
  const dry = puffs('high', burst({fuel: 0}));
  assert.ok(dry.length > 0 && dry.length < 0.4 * air.length && dry.every(p => p[23] <= 0));
  const count = p => p.filter(q => q[23] === 0 && q[15] === Math.fround(0.55)).length;
  assert.ok(count(puffs('high', burst({height: 2}))) > 10, 'dust off the ground');
  assert.equal(count(air), 0);
});

test('pieces stand still with the clock, come to rest on the ground, are bounded, and go', () => {
  const pieces = new BurstPieces('high'),
    where = () => {
      const m = new T.Matrix4(),
        all = [];
      for (const mesh of pieces.group.children)
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m);
          all.push(new T.Vector3().setFromMatrixPosition(m).add(pieces.group.position));
        }
      return all;
    };
  pieces.add(burst({at: new T.Vector3(0, 630, 0), height: 30}), 9.8);
  assert.ok(pieces.count > 10);
  pieces.update(0.5, still, null);
  const then = where();
  pieces.update(0, still, null);
  assert.deepEqual(where(), then);
  pieces.update(5, still, null);
  for (const p of where()) assert.ok(p.y > 600, `${p.y}`);
  assert.ok(where().filter(p => p.y < 600.1).length > 3, 'some lie on the ground');
  for (let i = 0; i < 40; i++) pieces.add(burst({}), 9.8);
  assert.ok(pieces.count <= 190);
  pieces.update(12, still, null);
  assert.equal(pieces.count, 0);
});
