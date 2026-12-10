import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {PARTS, part, preset} from '../dist/catalog.js';
import {
  createBodyAerodynamics,
  bodyDrag,
  MIN_BODY_DRAG_FORCE,
  SKIN_FRICTION,
  BASE_DRAG,
  CROSSFLOW_DRAG
} from '../dist/body-drag.js';
import {atmosphere} from '../dist/planet.js';
import {base, bluff} from '../tools/golden/mach-reference.mjs';
// The speeds in these tests stay below Mach 0.6, where the drag does not depend on the Mach number.
const SOUND = atmosphere(0).soundSpeed;
const y = new T.Vector3(0, 1, 0),
  near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`),
  // Drag area of the faces and bases alone: without the skin friction, which does not depend on the wind.
  pressure = (model, direction, mach = 0) =>
    model.dragArea(direction, mach) - SKIN_FRICTION * model.wettedArea;
test('near-rest shortcut bounds omitted force while resolving meaningful low-speed drag', () => {
  const model = createBodyAerodynamics([part('tank'), part('heatShield', [0, -2, 0])]),
    q = new T.Quaternion();
  for (const direction of [y, new T.Vector3(1, 0, 0), new T.Vector3(1, 2, 3).normalize()])
    assert.ok(model.dragArea(direction, 0) <= model.maxCdArea);
  const exact = model.dragArea.bind(model),
    forces = model.forceArea.bind(model);
  let calls = 0;
  model.forceArea = (v, mach) => {
    calls++;
    return forces(v, mach);
  };
  const speed = Math.sqrt(MIN_BODY_DRAG_FORCE / (2 * model.maxCdArea)),
    v = y.clone().multiplyScalar(speed);
  assert.ok(0.5 * v.lengthSq() * exact(v, 0) < MIN_BODY_DRAG_FORCE);
  assert.equal(bodyDrag(model, q, v, 1, SOUND).force.length(), 0);
  assert.equal(calls, 0);
  const faster = v.clone().multiplyScalar(10),
    expected = 0.5 * faster.lengthSq() * exact(faster, 0);
  near(bodyDrag(model, q, faster, 1, SOUND).force.length(), expected);
  assert.equal(calls, 1);
  // Density matters: a fixed speed threshold would incorrectly skip this case.
  assert.ok(bodyDrag(model, q, v, 100, SOUND).force.length() > 0);
  assert.equal(calls, 2);
});
test('Body drag uses dimensions and incidence, not attached part count', () => {
  const tank = part('tank'),
    m = createBodyAerodynamics([tank]);
  // The blunt front and the base behind, both on its circle; broadside, crossflow on its planform.
  near(pressure(m, y), (0.4 + BASE_DRAG) * (Math.PI / 4) * 1.25 * 1.25);
  near(pressure(m, new T.Vector3(1, 0, 0)), CROSSFLOW_DRAG * 1.25 * 2);
  const aligned = createBodyAerodynamics([tank, part('tank', [0, -2, 0])]);
  near(pressure(aligned, y), pressure(m, y));
  const side = createBodyAerodynamics([tank, part('tank', [2, 0, 0])]);
  near(side.dragArea(y, 0), 2 * m.dragArea(y, 0));
});
test('Partial shielding, internal payloads and wing exclusion preserve exposed area', () => {
  const a = part('truss'),
    b = part('truss', [0.5, -1, 0]);
  // Fronts 1 and half of 1 exposed; bases behind them likewise (truss boxes are square: BASE_DRAG on the face).
  near(pressure(createBodyAerodynamics([a, b]), y), 0.6 + 1.5 * BASE_DRAG);
  near(pressure(createBodyAerodynamics([a, part('rcs')]), y), 0.4 + BASE_DRAG);
  near(pressure(createBodyAerodynamics([a, part('wing', [3, 0, 0])]), y), 0.4 + BASE_DRAG);
  // A part inside another adds no wetted area; a wing is not a body.
  near(createBodyAerodynamics([a, part('rcs')]).wettedArea, 6);
  near(createBodyAerodynamics([a, part('wing', [3, 0, 0])]).wettedArea, 6);
});
test('Shield orientation and rigid transforms change drag consistently', () => {
  const shield = part('heatShield'),
    model = createBodyAerodynamics([shield]);
  // A disc's 1.1 holds its own base suction: no base drag.
  near(pressure(model, y), Math.PI * 1.1);
  near(pressure(model, new T.Vector3(1, 0, 0)), 2 * 0.28 * CROSSFLOW_DRAG);
  const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), 0.7),
    v = new T.Vector3(0, 100, 0);
  const a = bodyDrag(model, new T.Quaternion(), v, 1, SOUND),
    b = bodyDrag(model, q, v.clone().applyQuaternion(q), 1, SOUND);
  near(a.force.length(), b.force.length());
  assert.ok(b.force.dot(v.clone().applyQuaternion(q)) < 0);
  near(bodyDrag(model, q, v, 0, SOUND).force.length(), 0);
  near(bodyDrag(model, q, new T.Vector3(), 1, SOUND).force.length(), 0);
});

test('scaled nose geometry inherits front drag treatment without streamlining its blunt back', () => {
  const base = createBodyAerodynamics([part('nose')]),
    large = createBodyAerodynamics([part('transportTail')]);
  const forward = new T.Vector3(0, 1, 0),
    backward = new T.Vector3(0, -1, 0),
    side = new T.Vector3(1, 0, 0);
  for (const direction of [forward, backward, side])
    near(large.dragArea(direction, 0), base.dragArea(direction, 0) * 4.8 ** 2);
  assert.ok(large.dragArea(forward, 0) < large.dragArea(backward, 0));
});

test('disc drag follows shape capability independently of name and thermal protection', () => {
  const savedTank = PARTS.tank,
    savedShield = PARTS.heatShield;
  try {
    PARTS.tank = {...savedShield, heatShield: false};
    const alias = createBodyAerodynamics([part('tank')]);
    near(pressure(alias, y), Math.PI * 1.1);
    near(pressure(alias, new T.Vector3(1, 0, 0)), 2 * 0.28 * CROSSFLOW_DRAG);
    for (const direction of [y, y.clone().negate(), new T.Vector3(1, 2, 3).normalize()])
      assert.ok(alias.dragArea(direction, 0) <= alias.maxCdArea);
    PARTS.heatShield = {...savedShield, bodyDragShape: undefined};
    const box = createBodyAerodynamics([part('heatShield')]);
    near(pressure(box, y), 4 * (Math.PI / 4) * (0.4 + BASE_DRAG));
    for (const direction of [y, y.clone().negate(), new T.Vector3(1, 2, 3).normalize()])
      assert.ok(box.dragArea(direction, 0) <= box.maxCdArea);
  } finally {
    PARTS.tank = savedTank;
    PARTS.heatShield = savedShield;
  }
});

test('skin friction on the wetted area and base drag behind blunt ends, but not behind a firing engine', () => {
  // A tank alone: all six faces wetted, on its circle (π/4 of its box).
  const tank = createBodyAerodynamics([part('tank')]),
    wetted = (Math.PI / 4) * (2 * 1.25 * 1.25 + 4 * 1.25 * 2);
  near(tank.wettedArea, wetted);
  near(SKIN_FRICTION, 0.003);
  near(tank.dragArea(y, 0), (0.4 + BASE_DRAG) * (Math.PI / 4) * 1.25 * 1.25 + 0.003 * wetted);
  // Two tanks stacked: the touching ends are not wetted.
  near(
    createBodyAerodynamics([part('tank'), part('tank', [0, -2, 0])]).wettedArea,
    (Math.PI / 4) * (2 * 1.25 * 1.25 + 8 * 1.25 * 2)
  );
  // An engine under the tank: its exhaust end is the base until it fires; the tank's end is covered.
  const engine = part('engine', [0, -1.6, 0]),
    stack = createBodyAerodynamics([part('tank'), engine]),
    baseArea = BASE_DRAG * (Math.PI / 4) * 1.25 * 1.25;
  const off = stack.dragArea(y, 0);
  stack.burning(new Map([[engine.id, 1000]]));
  near(off - stack.dragArea(y, 0), baseArea);
  stack.burning(new Map([[engine.id, 0]]));
  near(stack.dragArea(y, 0), off);
  // Flying backwards the engine's end leads and the tank's top is the base: firing does not remove it.
  stack.burning(new Map([[engine.id, 1000]]));
  const back = y.clone().negate();
  near(pressure(stack, back), 0.4 * (Math.PI / 4) * 1.25 * 1.25 + baseArea);
  // The base keeps its subsonic value to Mach 0.8, peaks at 2.5 times at Mach 1 and never exceeds a
  // vacuum behind it, 1/(0.7 M²) on its circle.
  const face = 1.25 * 1.25,
    tankBase = m => (pressure(tank, y, m) - 0.4 * (Math.PI / 4) * face * bluff(m)) / face;
  for (const m of [0, 0.5, 0.8]) near(tankBase(m), BASE_DRAG * (Math.PI / 4));
  near(tankBase(1), 2.5 * BASE_DRAG * (Math.PI / 4));
  for (const m of [1.5, 2, 3, 5]) near(tankBase(m), BASE_DRAG * (Math.PI / 4) * base(m));
  for (const m of [3, 5, 10]) near(tankBase(m), Math.PI / 4 / (0.7 * m * m));
});
test('a slender body at an angle of attack lifts: a rocket keeps 2α on its base, a closed fuselage a couple', () => {
  const alpha = (2 * Math.PI) / 180,
    // Moving up the axis with the wind's crossflow along +x: the body's lift pushes along -x.
    direction = new T.Vector3(Math.sin(alpha), Math.cos(alpha), 0),
    lift = new T.Vector3(-Math.cos(alpha), Math.sin(alpha), 0),
    circle = (Math.PI / 4) * 1.25 ** 2;
  const rocket = createBodyAerodynamics([part('nose', [0, 1.5, 0]), part('tank')]);
  const blunt = rocket.forceArea(direction, 0).force.dot(lift) / circle;
  // sin 2α·cos(α/2) on the base area (Allen and Perkins), and a little viscous crossflow.
  assert.ok(blunt > 2 * alpha * 0.99 && blunt < 2 * alpha * 1.1, `rocket CN ${blunt / alpha}α`);
  // Closed by a tail cone, the body gives the lift back aft: little net lift but a couple turning the
  // nose further from the wind (+z here), the destabilising moment of a fuselage.
  const closed = createBodyAerodynamics([
      part('nose', [0, 1.5, 0]),
      part('tank'),
      part('tailCone', [0, -1.75, 0], [Math.PI, 0, 0])
    ]),
    {force, moment} = closed.forceArea(direction, 0);
  assert.ok(
    Math.abs(force.dot(lift) / circle) < 0.2 * blunt,
    `closed CN ${force.dot(lift) / circle / alpha}α`
  );
  assert.ok(moment.z > 2 * alpha * circle * 2, `couple ${moment.z}`);
  // The wind along the axis gives no lift and no moment.
  const straight = closed.forceArea(y, 0);
  near(straight.force.x, 0);
  near(straight.moment.length(), 0);
  rocket.dispose();
  closed.dispose();
});
test('the body force depends on the wind alone, not on the winds before it', () => {
  // A restored flight starts with a fresh model: it must find the same force as the live one, whose
  // model has seen other winds within a hair of this one.
  const parts = [part('nose', [0, 1.5, 0]), part('tank'), part('tailCone', [0, -1.75, 0], [Math.PI, 0, 0])],
    live = createBodyAerodynamics(parts),
    fresh = createBodyAerodynamics(parts),
    turn = a => new T.Vector3(Math.sin(a), Math.cos(a), 0.01);
  for (const a of [0.0005, 0.0003, 0.0001]) live.forceArea(turn(a), 0.3);
  const a = live.forceArea(turn(0), 0.3),
    b = fresh.forceArea(turn(0), 0.3);
  for (const key of ['force', 'moment', 'normal']) assert.deepEqual(a[key].toArray(), b[key].toArray(), key);
  // The lift follows the exact angle, even within one rounding of the wind.
  assert.ok(Math.abs(live.forceArea(turn(0.0004), 0.3).normal.x) > Math.abs(a.normal.x));
  live.dispose();
  fresh.dispose();
});
test('drag along the axis turns nothing about the centre of mass, wherever the vessel origin is', () => {
  // A stack far from its root's origin: its drag along the wind still acts through the centre of mass.
  const model = createBodyAerodynamics([part('nose', [0, 11.5, 0]), part('tank', [0, 10, 0])]),
    com = new T.Vector3(0, 10.4, 0),
    {force, moment} = bodyDrag(model, new T.Quaternion(), new T.Vector3(0, 100, 0), 1.2, SOUND, com);
  assert.ok(force.length() > 100);
  assert.ok(moment.length() < 1e-9, `moment ${moment.toArray()}`);
  model.dispose();
});
test('a capsule behind its flat heat shield gives back no potential lift it never gained', () => {
  // The shield (a disc) gains nothing; the capsule's faired top behind it has nothing to give back.
  const parts = preset('returner').filter(p => ['capsule', 'heatShieldSmall', 'parachute'].includes(p.type)),
    model = createBodyAerodynamics(parts),
    alpha = (10 * Math.PI) / 180,
    {normal} = model.forceArea(new T.Vector3(Math.sin(alpha), -Math.cos(alpha), 0), 0.5);
  // Only the viscous crossflow is left, against the crossflow (-x), and small.
  assert.ok(normal.x < 0 && normal.x > -0.1, `normal ${normal.toArray()}`);
  model.dispose();
});
