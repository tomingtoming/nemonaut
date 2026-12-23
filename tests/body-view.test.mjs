// A new body comes into the picture by itself, and a view the player turned stays his.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {MOON, PRIMARY, bodyState, bodyUp} from '../dist/celestial.js';
import {SUN_DIRECTION} from '../dist/power.js';
import {BodyView, bodyInView, bodyViewOffset, highOver} from '../dist/body-view.js';

const time = 1000;
function setup(body, altitude, way) {
  const {position: center} = bodyState(body, time),
    position = center.clone().addScaledVector(way.clone().normalize(), body.radius + altitude),
    camera = new T.PerspectiveCamera(40, 16 / 9, 0.1, 1e8);
  return {center, position, camera, up: bodyUp(position, time)};
}
const look = (camera, target, up) => {
  camera.up.copy(up);
  camera.lookAt(target);
};
test('from every height and side the framed view has the body in it, and the craft before it', () => {
  for (const body of [MOON, PRIMARY])
    for (const altitude of [75e3, 143e3, 600e3, 1.5e6, 2.1e6])
      for (const way of [
        SUN_DIRECTION,
        SUN_DIRECTION.clone().negate(),
        new T.Vector3(1, 0.2, 0),
        new T.Vector3(0, 1, 1)
      ]) {
        const {center, position, camera, up} = setup(body, altitude, way);
        assert.ok(highOver(body, altitude));
        camera.position.copy(position).add(bodyViewOffset(30, up, body, altitude, SUN_DIRECTION));
        look(camera, position, up);
        assert.ok(Math.abs(camera.position.distanceTo(position) - 30) < 1e-3);
        assert.ok(bodyInView(camera, center, body.radius), `${body.id} ${altitude}`);
      }
  assert.ok(!highOver(PRIMARY, 60000), 'in the air the view stays level');
  assert.ok(!highOver(MOON, 1500), 'and near the ground');
});
test('the camera comes round when the Moon is reached, not against the hand of the player', () => {
  const craft = {},
    away = setup(PRIMARY, 9e6, new T.Vector3(0, 0, 1)),
    near = setup(MOON, 143e3, SUN_DIRECTION.clone().negate()),
    fly = turnedAt => {
      const view = new BodyView(),
        step = (now, s, body, warp = 1) => {
          view.update(
            now,
            craft,
            {position: s.position, universalTime: time, altitude: body === MOON ? 143e3 : 9e6, warp},
            s.camera,
            s.position,
            s.center,
            SUN_DIRECTION
          );
        };
      near.camera.position.copy(near.position).addScaledVector(near.up, -30);
      look(
        near.camera,
        near.position,
        near.up
          .clone()
          .cross(new T.Vector3(1, 0, 0))
          .normalize()
      );
      step(0, away, PRIMARY);
      for (let now = 100; now < 9000; now += 100) {
        if (now === turnedAt) view.turned(now);
        step(now, near, MOON, now < 500 ? 100 : 1);
      }
      look(near.camera, near.position, near.up);
      return bodyInView(near.camera, near.center, MOON.radius);
    };
  assert.equal(fly(null), true);
  assert.equal(fly(700), false, 'turned by the player meanwhile: left alone');
});
test('on the way down the ground comes into the picture, also on the way back from the map', () => {
  const craft = {},
    low = setup(MOON, 1900, new T.Vector3(1, 0.2, 0)),
    view = new BodyView(),
    step = (now, more) =>
      view.update(
        now,
        craft,
        {position: low.position, universalTime: time, altitude: 1900, warp: 1, ...more},
        low.camera,
        low.position,
        low.center,
        SUN_DIRECTION
      ),
    skyward = () => {
      low.camera.position
        .copy(low.position)
        .addScaledVector(low.up, -30)
        .add(new T.Vector3(0, 0, 5));
      look(low.camera, low.position, low.up);
      return bodyInView(low.camera, low.center, MOON.radius);
    },
    settle = (from, more) => {
      for (let now = from; now < from + 3000; now += 100) step(now, more);
      look(low.camera, low.position, low.up);
      return bodyInView(low.camera, low.center, MOON.radius);
    };
  assert.equal(skyward(), false);
  step(0, {falling: false});
  assert.equal(settle(100, {falling: false}), false, 'a hop is left alone');
  assert.equal(settle(4000, {falling: true}), true, 'the descent begins');
  // The player turned the view, long ago, and comes back from the map to nothing but stars.
  view.turned(8000);
  skyward();
  assert.equal(settle(20000, {falling: true}), false, 'his own view');
  step(24000, {falling: true, covered: true});
  assert.equal(settle(24100, {falling: true, covered: false}), true);
});
