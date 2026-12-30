// The way to the thread of glowing grains and home again can be flown with a craft from the shelf of samples: by the planner's
// own burns, each made at once, through the thread and back into the air of home, for less than Meridian has left in orbit.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {OBORO, PRIMARY} from '../dist/bodies.js';
import {preset} from '../dist/catalog.js';
import {bodyOrbitState, bodyState} from '../dist/celestial.js';
import {coastDrift, keplerDrift} from '../dist/coast-orbit.js';
import {Flight} from '../dist/core.js';
import {passOf} from '../dist/kompeito-band.js';
import {followEncounter} from '../dist/moon-encounter.js';
import {followOut} from '../dist/moon-leaving.js';
import {homeStep, moonStep, moonStepNode} from '../dist/moon-mission.js';
import {planMidTime} from '../dist/plan-forecast.js';
import {boundFor} from '../dist/planet-mission.js';

const DAY = 21600,
  /** What the ascent autopilot leaves in Meridian's second stage on a 90 km orbit (m/s; flown 2026-12-30: 3499). */
  LEFT = 3450;
function traveller(day, height) {
  const f = new Flight(preset('orbiter'), 'orbit'),
    place = o => [o.r.clone().add(o.center), o.relativeVelocity.clone().add(o.bodyVelocity)],
    set = (pos, vel, time) => {
      f.pos.copy(pos).sub(f.stats.com.clone().applyQuaternion(f.q));
      f.vel.copy(vel);
      f.time += time - f.universalTime;
      f.universalTime = time;
      f.orbit = bodyOrbitState(pos, vel, time);
    },
    coast = to => {
      for (let n = 0; f.universalTime < to - 1e-6 && n < 50; n++) {
        const o = f.orbit,
          edge = Math.min(followOut(o)?.exit ?? Infinity, followEncounter(o)?.enter ?? Infinity) + 1,
          stop = Math.min(to, edge),
          at = coastDrift(...place(o), o.universalTime, stop - o.universalTime);
        set(at.position, at.velocity, stop);
      }
    };
  let spent = 0;
  const push = impulse => {
      const [pos, vel] = place(f.orbit);
      spent += impulse.length();
      set(pos, vel.add(impulse), f.universalTime);
    },
    burn = node => {
      coast(planMidTime(node));
      push(new T.Vector3(...node.impulse));
    };
  f.stageNext();
  f.throttle = 0;
  const {position, velocity} = bodyState(PRIMARY, day * DAY),
    r = PRIMARY.radius + height;
  set(
    position.add(new T.Vector3(0, r, 0)),
    velocity.add(new T.Vector3(0, 0, Math.sqrt(PRIMARY.mu / r))),
    day * DAY
  );
  return {f, coast, push, burn, spent: () => spent};
}
/** The cheapest single burn on a circle about Oboro after which the next round leads through the thread. */
function wayThrough(o) {
  const start = o.universalTime,
    round = 2 * Math.PI * Math.sqrt(o.r.length() ** 3 / OBORO.mu);
  let best = null;
  for (let k = 0; k < 48; k++) {
    const wait = Math.max(1, (k * round) / 48),
      {position, velocity} = keplerDrift(o.r, o.relativeVelocity, OBORO.mu, wait),
      ahead = velocity.clone().normalize(),
      aside = position.clone().cross(velocity).normalize();
    for (let more = 30; more <= 780; more += 30)
      for (let turn = -240; turn <= 240; turn += 40) {
        const cost = Math.hypot(more, turn);
        if (best && cost >= best.cost) continue;
        const impulse = ahead.clone().multiplyScalar(more).addScaledVector(aside, turn),
          v = velocity.clone().add(impulse),
          half = 1 / (2 / position.length() - v.lengthSq() / OBORO.mu);
        if (half < 0) continue;
        const long = 0.98 * 2 * Math.PI * Math.sqrt(half ** 3 / OBORO.mu),
          end = keplerDrift(position, v, OBORO.mu, long);
        if (passOf(end.position, end.velocity, start + wait + long, long).near < 0.7)
          best = {cost, wait, impulse, long};
      }
  }
  return best;
}
test('From an orbit about home through the thread and back into home’s air with what Meridian has left', () => {
  const {f, coast, push, burn, spent} = traveller(3, 9e4),
    there = () => moonStepNode(f, f.orbit, undefined, OBORO),
    back = () => moonStepNode(f, f.orbit, 'return', OBORO);
  burn(there());
  coast(followOut(f.orbit).exit + 10);
  for (let i = 0; i < 5 && moonStep(f, f.orbit, OBORO).kind === 'correction'; i++) burn(there());
  coast(boundFor(f.orbit, OBORO).enter + 10);
  burn(there());
  assert.ok(f.orbit.bodyId === OBORO.id && f.orbit.stable);
  const way = wayThrough(f.orbit);
  assert.ok(way && way.cost < 700, JSON.stringify(way?.cost));
  coast(f.universalTime + way.wait);
  push(way.impulse);
  coast(f.universalTime + way.long);
  burn(back());
  coast(followOut(f.orbit).exit + 10);
  for (let i = 0; i < 5 && homeStep(f, f.orbit)?.state === 'ready'; i++) burn(back());
  coast(boundFor(f.orbit, PRIMARY).enter + 10);
  for (let i = 0; i < 4 && homeStep(f, f.orbit)?.state === 'ready'; i++) burn(back());
  assert.ok(f.orbit.bodyId === PRIMARY.id && f.orbit.periapsis < 60000 && f.orbit.periapsis > 10000);
  assert.ok(spent() < LEFT, `${spent()} m/s`);
  f.dispose();
});
