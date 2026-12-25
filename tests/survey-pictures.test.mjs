// The pictures of a survey: where the camera stands for each, and how what it saw becomes a picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/sample-craft.js';
import {AZUKI, OBORO} from '../dist/bodies.js';
import {part} from '../dist/catalog.js';
import {bodyState, sunward} from '../dist/celestial.js';
import {Flight} from '../dist/core.js';
import {autoExposure, develop, FRAME} from '../dist/survey-develop.js';
import {surveyShots} from '../dist/survey-shots.js';
import {groundHeight} from '../dist/terrain.js';
const stands = (type, env) => {
  const c = part(type, [0, 0, 0]),
    f = new Flight([c, part('parachute', [0, 0.75, 0], [0, 0, 0], c.id)], env, 1000);
  for (let i = 0; i < 240; i++) f.step(1 / 120, {});
  return {f, id: c.id};
};
test('Eight different pictures, each from beside the craft and over the ground', () => {
  for (const [type, env, body] of [
    ['probeDeep', 'oboro-surface', OBORO],
    ['probe', 'azuki-surface', AZUKI]
  ]) {
    const {f, id} = stands(type, env),
      {position: middle} = bodyState(body, f.universalTime),
      up = f.pos.clone().sub(middle).normalize();
    // By day and by night: with a shadow and without.
    for (const sun of [
      up
        .clone()
        .add(new T.Vector3(0.3, 0.2, 0.9))
        .normalize(),
      up.clone().negate(),
      sunward(f.pos, f.universalTime)
    ]) {
      const shots = surveyShots(f, id, body, f.universalTime, sun);
      assert.equal(shots.length, 8);
      assert.equal(new Set(shots.map(s => s.name)).size, 8, shots.map(s => s.name).join());
      for (const s of shots) {
        const over = s.eye.distanceTo(middle) - body.radius - groundHeight(s.eye, f.universalTime, body);
        assert.ok(over > 0.45 && over < 6, env + ' ' + s.name + ' ' + over);
        assert.ok(Math.abs(s.way.length() - 1) < 1e-6 && s.field > 10 && s.field < 90);
        assert.ok(Math.abs(s.way.dot(s.up)) < 0.98, s.name);
      }
      assert.ok(shots[1].way.dot(up) < -0.4, 'looks down at the foot');
      assert.ok(shots[3].way.dot(up) > 0.4, 'looks up at the sky');
    }
  }
  const {f, id} = stands('probe', 'azuki-surface'),
    up = f.pos.clone().sub(bodyState(AZUKI, f.universalTime).position).normalize(),
    aside = new T.Vector3(1, 0, 0).cross(up).normalize(),
    noon = up.clone().add(aside).normalize(),
    shadow = surveyShots(f, id, AZUKI, f.universalTime, noon).find(s => s.name === '機体の影');
  assert.ok(shadow.way.dot(aside) < -0.1, 'the shadow lies away from the sun');
});
test('A dark place and a bright one come out alike, the right way up, without broken pixels', () => {
  const {wide: width, high: height} = FRAME,
    seen = light => {
      const from = new Uint16Array(width * height * 4);
      // The upper half (the later rows) is four times as bright.
      for (let i = 0; i < from.length; i++)
        from[i] = T.DataUtils.toHalfFloat(light * (i >= from.length / 2 ? 4 : 1));
      from[0] = 0x7e00;
      from[5] = 0x7c00;
      const image = {data: new Uint8ClampedArray(width * height * 4), width, height};
      develop(from, image, 1);
      const mean = (a, b) => image.data.slice(a, b).reduce((s, v) => s + v, 0) / (b - a),
        half = image.data.length / 2;
      return {top: mean(0, half), bottom: mean(half, 2 * half), gain: autoExposure(from)};
    },
    dark = seen(0.004),
    bright = seen(1);
  assert.ok(dark.gain > 100 * bright.gain);
  for (const p of [dark, bright]) assert.ok(p.top > p.bottom + 20, JSON.stringify(p));
  assert.ok(Math.abs(dark.top - bright.top) < 12);
});
test('The pool of a lamp by night keeps its marks', () => {
  const {wide: width, high: height} = FRAME,
    from = new Uint16Array(width * height * 4);
  // A dark ground, and over a fifth of the picture a pool two hundred times as bright, stone and dust by turns.
  for (let i = 0; i < width * height; i++) {
    const pool = i % width < width / 5,
      light = pool ? ((i >> 2) % 2 ? 0.6 : 0.3) : 0.003;
    for (let c = 0; c < 3; c++) from[i * 4 + c] = T.DataUtils.toHalfFloat(light);
  }
  const image = {data: new Uint8ClampedArray(width * height * 4), width, height};
  develop(from, image, 1);
  const mean = odd => {
    let sum = 0,
      n = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width / 5; x++) {
        const i = (height - 1 - y) * width + x;
        if ((i >> 2) % 2 === odd) ((sum += image.data[(y * width + x) * 4]), n++);
      }
    return sum / n;
  };
  assert.ok(mean(1) < 235, `stone ${mean(1)}`);
  assert.ok(mean(1) - mean(0) > 20, `${mean(1)} ${mean(0)}`);
});
