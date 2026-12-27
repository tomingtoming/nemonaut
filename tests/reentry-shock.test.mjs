import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {fitShock, shockShape} from '../dist/reentry-fx.js';

/** A capsule 2 m long standing on its shield (radius 1.2 m below, 0.4 m above), as rings of points. */
const capsule = [];
for (let k = 0; k < 16; k++)
  for (const [y, r] of [
    [-1, 1.2],
    [-0.7, 1.2],
    [1, 0.4]
  ])
    capsule.push(new T.Vector3(r * Math.cos((k * Math.PI) / 8), y, r * Math.sin((k * Math.PI) / 8)));
const centre = new T.Vector3(),
  turned = degrees => {
    const a = (degrees * Math.PI) / 180;
    return new T.Vector3(0, Math.cos(a), Math.sin(a));
  };
/** Metres from a point of the hull out to the shell along the flow (to its shoulder, for a corner that is further out). */
function gap(shape, point, direction) {
  const x = point.dot(shape.first) - shape.aside[0],
    y = point.dot(shape.second) - shape.aside[1],
    r = shape.radius * Math.hypot(x / (shape.wide[0] * shape.radius), y / (shape.wide[1] * shape.radius)),
    own = point.dot(direction) - shape.lean[0] * x - shape.lean[1] * y,
    {outline} = shape;
  for (let i = 2; i < outline.length; i += 2)
    if (outline[i + 1] >= Math.min(r, outline.at(-1))) {
      const share =
        (Math.min(r, outline.at(-1)) - outline[i - 1]) / Math.max(1e-6, outline[i + 1] - outline[i - 1]);
      return outline[i - 2] + (outline[i] - outline[i - 2]) * share - own;
    }
  return NaN;
}

test('the glowing air stands close before whatever face meets it, at any attitude, and never inside the hull', () => {
  for (const degrees of [180, 165, 135, 90, 45, 0]) {
    const shape = shockShape(),
      from = turned(degrees);
    fitShock(shape, capsule, centre, from);
    let nearest = Infinity;
    for (const p of capsule) {
      const g = gap(shape, p, from);
      assert.ok(g > 0, `${degrees}: ${g}`);
      nearest = Math.min(nearest, g);
    }
    assert.ok(nearest < 0.45, `${degrees}: nearest ${nearest} m`);
    // Widening from the axis to the shoulder, without a step back.
    for (let i = 3; i < shape.outline.length; i += 2)
      assert.ok(shape.outline[i] >= shape.outline[i - 2] - 1e-6);
  }
});

test('before a flat shield it is flat, before a nose it is drawn out, and a shield that leans has a layer that leans', () => {
  const shield = shockShape(),
    nose = shockShape(),
    leaning = shockShape(),
    deep = s => s.outline[0] - s.outline.at(-2);
  fitShock(shield, capsule, centre, turned(180));
  fitShock(nose, capsule, centre, turned(0));
  fitShock(leaning, capsule, centre, turned(165));
  assert.ok(deep(shield) < 0.5 * shield.radius && deep(nose) > 2 * deep(shield));
  assert.ok(Math.hypot(...shield.lean) < 0.01);
  assert.ok(Math.abs(Math.hypot(...leaning.lean) - Math.tan(Math.PI / 12)) < 0.06, `${leaning.lean}`);
});
