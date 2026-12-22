import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groundPolarLimit,
  sceneMouseButtons,
  workshopEmptyPress,
  workshopClick,
  WORKSHOP_CLICK_SLOP
} from '../dist/camera-up.js';

const R = 600000;
/** Height of a camera `distance` from a target `altitude` high, at polar angle `polar` from the vertical. */
const cameraHeight = (altitude, distance, polar) =>
  Math.hypot(R + altitude + distance * Math.cos(polar), distance * Math.sin(polar)) - R;

test('at the lowest view the flight camera is just above the ground at any distance', () => {
  for (const altitude of [0.6, 2, 12, 80, 2000])
    for (const distance of [5, 20, 150, 5000, 40000]) {
      const limit = groundPolarLimit(R, altitude, distance, 0.5);
      if (limit === Math.PI) assert.ok(cameraHeight(altitude, distance, Math.PI) >= 0.5 - 1e-3);
      else {
        assert.ok(Math.abs(cameraHeight(altitude, distance, limit) - 0.5) < 0.01, `${altitude} ${distance}`);
        assert.ok(cameraHeight(altitude, distance, limit + 0.05) < 0.5);
      }
    }
});
test('in orbit, or close in on a craft high up, the view may be turned all the way down', () => {
  assert.equal(groundPolarLimit(R, 80000, 200), Math.PI);
  assert.equal(groundPolarLimit(R, 100, 50), Math.PI);
});
test('a craft under water keeps the free view', () => {
  assert.equal(groundPolarLimit(R, -30, 60, 0.5, true), Math.PI);
  assert.ok(groundPolarLimit(R, -30, 60, 0.5, false) < Math.PI / 2);
});
test('a left drag turns the workshop view only from empty space', () => {
  const press = {button: 0, placing: false, onGizmo: false, onPart: false};
  assert.equal(workshopEmptyPress(press), true);
  for (const change of [{button: 2}, {placing: true}, {onGizmo: true}, {onPart: true}])
    assert.equal(workshopEmptyPress({...press, ...change}), false, JSON.stringify(change));
  assert.equal(sceneMouseButtons(false, false, true).LEFT, sceneMouseButtons(false).RIGHT);
  assert.equal(sceneMouseButtons(false).LEFT, null);
});
test('a press that hardly moves is still a click', () => {
  assert.equal(workshopClick(0, 0), true);
  assert.equal(workshopClick(WORKSHOP_CLICK_SLOP, 0), true);
  assert.equal(workshopClick(6, 3), false);
});
