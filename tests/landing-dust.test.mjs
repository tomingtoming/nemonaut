// The dust of a landing: raised once by a touch on loose ground, more by a harder one, none where a craft already stood.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
const {landingDust, sweptDust, standing, footRadius} = await import('../dist/landing-dust.js'),
  {part} = await import('../dist/catalog.js');

const probe = () => ({
  parts: [part('probeDeep', [0, 2, 0])],
  crashed: false,
  landedTime: 0,
  pos: new T.Vector3(0, 100, 0),
  world: {collisionRadius: () => 1}
});
const place = (fall, colour = [0.4, 0.3, 0.2]) => ({
  dt: 1 / 60,
  steady: true,
  relative: new T.Vector3(0, -fall, 0),
  up: new T.Vector3(0, 1, 0),
  height: 0.6,
  thick: 5,
  colour
});
const sink = () => {
  const list = [];
  return {list, spawn: p => list.push([...p.position.toArray(), ...p.velocity.toArray(), p.life, p.endSize])};
};
const land = (fall, colour) => {
  const f = probe(),
    out = sink();
  for (let i = 0; i < 3; i++) landingDust(out, 'high', f, place(fall, colour));
  f.landedTime = 0.02;
  let first = landingDust(out, 'high', f, place(0, colour));
  for (let i = 0; i < 600; i++) {
    f.landedTime += 1 / 60;
    first += landingDust(out, 'high', f, place(0, colour));
  }
  return {raised: first, list: out.list};
};

test('a touch raises dust once, a harder one more, and it settles', () => {
  const soft = land(1),
    hard = land(7);
  assert.ok(soft.raised > 0 && hard.raised > soft.raised, `${soft.raised} ${hard.raised}`);
  assert.equal(hard.raised, hard.list.length);
  assert.ok(hard.list.every(p => p.every(Number.isFinite)));
  assert.equal(standing.settled, 1);
});
test('none on ground where nothing is loose, none by a touch too gentle to feel', () => {
  assert.equal(land(5, null).raised, 0);
  assert.equal(land(0.2).raised, 0);
});
test('a craft that is found standing has its dust about it and raises none', () => {
  const f = probe(),
    out = sink();
  f.landedTime = 5;
  assert.equal(landingDust(out, 'low', f, place(3)), 0);
  assert.equal(standing.settled, 1);
});
test('the probe stands on a foot, a craft on two feet on none', () => {
  assert.ok(footRadius(probe().parts) > 0.3);
  assert.equal(footRadius([part('probeDeep', [-2, 2, 0]), part('probeDeep', [2, 2, 0])]), 0);
});
test('without air the exhaust sweeps grains out flat, only near the ground, and leaves no cloud', () => {
  const up = new T.Vector3(0, 1, 0),
    sweep = height => {
      const list = [],
        out = {spawn: p => list.push({...p, position: p.position.clone(), velocity: p.velocity.clone()})};
      for (let i = 0; i < 60; i++)
        sweptDust(out, 'high', {
          dt: 1 / 60,
          up,
          nozzle: new T.Vector3(0, height, 0),
          height,
          thrust: 6e4,
          colour: [0.2, 0.2, 0.2],
          light: 1
        });
      return list;
    };
  assert.equal(sweep(20).length, 0);
  const low = sweep(1.5);
  assert.ok(low.length > 100 && sweep(6).length < low.length);
  for (const p of low) {
    assert.ok(p.velocity.y >= 0 && p.velocity.y < 0.12 * Math.hypot(p.velocity.x, p.velocity.z));
    assert.ok(p.position.y > 0 && p.position.y < 0.3 && p.life < 1 && p.opacity === 0 && p.buoyancy === 0);
  }
});
