import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {sunward} from '../dist/celestial.js';
import {Flight} from '../dist/core.js';
import {foldsUp} from '../dist/solar-wings.js';
import {preset} from '../dist/catalog.js';
import {drainText, powerReport} from '../dist/power-report.js';
import {readAttitude} from '../dist/attitude-state.js';
import {flightAlerts} from '../dist/flight-prompt.js';
const SUN_DIRECTION = sunward();
const sum = (lines, key) => lines.reduce((s, l) => s + l[key], 0);
for (const kind of ['atlas', 'orbiter', 'lunar-expedition', 'orbital-tug', 'launcher'])
  test('the parts add up to the electricity the physics used and made: ' + kind, () => {
    const f = new Flight(preset(kind), 'orbit');
    try {
      f.sasMode = 'retrograde';
      for (let i = 0; i < 20; i++) f.step(1 / 60, {});
      const r = powerReport(f),
        {generation, consumption} = f.telemetry.power;
      assert.ok(Math.abs(sum(r.uses, 'rate') - consumption) < 0.02 * (1 + consumption), 'consumption');
      assert.ok(Math.abs(sum(r.sources, 'rate') - generation) < 0.02 * (1 + generation), 'generation');
    } finally {
      f.dispose();
    }
  });
test('why nothing comes in: no panels, shadow, edge-on', () => {
  const f = new Flight(preset('atlas'), 'orbit');
  try {
    f.step(1 / 60, {});
    const panel = f.parts.find(p => p.type.startsWith('solar')),
      normal = new T.Vector3(0, 0, 1).applyEuler(new T.Euler(...panel.r));
    f.telemetry.power.eclipse = false;
    f.q.setFromUnitVectors(normal, SUN_DIRECTION);
    assert.equal(powerReport(f).sun, 'lit');
    // The wing follows the sun about its boom: from behind it is lit as well, and only end on it is not.
    f.q.setFromUnitVectors(normal, SUN_DIRECTION.clone().negate());
    assert.equal(powerReport(f).sun, 'lit');
    f.q.setFromUnitVectors(new T.Vector3(1, 0, 0).applyEuler(new T.Euler(...panel.r)), SUN_DIRECTION);
    assert.equal(powerReport(f).sun, 'edge');
    assert.match(
      drainText(powerReport(f), 0, false),
      /ホイールが使用 · 発電なし（パネルが太陽を向いていない）/
    );
    f.telemetry.power.eclipse = true;
    assert.match(drainText(powerReport(f), 0, false), /日陰/);
    f.parts = f.parts.filter(p => p !== panel && !p.type.startsWith('solar'));
    assert.match(drainText(powerReport(f), 0, true), /パネル未装備/);
  } finally {
    f.dispose();
  }
});
test('the reason comes while minutes are left, and holds still at the edge', () => {
  // (Its wings folded: open they follow the sun and carry the wheels.)
  const f = new Flight(
    preset('atlas').map(p => (foldsUp(p.type) ? {...p, solarOpen: false} : p)),
    'orbit'
  );
  try {
    f.sasMode = 'retrograde';
    let first = null;
    for (let i = 0; i < 60 * 60 && !first; i++) {
      f.step(1 / 60, {});
      if (i % 15 === 0) {
        const {battery} = readAttitude(f, {manual: false, rails: false});
        if (battery.draining) first = battery;
      }
    }
    assert.ok(first && first.left > 90 && first.left < 300, JSON.stringify(first));
  } finally {
    f.dispose();
  }
  const base = {
    started: true,
    landed: false,
    crashed: false,
    thrust: false,
    fuelRatio: 1,
    heat: 'ok',
    stalled: false
  };
  assert.deepEqual(flightAlerts({...base, battery: null, drain: '電力：x'}), [
    {level: 'warn', text: '電力：x'}
  ]);
  assert.deepEqual(
    flightAlerts({
      ...base,
      battery: {empty: false, low: true, stored: 20, capacity: 200},
      drain: '電力：x'
    }).map(a => a.text),
    ['電力 10% · x'],
    'one chip on a phone'
  );
});
