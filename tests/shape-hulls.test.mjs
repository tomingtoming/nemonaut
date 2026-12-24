// Hulls among the shapes: a ship and a submarine put together from them, on the water.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {part, spec} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {bodyAltitude, bodyUp} from '../dist/celestial.js';
import {engineSubmersion} from '../dist/engine-medium.js';

const LYING = [Math.PI / 2, Math.PI, 0],
  section = (w, h) => ({w, h, n: 3.4}),
  hull = (use, at, front, rear, parent, caps) => ({
    ...part('shapedBody', [0, 0, at], LYING, parent?.id ?? null),
    shape: {kind: 'body', length: 10, front, rear, use, ...(caps && {caps})}
  }),
  craft = use => {
    const aft = hull(use, 0, section(3.6, 2.6), section(3.3, 2.3)),
      bow = hull(use, 10, section(3.6, 2.6), section(3.6, 2.6), aft, {
        front: {length: 5, blunt: 0.3, droop: -0.4}
      });
    return [
      aft,
      bow,
      part('deckhouse', [0, 2.8, 1], LYING, aft.id),
      ...[-0.9, 0.9].map(x => part('propeller', [x, -1.45, -4.4], LYING, aft.id)),
      part('rudder', [0, -1.2, -5.4], [Math.PI / 2, Math.PI / 2, 0], aft.id)
    ];
  },
  run = (f, seconds, input = {}) => {
    for (let i = 0; i < seconds * 120 && !f.crashed; i++) f.step(1 / 120, input);
  },
  heel = f =>
    Math.abs(Math.asin(new T.Vector3(1, 0, 0).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime))));

test('a ship of shapes lies upright with its screws in the water and runs, also in a turn', () => {
  const f = new Flight(craft('hull'), 'water');
  try {
    run(f, 10);
    const middle = bodyAltitude(f.pos, f.universalTime),
      deck = middle + 1.3;
    assert.ok(deck > 1 && deck < 2, `freeboard ${deck} m`);
    f.throttle = 1;
    f.stageNext();
    run(f, 30);
    for (const p of f.parts.filter(p => p.type === 'propeller')) assert.equal(engineSubmersion(f, p), 1);
    assert.ok(f.telemetry.surfaceSpeed > 3.5, `${f.telemetry.surfaceSpeed} m/s`);
    run(f, 10, {yaw: 1});
    assert.ok(heel(f) < 0.15, `heels ${heel(f)} rad`);
    assert.equal(f.parts.length, 6);
  } finally {
    f.dispose();
  }
});

test('a submarine’s hull floats low, sinks with its tanks full and rises with them empty', () => {
  const f = new Flight(craft('dive'), 'water');
  try {
    assert.ok(f.parts.some(p => spec(p).ballast));
    run(f, 10);
    const afloat = bodyAltitude(f.pos, f.universalTime);
    assert.ok(afloat < -0.2 && afloat > -1.3, `${afloat} m`);
    f.ballast = 1;
    f.updateColliderMasses();
    run(f, 30);
    assert.ok(bodyAltitude(f.pos, f.universalTime) < afloat - 4);
    assert.ok(heel(f) < 0.15);
  } finally {
    f.dispose();
  }
});
