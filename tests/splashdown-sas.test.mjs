import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {part} from '../dist/catalog.js';
import {bodyUp, bodyAltitude} from '../dist/celestial.js';
import {recoveryStatus} from '../dist/vessel-recovery.js';

// The lunar return pod as it comes down: capsule, heat shield below, open chute on top.
const pod = () => {
  const capsule = part('capsule', [0, 0, 0], [0, 0, 0]),
    shield = part('heatShield', [0, -0.79, 0], [0, 0, 0]),
    chute = part('parachute', [0, 0.85, 0], [0, 0, 0]);
  shield.parent = chute.parent = capsule.id;
  return [capsule, shield, chute];
};

for (const mode of ['retrograde', 'prograde']) {
  test(`a pod splashing down with SAS on ${mode} comes to rest instead of tumbling end over end`, () => {
    const f = new Flight(pod(), 'water');
    try {
      const up = bodyUp(f.pos, f.universalTime);
      f.pos.addScaledVector(up, 3 - bodyAltitude(f.pos, f.universalTime));
      f.vel.addScaledVector(up, -6);
      f.sas = true;
      f.sasMode = mode;
      // Bobbing makes the velocity cross the 0.5 m/s gate both ways; following it flipped the pod 180° each time.
      for (let i = 0; i < 90 * 120; i++) f.step(1 / 120);
      assert.equal(f.crashed, false);
      assert.ok(f.omega.length() < 0.05, 'spin ' + f.omega.length());
      assert.equal(recoveryStatus(f).recoverable, true, recoveryStatus(f).reason);
    } finally {
      f.dispose();
    }
  });
}
