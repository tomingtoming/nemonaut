import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset, spec} from '../dist/catalog.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {loadCraft} from '../dist/craft-save.js';
import {placeBranch, extractBranch} from '../dist/assembly-branch.js';
import {craftTraits} from '../dist/metrics.js';
import {bodyUp} from '../dist/celestial.js';
import {fleet} from '../dist/fleet.js';
import {partInterferenceBounds} from '../dist/assembly-interference.js';
import {shapedJet, taperedRocket} from './fixtures/shaped-craft.mjs';

const run = (f, seconds, input = () => ({})) => {
  const from = f.time;
  for (let i = 0; i < seconds * 120; i++) f.step(1 / 120, input(f.time - from));
};
const close = (f, g) => {
  assert.ok(g.pos.distanceTo(f.pos) < 1e-3 && g.vel.distanceTo(f.vel) < 1e-3);
  assert.deepEqual(
    g.parts.map(p => p.shape),
    f.parts.map(p => p.shape)
  );
};

test('a rocket on a tapering tank climbs straight for a minute, through a save half way up', () => {
  const f = new Flight(taperedRocket(), 'land');
  let g;
  try {
    f.throttle = 0.8;
    f.stageNext();
    run(f, 1);
    assert.ok(f.orbit.vertical > 1);
    run(f, 14);
    g = loadFlight(saveFlight(f));
    close(f, g);
    assert.equal(g.vesselStats().mass, f.vesselStats().mass);
    run(g, 45);
    assert.equal(g.crashed, false);
    assert.equal(g.parts.length, 8);
    assert.ok(g.orbit.altitude > 9000, String(g.orbit.altitude));
    const up = bodyUp(g.pos, g.universalTime),
      nose = up.clone().set(0, 1, 0).applyQuaternion(g.q);
    assert.ok(nose.dot(up) > 0.99, 'still upright');
  } finally {
    f.dispose();
    g?.dispose();
  }
});

test('an aircraft of shapes takes off and flies on for a minute much as the Swift does', () => {
  const pilot = t => ({pitch: t > 10 && t < 32 ? -1 : 0}),
    flights = [new Flight(preset('plane'), 'runway'), new Flight(shapedJet(), 'runway')];
  try {
    for (const f of flights) {
      f.throttle = 1;
      f.stageNext();
      run(f, 75, pilot);
      assert.equal(f.crashed, false);
      assert.equal(f.telemetry.contacts, 0);
    }
    const [swift, shaped] = flights;
    assert.ok(Math.abs(shaped.stats.mass / swift.stats.mass - 1) < 0.06);
    assert.ok(Math.abs(shaped.orbit.altitude / swift.orbit.altitude - 1) < 0.25);
    assert.equal(shaped.failureEvents.length, 0);
    // Its ailerons and rudder answer: a roll to the right and back.
    const before = shaped.q.clone();
    run(shaped, 1, () => ({roll: 1}));
    assert.ok(before.angleTo(shaped.q) > 0.1);
  } finally {
    for (const f of flights) f.dispose();
  }
});

test('a wing that breaks off keeps its shape and its surfaces, in flight and in a save', () => {
  const f = new Flight(shapedJet(), 'runway');
  let g;
  try {
    f.throttle = 1;
    f.stageNext();
    run(f, 30, t => ({pitch: t > 10 ? -1 : 0}));
    const wing = f.parts.find(p => p.shape?.kind === 'wing');
    f.fractureParts([wing.id]);
    run(f, 1);
    const pieces = fleet(f),
      piece = pieces.find(v => v.parts.some(p => p.id === wing.id));
    assert.ok(pieces.length > 1);
    assert.deepEqual(piece.parts.find(p => p.id === wing.id).shape, wing.shape);
    assert.equal(
      pieces.flatMap(v => v.parts).filter(p => p.shape).length,
      shapedJet().filter(p => p.shape).length
    );
    g = loadFlight(saveFlight(f));
    close(f, g);
  } finally {
    f.dispose();
    g?.dispose();
  }
});

test('shapes go along with a copied branch, count as what they are and take their own room', () => {
  const parts = shapedJet(),
    wing = parts.find(p => p.shape?.kind === 'wing'),
    branch = extractBranch(parts, wing.id),
    {parts: more} = placeBranch(parts, branch, {
      position: [0, 9, 0],
      rotation: [0, 0, 0],
      parent: parts[0].id
    });
  assert.equal(more.length, parts.length + 3);
  assert.deepEqual(
    more.slice(-3).map(p => p.shape),
    branch.parts.map(p => p.shape)
  );
  assert.equal(craftTraits(parts), craftTraits(preset('plane')));
  const [box] = partInterferenceBounds(wing, new Map());
  assert.deepEqual(
    box.half.toArray().map(v => v * 2),
    spec(wing).size
  );
});

test('a jet built by hand runs straight down the runway with nobody steering, far beyond its take-off speed', async () => {
  const saved = JSON.parse(await readFile(new URL('./fixtures/jet-by-hand.json', import.meta.url)));
  const f = new Flight(loadCraft(saved), 'runway', 161700);
  try {
    f.sas = false;
    f.stageNext();
    f.throttle = 1;
    f.brake = false;
    for (let i = 0; i < 14 * 120; i++) {
      // A gust from the side as it reaches 45 m/s: it swings, and comes back.
      if (i === 6 * 120) f.omega.addScaledVector(new T.Vector3(0, 1, 0).applyQuaternion(f.q), 0.03);
      f.step(1 / 120, {pitch: -1});
    }
    const turn = f.omega.clone().applyQuaternion(f.q.clone().invert()).y;
    assert.ok(f.telemetry.surfaceSpeed > 90);
    assert.ok(Math.abs(turn) < 0.01, `turns at ${turn} rad/s`);
    assert.equal(f.telemetry.contacts, 3);
  } finally {
    f.dispose();
  }
});
