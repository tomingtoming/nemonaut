import test from 'node:test';
import assert from 'node:assert/strict';
import {audioSettings, blastSound, soundState} from '../dist/game-audio.js';
test('invalid saved sound settings recover and clamp independently', () => {
  assert.deepEqual(audioSettings(null), {music: 0.28, effects: 0.55, muted: false});
  assert.deepEqual(audioSettings({music: 2, effects: -1, muted: true}), {music: 1, effects: 0, muted: true});
  assert.deepEqual(audioSettings({music: 'loud', effects: NaN}), audioSettings());
});
test('engine and RCS audio follow produced forces, not throttle commands', () => {
  const f = {throttle: 1, lastThrust: 0, rcsJets: [], orbit: {altitude: 80000}};
  assert.deepEqual(soundState(f), {scene: 'space', thrust: 0, rolling: 0, jets: 0, crashed: false});
  f.lastThrust = 45000;
  f.rcsJets = [{level: 0.5}];
  assert.equal(soundState(f).thrust, 0.5);
  assert.equal(soundState(f).jets, 1);
  f.crashed = true;
  assert.equal(soundState(f).thrust, 0);
  assert.equal(soundState(f).jets, 0);
  assert.equal(soundState(null, true).scene, 'center');
  assert.equal(soundState(null).scene, 'workshop');
  f.orbit.altitude = 100;
  assert.equal(soundState(f).scene, 'flight');
});
test('a burst sounds deeper and longer the more fuel, late and dull from afar, and is a knock without air', () => {
  const small = blastSound(100, 30, 1.2),
    large = blastSound(15000, 30, 1.2),
    far = blastSound(15000, 700, 1.2),
    none = blastSound(15000, 30, 0);
  assert.ok(large.level > small.level && large.seconds > small.seconds && large.bright < small.bright);
  assert.ok(far.level < large.level && far.bright < large.bright && far.delay > 1.5);
  assert.ok(none.bright < 300 && none.delay === 0 && none.level < 0.4 * large.level);
});
