import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {AscentSession} from '../dist/ascent-session.js';
import {ascentReadout} from '../dist/ascent-status.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {timeToApsis} from '../dist/ascent-prototype.js';
const STEP = 1 / 60,
  DEG = 180 / Math.PI;
/** A flight with its ascent, and the player's way to interrupt it. */
function ascent(kind, altitude = 90000) {
  const f = new Flight(preset(kind), 'land'),
    s = new AscentSession(),
    run = (seconds, until = () => false, input = {}) => {
      for (let t = 0; t < seconds && !until(); t += STEP) {
        if (s.owner) s.step(f, STEP, Object.keys(input).length > 0);
        f.step(STEP, input);
      }
    },
    start = to => s.start(f, {altitude: to, inclination: 0});
  start(altitude);
  return {f, s, run, start};
}
const charge = f => [...f.charge.values()].reduce((a, b) => a + b, 0);
test('stopped, turned by hand and engaged again low down, a heavy stack does not tumble after its boosters', () => {
  const {f, s, run, start} = ascent('asparagus');
  try {
    // The flight of a blind play-through: the nose thrown over at 7 km, taken back at 9.6 km.
    run(300, () => f.orbit?.altitude > 6050);
    s.stop();
    run(1.5);
    f.throttle = 1;
    run(1.5);
    run(2.5, undefined, {pitch: 1});
    run(6.5);
    run(0.9, undefined, {pitch: -1});
    run(3.4);
    start(90000);
    let off = 0,
      spin = 0;
    run(900, () => {
      if (s.pilot?.insertion === 'coast') {
        off = Math.max(off, new Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(s.pilot.command) * DEG);
        spin = Math.max(spin, f.omega.length() * DEG);
      }
      return !s.owner;
    });
    assert.equal(s.state, 'complete', s.message);
    // It was 180° and 14°/s.
    assert.ok(off < 60, 'off ' + off);
    assert.ok(spin < 4, 'spin ' + spin);
  } finally {
    f.dispose();
  }
});
test('engaged again about the apoapsis the ascent circularises, says so, and rests afterwards', () => {
  for (const kind of ['asparagus', 'lunar-expedition', 'launcher'])
    for (const [burnt, wait] of [
      [5, 0],
      [5, Infinity],
      [25, 0]
    ]) {
      const {f, s, run, start} = ascent(kind),
        name = `${kind}, ${burnt} s burnt, ${wait ? 'at' : 'before'} the apoapsis`;
      try {
        let burning = 0;
        run(900, () => {
          if (s.pilot?.insertion === 'circularise' && f.throttle > 0.3) burning += STEP;
          return burning > burnt || !s.owner;
        });
        // A strong stage is done sooner.
        if (!s.owner) continue;
        s.stop();
        run(wait ? 300 : 0, () => f.orbit.vertical <= 0);
        // Still well below the top: the apoapsis is raised first, and the readout says that.
        if (f.orbit.vertical > 0 && timeToApsis(f.orbit, false) > 12) continue;
        start(90000);
        const told = [];
        run(1600, () => {
          if (!s.owner) return true;
          const {phase, next} = ascentReadout(s.pilot, f, 90000),
            seconds = /^噴射終了まで (\d+)分 (\d+)秒/.exec(next);
          told.push({t: f.time, phase, left: seconds ? +seconds[1] * 60 + +seconds[2] : null});
          return false;
        });
        assert.equal(s.state, 'complete', name);
        // A burn joined late may leave the periapsis a little low: the next pass lifts it.
        const rest = told.findIndex(
            (x, i) => i && told[i - 1].phase === '円軌道化' && x.phase.startsWith('遠点へ')
          ),
          end = rest < 0 ? f.time : told[rest].t;
        assert.ok(!told.some(x => x.phase.startsWith('遠点上昇')), name + ' says it raises the apoapsis');
        for (const x of told.filter(x => x.t < end && x.left !== null && x.phase === '円軌道化'))
          assert.ok(
            Math.abs(x.t + x.left - end) < 12,
            `${name}: ${x.left} s told ${end - x.t} s before the end`
          );
        run(30);
        const kept = charge(f);
        run(120);
        assert.ok(kept - charge(f) < 1, name + ' goes on using ' + (kept - charge(f)) + ' EC');
      } finally {
        f.dispose();
      }
    }
});
test('a lower target near the apoapsis is reached by two burns, not by falling back into the air', () => {
  for (const kind of ['launcher', 'asparagus']) {
    const {f, s, run, start} = ascent(kind);
    try {
      run(900, () => s.pilot?.insertion === 'circularise' && f.throttle > 0.3);
      s.stop();
      run(300, () => f.orbit.vertical <= 0);
      start(82800);
      let lowest = Infinity;
      run(2600, () => {
        lowest = Math.min(lowest, f.orbit.altitude);
        return !s.owner;
      });
      assert.equal(s.state, 'complete', kind + ': ' + s.message);
      assert.ok(lowest > 78000, kind + ' sank to ' + lowest);
      assert.ok(f.orbit.apoapsis < 84900 && f.orbit.periapsis > 80700, kind);
    } finally {
      f.dispose();
    }
  }
});
