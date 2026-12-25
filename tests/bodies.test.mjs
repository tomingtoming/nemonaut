import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  BODIES,
  MOON,
  PLANETS,
  PRIMARY,
  SATELLITES,
  SUN,
  aroundHome,
  bodyById,
  hasAir,
  isBodyId,
  moonsOf,
  orbitShape,
  reachOf,
  satelliteById
} from '../dist/bodies.js';
import {
  bodyOrbitState,
  bodyState,
  circlesMoon,
  moonTrial,
  nearestMoon,
  referenceBody,
  satelliteOrbit
} from '../dist/celestial.js';
import {center, PLANET} from '../dist/planet.js';
import {named, namedEnglish, withBodyNames} from '../dist/body-names.js';
import {nearEdges} from '../dist/coast-orbit.js';
import {surfaceAngularVelocity, surfaceOrientation} from '../dist/surface-frame.js';

test('the table is a tree: one root, every other body with a parent, an orbit and an edge', () => {
  assert.deepEqual(
    BODIES.filter(b => b.parent === null).map(b => b.id),
    ['sun']
  );
  assert.equal(new Set(BODIES.map(b => b.id)).size, BODIES.length);
  assert.ok(PRIMARY.parent === 'sun' && !moonsOf(SUN).length && !satelliteById('sun'));
  for (const planet of PLANETS)
    assert.ok(
      Math.abs(planet.sphereOfInfluence / (planet.orbitRadius * (planet.mu / SUN.mu) ** 0.4) - 1) < 0.02
    );
  for (const moon of SATELLITES) {
    assert.equal(bodyById(moon.id), moon);
    assert.equal(satelliteById(moon.id), moon);
    assert.ok(moonsOf(bodyById(moon.parent)).includes(moon));
    assert.ok(aroundHome(moon.id));
    // The edge of its own pull by the usual rule of the patched conics.
    const rule = moon.orbitRadius * (moon.mu / bodyById(moon.parent).mu) ** 0.4;
    assert.ok(Math.abs(moon.sphereOfInfluence / rule - 1) < 0.02, `${moon.id} ${rule}`);
  }
  // No sphere reaches into another one, wherever the two are.
  for (const [i, a] of SATELLITES.entries())
    for (const b of SATELLITES.slice(i + 1))
      assert.ok(
        orbitShape(b).nearest - b.sphereOfInfluence > orbitShape(a).farthest + a.sphereOfInfluence,
        a.id + ' and ' + b.id
      );
  assert.ok(isBodyId('planet') && isBodyId('sun') && !isBodyId('pluto') && !isBodyId(3));
  assert.equal(satelliteById('planet'), null);
  assert.throws(() => bodyById('nowhere'), /未知の天体/);
  assert.ok(hasAir(PRIMARY) && !hasAir(MOON));
});

test('the first moon stands to the bit where the circle in the equator had it', () => {
  const rate = Math.sqrt(PLANET.mu / 12000000 ** 3),
    period = (2 * Math.PI) / rate;
  for (const time of [0, 1, 12345.678, 9e6 + 0.1]) {
    const angle = 1.70000004768372 + (time % period) * rate,
      at = center.clone().add(new T.Vector3(0, 12000000 * Math.cos(angle), 12000000 * Math.sin(angle)));
    assert.deepEqual(bodyState(MOON, time).position.toArray(), at.toArray());
  }
});

test('every moon moves on the orbit its elements say, about its parent', () => {
  for (const moon of SATELLITES) {
    const {period, nearest, farthest} = orbitShape(moon),
      parent = bodyById(moon.parent);
    for (const part of [0, 0.13, 0.5, 0.77, 3.3]) {
      const time = part * period,
        {position, velocity} = bodyState(moon, time),
        o = satelliteOrbit(moon, time),
        r = position.distanceTo(bodyState(parent, time).position);
      assert.ok(r > nearest - 1 && r < farthest + 1);
      assert.ok(Math.abs(o.eccentricity - moon.orbit.eccentricity) < 1e-9);
      assert.ok(Math.abs(Math.acos(Math.min(1, o.normal.x)) - moon.orbit.inclination) < 1e-7);
      assert.ok(Math.abs(o.period / period - 1) < 1e-9);
      // The velocity is the change of the place.
      const step = bodyState(moon, time + 1).position.sub(bodyState(moon, time - 1).position);
      assert.ok(step.multiplyScalar(0.5).distanceTo(velocity) < 0.01);
    }
  }
});

test('the body that holds a craft is found down the tree', () => {
  assert.equal(referenceBody(center.clone().add(new T.Vector3(0, 700000, 0)), 5).id, 'planet');
  for (const moon of SATELLITES)
    for (const time of [0, 4e5, 3.3e6]) {
      const {position} = bodyState(moon, time),
        edge = moon.sphereOfInfluence;
      for (const way of [new T.Vector3(1, 0, 0), new T.Vector3(0, 0.6, -0.8), new T.Vector3(0, -0.6, 0.8)]) {
        assert.equal(referenceBody(position.clone().addScaledVector(way, edge - 1), time), moon);
        assert.equal(referenceBody(position.clone().addScaledVector(way, edge + 1), time).id, moon.parent);
      }
      const near = nearestMoon(position.clone().add(new T.Vector3(moon.radius + 500, 0, 0)), time);
      assert.equal(near.moon, moon);
      assert.ok(Math.abs(near.height - 500) < 1e-6);
    }
});

test('a low circle about every moon is a closed orbit there', () => {
  for (const moon of SATELLITES) {
    const {pos, vel} = moonTrial(moon, 777, moon.guide.start),
      o = bodyOrbitState(pos, vel, 777);
    assert.equal(o.body, moon);
    assert.ok(circlesMoon(o) && o.stable);
    assert.ok(Math.abs(o.apoapsis - moon.guide.start) < 0.01);
    assert.ok(moon.guide.ascent.least > moon.surface.highest / 4);
  }
  assert.ok(reachOf(MOON) < orbitShape(MOON).nearest - MOON.sphereOfInfluence);
  assert.deepEqual(
    nearEdges(PRIMARY).map(b => b.id),
    ['planet', ...SATELLITES.map(b => b.id)]
  );
  assert.deepEqual(nearEdges(MOON), [MOON]);
  assert.deepEqual(nearEdges(SUN), PLANETS);
});

test('a body turns as the table says', () => {
  for (const body of BODIES) {
    const rate = body.rotationPeriod ? (2 * Math.PI) / body.rotationPeriod : 0;
    assert.equal(surfaceAngularVelocity(body).x, rate);
    const turned = surfaceOrientation(1000, body).angleTo(new T.Quaternion());
    assert.ok(Math.abs(turned - Math.abs(rate) * 1000) < 1e-6);
  }
});

test("the texts about the Moon take another moon's name, in both languages", () => {
  assert.equal(named('モナカを回る軌道に入る', MOON), 'モナカを回る軌道に入る');
  assert.equal(named('モナカを回る軌道に入る', PRIMARY), 'モナカを回る軌道に入る');
  const other = {english: 'Koyuki'};
  assert.equal(namedEnglish("Enter Monaka's sphere", other), "Enter Koyuki's sphere");
  assert.equal(namedEnglish('A Monaka orbit around Monaka', other), 'A Koyuki orbit around Koyuki');
  const all = withBodyNames({モナカへ移る: 'Go to Monaka', 停止: 'Stop'});
  assert.equal(all['モナカへ移る'], 'Go to Monaka');
  for (const moon of SATELLITES)
    if (moon !== MOON) assert.equal(all[named('モナカへ移る', moon)], 'Go to ' + moon.english);
});
