import test from 'node:test';
import {trailShows} from '../dist/flight-fx.js';
import assert from 'node:assert/strict';
import * as T from 'three';
import {FxParticles, particleSpawn} from '../dist/fx-particles.js';
import {incandescence, incandescentColor, setPartGlow, clearPartGlow} from '../dist/reentry-fx.js';

const STRIDE = 24;
const data = p => p.mesh.geometry.getAttribute('aStart').data.array;
const puff = (x, life = 2) => Object.assign(particleSpawn(), {position: new T.Vector3(x, 0, 0), life});

test('particles live on the clock they are given: no time, no ageing; they die after their life', () => {
  const p = new FxParticles(8);
  assert.equal(p.active, false);
  p.spawn(puff(1));
  assert.equal(p.active, true);
  p.advance(0, new T.Vector3());
  p.advance(0, new T.Vector3());
  assert.equal(p.clock, 0);
  assert.equal(p.active, true);
  p.advance(1.5, new T.Vector3());
  assert.equal(p.active, true);
  p.advance(1, new T.Vector3());
  assert.equal(p.active, false);
  p.dispose();
});

test('a puff spawned with an age is born that much earlier: it shows at once and dies on time', () => {
  const p = new FxParticles(4);
  p.advance(10, new T.Vector3());
  p.spawn(Object.assign(puff(0, 1), {age: 0.25}));
  assert.ok(Math.abs(data(p)[3] - 9.75) < 1e-6);
  p.advance(0.7, new T.Vector3());
  assert.equal(p.active, true);
  p.advance(0.1, new T.Vector3());
  assert.equal(p.active, false);
  p.dispose();
});

test('the ring buffer is bounded and a rebase keeps every particle where it is in the scene', () => {
  const p = new FxParticles(4),
    far = 600000;
  p.rebase(new T.Vector3(far, 0, 0));
  for (let i = 0; i < 6; i++) p.spawn(puff(far + i));
  // Six spawns into four slots: the two oldest were overwritten.
  const xs = () => [0, 1, 2, 3].map(i => data(p)[i * STRIDE] + p.origin.x);
  assert.deepEqual(xs(), [far + 4, far + 5, far + 2, far + 3]);
  // Stored relative to the origin: small numbers, exact in float32 at planet-sized coordinates.
  assert.ok(Math.abs(data(p)[0]) < 10);
  p.rebase(new T.Vector3(far + 1000, 0, 0));
  assert.deepEqual(xs(), [far + 4, far + 5, far + 2, far + 3]);
  // The origin drifts with the air, carrying the cloud along.
  p.advance(0.5, new T.Vector3(10, 0, 0));
  assert.deepEqual(xs(), [far + 9, far + 10, far + 7, far + 8]);
  p.clear();
  assert.equal(p.active, false);
  assert.equal(p.mesh.visible, false);
  p.dispose();
});

test('the clock is rebased before float32 seconds lose precision, keeping ages', () => {
  const p = new FxParticles(2);
  p.advance(2047, new T.Vector3());
  p.spawn(puff(0, 10));
  p.advance(2, new T.Vector3());
  assert.ok(p.clock < 1);
  assert.ok(Math.abs(p.clock - data(p)[3] - 2) < 1e-3);
  assert.equal(p.active, true);
  p.advance(9, new T.Vector3());
  assert.equal(p.active, false);
  p.dispose();
});

test('a hot part glows on its own clones of the shared materials and gets them back when cool', () => {
  assert.equal(incandescence(300), 0);
  assert.equal(incandescence(5000), 1);
  const dull = incandescentColor(0.1, new T.Color()),
    white = incandescentColor(1, new T.Color());
  assert.ok(dull.r > dull.g && dull.g > dull.b);
  assert.ok(white.r > 2.5 && white.b > dull.b);
  const shared = new T.MeshStandardMaterial(),
    part = new T.Group(),
    other = new T.Group(),
    mesh = new T.Mesh(new T.BoxGeometry(), shared),
    twin = new T.Mesh(mesh.geometry, shared);
  mesh.userData.sharedAsset = twin.userData.sharedAsset = true;
  part.add(mesh);
  other.add(twin);
  setPartGlow(part, 0.8);
  assert.notEqual(mesh.material, shared);
  assert.ok(mesh.material.emissive.r > 1);
  assert.equal(twin.material, shared);
  assert.equal(shared.emissive.r, 0);
  const hot = mesh.material;
  setPartGlow(part, 0.5);
  assert.equal(mesh.material, hot);
  setPartGlow(part, 0);
  assert.equal(mesh.material, shared);
  // A wreck keeps the tint failure-visuals gave it.
  setPartGlow(part, 0.8);
  const tint = new T.MeshStandardMaterial();
  mesh.material = tint;
  part.userData.wreckTinted = true;
  setPartGlow(part, 0.8);
  assert.equal(mesh.material, tint);
  setPartGlow(other, 0.8);
  clearPartGlow();
  assert.equal(twin.material, shared);
  mesh.geometry.dispose();
});

test('the smoke puff atlas: nothing reaches a cell border, every cell has a body, lit sides differ', async () => {
  const {fxPuffTextures, warmPuffTextures, PUFF_GRID} = await import('../dist/fx-noise.js');
  // Warming bakes one puff per call until none is left (the particle tests above already baked them all).
  for (let calls = 0; warmPuffTextures(); calls++) assert.ok(calls < PUFF_GRID * PUFF_GRID);
  assert.equal(warmPuffTextures(), false);
  const [sides, depth] = fxPuffTextures();
  assert.equal(fxPuffTextures()[0], sides);
  const size = sides.image.width,
    cell = size / PUFF_GRID,
    at = (texture, x, y, channel) => texture.image.data[(x + y * size) * 4 + channel];
  for (let cy = 0; cy < PUFF_GRID; cy++)
    for (let cx = 0; cx < PUFF_GRID; cx++) {
      let body = 0,
        contrast = 0;
      for (let i = 0; i < cell; i++) {
        // Thickness is zero all round the border: a sprite never shows its square, nor its disc.
        for (const [x, y] of [
          [i, 0],
          [i, cell - 1],
          [0, i],
          [cell - 1, i]
        ])
          assert.equal(at(depth, cx * cell + x, cy * cell + y, 2), 0);
        for (let j = 0; j < cell; j++) {
          const x = cx * cell + i,
            y = cy * cell + j;
          if (at(depth, x, y, 2) > 128) {
            body++;
            // Light from the right against light from the left.
            contrast += Math.abs(at(sides, x, y, 0) - at(sides, x, y, 1));
          }
        }
      }
      assert.ok(body > cell * cell * 0.08, `cell ${cx},${cy} has a body (${body} texels)`);
      assert.ok(contrast / body > 25, `cell ${cx},${cy} is lit differently from either side`);
    }
});
test('a trail is drawn where its puffs close up, or where the air is thick, and not where they would only flash', () => {
  assert.equal(trailShows(2, 0.1), 1);
  assert.equal(trailShows(40, 1), 1);
  assert.equal(trailShows(40, 0.15), 0);
  for (let apart = 0; apart < 30; apart++) assert.ok(trailShows(apart + 1, 0.2) <= trailShows(apart, 0.2));
});
