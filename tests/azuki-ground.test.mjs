// The ground of Azuki (azuki-ground.ts): one height for physics and eye.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANYON,
  CRATERS,
  GROUND_RADIUS,
  HIGHEST,
  PLAIN,
  VOLCANO,
  azukiGroundGLSL,
  groundHeight,
  groundSlope
} from '../dist/azuki-ground.js';
import {AZUKI} from '../dist/bodies.js';

const places = count =>
    Array.from({length: count}, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / count,
        a = i * 2.399963229728653,
        r = Math.sqrt(1 - y * y);
      return [r * Math.cos(a), y, r * Math.sin(a)];
    }),
  degrees = slope => (Math.atan(Math.hypot(...slope)) * 180) / Math.PI;
/** The shader's own text as JavaScript: it is written in scalars only, so this is a change of a few words. */
const fromShader = (() => {
  const body = azukiGroundGLSL
    .replace(
      /float (azukiStep|azukiHeight)\(([^)]*)\)\{/g,
      (_, name, args) => `function ${name}(${args.replace(/float /g, '')}){`
    )
    .replace(/\bfloat /g, 'let ');
  return new Function(
    `const {sin,cos,sqrt,abs,min,max,exp,pow}=Math,atan=Math.atan2,clamp=(v,a,b)=>Math.min(b,Math.max(a,v));${body};return azukiHeight;`
  )();
})();
test('The shader has the very ground the physics has', () => {
  let worst = 0;
  for (const p of places(60000)) worst = Math.max(worst, Math.abs(fromShader(...p) - groundHeight(...p)));
  assert.ok(worst < 0.002, `${worst} m apart`);
});
test('Nothing lies under the canyon floor, nothing over the highest', () => {
  assert.equal(GROUND_RADIUS, AZUKI.radius);
  let low = Infinity,
    high = 0;
  for (const p of places(200000)) {
    const h = groundHeight(...p);
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  assert.ok(low > 0, `lowest ${low}`);
  assert.ok(high < HIGHEST && high > 12000, `highest ${high}`);
});
test('Most of it can be landed on; the canyon is deep and its floor level', () => {
  const slope = [0, 0, 0],
    all = places(20000)
      .map(p => (groundSlope(...p, slope), degrees(slope)))
      .sort((a, b) => a - b);
  assert.ok(all[10000] < 3, `half of it under ${all[10000]} degrees`);
  assert.ok(all[18000] < 6 && all[19999] < 65, `${all[18000]}, steepest ${all[19999]}`);
  let floor = 0;
  for (let u = -0.6; u < 0.9; u += 0.02) {
    const c = Math.cos(u),
      s = Math.sin(u);
    let least = Infinity;
    for (let v = -0.1; v <= 0.1; v += 0.002) {
      const p = [0, 1, 2].map(k => c * CANYON.middle[k] + s * CANYON.along[k] + v * CANYON.pole[k]),
        l = Math.hypot(...p);
      least = Math.min(least, groundHeight(p[0] / l, p[1] / l, p[2] / l));
    }
    if (least < 300) floor++;
  }
  assert.ok(floor > 70, `${floor} of 75 cuts reach the floor`);
  assert.ok(groundHeight(...VOLCANO) > PLAIN + 5000);
  assert.ok(CRATERS.every(c => groundHeight(...c.at) < PLAIN + 2500));
});
test('Under a craft the ground is as good as flat', () => {
  // The physics takes one plane under a craft: over 21 metres it is at most 15 cm off at the ends, which is ground
  // bent on 370 m, nearly everywhere; and nowhere is an edge sharper than 150 m.
  const bend = places(12000)
    .map(([x, y, z]) => {
      const e = 10 / GROUND_RADIUS,
        l = Math.hypot(y, z),
        t = [0, -z / l, y / l],
        q = [y * t[2] - z * t[1], z * t[0] - x * t[2], x * t[1] - y * t[0]],
        h = groundHeight(x, y, z),
        over = d =>
          Math.abs(
            groundHeight(x + e * d[0], y + e * d[1], z + e * d[2]) +
              groundHeight(x - e * d[0], y - e * d[1], z - e * d[2]) -
              2 * h
          ) / 100;
      return Math.max(over(t), over(q));
    })
    .sort((a, b) => a - b);
  assert.ok(1 / bend[11880] > 370, `99 of 100 places bend on more than ${1 / bend[11880]} m`);
  assert.ok(1 / bend[11999] > 150, `the sharpest on ${1 / bend[11999]} m`);
});
