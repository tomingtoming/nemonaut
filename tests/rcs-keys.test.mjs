// H and N: parachutes and spoilers in the air, ahead and back with the RCS on outside it, and named as what they do.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {BODIES, MOON, PRIMARY, SUN} from '../dist/bodies.js';
import {bodyState, bodyUp} from '../dist/celestial.js';
import {manualTranslation} from '../dist/flight-input.js';
import {
  chuteLetter,
  keyFree,
  pushesAhead,
  pushHelp,
  pushKeys,
  rcsState,
  spoilerLetter
} from '../dist/rcs-keys.js';
import {vesselControls} from '../dist/vessel-controls.js';
import {isPilotKey} from '../dist/docking-ui.js';

const thruster = {type: 'rcs'},
  over = (body, altitude) => {
    const at = bodyState(body, 0).position;
    return at.clone().addScaledVector(bodyUp(at.clone().setX(at.x + 1), 0, body), body.radius + altitude);
  },
  vessel = (body, altitude, more = {}) => ({
    rcsEnabled: true,
    parts: [thruster],
    pos: over(body, altitude),
    universalTime: 0,
    ...more
  });
test('H and N push the craft only with the RCS on and outside the air', () => {
  const ahead = (...args) => pushesAhead(rcsState(vessel(...args)));
  assert.equal(ahead(PRIMARY, PRIMARY.atmosphereTop + 1000), true);
  assert.equal(ahead(PRIMARY, PRIMARY.atmosphereTop - 1000), false);
  assert.equal(ahead(PRIMARY, 100), false);
  assert.equal(ahead(PRIMARY, 200000, {rcsEnabled: false}), false);
  // Without thrusters the switch moves nothing: H stays the parachutes'.
  assert.equal(ahead(PRIMARY, 200000, {parts: [{type: 'capsule'}]}), false);
  assert.equal(ahead(MOON, 10), true, 'no air at the ground of a moon');
  for (const b of BODIES.filter(b => b !== SUN))
    assert.equal(ahead(b, 500), !b.atmosphereTop, 'just over ' + b.name);
});
test('one key never does both', () => {
  for (const on of [true, false])
    for (const clear of [true, false]) {
      const s = {on, clear};
      for (const code of ['KeyH', 'KeyN']) {
        assert.equal(keyFree(code, s), !(on && clear));
        const {portForward, translateZ} = manualTranslation(new Set([code]), false, 1, undefined, {
          ahead: pushesAhead(s)
        });
        assert.equal(portForward !== 0 && translateZ !== 0, on && clear);
        assert.equal(isPilotKey(code, pushesAhead(s)), on && clear, 'ends the automatic docking');
      }
      assert.equal(keyFree('KeyG', s), true);
      // The buttons of the touch pad mean one thing everywhere.
      assert.equal(
        manualTranslation(new Set(['RcsAhead']), false, 1, undefined, {ahead: pushesAhead(s)}).portForward,
        1
      );
    }
  for (const code of ['KeyJ', 'KeyL', 'KeyK', 'KeyI', 'RcsAhead', 'RcsBack'])
    assert.equal(isPilotKey(code, false), true);
  for (const code of ['KeyU', 'KeyO', 'KeyM', 'KeyV']) assert.equal(isPilotKey(code, true), false);
});
test('what names a key names the one that works now', () => {
  const out = {on: true, clear: true},
    air = {on: true, clear: false},
    off = {on: false, clear: true};
  assert.deepEqual([out, air, off].map(pushKeys), ['H/N · J/L · K/I', 'J/L · K/I', 'R → H/N · J/L · K/I']);
  assert.deepEqual([out, air, off].map(chuteLetter), ['', 'H', 'H']);
  assert.deepEqual([out, air, off].map(spoilerLetter), ['', 'N', 'N']);
  assert.match(pushHelp(out, false), /H\/N 前後/);
  assert.match(pushHelp(out, true), /H\/N 接近・離脱/);
  assert.match(pushHelp(air, false), /H\/N は大気の外で/);
  assert.match(pushHelp(off, false), /RでRCSを入れてから/);
  const parts = [...preset('rcs'), {id: 'chute', type: 'parachute', parent: null, stage: 0}],
    how = (rcs, action) => vesselControls(parts, {rcs}).find(r => r.action === action).how;
  assert.equal(how(out, 'パラシュート待機'), '「パラシュート待機」ボタン');
  assert.equal(how(air, 'パラシュート待機'), 'H');
  assert.equal(how(off, 'パラシュート待機'), 'H');
  assert.equal(how(air, 'RCSで平行移動'), 'J/L · K/I');
});
test('a real flight changes over at the edge of the air', () => {
  const f = new Flight(preset('rcs'), 'orbit');
  try {
    assert.equal(pushesAhead(rcsState(f)), false);
    f.rcsEnabled = true;
    assert.equal(pushesAhead(rcsState(f)), true);
    f.pos.addScaledVector(bodyUp(f.pos, f.universalTime), -50000);
    assert.equal(pushesAhead(rcsState(f)), false);
  } finally {
    f.dispose();
  }
});
