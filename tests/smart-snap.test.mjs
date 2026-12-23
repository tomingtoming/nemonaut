import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS} from '../dist/catalog.js';
import {
  seatOf,
  skinContact,
  skinPose,
  snapLength,
  snapSkin,
  trailingEdge,
  turnStep,
  isSeat
} from '../dist/smart-snap.js';
import {bayRotation} from '../dist/bay-pose.js';
import {assemblyInterferences} from '../dist/assembly-interference.js';

const lying = (type, x = 0) => ({
    part: {type},
    position: new T.Vector3(x, 2, 0),
    rotation: bayRotation({type}, 'sph')
  }),
  up = new T.Vector3(0, 1, 0),
  view = new T.Vector3(-1, -0.5, -1).normalize(),
  near = (a, b, tolerance = 1e-6) =>
    assert.ok(a.distanceTo(new T.Vector3(...b)) < tolerance, a.toArray().join());

test('bodies of the stack and rings belong on ends, wings, gear and side separators on the skin', () => {
  for (const type of [
    'tank',
    'engine',
    'jet',
    'capsule',
    'nose',
    'decoupler',
    'heatShield',
    'hullMid',
    'srbMedium',
    'airscrewSmall'
  ])
    assert.equal(seatOf({type}), 'ends', type);
  for (const type of [
    'wing',
    'fin',
    'aileron',
    'nosegear',
    'wheel',
    'radialDecoupler',
    'landingLeg',
    'solar',
    'intake'
  ])
    assert.equal(seatOf({type}), 'skin', type);
  for (const type of ['truss', 'boom1', 'parachute', 'dockingPort', 'battery'])
    assert.equal(seatOf({type}), 'both', type);
  assert.ok(isSeat({type: 'radialDecoupler'}) && isSeat({type: 'pylonFaired'}));
  assert.ok(!isSeat({type: 'wing'}) && !isSeat({type: 'lightCabin'}));
});
test('a wing lies level with its chord along the body whatever face of the tank was hit', () => {
  const body = lying('tank'),
    held = {type: 'wingDelta'};
  // The skin, a rib that faces forward, the rim of the end face, its flange from behind.
  for (const [point, normal] of [
    [
      [0.6, 2, 0.3],
      [1, 0, 0]
    ],
    [
      [0.61, 2.02, 0.3],
      [0.1, 0, 0.995]
    ],
    [
      [0.55, 2.1, 1],
      [0, 0, 1]
    ],
    [
      [0.6, 1.95, -1],
      [0.3, 0.1, -0.95]
    ]
  ]) {
    const at = skinContact(
        held,
        body,
        {point: new T.Vector3(...point), normal: new T.Vector3(...normal)},
        view
      ),
      {q} = skinPose(held, body, at, up);
    near(new T.Vector3(0, 1, 0).applyQuaternion(q), [0, 0, 1], 1e-6);
    near(new T.Vector3(1, 0, 0).applyQuaternion(q), [1, 0, 0], 1e-6);
  }
});
test('small equipment may stand on a free end, a bridge takes the deck as a whole', () => {
  const hit = {point: new T.Vector3(0.1, 2, 1), normal: new T.Vector3(0, 0, 1)};
  near(skinContact({type: 'whipAntenna'}, lying('tank'), hit, view).normal, [0, 0, 1]);
  const edge = {point: new T.Vector3(1.9, 3.6, 0), normal: new T.Vector3(0.6, 0.8, 0).normalize()};
  near(skinContact({type: 'deckhouse'}, lying('hullMid'), edge, view).normal, [0, 1, 0]);
  near(skinContact({type: 'floodlight'}, lying('hullMid'), edge, view).normal, [0.6, 0.8, 0]);
});
test('the horizontal, the centre plane and 45 degrees attract near them and only there', () => {
  const body = lying('tank'),
    on = degrees => {
      const a = (degrees * Math.PI) / 180,
        out = new T.Vector3(Math.cos(a), Math.sin(a), 0);
      return {
        point: out
          .clone()
          .multiplyScalar(0.6)
          .add(new T.Vector3(0, 2, 0.3)),
        normal: out
      };
    };
  for (const [degrees, to, label] of [
    [4, 0, '水平'],
    [87, 90, '中央'],
    [-93, 270, '中央'],
    [41, 45, '45°'],
    [184, 180, '水平']
  ]) {
    const snapped = snapSkin(body, on(degrees), 0.06, 'sph');
    near(snapped.point, on(to).point.toArray());
    near(snapped.normal, on(to).normal.toArray());
    assert.equal(snapped.marks[0].label, label);
  }
  assert.equal(snapSkin(body, on(20), 0.06, 'sph').marks.length, 0);
  const tower = {part: {type: 'tank'}, position: new T.Vector3(0, 5, 0), rotation: new T.Quaternion()},
    side = {point: new T.Vector3(0.02, 5, 0.6), normal: new T.Vector3(0.03, 0, 1).normalize()};
  assert.match(snapSkin(tower, side, 0.06, 'vab').marks[0].label, /^(90|270)°$/);
});
test('on a flat deck the centre line of the craft attracts', () => {
  const at = {point: new T.Vector3(0.05, 3.6, 1), normal: new T.Vector3(0, 1, 0)},
    snapped = snapSkin(lying('hullMid'), at, 0.1, 'sph');
  assert.equal(snapped.point.x, 0);
  assert.equal(snapped.marks[0].label, '中央');
  assert.equal(
    snapSkin(lying('hullMid'), {...at, point: new T.Vector3(0.4, 3.6, 1)}, 0.1, 'sph').marks.length,
    0
  );
});
test('ends line up, and a control surface stays within its wing', () => {
  const body = lying('tank'),
    pose = {pos: new T.Vector3(1.6, 2, -0.25), q: bayRotation({type: 'tank'}, 'sph')};
  const flush = snapLength(body, {type: 'wing'}, pose, 0.1);
  assert.ok(Math.abs(flush.shift - 0.05) < 1e-9 || Math.abs(flush.shift + 0.05) < 1e-9);
  assert.equal(flush.label, '端ぞろえ');
  assert.equal(snapLength(body, {type: 'wing'}, {...pose, pos: new T.Vector3(1.6, 2, 0.1)}, 0.05), null);
  const span = PARTS.wingDelta.size[0],
    width = PARTS.aileron.size[0];
  assert.deepEqual(trailingEdge({type: 'wingDelta'}, {type: 'aileron'}, 9, 0.05), {
    x: span / 2 - width / 2,
    label: '端ぞろえ'
  });
});
test('a key turns a stack body by a quarter, a wing by 15 degrees, finer with Shift', () => {
  const degrees = (type, code, fine) =>
    Math.round((2 * Math.acos(Math.min(1, turnStep({type}, code, fine).w)) * 180) / Math.PI);
  assert.deepEqual([degrees('adapterSmall', 'KeyW', false), degrees('adapterSmall', 'KeyW', true)], [90, 15]);
  assert.deepEqual([degrees('wing', 'KeyQ', false), degrees('wing', 'KeyQ', true)], [15, 5]);
});
test('the core of two round bodies side by side does not overlap where their boxes do', () => {
  const box = new Map(
      ['tank', 'wing'].map(type => {
        const half = new T.Vector3(...PARTS[type].size).multiplyScalar(0.5);
        return [type, new T.Box3(half.clone().negate(), half)];
      })
    ),
    a = {id: 'a', type: 'tank', p: [0, 0, 0], r: [0, 0, 0], parent: null, stage: 0},
    // 45 degrees off: the corners of the boxes meet, the cylinders do not.
    b = {...a, id: 'b', p: [0.95, 0, 0.95]},
    focus = new Set(['b']);
  assert.equal(assemblyInterferences([a, b], box, {tolerance: 0.05}).total, 1);
  assert.equal(assemblyInterferences([a, b], box, {tolerance: 0.05, focus, core: true}).total, 0);
  const inside = {...b, p: [0.6, 0.5, 0]};
  assert.equal(assemblyInterferences([a, inside], box, {tolerance: 0.05, focus, core: true}).total, 1);
  assert.equal(assemblyInterferences([a, inside], box, {focus: new Set()}).total, 0, 'only pairs in focus');
});
