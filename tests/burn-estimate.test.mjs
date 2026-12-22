import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {AscentSession} from '../dist/ascent-session.js';
import {INSERTION_LAW} from '../dist/ascent-prototype.js';
import {insertionNumbers} from '../dist/ascent-status.js';
import {nodeTiming} from '../dist/node-timing.js';
import {burnStages, guidedBurn, stagedBurnTime} from '../dist/burn-estimate.js';
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} against ${b}`);
test('a burn that empties its stage goes on with the thrust and mass of the next', () => {
  const stages = [
    {dv: 600, acceleration: 30, exhaust: 3000},
    {dv: 2000, acceleration: 10, exhaust: 3000}
  ];
  const first = 100 * (1 - Math.exp(-600 / 3000)),
    second = 300 * (1 - Math.exp(-400 / 3000));
  near(stagedBurnTime(stages, 1000), first + second, 1e-9, 'time');
  near(stagedBurnTime(stages, 300), 100 * (1 - Math.exp(-0.1)), 1e-9, 'one stage');
  assert.equal(stagedBurnTime(stages, 2700), null, 'more than aboard');
  // Without easing off the guided burn is the same burn, within its step.
  const plain = {limit: Infinity, floor: Infinity, constant: 1};
  near(guidedBurn(stages, 1000, plain).duration, first + second, 0.2, 'guided');
  assert.ok(
    guidedBurn(stages, 1000, plain).centre < (first + second) / 2,
    'the strong stage first: the middle of the impulse comes before half the time'
  );
  assert.equal(guidedBurn(stages, 2700, plain), null);
  assert.ok(guidedBurn(stages, 1000, INSERTION_LAW).duration > first + second, 'the end is flown throttled');
});
// The stage runs dry in the burn (lunar-expedition), a heavy single-stage burn, and drop tanks (asparagus).
for (const [kind, altitude] of [
  ['lunar-expedition', 100000],
  ['atlas', 250000],
  ['asparagus', 100000]
])
  test(`the circularisation takes the time the readouts say: ${kind} to ${altitude / 1000} km`, () => {
    const f = new Flight(preset(kind), 'land'),
      s = new AscentSession();
    try {
      s.start(f, {altitude});
      let told = NaN,
        row = NaN,
        lit = NaN;
      for (let i = 0; i < 120 * 600 && s.owner; i++) {
        s.step(f, 1 / 120);
        if (Number.isNaN(lit) && s.pilot?.phase === '円軌道化' && s.pilot.ignitionIn === 0) {
          lit = f.time;
          told = s.pilot.nextIn;
          row = insertionNumbers(f, s.pilot.burnAcceleration).circularBurn;
        }
        f.step(1 / 120);
      }
      assert.equal(s.state, 'complete', s.message);
      near(told, f.time - lit, 1.5, 'time to the cut-off');
      near(row, f.time - lit, 3, 'burn time row');
      assert.ok(f.orbit.periapsis > altitude - 2000 && f.orbit.apoapsis < altitude + 2000);
      assert.ok(burnStages(f).length >= 1);
    } finally {
      f.dispose();
    }
  });
test('a plan longer than its stage tells the time through the next one, and a plan cut off half way has no ignition to miss', () => {
  const f = new Flight(preset('lunar-expedition'), 'orbit');
  try {
    f.stageNext();
    const [first] = burnStages(f),
      dv = first.dv + 300,
      node = {
        universalTime: 1000,
        time: 1000,
        impulse: [dv, 0, 0],
        remaining: [dv, 0, 0],
        complete: false
      };
    f.maneuver = node;
    const t = nodeTiming(f);
    assert.deepEqual([t.enough, t.staged, t.overdue], [false, true, false]);
    near(t.burnTime, stagedBurnTime(burnStages(f), dv), 1e-6, 'both stages');
    f.maneuver = {...node, universalTime: f.universalTime - 40, impulse: [100, 0, 0], remaining: [100, 0, 0]};
    assert.equal(nodeTiming(f).overdue, true, 'untouched and late');
    f.maneuver = {...f.maneuver, remaining: [60, 0, 0]};
    assert.equal(nodeTiming(f).overdue, false, 'burnt in part');
  } finally {
    f.dispose();
  }
});
