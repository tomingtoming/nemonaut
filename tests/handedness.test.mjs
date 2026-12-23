// Which hand is which, from the key to the ball: A and J are left, D and L right, seen from behind with the top
// of the craft up, on every kind of craft; and the navball shows what lies on the left hand on its left.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {bodyUp} from '../dist/celestial.js';
import {keyAxis, pitchKeys, rollCommand, yawCommand} from '../dist/flight-keyboard.js';
import {manualTranslation} from '../dist/flight-input.js';
import {hasFlightTraces, tellOnce, TOLD_KEY} from '../dist/handedness-notice.js';
import {compassFrame, drawNavball} from '../dist/navigation.js';
import {portGuidance} from '../dist/port-navigation.js';
import {guideFromPort, operatePort, portWindowState, setPortTranslation} from '../dist/port-window.js';
import {portScope, portSide} from '../dist/port-scope.js';
import {presentAttitude, steeredDirection} from '../dist/steered-attitude.js';
import {onSteeredWheels} from '../dist/vessel-controls.js';
import {stickCodes} from '../dist/touch-flight.js';

/** The attitude input as the frame loop makes it of the held keys. */
const attitude = (f, keys) => ({
  pitch: keyAxis(keys, pitchKeys),
  yaw: yawCommand(keys, f.rocketAxes, onSteeredWheels(f)),
  roll: rollCommand(keys)
});
function pose(f, heading, pitch, roll) {
  const {nose, top} = steeredDirection(f, {mode: 'surface', heading, pitch, roll}),
    across = top.clone().cross(nose);
  f.q
    .setFromRotationMatrix(
      f.rocketAxes
        ? new T.Matrix4().makeBasis(across, nose, top.clone().negate())
        : new T.Matrix4().makeBasis(across, top, nose)
    )
    .multiply(f.instrumentRotation.clone().invert());
}
const turned = (now, then) => ((now - then + 540) % 360) - 180;

