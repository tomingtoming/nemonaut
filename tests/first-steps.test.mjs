import test from 'node:test';
import assert from 'node:assert/strict';
import {isFirstVisit, ignitionHint, FIRST_STEPS} from '../dist/first-steps.js';

test('the first-visit path shows only before anything is flown, held or saved', () => {
  assert.equal(isFirstVisit({}), true);
  assert.equal(isFirstVisit({historyCount: 0, vesselCount: 0, designCount: 0}), true);
  assert.equal(isFirstVisit({historyCount: 1}), false);
  assert.equal(isFirstVisit({vesselCount: 1}), false);
  assert.equal(isFirstVisit({designCount: 2}), false);
  assert.equal(FIRST_STEPS.length, 3);
});
test('the first ignition at zero throttle says how to throttle up', () => {
  assert.match(ignitionHint({firstStage: true, throttle: 0}), /Z/);
  assert.equal(ignitionHint({firstStage: true, throttle: 1}), '', 'throttle already up');
  assert.equal(
    ignitionHint({firstStage: false, throttle: 0}),
    '',
    'later stages at zero throttle are normal (planned burns)'
  );
});
test('on touch the ignition hint names the on-screen buttons, not keys', () => {
  const hint = ignitionHint({firstStage: true, throttle: 0, touch: true});
  assert.doesNotMatch(hint, /Z|X/);
  assert.match(hint, /全推力/);
  assert.equal(ignitionHint({firstStage: true, throttle: 1, touch: true}), '');
});
test('a craft without a thrust part gets no throttle hint after Space', () => {
  assert.equal(ignitionHint({firstStage: true, throttle: 0, thrust: false}), '');
  assert.equal(ignitionHint({firstStage: true, throttle: 0, touch: true, thrust: false}), '');
  assert.match(ignitionHint({firstStage: true, throttle: 0, thrust: true}), /Z/);
});
test('the start keeps the wheel brake on and says how to release it', async () => {
  assert.match(ignitionHint({firstStage: true, throttle: 0, braked: true}), /Bで解除/);
  assert.match(ignitionHint({firstStage: true, throttle: 1, braked: true}), /^ブレーキ中です。Bで解除$/);
  assert.match(ignitionHint({firstStage: true, throttle: 1, braked: true, touch: true}), /BRAKE/);
  assert.equal(ignitionHint({firstStage: false, throttle: 1, braked: true}), '');
  const {Flight} = await import('../dist/core.js');
  const {preset} = await import('../dist/catalog.js');
  const kept = new Flight(preset('plane'), 'runway');
  const released = new Flight(preset('plane'), 'runway');
  try {
    kept.stageNext({keepBrake: true});
    released.stageNext();
    assert.equal(kept.brake, true, "the player's Space keeps the brake (B toggles it)");
    assert.equal(released.brake, false, 'scripted starts still release it');
  } finally {
    kept.dispose();
    released.dispose();
  }
});
