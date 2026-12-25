import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD,
  CLOUD_ALONE,
  CLOUD_WRAP,
  cloudDay,
  cloudDaylight,
  cloudDomeGLSL,
  cloudUnderGLSL,
  CLOUD_NEAR,
  cloudSeaGLSL,
  cloudSun,
  cloudThick
} from '../dist/cloud-air.js';
import {farLightning} from '../dist/cloud-dome.js';

test("Under Oboro's cloud the light turns from white to a dim orange, without a step", () => {
  let last = cloudDaylight(CLOUD_ALONE);
  assert.ok(last[2] > 0.8, 'white above');
  for (let h = CLOUD_ALONE; h >= 0; h -= 25) {
    const now = cloudDaylight(h);
    now.forEach((v, i) => assert.ok(Math.abs(v - last[i]) < 0.012 && v <= last[i] + 1e-9, `${h} m`));
    last = now;
  }
  assert.ok(last[0] > 2 * last[1] && last[1] > 2 * last[2] && last[0] > 0.3, 'orange, but one still sees');
});

test('Lightning is rare, over in a second, and the same whenever it is asked for', () => {
  let lit = 0,
    begun = 0,
    last = 0,
    most = 0;
  for (let t = 0; t < 7200; t += 1 / 30) {
    const {far, bright} = farLightning(t);
    assert.ok(far >= 25000 && far < 115001 && bright >= 0 && bright < 2);
    if (bright > 0.05) lit += 1 / 30;
    if (bright > 0.05 && t - last > 1.5) begun++;
    if (bright > 0.05) last = t;
    most = Math.max(most, bright);
  }
  assert.ok(begun > 120 && begun < 360, `${begun} in two hours`);
  assert.ok(lit / 7200 < 0.03 && most > 0.8, `${lit} s, ${most}`);
  assert.deepEqual(farLightning(1234.5), farLightning(1234.5));
});

test('The sun is there over the cloud, gone in it; the haze is thick in the cloud and thin above', () => {
  assert.equal(cloudSun(50000), 1);
  assert.ok(cloudSun(CLOUD.top - 1500) < 0.01);
  assert.equal(cloudThick(CLOUD.top + 1), 0);
  assert.ok(cloudThick((CLOUD.top + CLOUD.foot) / 2) > 5 * cloudThick(10000));
  assert.ok(cloudThick(0) > cloudThick(10000));
  assert.ok(cloudDay(-0.3) === 0 && cloudDay(0) > 0 && cloudDay(0.5) === 1);
});

test("Every scale of noise the dome uses divides the wrap of the eye's place", () => {
  const scales = [
    ...(cloudUnderGLSL + cloudDomeGLSL).matchAll(/,(\d+(?:\.\d*)?),(?:px|pixel\*|t\*pixel)/g)
  ].map(m => Number(m[1]));
  assert.ok(scales.length >= 9, `${scales.length}`);
  for (const s of scales) assert.ok(Number.isInteger(CLOUD_WRAP / s), `${s}`);
  for (const s of [400, 200, 50, 6.25]) assert.ok(Number.isInteger(CLOUD_NEAR / s), `${s}`);
  assert.match(cloudSeaGLSL(640000, 'low'), /CLOUD_STEPS 1/);
});
