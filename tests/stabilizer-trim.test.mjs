import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset, PARTS} from '../dist/catalog.js';
import {saveFlight, loadFlight} from '../dist/flight-save.js';
import {landingFixture} from '../tools/landing-profile.mjs';
import {LandingPrototype} from '../dist/landing-prototype.js';
import {TakeoffPrototype, TAKEOFF_FLAP_STAGE} from '../dist/takeoff-prototype.js';
import {
  STABILIZER_NOSE_UP,
  STABILIZER_NOSE_DOWN,
  STABILIZER_RATE,
  hasStabilizerTrim,
  stabilizerEquivalent,
  protectTail
} from '../dist/stabilizer-trim.js';

test('only the airliners carry a trimmable stabilizer; the runway sets it for the ground attitude, the take-off pilot no less nose up', () => {
  assert.equal(hasStabilizerTrim(preset('plane')), false);
  for (const kind of ['plane-large', 'transport', 'transport-cargo']) {
    assert.equal(hasStabilizerTrim(preset(kind)), true, kind);
    // A runway start balances the pitch in the ground attitude: the stick rotates it, not the trim.
    const f = new Flight(preset(kind), 'runway', 161700);
    f.stageNext();
    try {
      const spawn = f.stabilizer;
      assert.ok(spawn >= STABILIZER_NOSE_UP && spawn <= STABILIZER_NOSE_DOWN, `${kind} ${spawn}`);
      assert.equal(f.stabilizerTarget, spawn);
      const p = new TakeoffPrototype(f, {speed: 90, rotation: 12, integral: true, handoff: 'attitude'});
      f.step(1 / 120, {}); // On its wheels.
      f.step(1 / 120, p.update(f, 1 / 120));
      assert.ok(
        f.stabilizer <= spawn + 0.1 && f.stabilizer >= STABILIZER_NOSE_UP,
        `${kind} ${spawn} ${f.stabilizer}`
      );
      assert.equal(f.stabilizerTarget, f.stabilizer);
    } finally {
      f.dispose();
    }
  }
});

test('the stabilizer setting survives a save at its stop and an out-of-range one is refused', () => {
  const f = landingFixture({kind: 'transport-cargo'});
  try {
    f.stabilizer = STABILIZER_NOSE_UP;
    f.stabilizerTarget = -11;
    const saved = JSON.parse(JSON.stringify(saveFlight(f)));
    const restored = loadFlight(saved);
    try {
      assert.equal(restored.stabilizer, STABILIZER_NOSE_UP);
      assert.equal(restored.stabilizerTarget, -11);
    } finally {
      restored.dispose();
    }
    assert.throws(() => loadFlight({...saved, stabilizer: STABILIZER_NOSE_UP - 1}));
    assert.throws(() => loadFlight({...saved, stabilizerTarget: STABILIZER_NOSE_DOWN + 1}));
    const {stabilizer, stabilizerTarget, ...older} = saved;
    const old = loadFlight(older);
    try {
      assert.equal(old.stabilizer, 0);
      assert.equal(old.stabilizerTarget, 0);
    } finally {
      old.dispose();
    }
  } finally {
    f.dispose();
  }
});

test('the trim switch moves the stabilizer at its rate; with SAS off it takes over the pitch trim', () => {
  const f = landingFixture({kind: 'transport-cargo'});
  try {
    f.stabilizer = f.stabilizerTarget = -4;
    for (let i = 0; i < 240; i++) f.step(1 / 120, {stabilizerTrim: 1});
    assert.ok(Math.abs(f.stabilizer - (-4 - 2 * STABILIZER_RATE)) < 0.02, String(f.stabilizer));
    for (let i = 0; i < 120; i++) f.step(1 / 120, {stabilizerTrim: -1});
    assert.ok(Math.abs(f.stabilizer - (-4 - STABILIZER_RATE)) < 0.02, String(f.stabilizer));
    // SAS off with the elevators trimmed nose up: the stabilizer takes the trim over and they come back.
    f.sas = false;
    f.trim = -0.2;
    const before = f.stabilizer,
      carried = stabilizerEquivalent(f.parts, f.stats.com, -0.2);
    assert.ok(carried < 0);
    for (let i = 0; i < 120; i++) f.step(1 / 120, {});
    assert.ok(f.stabilizer < before - 0.4 * STABILIZER_RATE, String(f.stabilizer));
    assert.ok(f.trim > -0.2 && f.trim <= 0, String(f.trim));
  } finally {
    f.dispose();
  }
});

