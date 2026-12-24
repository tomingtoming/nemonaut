import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {preset} from '../dist/catalog.js';
import {PRIMARY} from '../dist/celestial.js';
import {Flight} from '../dist/core.js';
import {setGear} from '../dist/landing-gear.js';
import {
  fixedToInertial,
  launchSiteOrientation,
  surfaceAngularVelocity,
  surfaceVelocity
} from '../dist/surface-frame.js';
import {ReturnSession} from '../dist/return-session.js';
import {ReturnPilot, approachSpeedLimit} from '../dist/runway-return-pilot.js';
import {landingFixture} from '../tools/landing-profile.mjs';
import {landingPlanContext} from '../dist/landing-plan-client.js';
import {LandingPrototype} from '../dist/landing-prototype.js';
/** The sport jet 9 km from the runway at 240 m/s and 1270 m, flying away from it. */
function fastJet() {
  const f = new Flight(preset('sport-jet'), 'runway', 161700),
    turn = (327 * Math.PI) / 180,
    height = PRIMARY.radius + 1270,
    up = new T.Vector3(-5000, height, 7300).normalize(),
    ahead = new T.Vector3(Math.cos(turn), 0, Math.sin(turn)).addScaledVector(up, -1e-9);
  ahead.addScaledVector(up, -ahead.dot(up)).normalize();
  const site = launchSiteOrientation('runway'),
    place = v => fixedToInertial(v.clone().applyQuaternion(site), f.universalTime);
  const middle = place(new T.Vector3()),
    nose = place(ahead).sub(middle),
    top = place(up).sub(middle);
  f.stageNext();
  setGear(f, false);
  f.q
    .setFromRotationMatrix(new T.Matrix4().makeBasis(top.clone().cross(nose), top, nose))
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -0.03));
  f.pos.copy(place(up.clone().multiplyScalar(height)));
  f.vel.copy(surfaceVelocity(f.pos, f.universalTime)).addScaledVector(nose, 240);
  f.omega.copy(surfaceAngularVelocity());
  f.landed = false;
  f.sas = true;
  f.sasMode = 'hold';
  f.holdQ = f.q.clone();
  f.throttle = 0.3;
  for (let i = 0; i < 3 * 120; i++) f.step(1 / 120, {});
  return f;
}
const ready = f => ({
  status: 'ready',
  plan: new LandingPrototype(f).trimPlan,
  context: landingPlanContext(f)
});
// Enter at the capture boundary to isolate asynchronous ownership from route
// performance (covered by return-pilot integration tests).
function capture(s, f) {
  const pilot = s.start(f);
  pilot.update = () => {
    pilot.phase = 'capture';
    return {};
  };
  s.step(f, 1 / 120);
}
test('late planning results and errors cannot restart a cancelled or replaced return', async () => {
  const f = landingFixture(),
    requests = [];
  const s = new ReturnSession({
    cancel() {},
    request() {
      return new Promise((resolve, reject) => requests.push({resolve, reject}));
    }
  });
  try {
    capture(s, f);
    const old = s.pending;
    s.stop();
    capture(s, f);
    const current = s.pending;
    requests[0].reject(Error('old failure'));
    await old;
    assert.equal(s.state, 'planning');
    requests[1].resolve(ready(f));
    await current;
    assert.equal(s.landing.state, 'ready');
    assert.equal(s.landing.pilot, null);
    s.step(f, 0);
    assert.equal(s.landing.pilot, null);
    s.step(f, 1 / 120);
    assert.ok(s.landing.pilot);
    assert.equal(s.state, 'approach');
    s.step(f, 1 / 120, {manual: true});
    assert.equal(s.owner, null);
    assert.equal(s.landing.pilot, null);
  } finally {
    s.stop();
    f.dispose();
  }
});
test('stale preparation recovers without cutting throttle or waiting on another plan', async () => {
  const f = landingFixture(),
    s = new ReturnSession({
      cancel() {},
      async request() {
        return {status: 'stale'};
      }
    });
  try {
    capture(s, f);
    const throttle = f.throttle;
    await s.pending;
    assert.equal(s.state, 'recovery');
    assert.equal(s.pilot.phase, 'recovery');
    assert.equal(f.throttle, throttle);
    assert.equal(s.pilot.driver.cruise.target.altitude, 600);
    assert.equal(s.pending, null);
  } finally {
    s.stop();
    f.dispose();
  }
});
test('passing the preparation window cancels pending work; switching vessels leaves the new vessel untouched', async () => {
  const f = landingFixture(),
    other = landingFixture();
  let resolve;
  const s = new ReturnSession({
    cancel() {},
    request() {
      return new Promise(r => {
        resolve = r;
      });
    }
  });
  try {
    f.sas = true;
    f.trim = 0.21;
    capture(s, f);
    const pending = s.pending;
    s.pilot.update = () => {
      s.pilot.recover('window passed');
      return {};
    };
    s.step(f, 1 / 120);
    assert.equal(s.state, 'recovery');
    assert.equal(s.pending, null);
    resolve(ready(f));
    await pending;
    assert.equal(s.landing.pilot, null);
    assert.equal(s.landing.state, 'idle');
    const untouched = {
      throttle: other.throttle,
      sas: other.sas,
      trim: other.trim,
      pos: other.pos.clone(),
      vel: other.vel.clone()
    };
    s.step(other, 1 / 120);
    assert.equal(s.owner, null);
    assert.equal(f.sas, true);
    assert.equal(f.trim, 0.21);
    assert.deepEqual(
      {throttle: other.throttle, sas: other.sas, trim: other.trim, pos: other.pos, vel: other.vel},
      untouched
    );
  } finally {
    s.stop();
    f.dispose();
    other.dispose();
  }
});
test('prepared capture hands ownership to landing and restores original settings at touchdown', async () => {
  const f = landingFixture({kind: 'transport-cargo'}),
    s = new ReturnSession({
      cancel() {},
      async request() {
        return ready(f);
      }
    });
  try {
    f.sas = true;
    f.sasMode = 'hold';
    f.trim = 0.13;
    capture(s, f);
    await s.pending;
    for (let i = 0; i < 180 * 120 && s.owner; i++) f.step(1 / 120, s.step(f, 1 / 120));
    assert.equal(s.state, 'landed');
    assert.equal(f.crashed, false);
    assert.equal(f.landed, true);
    assert.equal(f.sas, true);
    assert.equal(f.trim, 0.13);
    assert.equal(f.throttle, 0);
    assert.equal(f.brake, true);
  } finally {
    s.stop();
    f.dispose();
  }
});
for (const kind of ['plane', 'plane-large', 'transport-cargo'])
  test(`${kind} holds 600m after failed approach preparation`, () => {
    const f = landingFixture({kind}),
      pilot = new ReturnPilot(f);
    pilot.recover('test unavailable');
    let held = 0;
    try {
      for (let i = 0; i < 240 * 120 && held < 10; i++) {
        f.step(1 / 120, pilot.update(f, 1 / 120));
        assert.equal(f.crashed, false);
        assert.equal(f.telemetry.contacts, 0);
        assert.equal(pilot.running, true);
        held = pilot.phase === 'recovery-hold' ? held + 1 / 120 : 0;
      }
      assert.ok(held >= 10, JSON.stringify(pilot.telemetry));
      assert.ok(Math.abs(pilot.telemetry.height - 600) < 10 && Math.abs(pilot.telemetry.vertical) < 0.5);
      assert.ok(f.throttle > 0 && f.throttle < 0.95);
    } finally {
      pilot.stop();
      f.dispose();
    }
  });
