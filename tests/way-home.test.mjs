// What the way home takes, against the searches that fly it, and what is said when it is not there.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {MOON, bodyOrbitState, bodyState} from '../dist/celestial.js';
import {searchLunarReturn} from '../dist/lunar-return.js';
import {deltaVLeft, homeNeed, strandedBy} from '../dist/way-home.js';
import {moonStepNode} from '../dist/moon-mission.js';
import {flightGoal} from '../dist/flight-guide.js';

/** A circle about the Moon, tilted out of the plane it moves in about the line to the planet (the worst way). */
function circle(altitude, tilt, time = 30000) {
  const moon = bodyState(MOON, time),
    out = moon.position
      .clone()
      .sub(bodyState({id: 'planet'}).position)
      .normalize(),
    along = moon.velocity
      .clone()
      .normalize()
      .applyAxisAngle(out, (tilt * Math.PI) / 180),
    r = MOON.radius + altitude;
  return {
    pos: out.multiplyScalar(r).add(moon.position),
    vel: along.multiplyScalar(Math.sqrt(MOON.mu / r)).add(moon.velocity),
    time
  };
}
function put(name, {pos, vel, time}, fuel = 1) {
  const f = new Flight(preset(name), 'orbit');
  f.stageNext();
  f.pos.copy(pos);
  f.vel.copy(vel);
  f.universalTime = time;
  f.throttle = 0;
  for (const [id, kg] of f.fuel) f.fuel.set(id, kg * fuel);
  f.orbit = bodyOrbitState(pos, vel, time);
  return f;
}
test('the least Δv home is a little under what the search finds, from every circle about the Moon', () => {
  for (const altitude of [10000, 20000, 100000, 500000]) {
    const {pos, vel, time} = circle(altitude, 0),
      need = homeNeed(bodyOrbitState(pos, vel, time)),
      found = searchLunarReturn(pos, vel, time).deltaV;
    assert.ok(need <= found && need > found * 0.94, `${altitude}: ${need} for ${found}`);
  }
});
test('a return that is not found says what is missing: fuel, or the moment', () => {
  // The player's orbit: 19.7 km, 32.8° off.
  const orbit = circle(19700, 32.8),
    why = fuel => {
      const f = put('lunar-return', orbit, fuel);
      try {
        return {
          have: deltaVLeft(f),
          said: (() => {
            try {
              moonStepNode(f, f.orbit, 'return');
              return '';
            } catch (error) {
              return error.message;
            }
          })()
        };
      } finally {
        f.dispose();
      }
    };
  const rich = why(1);
  assert.ok(rich.have > 400, String(rich.have));
  assert.match(rich.said, /今のモナカの位置では、傾斜角.*で作れます.*燃料は足りています/);
  let share = 1;
  while (why(share).have > 244) share *= 0.93;
  const poor = why(share);
  assert.match(poor.said, /必要なΔvは少なくとも \d+ m\/s、残りは \d+ m\/s：あと約 \d+ m\/s 足りません/);
  assert.doesNotMatch(poor.said, /探索範囲/);
});
test('the goal line stops offering the way home once no fuel can take the craft there', () => {
  // The end of that flight: out of the Moon's reach, periapsis 2,960 km, 2 m/s left.
  const centre = bodyState({id: 'planet'}).position,
    high = 600000 + 13094700,
    low = 600000 + 2960000,
    speed = Math.sqrt((2 * 3.5316e12 * low) / (high * (high + low))),
    f = put(
      'lunar-return',
      {pos: centre.clone().add(new T.Vector3(0, -high, 0)), vel: new T.Vector3(0, 0, speed), time: 0},
      0.002
    ),
    goal = {
      ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
      ...{controllable: true, piloted: false, thrusting: false, chute: 'stowed', maxAltitude: 1.3e7},
      ...{altitude: 1.25e7, apoapsis: 13094700, periapsis: 2960000, orbited: true, nextStage: []},
      reached: new Set(['space', 'orbit', 'moon-arrival', 'moon-orbit', 'moon-landing'])
    };
  try {
    assert.equal(f.orbit.bodyId, 'planet');
    const stranded = strandedBy(f, f.orbit);
    assert.ok(stranded && stranded.need > 100 && stranded.need < 300, JSON.stringify(stranded));
    assert.equal(flightGoal({...goal, stranded: null}).action, 'home');
    const said = flightGoal({...goal, stranded});
    assert.equal(said.action, 'stranded');
    assert.match(said.text, /モナカに降りた機体です。.*残りの燃料は \d+ m\/s、母星へ帰るには/);
    assert.equal(homeNeed({...f.orbit, periapsis: 50000}), 0, 'falling home already');
  } finally {
    f.dispose();
  }
  assert.equal(
    flightGoal({...goal, reached: new Set(), chute: 'none', stranded: {need: 60, have: 0}}).action,
    null
  );
});
