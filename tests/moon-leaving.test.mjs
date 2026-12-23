// The way on after the Moon: the drawn path against the flight itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import {MOON, advanceCelestialOrbit, bodyOrbitState, bodyState} from '../dist/celestial.js';
import {followLeaving, homeText} from '../dist/moon-leaving.js';

function leave(dv, side = 1, time = 5000) {
  const moon = bodyState(MOON, time),
    out = moon.position
      .clone()
      .sub(bodyState({id: 'planet'}).position)
      .normalize(),
    along = moon.velocity.clone().normalize(),
    r = MOON.radius + 19700,
    speed = Math.sqrt(MOON.mu / r) + dv;
  return {
    pos: out.multiplyScalar(r * side).add(moon.position),
    vel: along.multiplyScalar(-speed * 1).add(moon.velocity),
    time
  };
}
test('the path after the Moon is the one flown, with its lowest point over the planet', () => {
  for (const dv of [243, 270, 300]) {
    let {pos, vel, time} = leave(dv);
    const way = followLeaving(bodyOrbitState(pos, vel, time));
    assert.ok(way && way.time > way.exit, String(dv));
    let least = Infinity,
      next = 1;
    while (time < way.time + 600) {
      const at = way.path[next];
      ({pos, vel} = advanceCelestialOrbit(pos, vel, pos.clone().set(0, 0, 0), 2, time));
      time += 2;
      const o = bodyOrbitState(pos, vel, time);
      if (o.bodyId === 'planet') least = Math.min(least, o.altitude);
      if (at && time >= at.time) {
        assert.ok(pos.distanceTo(at.position) < 20000, `${dv} at ${time}: ${pos.distanceTo(at.position)}`);
        next++;
      }
      if (o.altitude < 0) break;
    }
    if (way.periapsis > 0) assert.ok(Math.abs(least - way.periapsis) < 20000, `${least} ${way.periapsis}`);
    assert.match(homeText(way), way.periapsis > 70000 ? /大気の外/ : /大気に入る|地表/);
  }
});
test('an orbit that stays at the Moon, or about the planet, has no way on', () => {
  const {pos, vel, time} = leave(0);
  assert.equal(followLeaving(bodyOrbitState(pos, vel, time)), null);
  assert.equal(
    followLeaving(bodyOrbitState(bodyState({id: 'planet'}).position.clone().setX(7e5), vel, 0)),
    null
  );
});
