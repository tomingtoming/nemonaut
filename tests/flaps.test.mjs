import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset, part, PARTS} from '../dist/catalog.js';
import {flapDeflection, partRotation, surfaceForce} from '../dist/aero.js';
import {atmosphere} from '../dist/planet.js';
// Flight below Mach 0.6, where the surfaces' drag does not depend on the Mach number.
const SOUND = atmosphere(0).soundSpeed;
import {Flight} from '../dist/core.js';
import {saveFlight, loadFlight} from '../dist/flight-save.js';

test('both mirrored wing flaps increase lift and drag at each deployment step in level flow', () => {
  for (const yaw of [0, Math.PI]) {
    const flap = part('flap', [0, 0, 0], [Math.PI / 2, yaw, 0]);
    let lift = -Infinity,
      drag = -Infinity;
    for (let stage = 0; stage <= 3; stage++) {
      const angle = flapDeflection(flap, stage);
      assert.ok(Math.abs(Math.abs(T.MathUtils.radToDeg(angle)) - stage * 5) < 1e-9);
      const {force} = surfaceForce(flap, partRotation(flap), new T.Vector3(0, 0, 55), 1.225, SOUND, angle);
      assert.ok(force.y > lift && -force.z > drag);
      lift = force.y;
      drag = -force.z;
    }
  }
});
test('a mounted flap travels to stage three a stage in five seconds, round-trips, and retracts; older flights start clean', () => {
  const craft = preset('plane'),
    wing = craft.find(p => p.type === 'wing');
  const flap = part('flap', [1, 1, 0], [Math.PI / 2, 0, 0], wing.id);
  const f = new Flight([...craft, flap], 'orbit');
  try {
    f.flapStage = 3;
    f.step(1 / 120);
    assert.ok(Math.abs(f.deflections.get(flap.id)) > 0 && Math.abs(f.deflections.get(flap.id)) < 0.02);
    // FLAP_TRAVEL: a stage in five seconds.
    for (let i = 1; i < 5 * 120; i++) f.step(1 / 120);
    assert.ok(Math.abs(f.flapPosition - 1) < 1e-9, String(f.flapPosition));
    assert.ok(Math.abs(f.deflections.get(flap.id) - flapDeflection(flap, 1)) < 1e-9);
    const midway = saveFlight(f);
    for (let i = 0; i < 10 * 120 + 40; i++) f.step(1 / 120);
    assert.equal(f.deflections.get(flap.id), flapDeflection(flap, 3));
    const saved = saveFlight(f);
    const restored = loadFlight(saved);
    try {
      assert.equal(restored.flapStage, 3);
      assert.equal(restored.flapPosition, 3);
      restored.flapStage = 0;
      for (let i = 0; i < 15 * 120 + 40; i++) restored.step(1 / 120);
      assert.equal(restored.deflections.get(flap.id), 0);
    } finally {
      restored.dispose();
    }
    // A flight saved with its flaps on the way keeps where they stood.
    const travelling = loadFlight(midway);
    try {
      assert.equal(travelling.flapStage, 3);
      assert.ok(Math.abs(travelling.flapPosition - 1) < 1e-9);
    } finally {
      travelling.dispose();
    }
    delete saved.flapStage;
    delete saved.flapPosition;
    const old = loadFlight(saved);
    try {
      assert.equal(old.flapStage, 0);
      assert.equal(old.flapPosition, 0);
    } finally {
      old.dispose();
    }
    saved.flapStage = 4;
    assert.throws(() => loadFlight(saved));
  } finally {
    f.dispose();
  }
});
test('slotted flaps and flaperons camber their own panel and the wing they hang on, stalling it earlier', async () => {
  const {wingSections} = await import('../dist/wing-section.js');
  for (const kind of ['plane-large', 'transport']) {
    const craft = preset(kind),
      byId = new Map(craft.map(p => [p.id, p]));
    const sections = wingSections(craft, p => PARTS[p.type].flapAngles?.[2] ?? 0);
    const flaps = craft.filter(p => PARTS[p.type].fowler);
    assert.ok(flaps.length >= 2, kind);
    for (const flap of flaps) {
      const own = sections.get(flap.id),
        wing = sections.get(flap.parent),
        side = Math.sign(new T.Vector3(0, 0, 1).applyQuaternion(partRotation(flap)).y);
      // Lift up on both sides of the craft, the landing setting's full camber on the flap itself.
      assert.ok(Math.abs(own.camber - side * 1.3) < 1e-12, kind + ' ' + flap.type);
      assert.ok(own.stallShift < 0 && own.extraDrag > 0);
      assert.ok(wing.camber * side > 0 && Math.abs(wing.camber) <= 1.3 + 1e-9, kind);
      const level = new T.Vector3(0, -Math.sin(0.08), Math.cos(0.08)).multiplyScalar(70),
        parent = byId.get(flap.parent),
        clean = surfaceForce(parent, partRotation(parent), level, 1.225, SOUND),
        flapped = surfaceForce(parent, partRotation(parent), level, 1.225, SOUND, 0, undefined, wing);
      assert.ok(flapped.force.y > clean.force.y * 1.3 && -flapped.force.z > -clean.force.z, kind);
      // The flapped wing stalls under 15° (11.5° of flow on its 2.6-2.9° of incidence).
      const steep = new T.Vector3(0, -Math.sin(0.2), Math.cos(0.2)).multiplyScalar(70);
      assert.equal(surfaceForce(parent, partRotation(parent), steep, 1.225, SOUND).stalled, false);
      assert.equal(
        surfaceForce(parent, partRotation(parent), steep, 1.225, SOUND, 0, undefined, wing).stalled,
        true
      );
    }
  }
  // Retracted, nothing changes.
  assert.equal(wingSections(preset('transport'), () => 0).size, 0);
});
test('flaperons roll about their droop and the landing plan picks the slowest flap setting that trims', async () => {
  const {planLandingTrim} = await import('../dist/landing-trim.js');
  const parts = preset('plane-large');
  for (const p of parts) if (PARTS[p.type].fuel) p.fuelLoad = 0.25;
  const f = new Flight(parts, 'runway', 161700);
  try {
    f.stageNext();
    const clean = planLandingTrim(f, {flapStage: 0}),
      plan = planLandingTrim(f);
    assert.ok(plan.flapStage > 0 && plan.speed < clean.speed - 5, JSON.stringify({clean, plan}));
    // With the flaps at 2 the flaperons stand 25° down and still roll the craft.
    f.flapStage = f.flapPosition = 2;
    for (let i = 0; i < 60; i++) f.step(1 / 120, {roll: 1});
    const droops = f.parts
      .filter(p => p.type === 'flaperonLarge')
      .map(p => Math.abs(f.deflections.get(p.id)) * (180 / Math.PI));
    assert.ok(Math.abs(droops[0] - droops[1]) > 30 && droops.some(d => d > 25), JSON.stringify(droops));
  } finally {
    f.dispose();
  }
});
test('armed spoilers dump lift only on the ground at idle; extended they brake in flight; saves keep them', () => {
  const f = new Flight(preset('plane-large'), 'runway', 161700);
  try {
    const step = n => {
      for (let i = 0; i < n; i++) f.step(1 / 120);
    };
    step(60);
    assert.ok(f.telemetry.contacts > 0);
    assert.equal(f.spoilerMode, 'retracted');
    f.spoilerMode = 'armed';
    f.throttle = 0.5;
    step(120);
    assert.equal(f.spoilers, 0);
    f.throttle = 0;
    step(30);
    assert.ok(f.spoilers > 0.2 && f.spoilers < 0.3, String(f.spoilers));
    step(120);
    assert.equal(f.spoilers, 1);
    const saved = saveFlight(f);
    const restored = loadFlight(saved);
    try {
      assert.equal(restored.spoilerMode, 'armed');
      assert.equal(restored.spoilers, 1);
    } finally {
      restored.dispose();
    }
    delete saved.spoilerMode;
    delete saved.spoilers;
    const old = loadFlight(saved);
    try {
      assert.equal(old.spoilerMode, 'retracted');
      assert.equal(old.spoilers, 0);
    } finally {
      old.dispose();
    }
    saved.spoilerMode = 'open';
    assert.throws(() => loadFlight(saved));
  } finally {
    f.dispose();
  }
});
test('extended spoilers stand half out in flight as speedbrakes, spoiling lift and adding drag', async () => {
  const {wingSections, spoilerTarget, SPOILER_LIFT_DUMP} = await import('../dist/wing-section.js');
  assert.equal(spoilerTarget('extended', false, 0.8), 0.5);
  assert.equal(spoilerTarget('armed', false, 0), 0);
  assert.equal(spoilerTarget('armed', true, 0.3), 0);
  assert.equal(spoilerTarget('retracted', true, 0), 0);
  const craft = preset('transport'),
    sections = wingSections(craft, () => 0, 0.5),
    wing = craft.find(p => p.type === 'transportWing');
  assert.equal(sections.get(wing.id).liftShare, 1 - SPOILER_LIFT_DUMP / 2);
  const flow = new T.Vector3(0, -Math.sin(0.06), Math.cos(0.06)).multiplyScalar(120),
    clean = surfaceForce(wing, partRotation(wing), flow, 1.225, SOUND),
    spoiled = surfaceForce(wing, partRotation(wing), flow, 1.225, SOUND, 0, undefined, sections.get(wing.id));
  assert.ok(spoiled.force.y < clean.force.y * 0.7 && -spoiled.force.z > -clean.force.z * 1.5);
  // Only wings with spoilers: the Swift's wing has none.
  assert.equal(wingSections(preset('plane'), () => 0, 1).size, 0);
});
