// The view from behind as time goes on: with the craft, out of the ground, until the player takes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {BehindView, behindDistance, pilotAxes, ViewRound} from '../dist/behind-view.js';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';

const with_ = (name, run) => {
  const f = new Flight(preset(name), 'orbit');
  try {
    return run(f, new BehindView());
  } finally {
    f.dispose();
  }
};
const X = new T.Vector3(1, 0, 0);
/** Degrees between the up of the picture and the pilot's, seen along the line of sight. */
const rolled = (seen, f) => {
  const sight = seen.offset.clone().normalize(),
    up = pilotAxes(f).up.projectOnPlane(sight).normalize();
  return (seen.up.angleTo(up) * 180) / Math.PI;
};
test('it goes with a craft that rolls and yaws, smoothly, also through the pole', () => {
  with_('space-tug', (f, view) => {
    view.start(f);
    let last = view.step(f, 0, 20);
    const {ahead, up} = pilotAxes(f);
    for (const axis of [ahead, up, up.clone().cross(ahead)])
      for (let i = 0; i < 300; i++) {
        // 40° a second, more than once round all in all.
        f.q.premultiply(new T.Quaternion().setFromAxisAngle(axis, (40 * Math.PI) / 180 / 60));
        const seen = view.step(f, 1 / 60, 20);
        assert.ok(seen.offset.angleTo(last.offset) < 0.03, 'no jump');
        assert.ok(seen.up.angleTo(last.up) < 0.03, 'no flip');
        assert.ok(rolled(seen, f) < 15, 'close after it');
        assert.ok(Math.abs(seen.offset.length() - 20) < 1e-9);
        assert.ok(Math.abs(seen.offset.dot(seen.up)) < 1e-6);
        last = seen;
      }
    for (let i = 0; i < 120; i++) last = view.step(f, 1 / 60, 20);
    assert.ok(rolled(last, f) < 0.1);
    assert.ok(last.offset.dot(pilotAxes(f).ahead) < -19);
  });
});
test('the attitude stands still under fast time, and the view with it; the ground carries both', () => {
  with_('space-tug', (f, view) => {
    view.start(f);
    const before = view.step(f, 0, 20);
    f.universalTime += 1e5;
    f.pos.applyAxisAngle(X, 2);
    const after = view.step(f, 0.1, 20);
    assert.ok(after.offset.distanceTo(before.offset) < 1e-9);
    // Parked, and an hour of the planet's turn within one picture.
    const turn = new T.Quaternion().setFromAxisAngle(X, 1);
    f.q.premultiply(turn);
    view.carry(turn);
    const carried = view.step(f, 0.016, 20);
    assert.ok(carried.offset.distanceTo(before.offset.clone().applyQuaternion(turn)) < 1e-9);
    assert.ok(carried.up.distanceTo(before.up.clone().applyQuaternion(turn)) < 1e-9);
  });
});
test('a separation does not swing it', () => {
  with_('crew-launcher', (f, view) => {
    f.stageNext();
    view.start(f);
    const before = view.step(f, 0, 40),
      count = f.parts.length;
    f.stageNext();
    assert.ok(f.parts.length < count);
    const after = view.step(f, 1 / 60, 40);
    assert.ok(after.offset.angleTo(before.offset) < 0.01 && after.up.angleTo(before.up) < 0.01);
  });
});
test('taken by the player it stays as it is; once the game leads again it comes upright', () => {
  with_('space-tug', (f, view) => {
    f.q.premultiply(new T.Quaternion().setFromAxisAngle(pilotAxes(f).ahead, 1));
    view.start(f);
    const {up} = view.step(f, 0, 20);
    view.release();
    assert.equal(view.following, false);
    assert.ok(view.up.distanceTo(up) < 1e-9, 'the picture does not tip');
    f.q.premultiply(new T.Quaternion().setFromAxisAngle(X, 1));
    assert.equal(view.step(f, 0.1, 20), null);
    assert.ok(view.up.distanceTo(up) < 1e-9);
    const upright = X.clone();
    let last = view.up.clone();
    for (let i = 0; view.up && i < 600; i++) {
      assert.ok(view.up.angleTo(last) < 0.25);
      last = view.up.clone();
      view.ease(upright, 1 / 60);
    }
    assert.equal(view.up, null);
    view.start(f);
    view.clear();
    assert.equal(view.up, null);
  });
});
test('a rocket on its tail is seen from its side, over the ground, and from behind as it climbs away', () => {
  with_('crew-launcher', (f, view) => {
    const {ahead} = pilotAxes(f);
    view.start(f);
    // From the side a tall rocket needs more room than from behind.
    assert.ok(behindDistance(f, 40, 16 / 9, true) > 1.3 * behindDistance(f, 40, 16 / 9));
    const at = height => offset => offset.dot(ahead) + height > 1.2;
    let seen = view.step(f, 0.016, 40, at(10));
    assert.ok(seen.offset.dot(ahead) + 10 > 1.2, 'over the ground at once');
    assert.ok(seen.up.dot(ahead) > 0.9, 'it stands upright');
    for (let i = 0; i < 180; i++) seen = view.step(f, 1 / 60, 40, at(10 + i));
    assert.ok(seen.offset.dot(ahead) < -38);
  });
});
test('V goes the whole craft, behind, the whole craft; a turned view begins anew after a while', () => {
  const round = new ViewRound(),
    craft = {};
  assert.equal(round.next(0, craft, false), 'whole');
  assert.equal(round.next(60000, craft, false), 'behind', 'the view still stands');
  assert.equal(round.next(61000, craft, true), 'whole');
  round.turned();
  assert.equal(round.next(62000, craft, false), 'behind', 'within a while');
  // Dragged away from behind: anew.
  assert.equal(round.next(63000, craft, false), 'whole');
  round.turned();
  assert.equal(round.next(90000, craft, false), 'whole');
  assert.equal(round.next(200000, {}, false), 'whole', 'another craft');
});
