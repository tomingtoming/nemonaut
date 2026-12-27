// Which hand is which, from the key to the ball: A and J are left, D and L right, seen from behind with the top
// of the craft up, on every kind of craft; and the navball shows what lies on the left hand on its left.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {part, preset} from '../dist/catalog.js';
import {bodyUp} from '../dist/celestial.js';
import {keyAxis, pitchKeys, rollCommand, yawCommand} from '../dist/flight-keyboard.js';
import {manualTranslation} from '../dist/flight-input.js';
import {hasFlightTraces, tellOnce, TOLD_KEY} from '../dist/handedness-notice.js';
import {launchWorld} from '../dist/world-operations.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';
import {loadFlight} from '../dist/flight-save.js';
import {withRendezvousTarget} from '../dist/rendezvous-practice.js';
import '../dist/sample-craft.js';
import {BehindView, behindDistance} from '../dist/behind-view.js';
import {viewPoint} from '../dist/view-point.js';
import {pushesAhead, rcsState} from '../dist/rcs-keys.js';
import {compassFrame, drawNavball} from '../dist/navigation.js';
import {portGuidance} from '../dist/port-navigation.js';
import {guideFromPort, operatePort, portWindowState, setPortTranslation} from '../dist/port-window.js';
import {pilotRoll, portScope, portSide} from '../dist/port-scope.js';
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
/** Which way a held key pushes a craft, against one left alone. */
function push(make, code, seconds = 0.5) {
  const f = make(),
    still = make();
  try {
    const ahead = pushesAhead(rcsState(f)),
      guide = f.portTranslationEnabled
        ? portGuidance(f, f.dockingPorts.own, f.navigationTarget, f.dockingPorts.target)
        : null,
      roll = guide ? pilotRoll(f, guide) : 0;
    assert.ok(ahead);
    for (let i = 0; i < seconds * 120; i++) {
      f.step(
        1 / 120,
        manualTranslation(new Set([code]), f.rocketAxes, 1, f.instrumentRotation, {ahead, roll})
      );
      still.step(1 / 120);
    }
    return f.vel.clone().sub(still.vel);
  } finally {
    f.dispose();
    still.dispose();
  }
}
/** Where on the ball the way a push goes is shown: over or under, left or right of the middle, or in it. */
function onBall(f, way) {
  const nose = new T.Vector3(0, +f.rocketAxes, +!f.rocketAxes)
      .applyQuaternion(f.instrumentRotation)
      .applyQuaternion(f.q),
    along = way.dot(nose);
  if (Math.abs(along) > 0.95) return along > 0 ? 'ahead' : 'back';
  // Half way to the nose, where the ball shows it in front.
  const mark = ball(f, {maneuver: way.clone().multiplyScalar(0.6).add(nose).normalize()})
      .at('#4aa8ff')
      .at(-1),
    [x, y] = [mark[0] - 100, mark[1] - 100];
  return Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : y < 0 ? 'top' : 'bottom';
}
const WAYS = {
  KeyH: 'ahead',
  KeyN: 'back',
  KeyJ: 'left',
  KeyL: 'right',
  KeyK: 'top',
  KeyI: 'bottom',
  RcsAhead: 'ahead',
  RcsBack: 'back'
};
/** An aircraft with thrusters about its middle, out of the air. */
function spaceplane() {
  const parts = preset('plane'),
    body = parts.find(p => !p.parent);
  for (const [i, x] of [-2, 2].entries())
    parts.push({
      id: 'rcs' + i,
      type: 'rcs',
      p: [body.p[0] + x, body.p[1], body.p[2]],
      r: [0, 0, 0],
      parent: body.id,
      stage: 0
    });
  return parts;
}
const flown = (parts, heading, pitch, roll) => () => {
  const f = new Flight(typeof parts === 'function' ? parts() : preset(parts), 'orbit');
  f.sas = false;
  f.rcsEnabled = true;
  pose(f, heading, pitch, roll);
  return f;
};
test('H and N, J and L, K and I push where the ball shows ahead and back, left and right, up and down', () => {
  for (const [name, parts, axial] of [
    ['a rocket', 'rendezvous', true],
    ['a craft of thrusters', 'rcs', null],
    ['an aircraft', spaceplane, false]
  ])
    for (const at of [
      [90, 0, 0],
      [200, 30, 70]
    ])
      for (const [code, side] of Object.entries(WAYS)) {
        const make = flown(parts, ...at),
          f = make();
        try {
          if (axial !== null) assert.equal(f.rocketAxes, axial, name);
          const way = push(make, code);
          assert.ok(way.length() > 0.01, name + ' ' + code);
          assert.equal(onBall(f, way.normalize()), side, `${name} ${at} ${code}`);
        } finally {
          f.dispose();
        }
      }
});
/** Rolled about its port by `roll` degrees. */
function rolled(f, roll) {
  const {own, target} = f.dockingPorts;
  f.q.premultiply(
    new T.Quaternion().setFromAxisAngle(
      portGuidance(f, own, f.navigationTarget, target).own.normal,
      (roll * Math.PI) / 180
    )
  );
  f.holdQ = f.q.clone();
  f.rcsEnabled = f.portTranslationEnabled = true;
  return f;
}
/** A tug with its port ahead, facing the port of its target. */
const noseToPort = roll => () => {
  const world = launchWorld(worldFromFlight(null, {universalTime: 0}), {
    parts: preset('space-tug'),
    name: 'tug',
    environment: 'orbit'
  });
  return rolled(loadFlight(flightFromWorld(withRendezvousTarget(world, {close: true}))), roll);
};
/** Undocked from its twin: a probe whose port looks up, not ahead (it has a wheel: such a core looks along the ground). */
const topToPort = roll => () => {
  const parts = preset('docking');
  for (const core of parts.filter(p => p.type === 'probe'))
    parts.push(part('roverWheel', [core.p[0] + 0.8, core.p[1], core.p[2]], [0, 0, 0], core.id));
  let f = new Flight(parts, 'orbit');
  f = operatePort(f, f.parts.find(p => p.dockPartner).id, 'undock');
  const own = f.parts.find(p => p.type === 'dockingPort').id,
    target = portWindowState(f, own).targets[0];
  guideFromPort(f, own, target.id, {align: true});
  setPortTranslation(f, own, target.id, true);
  return rolled(f, roll);
};
test('at the port too, however the craft is rolled, and the mark of the scope goes the same way', () => {
  for (const [name, start, sides] of [
    ['port ahead', noseToPort, WAYS],
    // Looked through the port on its top: ahead is up on the ball, and up is what lies behind.
    ['port on top', topToPort, {...WAYS, KeyH: 'top', KeyN: 'bottom', KeyK: 'back', KeyI: 'ahead'}]
  ])
    for (const roll of [0, 90, 200, -50])
      for (const code of ['KeyH', 'KeyN', 'KeyJ', 'KeyL', 'KeyK', 'KeyI']) {
        const make = start(roll),
          f = make(),
          told = `${name} ${roll} ${code}`;
        try {
          const guide = () => portGuidance(f, f.dockingPorts.own, f.navigationTarget, f.dockingPorts.target),
            angle = pilotRoll(f, guide()),
            before = guide(),
            seen = portScope(before, angle),
            way = push(make, code, 0.25);
          assert.ok(way.length() > 0.01, told);
          assert.equal(onBall(f, way.clone().normalize()), sides[code], told);
          f.vel.add(way.setLength(0.05));
          const after = portScope(guide(), angle),
            x = after.future.x - seen.future.x,
            y = seen.future.y - after.future.y,
            closing = guide().closing - before.closing;
          if (code === 'KeyH' || code === 'KeyN')
            assert.ok(closing * (code === 'KeyH' ? 1 : -1) > 0.04, told + ' closing ' + closing);
          else
            assert.equal(
              Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : y > 0 ? 'top' : 'bottom',
              WAYS[code],
              `scope ${told} ${x} ${y}`
            );
        } finally {
          f.dispose();
        }
      }
});
/** The camera of the view from behind, as it stands some seconds after it was chosen. */
function cameraBehind(f, seconds = 0) {
  const view = new BehindView(),
    camera = new T.PerspectiveCamera(40, 16 / 9, 0.05, 1e7),
    at = viewPoint(f);
  view.start(f);
  const {offset, up} = view.step(f, seconds, behindDistance(f, camera.fov, camera.aspect));
  camera.position.copy(at).add(offset);
  camera.up.copy(up);
  camera.lookAt(at);
  camera.updateMatrixWorld();
  return {camera, at};
}
/** Where in that picture a way goes. */
function inPicture({camera}, way) {
  const seen = way.clone().normalize().applyQuaternion(camera.quaternion.clone().invert());
  return Math.abs(seen.z) > 0.8
    ? seen.z < 0
      ? 'ahead'
      : 'back'
    : Math.abs(seen.x) > Math.abs(seen.y)
      ? seen.x < 0
        ? 'left'
        : 'right'
      : seen.y > 0
        ? 'top'
        : 'bottom';
}
test('seen from behind each key pushes the craft the way it is named in the picture', () => {
  const makers = [
    ...[0, 70, 200].flatMap(roll => [
      ['rocket ' + roll, flown('rendezvous', 200, 30, roll)],
      ['aircraft ' + roll, flown(spaceplane, 90, -80, roll)]
    ]),
    ...[0, 90, 200, -50].flatMap(roll => [
      ['port ahead ' + roll, noseToPort(roll)],
      ['port on top ' + roll, topToPort(roll)]
    ])
  ];
  for (const [name, make] of makers)
    for (const code of ['KeyH', 'KeyN', 'KeyJ', 'KeyL', 'KeyK', 'KeyI']) {
      const f = make();
      try {
        assert.equal(inPicture(cameraBehind(f), push(make, code, 0.25)), WAYS[code], name + ' ' + code);
      } finally {
        f.dispose();
      }
    }
});
test('from behind the whole craft is in the picture, its middle in the middle, and the port ahead is not hidden', () => {
  for (const make of [flown('crew-launcher', 90, 0, 0), flown(spaceplane, 90, 0, 30), noseToPort(0)]) {
    const f = make();
    try {
      const {camera, at} = cameraBehind(f),
        middle = at.clone().project(camera);
      assert.ok(Math.hypot(middle.x, middle.y) < 1e-6);
      let most = 0;
      for (const p of f.parts) {
        const seen = new T.Vector3(...p.p).applyQuaternion(f.q).add(f.pos).project(camera);
        most = Math.max(most, Math.abs(seen.x), Math.abs(seen.y));
        assert.ok(seen.z < 1);
      }
      assert.ok(most < 0.75 && most > 0.1, String(most));
      if (f.dockingPorts) {
        const {target, own} = portGuidance(f, f.dockingPorts.own, f.navigationTarget, f.dockingPorts.target);
        assert.ok(target.position.clone().project(camera).y > own.position.clone().project(camera).y);
      }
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
