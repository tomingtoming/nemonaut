import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PLANET, center} from '../dist/planet.js';
import {bodyOrbitState} from '../dist/celestial.js';
import {moonEncounter, followEncounter} from '../dist/moon-encounter.js';
import {searchLunarDeparture} from '../dist/lunar-departure.js';
import {predictTrajectory} from '../dist/trajectory.js';

const r = PLANET.radius + 110e3,
  pos = center.clone().add(new T.Vector3(0, r, 0)),
  vel = new T.Vector3(0, 0, Math.sqrt(PLANET.mu / r));

test('the meeting with the Moon after a departure burn is the one the step-by-step prediction finds', () => {
  const plan = searchLunarDeparture(pos, vel, 500),
    after = bodyOrbitState(plan.position, plan.afterVelocity, plan.time),
    e = moonEncounter(after),
    stepped = predictTrajectory(plan.position, plan.afterVelocity, plan.time, {
      duration: plan.duration * 1.6
    });
  assert.ok(e.enter !== null);
  const entered = stepped.events.find(x => x.type === 'enter-moon');
  assert.ok(Math.abs(e.enter - entered.time) < 5, e.enter + ' ' + entered.time);
  assert.ok(
    Math.abs(e.altitude - stepped.closest.altitude) < 5000,
    e.altitude + ' ' + stepped.closest.altitude
  );
  assert.ok(Math.abs(e.time - stepped.closest.time) < 60);
  // The search begins at the burn: nothing before it is an answer.
  assert.ok(e.time > plan.time && e.path[0].time === plan.time);
  assert.equal(followEncounter(after), followEncounter(after));
});
test('a low orbit is not said to come near the Moon; one that misses says how near and when, after the burn', () => {
  assert.equal(moonEncounter(bodyOrbitState(pos, vel, 500)), null);
  const high = Math.sqrt(PLANET.mu * (2 / r - 2 / (r + 12e6)));
  let missed = 0;
  for (let time = 0; time < 1e5; time += 17000) {
    const e = moonEncounter(bodyOrbitState(pos, vel.clone().setLength(high), time));
    assert.ok(e.time >= time && e.time <= time + e.horizon);
    if (e.enter === null) missed++;
    else assert.ok(e.enter > time && e.time >= e.enter);
  }
  assert.ok(missed > 0);
});

test('an escape orbit has an answer about the Moon, not an error', () => {
  const up = 160.5,
    o = bodyOrbitState(
      center.clone().add(new T.Vector3(0, PLANET.radius + 124700, 0)),
      new T.Vector3(0, up, Math.sqrt(3186.8 ** 2 - up * up)),
      2865.8
    );
  assert.ok(o.energy > 0);
  assert.doesNotThrow(() => moonEncounter(o));
});