test('the held key turns heading, pitch and roll the way it is named, whatever the craft', () => {
  for (const name of ['launcher', 'lander', 'rendezvous', 'docking', 'rcs'])
    for (const heading of [90, 200])
      for (const [code, reading, sign] of [
        ['KeyA', 'heading', -1],
        ['KeyD', 'heading', 1],
        ['KeyW', 'pitch', -1],
        ['KeyS', 'pitch', 1],
        ['KeyQ', 'roll', -1],
        ['KeyE', 'roll', 1]
      ]) {
        const f = new Flight(preset(name), 'orbit');
        try {
          f.sas = false;
          f.rcsEnabled = true;
          pose(f, heading, 0, 0);
          const before = presentAttitude(f);
          for (let i = 0; i < 60; i++) f.step(1 / 120, attitude(f, new Set([code])));
          const change = turned(presentAttitude(f)[reading], before[reading]);
          assert.ok(change * sign > 0.05, `${name} ${heading} ${code}: ${reading} ${change}`);
        } finally {
          f.dispose();
        }
      }
});
test('the stick to the left holds the key that turns left', () => {
  const f = new Flight(preset('launcher'), 'orbit');
  try {
    f.sas = false;
    for (const [x, sign] of [
      [-1, -1],
      [1, 1]
    ]) {
      pose(f, 90, 0, 0);
      f.omega.set(0, 0, 0);
      const before = presentAttitude(f).heading;
      for (let i = 0; i < 120; i++) f.step(1 / 120, attitude(f, new Set(stickCodes({x, y: 0}))));
      assert.ok(turned(presentAttitude(f).heading, before) * sign > 0.5);
    }
  } finally {
    f.dispose();
  }
});
test('A steers left on wheels too: also those of a craft flown along its stack', () => {
  const left = new Set(['KeyA']);
  assert.equal(yawCommand(left, false), 1);
  assert.equal(yawCommand(left, true), -1);
  assert.equal(yawCommand(left, true, true), 1);
  const craft = {steeringEnabled: true, telemetry: {groundContact: true}};
  const steered = preset('rover').filter(p => p.type !== 'cockpit');
  assert.equal(onSteeredWheels({...craft, parts: steered}), true);
  assert.equal(onSteeredWheels({...craft, parts: steered, telemetry: {}}), false);
  assert.equal(onSteeredWheels({...craft, parts: steered, steeringEnabled: false}), false);
  const f = new Flight(preset('rover'), 'land');
  try {
    for (let i = 0; i < 360; i++) f.step(1 / 120);
    f.stageNext();
    f.brake = false;
    f.throttle = 0.5;
    for (let i = 0; i < 960; i++) f.step(1 / 120);
    const before = presentAttitude(f).heading;
    for (let i = 0; i < 120; i++) f.step(1 / 120, attitude(f, left));
    assert.ok(turned(presentAttitude(f).heading, before) < -5);
  } finally {
    f.dispose();
  }
});
test('J pushes the craft to the left and L to the right', () => {
  for (const name of ['rendezvous', 'rcs'])
    for (const [code, sign] of [
      ['KeyJ', -1],
      ['KeyL', 1]
    ]) {
      const f = new Flight(preset(name), 'orbit'),
        still = new Flight(preset(name), 'orbit');
      try {
        f.rcsEnabled = still.rcsEnabled = true;
        const nose = new T.Vector3(0, +f.rocketAxes, +!f.rocketAxes).applyQuaternion(f.q),
          top = new T.Vector3(0, +!f.rocketAxes, -f.rocketAxes).applyQuaternion(f.q),
          right = nose.cross(top);
        for (let i = 0; i < 60; i++) {
          f.step(1 / 120, manualTranslation(new Set([code]), f.rocketAxes, 0, f.instrumentRotation));
          still.step(1 / 120);
        }
        assert.ok(f.vel.clone().sub(still.vel).dot(right) * sign > 0.01, name + ' ' + code);
      } finally {
        f.dispose();
        still.dispose();
      }
    }
});
test('at a port the scope and J/L count to the right hand of the craft that faces it', () => {
  // The target's port looks at the approaching craft along +Y, its top along +Z.
  const vessel = pos => ({
      parts: [{id: 'p', type: 'dockingPort', p: [0, 0, 0], r: [0, 0, 0]}],
      q: new T.Quaternion(),
      omega: new T.Vector3(),
      stats: {com: new T.Vector3()},
      pos,
      vel: new T.Vector3()
    }),
    looking = new T.Vector3(0, -1, 0),
    right = looking.clone().cross(new T.Vector3(0, 0, 1)),
    own = vessel(new T.Vector3(0, 5, 0).addScaledVector(right, 2));
  own.q.setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI);
  own.vel.addScaledVector(right, 0.1);
  const g = portGuidance(own, 'p', vessel(new T.Vector3()), 'p');
  assert.ok(portSide(g).offset > 1.9 && portSide(g).rate > 0.09);
  assert.ok(portScope(g).current.x > 110 && portScope(g).future.x > portScope(g).current.x);
});
test('undocked and steered in the frame of the port, L moves the mark of the scope to the right', () => {
  for (const [code, sign] of [
    ['KeyJ', -1],
    ['KeyL', 1]
  ]) {
    let f = new Flight(preset('docking'), 'orbit');
    try {
      f = operatePort(f, f.parts.find(p => p.dockPartner).id, 'undock');
      const own = f.parts.find(p => p.type === 'dockingPort').id,
        target = portWindowState(f, own).targets[0];
      guideFromPort(f, own, target.id, {align: true});
      setPortTranslation(f, own, target.id, true);
      f.rcsEnabled = true;
      const before = portSide(portGuidance(f, own, target.vessel, target.id)).rate;
      for (let i = 0; i < 30; i++)
        f.step(1 / 120, manualTranslation(new Set([code]), f.rocketAxes, 1, f.instrumentRotation));
      const {rate} = portSide(portGuidance(f, own, f.navigationTarget, target.id));
      assert.ok((rate - before) * sign > 0.02, `${code}: ${before} → ${rate}`);
    } finally {
      f.dispose();
    }
  }
});

