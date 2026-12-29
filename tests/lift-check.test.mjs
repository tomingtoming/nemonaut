// On the pad with the engines burning: told that the thrust does not carry the weight, or that the throttle does it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {Flight} from '../dist/core.js';
import {heldByWeight} from '../dist/lift-check.js';
import {situation} from '../dist/flight-situation.js';
import {guidePrompt} from '../dist/flight-guide.js';

test('weak engines, a throttle half open, and a craft that lifts', () => {
  const run = (throttle, weak) => {
    const f = new Flight(
      preset('first-rocket').map(p => (weak && spec(p).thrust ? {...p, thrustLimit: 0.5} : p)),
      'land'
    );
    try {
      for (let i = 0; i < 60; i++) f.step(1 / 60);
      f.throttle = throttle;
      f.stageNext();
      for (let i = 0; i < 120; i++) f.step(1 / 60);
      return [heldByWeight(f), situation(f)];
    } finally {
      f.dispose();
    }
  };
  assert.deepEqual(run(1), [null, '']);
  const [held, word] = run(0.4);
  assert.ok(held.share > 0.2 && held.share < 1, JSON.stringify(held));
  assert.equal(held.full, false);
  assert.equal(word, '噴射中 · まだ地上');
  const [weak] = run(1, true);
  assert.ok(weak.full && weak.share < 1, JSON.stringify(weak));
});
test('the hint says why, and what helps', () => {
  const i = {
    ...{rocket: true, aircraft: false, fromHome: true, started: true, controllable: true, onGround: true},
    ...{crashed: false, piloted: false, thrusting: true, throttled: false, touch: false, nextStage: []}
  };
  assert.equal(guidePrompt(i), null);
  const heavy = guidePrompt({...i, tooHeavy: {share: 0.846, full: true}});
  assert.equal(heavy.level, 'warn');
  assert.match(heavy.text, /0\.84 倍 · 上げたいなら/);
  assert.equal(guidePrompt({...i, tooHeavy: {share: 0.6, full: false}}).key, 'Z');
});
