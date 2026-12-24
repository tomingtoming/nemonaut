import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {BASIN, COAST_TERMS, coastField, coastGLSL, coastWater} from '../dist/coast.js';
import {PRIMARY} from '../dist/celestial.js';
import {RUNWAY} from '../dist/runway-navigation.js';
import {fixedToInertial, launchSiteOrientation, overWater, shoreline} from '../dist/surface-frame.js';

const R = PRIMARY.radius;
/** Planet-fixed unit direction `south` and `east` metres from the pad. */
const near = (south, east) => new T.Vector3(-south, R, east).normalize();
const distance = p => {
  const g = [0, 0, 0],
    f = coastField(p.x, p.y, p.z, g),
    slope = new T.Vector3(...g);
  slope.addScaledVector(p, -slope.dot(p));
  return (-f * R) / slope.length();
};
/** Whether every point within `radius` metres of the unit direction p is of one class (rings 100 m apart). */
const uniform = (p, radius, water) => {
  const a = new T.Vector3(1, 0, 0).addScaledVector(p, -p.x).normalize(),
    b = new T.Vector3().crossVectors(p, a);
  for (let r = 0; r <= radius; r += 100)
    for (let angle = 0; angle < 2 * Math.PI; angle += Math.PI / 16) {
      const q = p
        .clone()
        .addScaledVector(a, (r * Math.cos(angle)) / R)
        .addScaledVector(b, (r * Math.sin(angle)) / R)
        .normalize();
      if (coastWater(q.x, q.y, q.z) !== water) return false;
    }
  return true;
};
test('about half the globe is water, and the quick test agrees with the field everywhere', () => {
  let seed = 4711,
    wet = 0;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const count = 60000;
  for (let i = 0; i < count; i++) {
    const y = random() * 2 - 1,
      a = random() * 2 * Math.PI,
      r = Math.sqrt(1 - y * y),
      water = coastField(r * Math.cos(a), y, r * Math.sin(a)) > 0;
    assert.equal(coastWater(r * Math.cos(a), y, r * Math.sin(a)), water);
    if (water) wet++;
  }
  assert.ok(wet / count > 0.35 && wet / count < 0.55, `water fraction ${wet / count}`);
});
test('the places the game starts from keep their ground, with a margin', () => {
  // Land with at least 1 km to the nearest water: the pad, the campus around it, the runway with its
  // approaches and overruns (it lies 2 km north of the pad).
  for (const [south, east] of [
    [0, 0],
    [600, 600],
    [600, -600],
    [-600, 600],
    [-600, -600],
    [1000, 0],
    // The delivery sites: 600 m north and 3 km east of the pad.
    [-600, 0],
    [0, 3000],
    [200, 3200],
    [-250, 2800]
  ])
    assert.ok(
      uniform(near(south, east), east > 2000 ? 300 : 900, false),
      `land near the pad at ${south}, ${east}`
    );
  const runway = launchSiteOrientation('runway');
  for (let along = -1500; along <= RUNWAY.length + 1500; along += 250)
    for (const across of [-400, 0, 400]) {
      const p = new T.Vector3(across, R, RUNWAY.center - RUNWAY.length / 2 + along)
        .normalize()
        .applyQuaternion(runway);
      assert.ok(uniform(p, 1000, false), `land along the runway at ${along}, ${across}`);
    }
  // Open water for 1.5 km around the sea launch site and along the take-off run east of it.
  for (let run = 0; run <= 2500; run += 500)
    assert.ok(
      uniform(
        new T.Vector3(0, R, run).normalize().applyQuaternion(launchSiteOrientation('water')),
        1000,
        true
      )
    );
  const sea = launchSiteOrientation('water');
  for (let angle = 0; angle < 2 * Math.PI; angle += Math.PI / 8)
    for (const reach of [0, 750, 1500]) {
      const p = new T.Vector3(reach * Math.cos(angle), R, reach * Math.sin(angle))
        .normalize()
        .applyQuaternion(sea);
      assert.ok(coastWater(p.x, p.y, p.z), `water ${reach} m from the sea site`);
    }
  // The bank due south of the pad is where it always was, to the metre.
  assert.ok(Math.abs(distance(near(2000, 0))) < 1);
  assert.ok(Math.abs(distance(near(1990, 0)) - 10) < 1);
  assert.ok(Math.abs(distance(near(2030, 0)) + 30) < 1);
});
test('the shore distance and the inland direction are continuous across the coast', () => {
  for (const east of [0, 3000, 9000, 20000, 60000])
    for (let south = -3000, last = null; south < 30000; south += 20) {
      const point = fixedToInertial(near(south, east).multiplyScalar(R), 500),
        here = shoreline(point, 500);
      assert.equal(here.distance < 0, overWater(point, 500));
      if (last && Math.abs(here.distance) < 150 && Math.abs(last.distance) < 150) {
        assert.ok(
          Math.abs(here.distance - last.distance) < 80,
          'the distance moves about as fast as the point'
        );
        assert.ok(here.inland.dot(last.inland) > 0.9);
      }
      last = here;
    }
});
test('the shader is written from the same table', () => {
  for (const t of COAST_TERMS) {
    assert.equal(t.x, Math.fround(t.x));
    assert.ok(
      coastGLSL.includes(
        `vec3(${[t.x, t.y, t.z].map(v => (/[.e]/.test(String(v)) ? String(v) : v + '.')).join(',')})`
      )
    );
  }
  assert.ok(coastGLSL.includes(String(BASIN.chord)));
});
test('the shader leaves out only what cannot count', () => {
  // Inside the basin's plain part the global field has no weight; beyond the fine octaves' reach no sign is left to them.
  const fine = COAST_TERMS.filter(t => t.octave >= 7).reduce((sum, t) => sum + t.amplitude, 0),
    from = Number(/near=1\.-smoothstep\(([\d.]+),/.exec(coastGLSL)[1]);
  assert.ok(from > 10 * fine);
  const order = ['if(w<1.){', 'if(w<=0.&&near<=0.)', 'if(w>0.){', 'if(w<1.||loose>0.){', 'if(loose>0.){'].map(
    s => coastGLSL.indexOf(s)
  );
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)));
});