test('physical final approach passes its endpoint and recovers when no landing plan arrives', () => {
  const f = landingFixture({offset: 0}),
    pilot = new ReturnPilot(f);
  // Fixture is already on final. Mark the geometric route complete without
  // changing the aircraft pose, then let physical motion leave the capture area.
  pilot.progress = pilot.route.length;
  let held = 0,
    sawRecovery = false;
  try {
    for (let i = 0; i < 240 * 120 && held < 10; i++) {
      f.step(1 / 120, pilot.update(f, 1 / 120));
      assert.equal(pilot.running, true);
      assert.equal(f.crashed, false);
      assert.equal(f.telemetry.contacts, 0);
      sawRecovery ||= pilot.phase === 'recovery';
      held = pilot.phase === 'recovery-hold' ? held + 1 / 120 : 0;
    }
    assert.equal(sawRecovery, true);
    assert.ok(held >= 10);
    assert.match(pilot.recoveryReason, /範囲を通過/);
    assert.ok(f.throttle > 0);
  } finally {
    pilot.stop();
    f.dispose();
  }
});
test('a return asked to fly fast is capped to a speed its approach can slow down from', () => {
  const f = landingFixture({fuelLoad: 0.9});
  try {
    const limit = approachSpeedLimit(f),
      pilot = new ReturnPilot(f, {speed: 160});
    // 160 m/s on the return went around. With the larger wing of 2026-12-09 the Albatross plans its
    // approach at 69 m/s (flaps 3) at this load and is capped at 88 m/s (105 before; the slower request
    // was 95 m/s, now above the cap).
    assert.ok(limit > 80 && limit < 130, `limit ${limit}`);
    assert.equal(pilot.driver.cruise.target.speed, limit);
    assert.equal(new ReturnPilot(f, {speed: 75}).driver.cruise.target.speed, 75, 'slower requests are kept');
  } finally {
    f.dispose();
  }
});
test('after a go-around the return flies the circuit again, and gives up after three approaches', async () => {
  const f = landingFixture(),
    s = new ReturnSession({
      cancel() {},
      async request() {
        return ready(f);
      }
    });
  try {
    capture(s, f);
    await s.pending;
    s.step(f, 1 / 120);
    assert.ok(s.landing.pilot, 'the approach has started');
    const first = s.pilot;
    s.landing.pilot.phase = 'recovery-hold';
    s.step(f, 1 / 120);
    assert.equal(s.landing.pilot, null);
    assert.notEqual(s.pilot, first);
    assert.equal(s.state, 'return');
    assert.equal(s.attempts, 2);
    assert.match(s.message, /再進入 2\/3/);
    s.retry(f, 1 / 120);
    assert.equal(s.attempts, 3);
    s.retry(f, 1 / 120);
    assert.equal(s.owner, null, 'the third failed approach hands the aircraft back');
    assert.match(s.message, /3回進入しても着陸できませんでした/);
  } finally {
    s.stop();
    f.dispose();
  }
});
test('a jet that is fast and near slows down before it turns, and comes home in minutes', async () => {
  const f = fastJet();
  const s = new ReturnSession({
    cancel() {},
    async request(f) {
      return ready(f);
    }
  });
  try {
    s.start(f, {speed: 239, end: '09'});
    // It once went round a circle of 22 km radius: 154 km and 36 minutes, longer than the pilot holds out.
    assert.ok(s.pilot.route.length < 60000, `${s.pilot.route.length} m`);
    assert.ok(s.pilot.timeLeft() < 15 * 60);
    for (let i = 0; i < 16 * 60 * 120 && s.owner && !f.crashed; i++) {
      f.step(1 / 120, s.step(f, 1 / 120));
      if (i % 120 === 0) await 0;
    }
    assert.equal(s.state, 'landed');
    assert.equal(f.crashed, false);
  } finally {
    s.stop();
    f.dispose();
  }
});
test('off its way the return climbs and plans anew; down on the ground it ends without an error', () => {
  const f = fastJet(),
    pilot = new ReturnPilot(f, {speed: 239, end: '09'});
  try {
    pilot.elapsed = 1e4;
    pilot.update(f, 1 / 120);
    assert.equal(pilot.phase, 'recovery');
    assert.equal(pilot.running, true);
  } finally {
    pilot.stop();
    f.dispose();
  }
  const g = fastJet(),
    s = new ReturnSession({cancel() {}});
  try {
    s.start(g, {speed: 239, end: '09'});
    g.telemetry.contacts = 3;
    assert.deepEqual(s.step(g, 1 / 120), {});
    assert.equal(s.owner, null);
    assert.notEqual(s.state, 'failed');
  } finally {
    s.stop();
    g.dispose();
  }
});
