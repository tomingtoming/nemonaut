// The one button for the next moment worth being there for: which one it is, where the warp to it ends, and that
// it never leads into the ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {MOON, PRIMARY, bodyOrbitState, bodyState} from '../dist/celestial.js';
import {apsisPlan} from '../dist/orbit-plan.js';
import {descentTime, nextMoment, GROUND_LEAD} from '../dist/next-moment.js';
import {AIR_LEAD, airLead} from '../dist/air-entry.js';
import {autoWarpLevel, pointPhase} from '../dist/auto-warp.js';
import {warpRefusal, CHUTE_WARP} from '../dist/warp-refusal.js';
import {coastDrift} from '../dist/coast-orbit.js';

const about = (body, r, v, time = 0) => {
  const at = bodyState(body, time);
  return bodyOrbitState(
    new T.Vector3(...r).add(at.position),
    new T.Vector3(...v).add(at.velocity),
    time,
    body
  );
};
const ask = (orbit, more = {}) =>
  nextMoment({orbit, landed: false, ignitionIn: null, orbited: true, turn: 30, chute: null, ...more});
/** Falls towards the Moon with this much speed across. */
const falling = across => about(MOON, [0, 1.5e6, 0], [0, -400, across]);

test('on a pass the nearest point comes first, then the air of the planet or the edge of the sphere', () => {
  const inward = falling(250),
    low = ask(inward);
  assert.equal(low.kind, 'moon');
  assert.equal(low.label, 'モナカのいちばん近くまで早送り');
  assert.ok(Math.abs(low.point.universalTime - apsisPlan(inward).periapsis.time) < 1e-6);
  assert.match(low.point.reached, /高さ \d+\.\d km/);
  const after = ask(about(MOON, [0, 1.5e6, 0], [0, 400, 250]));
  assert.ok(['leave', 'air'].includes(after.kind));
  assert.equal(after.refusal, '');
});
test('a path into the Moon is not warped along, and nothing behind the ground is offered', () => {
  const hit = ask(falling(20));
  assert.ok(falling(20).periapsis < 0);
  assert.equal(hit.kind, 'moon');
  assert.equal(hit.point, null);
  assert.match(hit.refusal, /モナカに当たります/);
});
test('the warp to the air ends with the time for a turn by hand, on an ellipse and on an open path', () => {
  assert.equal(airLead(20), AIR_LEAD);
  assert.equal(airLead(60), 105);
  assert.equal(airLead(190), 235);
  assert.equal(airLead(900), 240);
  for (const speed of [700, 1100]) {
    const orbit = about(PRIMARY, [0, 6e6, 0], [0, -speed, 150]),
      air = ask(orbit);
    assert.ok(orbit.periapsis < 70000);
    assert.equal(air.kind, 'air');
    const at = coastDrift(
      orbit.r.clone().add(orbit.center),
      orbit.relativeVelocity,
      0,
      air.point.universalTime
    );
    assert.ok(Math.abs(bodyOrbitState(at.position, at.velocity, 0, PRIMARY).altitude - 70000) < 50);
    assert.equal(air.point.lead, AIR_LEAD);
  }
});
test('a climb that is not over yet is not offered its fall; a craft that has been in orbit is', () => {
  const orbit = about(PRIMARY, [0, 690000, 0], [0, 300, 2000]);
  assert.ok(orbit.periapsis < 0 && orbit.vertical > 0);
  assert.equal(ask(orbit, {orbited: false}), null);
  assert.equal(ask(orbit)?.kind, 'air');
});
test('a planned burn that comes first is the next moment', () => {
  const orbit = falling(250);
  assert.equal(ask(orbit, {ignitionIn: 600}).kind, 'burn');
  assert.equal(ask(orbit, {ignitionIn: 60}).kind, 'moon', 'too near to be warped to');
  assert.equal(ask(orbit, {ignitionIn: 1e6}).kind, 'moon');
  const circle = about(PRIMARY, [0, 700000, 0], [0, 0, Math.sqrt(PRIMARY.mu / 700000)]);
  assert.equal(ask(circle), null);
});
test('under a parachute: to a quarter of a minute before the ground, at 10x at the most', () => {
  const at = altitude => about(PRIMARY, [0, 600000 + altitude, 0], [0, -7, 0]),
    open = {open: true, falling: 7},
    ground = ask(at(1400), {chute: open});
  assert.equal(ground.kind, 'ground');
  assert.equal(ground.point.lead, GROUND_LEAD);
  assert.ok(Math.abs(ground.point.universalTime - 200) < 1e-6);
  assert.equal(ask(at(100), {chute: open}), null, 'about to land');
  assert.equal(ask(at(1400), {chute: {open: true, falling: 0}}), null, 'not falling');
  const free = {physicalStop: '', refusal: '', railsBlocker: ''};
  assert.equal(autoWarpLevel(pointPhase(ground.point, 0), free), 10);
  assert.equal(autoWarpLevel(pointPhase(ground.point, 183), free), 4);
  assert.equal(pointPhase(ground.point, 186), null);
  // Reefed it falls faster than it will under the open one.
  assert.ok(Math.abs(descentTime(3500, {open: false, falling: 25}) - (2000 / 25 + 1500 / 7.07)) < 1);
});
test('an open parachute allows 10x in the air whatever the empty throttle says, and no more', () => {
  const input = {
    ...{docking: false, burn: '', ascent: '', autopilot: false, altitude: 2000, floor: 70000},
    ...{throttle: 1, keys: false, crashed: false, touch: false}
  };
  assert.equal(CHUTE_WARP, 10);
  assert.equal(warpRefusal({...input, chute: 10}), '');
  assert.match(warpRefusal({...input, chute: 50}), /10× まで/);
  assert.match(warpRefusal({...input, chute: 10, keys: true}), /操縦キー/);
  assert.match(warpRefusal({...input, throttle: 0, chute: null}), /4× まで/);
});
