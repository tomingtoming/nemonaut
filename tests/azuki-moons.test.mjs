// The two small moons of the red planet: where they go round it, the way to them and back by the planner, a landing
// in next to no weight.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {AZUKI, GOMA, KINAKO, MOON, SATELLITES, moonsOf, orbitShape, planetOfMoon} from '../dist/bodies.js';
import {bodyOrbitState, bodyState, circlesMoon, referenceBody} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {moonEncounter} from '../dist/moon-encounter.js';
import {homeStep, moonStep, moonStepNode, nextStop} from '../dist/moon-mission.js';
import {plannedOrbit} from '../dist/plan-forecast.js';
import {RocketLanding} from '../dist/rocket-landing.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {inEclipse} from '../dist/power.js';
import {sunward} from '../dist/celestial.js';
import * as T from 'three';
import '../dist/sample-craft.js';
import {flyLanding, orbit, place} from './fixtures/landing.mjs';

const about = f => bodyOrbitState(centerOfMass(f), f.vel, f.universalTime),
  craft = (body, height) => {
    const f = new Flight(preset('moonlander'), 'orbit', 1000);
    f.stageNext();
    orbit(f, body, height);
    return f;
  };
test('They go round Azuki, not home, and hold what is near them', () => {
  assert.deepEqual(moonsOf(AZUKI), [KINAKO, GOMA]);
  assert.ok(!SATELLITES.includes(KINAKO) && planetOfMoon('kinako') === AZUKI);
  assert.equal(planetOfMoon(MOON.id), null);
  assert.equal(planetOfMoon(AZUKI.id), null);
  for (const moon of [KINAKO, GOMA])
    for (const time of [0, 1e5, 4e7]) {
      const at = bodyState(moon, time),
        planet = bodyState(AZUKI, time),
        far = at.position.distanceTo(planet.position),
        {nearest, farthest} = orbitShape(moon);
      assert.ok(far > nearest - 1 && far < farthest + 1);
      const edge = at.position.clone().sub(planet.position).normalize();
      assert.equal(referenceBody(at.position.clone().addScaledVector(edge, moon.radius + 1000), time), moon);
      assert.equal(
        referenceBody(at.position.clone().addScaledVector(edge, moon.sphereOfInfluence * 1.01), time),
        AZUKI
      );
      // It throws a shadow of its own.
      assert.ok(
        inEclipse(at.position.clone().addScaledVector(sunward(at.position, time), -moon.radius - 500), time)
      );
    }
});
test('The way to them leads by way of Azuki', () => {
  for (const body of ['planet', 'sun', 'moon']) assert.equal(nextStop({bodyId: body}, GOMA), AZUKI);
  assert.equal(nextStop({bodyId: 'azuki'}, GOMA), GOMA);
  assert.equal(nextStop({bodyId: 'kinako'}, GOMA), AZUKI);
  assert.equal(nextStop({bodyId: 'planet'}, MOON), MOON);
});
test('The planner finds the way out from Azuki and back again, and a save keeps both plans', () => {
  for (const moon of [KINAKO, GOMA]) {
    const f = craft(AZUKI, AZUKI.guide.start),
      step = moonStep(f, about(f), moon);
    assert.equal(step.kind, 'departure');
    assert.equal(step.moon, moon);
    assert.equal(step.refusal, '');
    f.maneuver = moonStepNode(f, about(f), step.kind, moon);
    assert.ok(f.maneuver.departure.deltaV < 460, String(f.maneuver.departure.deltaV));
    assert.ok(moonStep(f, about(f), moon).planned);
    const met = moonEncounter(plannedOrbit(f.maneuver), [moon]);
    assert.ok(met && met.altitude < 1.5e6, moon.id + ' ' + met?.altitude);
    assert.deepEqual(loadFlight(JSON.parse(JSON.stringify(saveFlight(f)))).maneuver, f.maneuver);

    const g = craft(moon, moon.guide.start),
      back = moonStep(g, about(g), moon);
    assert.ok(circlesMoon(about(g)));
    assert.equal(back.moon, AZUKI);
    assert.match(back.action, /アズキへ行くマニューバ/);
    assert.equal(back.refusal, '');
    // No talk of the way home from here: that begins at Azuki.
    assert.equal(homeStep(g, about(g)), null);
    g.maneuver = moonStepNode(g, about(g), back.kind, moon);
    assert.equal(g.maneuver.departure.body, 'azuki');
    assert.ok(g.maneuver.departure.periapsis > AZUKI.atmosphereTop);
    assert.ok(moonStep(g, about(g), moon).planned);
    assert.deepEqual(loadFlight(JSON.parse(JSON.stringify(saveFlight(g)))).maneuver, g.maneuver);
  }
});
test('A lander comes down gently where it weighs next to nothing', () => {
  const f = craft(GOMA, GOMA.guide.start),
    landing = new RocketLanding();
  landing.start(f, {target: null, touchdown: 0.7});
  const planned = landing.forecast.deltaV,
    r = flyLanding(f, landing, {most: 20000});
  assert.equal(r.state, 'complete', r.message);
  assert.ok(!r.broken && r.touch < 1 && r.tilt < 8, JSON.stringify(r));
  assert.ok(landing.spent < planned * 1.2 + 5, landing.spent + ' of ' + planned);
});
test('A landing finds its way down to places all round them, though they turn', () => {
  for (const [moon, low, high] of [
    [KINAKO, 5000, 16000],
    [GOMA, 4000, 12000]
  ]) {
    const f = new Flight(preset('moon-expedition'), 'orbit', 2000);
    for (let i = 0; i < 3; i++) f.stageNext();
    for (const top of [low, high])
      for (const tilt of [0, 25]) {
        const i = (tilt * Math.PI) / 180,
          near = moon.radius + low,
          far = moon.radius + top;
        place(
          f,
          moon,
          new T.Vector3(0, far, 0),
          new T.Vector3(Math.sin(i), 0, Math.cos(i)).multiplyScalar(
            Math.sqrt(moon.mu * (2 / far - 2 / (near + far)))
          )
        );
        for (let k = 0; k < 8; k++) {
          const target = {body: moon.id, latitude: [-20, -5, 5, 20][k % 4], longitude: -160 + 43 * k},
            {plan} = RocketLanding.plan(f, {target, touchdown: 0.7});
          assert.ok(plan.forecast.miss < 50, `${moon.id} ${top} ${tilt} ${k}`);
        }
      }
    f.dispose();
  }
});