/** Draws the ball and reports where the letters, the marks (by colour), and the pixels stand. */
function ball(f, extras = {}) {
  const w = 200,
    letters = {},
    lines = [];
  let image = null,
    first = null;
  const ctx = new Proxy(
    {
      createImageData: (a, b) => (image = {data: new Uint8ClampedArray(a * b * 4)}),
      fillText: (label, x, y) => (letters[label] = [x, y]),
      beginPath: () => (first = null),
      moveTo: (x, y) => (first ??= [x, y]),
      arc: (x, y) => (first = [x, y]),
      stroke: () => lines.push([ctx.strokeStyle, first]),
      fill: () => lines.push([ctx.fillStyle, first])
    },
    {get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true)}
  );
  drawNavball(
    {width: w, getContext: () => ctx},
    f.q.clone().multiply(f.instrumentRotation),
    f.rocketAxes,
    f.pos,
    f.vel,
    f.universalTime,
    'orbit',
    extras
  );
  const sky = (x, y) => image.data[(y * w + x) * 4 + 2] > image.data[(y * w + x) * 4];
  return {letters, sky, at: color => lines.filter(l => l[0] === color).map(l => l[1])};
}
test('the ball shows north on the left of east, and every mark on the side it lies', () => {
  for (const name of ['launcher', 'docking']) {
    const f = new Flight(preset(name), 'orbit');
    try {
      const {north, east} = compassFrame(f.pos, f.universalTime),
        up = bodyUp(f.pos, f.universalTime);
      const sides = {90: ['N', 'S'], 180: ['E', 'W'], 270: ['S', 'N'], 0: ['W', 'E']};
      for (const [heading, [left, right]] of Object.entries(sides)) {
        pose(f, +heading, 0, 0);
        const {letters} = ball(f);
        assert.ok(
          letters[left][0] < 30 && letters[right][0] > 170,
          `${name} ${heading}: ${JSON.stringify(letters)}`
        );
      }
      pose(f, 90, 0, 0);
      // 30° to the left of east and 20° up: left of the middle and over it.
      const wanted = east.clone().add(north.clone().multiplyScalar(0.6)).addScaledVector(up, 0.4).normalize();
      for (const [extras, color] of [
        [{maneuver: wanted}, '#4aa8ff'],
        [{target: wanted}, '#ff6ec4'],
        [{hold: wanted}, '#ffbf68'],
        [{command: wanted}, '#ffbf68'],
        [{velocity: wanted}, '#d4f54a'],
        // Behind: an arrow on the rim toward the same side.
        [{maneuver: wanted.clone().addScaledVector(east, -3).normalize()}, '#4aa8ff'],
        [{command: wanted.clone().addScaledVector(east, -3).normalize()}, '#ffbf68']
      ])
        assert.ok(
          ball(f, extras)
            .at(color)
            .some(p => p && p[0] < 92 && p[1] < 96),
          `${name} ${color} ${JSON.stringify(ball(f, extras).at(color))}`
        );
      // Of the plane's normal (north on the way east) the ball shows the upright triangle on the left.
      pose(f, 60, 0, 0);
      assert.ok(
        ball(f)
          .at('#cf8bff')
          .some(p => p && p[0] < 60)
      );
      // Rolled to the right the horizon falls to the left: earth on the right hand, sky on the left.
      pose(f, 90, 0, 30);
      assert.equal(Math.round(presentAttitude(f).roll), 30);
      const rolled = ball(f);
      assert.ok(rolled.sky(40, 100) && !rolled.sky(160, 100));
      pose(f, 90, 30, 0);
      const climbing = ball(f);
      assert.ok(climbing.sky(100, 100) && climbing.sky(100, 40) && !climbing.sky(100, 180));
    } finally {
      f.dispose();
    }
  }
});
test('who has flown before is told once; a newcomer never', () => {
  const storage = entries => {
    const map = new Map(Object.entries(entries));
    return {getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v)};
  };
  const newcomer = storage({}),
    first = {flown: hasFlightTraces(newcomer), departures: 1, resumed: false};
  assert.equal(tellOnce(newcomer, first), false);
  assert.equal(tellOnce(newcomer, {flown: true, departures: 2, resumed: false}), false);
  const player = storage({'nemonaut-vesselControlsFlights': '4'});
  assert.equal(hasFlightTraces(player), true);
  assert.equal(tellOnce(player, {flown: true, departures: 1, resumed: false}), true);
  assert.equal(player.getItem(TOLD_KEY), '1');
  assert.equal(tellOnce(player, {flown: true, departures: 2, resumed: false}), false);
  assert.equal(tellOnce(storage({}), {flown: false, departures: 5, resumed: false}), true);
  assert.equal(tellOnce(storage({}), {flown: false, departures: 0, resumed: true}), true);
});
