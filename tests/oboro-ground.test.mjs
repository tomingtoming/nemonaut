// The ground of Oboro (oboro-ground.ts): one height for physics and eye.
import test from 'node:test';
import assert from 'node:assert/strict';
import {OBORO} from '../dist/bodies.js';
import {
  DOMES,
  HIGHLAND,
  OBORO_HIGHEST,
  OBORO_HIGHLAND,
  OBORO_PLAIN,
  OBORO_RADIUS,
  oboroGroundGLSL,
  oboroHeight,
  oboroSlope
} from '../dist/oboro-ground.js';

const places = count =>
    Array.from({length: count}, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / count,
        a = i * 2.399963229728653,
        r = Math.sqrt(1 - y * y);
      return [r * Math.cos(a), y, r * Math.sin(a)];
    }),
  degrees = slope => (Math.atan(Math.hypot(...slope)) * 180) / Math.PI,
  /** Strewn round a place, out to so many metres. */
  round = (at, reach, count) =>
    Array.from({length: count}, (_, i) => {
      const r = (reach / OBORO_RADIUS) * Math.sqrt((i + 0.5) / count),
        a = i * 2.399963229728653,
        l = Math.hypot(at[1], at[2]),
        e = [0, -at[2] / l, at[1] / l],
        f = [at[1] * e[2] - at[2] * e[1], -at[0] * e[2], at[0] * e[1]],
        p = at.map((v, k) => v + r * (Math.cos(a) * e[k] + Math.sin(a) * f[k])),
        s = Math.hypot(...p);
      return p.map(v => v / s);
    });
const fromShader = (() => {
  const body = oboroGroundGLSL
    .replace(
      /float (oboroStep|oboroHeight)\(([^)]*)\)\{/g,
      (_, name, args) => `function ${name}(${args.replace(/float /g, '')}){`
    )
    .replace(/\bfloat /g, 'let ');
  return new Function(
    `const {sin,sqrt}=Math,clamp=(v,a,b)=>Math.min(b,Math.max(a,v));${body};return oboroHeight;`
  )();
})();
test('The shader has the very ground of Oboro the physics has', () => {
  let worst = 0;
  for (const p of [...places(40000), ...round(HIGHLAND, 300000, 20000)])
    worst = Math.max(worst, Math.abs(fromShader(...p) - oboroHeight(...p)));
  assert.ok(worst < 0.002, `${worst} m apart`);
});
test('Plains one can land on nearly anywhere, a highland four kilometres up, domes with flat tops', () => {
  assert.equal(OBORO_RADIUS, OBORO.radius);
  const slope = [0, 0, 0],
    steep = list => list.map(p => (oboroSlope(...p, slope), degrees(slope))).sort((a, b) => a - b),
    heights = places(150000).map(p => oboroHeight(...p));
  assert.ok(
    Math.min(...heights.slice(0, 1e5)) > 0 && Math.min(...heights.slice(1e5)) > 0,
    `lowest ${heights.reduce((a, b) => Math.min(a, b))}`
  );
  assert.ok(heights.reduce((a, b) => Math.max(a, b)) < OBORO_HIGHEST);
  const all = steep(places(20000));
  assert.ok(all[18000] < 2.5 && all[19999] < 30, `${all[10000]} ${all[18000]} ${all[19999]}`);
  const top = round(HIGHLAND, 110000, 4000),
    folds = steep(top);
  assert.ok(top.every(p => Math.abs(oboroHeight(...p) - OBORO_HIGHLAND - OBORO_PLAIN) < 900));
  assert.ok(folds[2000] < 6 && folds[3999] < 14, `${folds[2000]} ${folds[3999]}`);
  assert.ok(DOMES.length >= 24);
  for (const d of DOMES) {
    const [first, ...rest] = round(d.at, 0.6 * d.radius, 60);
    assert.ok(steep([first, ...rest])[54] < 4);
    const rim = steep(round(d.at, 1.05 * d.radius, 3000));
    assert.ok(rim[2999] < 26 && rim[2999] > 9, `rim ${rim[2999]}`);
  }
});
test('Under a craft that ground is as good as flat', () => {
  const bend = [
    ...places(8000),
    ...round(HIGHLAND, 260000, 4000),
    ...DOMES.flatMap(d => round(d.at, 1.05 * d.radius, 100))
  ]
    .map(([x, y, z]) => {
      const e = 10 / OBORO_RADIUS,
        l = Math.hypot(y, z),
        t = [0, -z / l, y / l],
        q = [y * t[2] - z * t[1], z * t[0] - x * t[2], x * t[1] - y * t[0]],
        h = oboroHeight(x, y, z),
        over = d =>
          Math.abs(
            oboroHeight(x + e * d[0], y + e * d[1], z + e * d[2]) +
              oboroHeight(x - e * d[0], y - e * d[1], z - e * d[2]) -
              2 * h
          ) / 100;
      return Math.max(over(t), over(q));
    })
    .sort((a, b) => a - b);
  assert.ok(1 / bend.at(-1) > 400, `the sharpest bends on ${1 / bend.at(-1)} m`);
});
