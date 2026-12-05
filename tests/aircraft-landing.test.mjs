import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {departurePitch} from './fixtures/departure.mjs';

// Normal runway departure followed by a straight field landing. This exercises
// elevator/throttle/brakes only; it does not assert a return to the runway.
test('Swift can flare without losing airspeed and brake after a normal departure', () => {
  for (const epoch of [0, 159542])
    // Part throttle for the descent: with skin friction and base drag, below 0.2 the descent at 4°
    // nose down comes in faster than 4 m/s.
    for (const descentThrottle of [0.2, 0.25, 0.3]) {
      const f = new Flight(preset('plane'), 'runway', epoch);
      f.stageNext();
      f.throttle = 1;
      let phase = 'climb',
        peak = 0,
        touch = null;
      try {
        // 240 s: with the corrected body drag (2026-12-05) it touches down at 90-97 m/s and rolls
        // past 150 s before the brakes stop it.
        for (let i = 0; i < 240 * 120 && !f.crashed && !f.landed; i++) {
          const t = i / 120,
            h = f.orbit?.altitude ?? 0,
            vs = f.orbit?.vertical ?? 0;
          // Climb at 10° of pitch, descend nose down on part throttle, then hold the nose up for the flare.
          let pitch = departurePitch(f, t);
          if (t >= 50 && phase === 'climb') {
            phase = 'descend';
            f.throttle = descentThrottle;
          }
          if (phase === 'descend') pitch = departurePitch(f, t, {attitude: -4});
          if (phase === 'descend' && h < 60 && vs < 0) phase = 'flare';
          if (phase === 'flare') {
            pitch = departurePitch(f, t, {attitude: vs < -2 ? 6 : 2});
            f.throttle = h < 5 ? 0 : 0.15;
          }
          f.step(1 / 120, {pitch});
          peak = Math.max(peak, f.orbit.altitude);
          if (phase === 'flare' && f.telemetry.contacts > 0) {
            touch = {
              vertical: f.orbit.vertical,
              speed: surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length()
            };
            f.throttle = 0;
            f.brake = true;
            phase = 'brake';
          }
        }
        assert.ok(peak > 200, 'must actually depart and climb');
        assert.ok(touch, 'must contact ground after the airborne flare');
        assert.ok(touch.vertical > -4 && touch.vertical < 0, JSON.stringify({epoch, descentThrottle, touch}));
        assert.ok(touch.speed > 80, 'retain flying speed through flare');
        assert.equal(f.crashed, false);
        assert.equal(f.landed, true);
        assert.ok(surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length() < 0.8);
        assert.equal(f.parts.length, 16);
        assert.ok(f.fuelRatio < 1 && f.fuelRatio > 0.8);
      } finally {
        f.dispose();
      }
    }
});
