import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {
  sceneMouseButtons,
  zoomKeys,
  isCameraKey,
  cameraKeyMotion,
  zoomByKeys,
  KEY_ZOOM_RATE,
  mapViewByKeys,
  MAP_KEYS,
  cameraKeyView
} from '../dist/camera-up.js';
import {clampExtent, MAP_EXTENT_MIN, MAP_EXTENT_MAX} from '../dist/touch-map.js';

const held = (...codes) => new Set(codes);
test('left drag turns the view in flight only; right drag and middle pan stay as they were', () => {
  assert.deepEqual(sceneMouseButtons(true), {
    LEFT: T.MOUSE.ROTATE,
    MIDDLE: T.MOUSE.PAN,
    RIGHT: T.MOUSE.ROTATE
  });
  assert.deepEqual(sceneMouseButtons(false), {LEFT: null, MIDDLE: T.MOUSE.PAN, RIGHT: T.MOUSE.ROTATE});
  assert.deepEqual(
    sceneMouseButtons(false, true),
    sceneMouseButtons(false),
    'workshop: Shift + right drag pans'
  );
});
test('in flight a drag turns the view also while Shift (the throttle) is held', () => {
  // OrbitControls turns a PAN button into a turn, and a ROTATE button into a pan, under Shift/Ctrl/Cmd.
  const underModifier = action => (action === T.MOUSE.PAN ? T.MOUSE.ROTATE : T.MOUSE.PAN);
  const held = sceneMouseButtons(true, true);
  assert.equal(underModifier(held.LEFT), T.MOUSE.ROTATE);
  assert.equal(underModifier(held.RIGHT), T.MOUSE.ROTATE);
  assert.equal(underModifier(held.MIDDLE), T.MOUSE.PAN);
});
test('camera keys are the arrows and the zoom keys, and nothing the craft is flown with', () => {
  for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ...Object.keys(zoomKeys)])
    assert.ok(isCameraKey(code), code);
  for (const code of [
    'KeyW',
    'KeyM',
    'Period',
    'Comma',
    'Slash',
    'Space',
    'ShiftLeft',
    'Digit0',
    'Home',
    'End'
  ])
    assert.ok(!isCameraKey(code), code);
});
test('held keys become signed commands and opposite keys cancel', () => {
  assert.deepEqual(cameraKeyMotion(held()), {turn: 0, tilt: 0, zoom: 0});
  assert.deepEqual(cameraKeyMotion(held('ArrowLeft', 'ArrowUp', 'PageUp')), {turn: 1, tilt: 1, zoom: 1});
  assert.deepEqual(cameraKeyMotion(held('ArrowRight', 'ArrowDown', 'Minus')), {turn: -1, tilt: -1, zoom: -1});
  assert.deepEqual(cameraKeyMotion(held('ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown')), {
    turn: 0,
    tilt: 0,
    zoom: 0
  });
  assert.equal(
    cameraKeyMotion(held('PageUp', 'Equal', 'NumpadAdd')).zoom,
    1,
    'two zoom-in keys are not faster'
  );
});
const rig = () => ({
  object: {position: new T.Vector3(0, 6, 8), up: new T.Vector3(0, 1, 0)},
  target: new T.Vector3(0, 0, 0),
  minDistance: 2,
  maxDistance: 80
});
test('key zoom keeps the direction, moves at a rate independent of the frame rate and stays in range', () => {
  const c = rig();
  assert.equal(zoomByKeys(c, held(), 0.1), false);
  assert.equal(zoomByKeys(c, held('PageUp'), 0), false, 'zero dt (first frame) does not move');
  assert.equal(zoomByKeys(c, held('PageUp'), 0.5), true);
  assert.ok(Math.abs(c.object.position.length() - 10 * Math.exp(-KEY_ZOOM_RATE * 0.5)) < 1e-9);
  assert.ok(
    c.object.position
      .clone()
      .normalize()
      .distanceTo(new T.Vector3(0, 0.6, 0.8)) < 1e-9
  );
  const steps = rig();
  for (let i = 0; i < 30; i++) zoomByKeys(steps, held('PageUp'), 0.5 / 30);
  assert.ok(Math.abs(steps.object.position.length() - c.object.position.length()) < 1e-9);
  for (let i = 0; i < 100; i++) zoomByKeys(c, held('PageUp'), 0.1);
  assert.ok(Math.abs(c.object.position.length() - 2) < 1e-9, 'stops at the nearest distance');
  assert.equal(zoomByKeys(c, held('PageUp'), 0.1), false);
  for (let i = 0; i < 100; i++) zoomByKeys(c, held('PageDown'), 0.1);
  assert.ok(Math.abs(c.object.position.length() - 80) < 1e-9, 'stops at the farthest distance');
});
test('map: arrows turn and tilt like the same drag, at a stated rate', () => {
  const view = {yaw: 1, pitch: 0.4, extent: 1e6};
  assert.equal(mapViewByKeys(view, held(), 0.1), null);
  assert.equal(mapViewByKeys(view, held('ArrowLeft'), 0), null);
  assert.equal(mapViewByKeys(view, held('KeyA'), 0.1), null);
  const left = mapViewByKeys(view, held('ArrowLeft'), 0.5);
  assert.ok(Math.abs(left.yaw - (1 - MAP_KEYS.yawRate * 0.5)) < 1e-12, 'left = drag left = yaw down');
  assert.equal(left.pitch, 0.4);
  assert.equal(left.extent, 1e6);
  assert.ok(mapViewByKeys(view, held('ArrowRight'), 0.5).yaw > 1);
  const up = mapViewByKeys(view, held('ArrowUp'), 0.5);
  assert.ok(
    Math.abs(up.pitch - (0.4 + MAP_KEYS.pitchRate * 0.5)) < 1e-12,
    'up = drag down = seen from above'
  );
  assert.ok(mapViewByKeys(view, held('ArrowDown'), 0.5).pitch < 0.4);
  assert.deepEqual(view, {yaw: 1, pitch: 0.4, extent: 1e6}, 'the given view is not changed');
});
test('map: the tilt stops straight above the poles, so the map never flips', () => {
  let view = {yaw: 0, pitch: 0, extent: 1e6};
  for (let i = 0; i < 600; i++) view = mapViewByKeys(view, held('ArrowUp'), 1 / 60);
  assert.equal(view.pitch, MAP_KEYS.pitchLimit);
  assert.ok(MAP_KEYS.pitchLimit <= Math.PI / 2);
  for (let i = 0; i < 1200; i++) view = mapViewByKeys(view, held('ArrowDown'), 1 / 60);
  assert.equal(view.pitch, -MAP_KEYS.pitchLimit);
});
test('map: zoom keys scale the extent inside the wheel’s limits; no extent yet means no zoom', () => {
  let view = {yaw: 0, pitch: 0, extent: 1e6};
  const zoomed = mapViewByKeys(view, held('PageUp'), 0.5, clampExtent);
  assert.ok(Math.abs(zoomed.extent - 1e6 * Math.exp(-KEY_ZOOM_RATE * 0.5)) < 1e-6);
  for (let i = 0; i < 2000; i++) view = mapViewByKeys(view, held('PageUp'), 1 / 60, clampExtent);
  assert.equal(view.extent, MAP_EXTENT_MIN);
  for (let i = 0; i < 2000; i++) view = mapViewByKeys(view, held('NumpadSubtract'), 1 / 60, clampExtent);
  assert.equal(view.extent, MAP_EXTENT_MAX);
  assert.equal(
    mapViewByKeys({yaw: 0, pitch: 0, extent: null}, held('PageUp'), 0.5, clampExtent).extent,
    null
  );
});
test('the keys drive the map while it is open, the 3D view otherwise, and nothing in the space centre', () => {
  assert.equal(cameraKeyView({center: false, mapOpen: false}), 'scene');
  assert.equal(cameraKeyView({center: false, mapOpen: true}), 'map');
  assert.equal(cameraKeyView({center: true, mapOpen: false}), 'none');
  assert.equal(cameraKeyView({center: true, mapOpen: true}), 'none');
});