test('the approach plans the flaps with the stabilizer trimming and the elevators near neutral', () => {
  for (const [kind, fuelLoad] of [
    ['transport-cargo', 1],
    ['transport', 0.25]
  ]) {
    const f = landingFixture({kind, fuelLoad});
    try {
      const plan = new LandingPrototype(f).trimPlan;
      assert.ok(plan.flapStage > 0, `${kind} ${JSON.stringify(plan)}`);
      // Within its travel, off both stops: with the full-size tail (2026-12-09) the full cargo trims flaps 3
      // at +2.2° (63 m/s), the light transport at +1.0°.
      assert.ok(plan.stabilizer > STABILIZER_NOSE_UP && plan.stabilizer < STABILIZER_NOSE_DOWN, kind);
      assert.ok(Math.abs(plan.pitchCommand) < 0.3, kind);
      assert.equal(plan.flapStage, 3, kind);
      assert.ok(plan.speed < 75, `${kind} ${plan.speed}`);
    } finally {
      f.dispose();
    }
  }
});

test('the take-off runs out its flaps and raises them once the speed has built past the clean stall', () => {
  const f = new Flight(preset('transport-cargo'), 'runway', 161700);
  f.stageNext();
  try {
    const p = new TakeoffPrototype(f, {speed: 90, rotation: 12, integral: true, handoff: 'attitude'});
    let liftoff = null,
      retracted = null;
    for (let i = 0; i < 90 * 120 && !f.crashed; i++) {
      f.step(1 / 120, p.update(f, 1 / 120));
      if (liftoff === null && !f.telemetry.contacts && p.phase !== 'roll') liftoff = f.flapStage;
      if (liftoff !== null && f.flapStage === 0) {
        retracted = f.telemetry.surfaceSpeed;
        break;
      }
    }
    assert.equal(f.crashed, false);
    assert.equal(liftoff, TAKEOFF_FLAP_STAGE);
    // Past the clean stall of the wing alone (lift coefficient 1.18, flaps up; the pilot's own estimate also
    // counts the tail's area, which the full-size tail of 2026-12-09 made 2.9 times larger).
    const wing = f.parts
        .filter(p => /^transportWing/.test(p.type))
        .reduce((sum, p) => sum + PARTS[p.type].wing, 0),
      stall = Math.sqrt((2 * f.stats.mass * 9.81) / (1.225 * wing * 1.18));
    assert.ok(retracted > 1.15 * stall, `${retracted} against a clean stall of ${stall}`);
  } finally {
    f.dispose();
  }
});

test('the tail protection holds a lifting tail’s elevators short of their stall and pushes as the tail nears it', () => {
  const f = landingFixture({kind: 'plane-large'});
  try {
    const plan = new LandingPrototype(f).trimPlan,
      flow = alpha => new T.Vector3(0, -Math.sin((alpha * Math.PI) / 180), Math.cos((alpha * Math.PI) / 180));
    // At the trim a full push would stall the Albatross's lifting tail: the push stops short.
    const push = protectTail(f.parts, f.stats.com, flow(plan.alpha), plan.stabilizer, {pitch: 1});
    // (0.56 of a full push with the Albatross's larger wing and tail rig of 2026-12-09; under 0.5 before.)
    assert.ok(push > 0 && push < 0.7, String(push));
    // Pitching up fast towards the tail's stall the nose-up command is taken away. Since the larger wing
    // of 2026-12-09 the tail flies near no lift at this trim (stabilizer −5.1°), so the pitch-up that
    // brings it to its protection is 6° (it was 3°, when the tail flew at 11°).
    assert.ok(
      protectTail(f.parts, f.stats.com, flow(plan.alpha + 6), plan.stabilizer, {pitch: -1}, 0.2) >= 0
    );
    // Without a trimmable stabilizer nothing is limited.
    const plane = landingFixture({kind: 'plane'});
    try {
      assert.equal(protectTail(plane.parts, plane.stats.com, flow(10), 0, {pitch: 1}, 1), 1);
    } finally {
      plane.dispose();
    }
  } finally {
    f.dispose();
  }
});

test('the rollout runs the stabilizer back to neutral and the landing ends with it there', () => {
  // Trimmed nose up for the flare it would hold the nose wheels off, and the brakes wait for them. The light
  // Albatross touches down near -3.6° with its 6 m tail; the Colossus pair, with the full-size tail of 2026-12-09, trim their
  // approaches near 0° to +2.6° and have little to run back.
  const f = landingFixture({kind: 'plane-large', fuelLoad: 0.25, offset: 0}),
    pilot = new LandingPrototype(f);
  try {
    let touchdown = null;
    for (let i = 0; i < 240 * 120 && !f.crashed && !['stopped', 'failed'].includes(pilot.phase); i++) {
      f.step(1 / 120, pilot.update(f, 1 / 120));
      if (f.telemetry.contacts) touchdown ??= f.stabilizer;
    }
    assert.equal(pilot.phase, 'stopped');
    assert.equal(f.crashed, false);
    assert.ok(touchdown < -3, String(touchdown));
    assert.ok(Math.abs(f.stabilizer) < Math.abs(touchdown) - 2.5, String(f.stabilizer));
    assert.equal(f.stabilizerTarget, 0);
  } finally {
    f.dispose();
  }
});
