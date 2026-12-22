// Whole flights by the autopilots, frame by frame as the page runs them (tools/auto-warp-flight.mjs), with
// automatic time warp on and off: the result must be the same and no phase may start late.
import test from 'node:test';
import assert from 'node:assert/strict';
import {burnFlight, ascentFlight, moonTransferFlight} from '../tools/auto-warp-flight.mjs';
import {WARP_LEAD} from '../dist/maneuver-warp.js';

test('a burn 15 minutes ahead: warped to the alignment lead, started on time, same orbit and fuel', t => {
  const off = burnFlight({autoWarp: false, ahead: 900}),
    on = burnFlight({autoWarp: true, ahead: 900});
  t.diagnostic(
    JSON.stringify({
      realOff: off.real,
      realOn: on.real,
      late: [off.late, on.late],
      periapsis: [off.orbit.periapsis, on.orbit.periapsis],
      apoapsis: [off.orbit.apoapsis, on.orbit.apoapsis],
      fuel: [off.fuel, on.fuel],
      warps: on.log.map(e => e.warp)
    })
  );
  assert.equal(off.maxWarp, 1, 'switched off, the warp is never raised');
  assert.equal(off.state, 'complete', off.message);
  assert.equal(on.state, 'complete', on.message);
  assert.equal(on.maxWarp, 1000);
  assert.equal(on.warp, 1);
  // The burn starts at the same step as without warp, on its planned time.
  assert.ok(on.late >= 0 && on.late < 0.02);
  assert.ok(Math.abs(on.burnStart - off.burnStart) < 1e-6);
  assert.ok(Math.abs(on.orbit.periapsis - off.orbit.periapsis) < 1);
  assert.ok(Math.abs(on.orbit.apoapsis - off.orbit.apoapsis) < 1);
  assert.ok(Math.abs(on.fuel - off.fuel) < 1e-9);
  assert.ok(on.remaining < 0.5);
  // While the attitude settles only stepped time passes; on rails only once it is set. Every level above
  // 4× ended before the alignment lead, and from the rails on the levels only step down.
  const rails = on.log.findIndex(e => e.warp > 50);
  assert.ok(on.log.slice(0, rails).every(e => e.warp <= 50));
  const raised = on.log.slice(rails).map(e => e.warp);
  assert.deepEqual(
    raised,
    [...raised].sort((a, b) => b - a)
  );
  for (let i = 0; i < on.log.length - 1; i++)
    if (on.log[i].warp > 4) assert.ok(on.log[i + 1].time <= on.planned - WARP_LEAD + 1e-6);
  assert.ok(on.log.every(e => e.warp === 1 || /^自動運転が加速中 · 点火まで/.test(e.status)));
  assert.ok(on.real < off.real / 5, `${on.real} s against ${off.real} s`);
});
test('a change of the warp by hand during the wait is kept until the burn', () => {
  // The player returns to 1× three seconds after the warp was raised, then selects 4×.
  let raisedAt = null;
  const flown = burnFlight({
    autoWarp: true,
    ahead: 400,
    manual: (frame, warp) => {
      if (raisedAt === null && warp > 1) raisedAt = frame;
      if (raisedAt !== null && frame === raisedAt + 180) return 1;
      if (raisedAt !== null && frame === raisedAt + 600) return 4;
    }
  });
  assert.equal(flown.state, 'complete', flown.message);
  const after = flown.log.filter(e => e.real > (raisedAt + 180) / 60 - 1e-9).map(e => e.warp);
  assert.deepEqual(after, [1, 4, 1], 'only the warps chosen by hand, and the stop before the burn');
  assert.ok(flown.late >= 0 && flown.late < 0.02);
});
test('the orbital ascent: the coast to the apoapsis at up to 50×, and the very same orbit', t => {
  const off = ascentFlight({autoWarp: false}),
    on = ascentFlight({autoWarp: true});
  t.diagnostic(JSON.stringify({realOff: off.real, realOn: on.real, orbit: on.orbit, log: on.log}));
  assert.equal(on.state, 'complete', on.message);
  assert.equal(off.maxWarp, 1);
  assert.equal(on.maxWarp, 50, 'inside an ascent never on rails');
  // The circularisation starts within a step of its time.
  assert.ok(Math.abs(on.circular.start - off.circular.start) < 1e-9);
  // Stepped warp runs the same steps with the pilot in every one: nothing differs at all.
  assert.deepEqual(on.orbit, off.orbit);
  assert.equal(on.fuel, off.fuel);
  assert.equal(on.universalTime, off.universalTime);
  assert.ok(on.log.every(e => e.warp === 1 || /^自動運転が加速中 · 円軌道化噴射まで/.test(e.status)));
  assert.equal(on.warp, 1);
  assert.ok(on.real < off.real - 60);
});
test('a heavy stack that swings about the burn direction goes on rails once, not at every pass', t => {
  const flown = moonTransferFlight({autoWarp: true, delay: 1.55});
  t.diagnostic(JSON.stringify({real: flown.real, late: flown.late, warps: flown.log.map(e => e.warp)}));
  assert.equal(flown.state, 'complete', flown.message);
  assert.deepEqual(
    flown.log.map(e => e.warp).filter(w => w !== 1),
    [50, 1000, 100, 50, 10, 4, 2],
    'settling at 50×, one run on rails, then stepping down'
  );
  assert.ok(flown.late >= 0 && flown.late < 0.02);
  assert.ok(Math.abs(flown.moonPeriapsis - flown.predicted) < 5000);
});
test('beside the stage it dropped a craft waits at 50×: refused rails neither stop time nor flicker', t => {
  const on = burnFlight({autoWarp: true, craft: 'launcher', stages: 2, ahead: 600});
  t.diagnostic(JSON.stringify({real: on.real, late: on.late, warps: on.log.map(e => e.warp)}));
  assert.equal(on.state, 'complete', on.message);
  assert.ok(on.real < 100, `${on.real} s`);
  assert.ok(on.log.length < 30, `${on.log.length} changes`);
  assert.ok(on.late >= 0 && on.late < 0.02);
});
