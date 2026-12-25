// A chute whose craft is down: the state on the water and on the ground, and the cloth that sinks and lies clear of the craft.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {AZUKI, OBORO} from '../dist/bodies.js';
import {preset} from '../dist/catalog.js';
import {bodyState} from '../dist/celestial.js';
import {advanceWorldCoast} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {canopySinks, lyingAt, showCanopy} from '../dist/fallen-canopy.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {center, PLANET} from '../dist/planet.js';
import {CALM, chuteName, parachuteStep} from '../dist/recovery.js';
import {
  fixedToInertial,
  inertialToFixed,
  surfaceOrientation,
  surfaceVelocity
} from '../dist/surface-frame.js';
import {groundUnder} from '../dist/terrain.js';
import '../dist/practice-craft.js';

const over = {altitude: 1, vertical: -0.1, density: 1.2, landed: false};
test('A chute is down once its craft has floated slowly for a while, not at a bounce', () => {
  const state = {status: 'open', fraction: 1},
    step = (speed, afloat, seconds) => {
      for (let i = 0; i < Math.round(seconds * 120); i++)
        parachuteStep(state, {...over, speed, afloat}, 1 / 120);
      return state.status;
    };
  assert.equal(step(7, true, 0.5), 'open', 'the plunge');
  assert.equal(step(0.5, true, 0.6), 'open', 'too short');
  assert.equal(step(0.5, false, 0.2), 'open', 'out of the water again');
  assert.equal(step(0.5, true, CALM.seconds - 0.1), 'open', 'counted anew');
  assert.equal(step(0.5, false, 5), 'open', 'slow in the air is not down');
  assert.equal(step(0.5, true, CALM.seconds + 0.1), 'landed');
  assert.equal(state.fraction, 0);
  assert.equal(step(0.5, true, 5), 'landed');
  assert.equal(chuteName('landed', true), '着水');
  assert.equal(chuteName('landed', false), '着地');
  assert.equal(chuteName('open', true), '全開');
});
/** The drop-test capsule under its open canopy, `height` metres over the sea. */
function overSea(height) {
  const f = new Flight(preset('recovery'), 'water', 1000);
  f.pos.y += height;
  for (const chute of f.chutes.values()) Object.assign(chute, {status: 'open', fraction: 1});
  return f;
}
const only = f => [...f.chutes.values()][0];
test('After a splashdown the canopy comes down within three seconds, and as well from an old save', () => {
  const f = overSea(20);
  let wet = 0;
  for (let i = 0; i < 60 * 120 && only(f).status !== 'landed'; i++) {
    f.step(1 / 120);
    if (f.afloat) wet += 1 / 120;
  }
  assert.equal(only(f).status, 'landed');
  assert.ok(wet >= CALM.seconds && wet < 3, `${wet} s`);
  assert.ok(!f.landed && !f.crashed);
  // As it was saved before: afloat for long, the canopy open.
  for (let i = 0; i < 20 * 120; i++) f.step(1 / 120);
  Object.assign(only(f), {status: 'open', fraction: 1});
  const old = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
  assert.equal(only(old).status, 'open');
  for (let i = 0; i < 3 * 60; i++) old.step(1 / 60);
  assert.equal(only(old).status, 'landed');
  old.dispose();
  f.dispose();
});
test('Under time warp a craft at rest nobody flies has let its canopy go', () => {
  const other = overSea(0);
  for (let i = 0; i < 30 * 120; i++) other.step(1 / 120);
  Object.assign(only(other), {status: 'open', fraction: 1});
  const f = new Flight(preset('orbiter'), 'orbit', other.universalTime);
  other.vesselId = 'floats';
  f.detached.push(other);
  const done = advanceWorldCoast([f, other], f.universalTime, f.vesselId, 60);
  assert.ok(done.advanced > 0, JSON.stringify(done, null, 1).slice(0, 600));
  assert.equal(only(other).status, 'landed');
  f.dispose();
});
/** The open canopy's model as far as it matters here: its dome, with the height of its hem and its radius. */
function model() {
  const dome = new T.SphereGeometry(7, 48, 10, 0, 2 * Math.PI, 0.05, Math.PI / 2 - 0.05),
    world = new T.Group(),
    canopy = new T.Group();
  dome.scale(1, 3 / 7, 1);
  dome.translate(0, 9, 0);
  canopy.add(new T.Mesh(dome, new T.MeshStandardMaterial()));
  world.add(canopy);
  return {world, canopy};
}
const boxOf = o => new T.Box3().setFromBufferAttribute(o.geometry.getAttribute('position'));
test('The cloth begins to sink where the canopy stood and ends beside the craft, on every world', () => {
  for (const body of [null, AZUKI, OBORO]) {
    const f = new Flight(preset('recovery'), body ? 'moon-orbit' : 'drop', 20),
      {world, canopy} = model(),
      chute = only(f),
      p = f.parts.find(p => f.chutes.has(p.id)),
      own = new T.Vector3(0.3, 0.5, 0.8).normalize(),
      stand = () => {
        if (!body) {
          // (Carried round with the turning planet.)
          f.pos.copy(fixedToInertial(home, f.universalTime));
          f.q.copy(surfaceOrientation(f.universalTime));
          return;
        }
        const fixed = own.clone().applyQuaternion(surfaceOrientation(f.universalTime, body)),
          {position} = bodyState(body, f.universalTime),
          ground = groundUnder(position.clone().addScaledVector(fixed, body.radius), f.universalTime, body);
        f.q.setFromUnitVectors(new T.Vector3(0, 1, 0), fixed);
        f.pos.copy(position).addScaledVector(fixed, body.radius + ground.height + f.floor);
      },
      show = () => showCanopy(canopy, f, p, chute, f.pos),
      name = body?.id ?? 'home',
      home = inertialToFixed(new T.Vector3(0, f.floor, 0), 0);
    Object.assign(chute, {status: 'open', fraction: 1});
    stand();
    show();
    assert.ok(canopy.visible);
    // The next picture: the planet has gone on.
    f.universalTime += 1 / 60;
    stand();
    Object.assign(chute, {status: 'landed', fraction: 0});
    show();
    assert.ok(!canopy.visible);
    const [, lying] = world.children,
      [cloth, lines] = lying.children,
      first = boxOf(cloth);
    assert.ok(first.max.y > 11 && first.min.y > 8, `${name}: hangs from ${first.min.y} to ${first.max.y} m`);
    assert.ok(Math.abs(first.max.x - 7) < 1 && Math.abs(first.min.x + 7) < 1, `${name}: over the craft`);
    f.universalTime += 10;
    stand();
    show();
    const last = boxOf(cloth);
    assert.ok(last.max.y < 1.1 && last.min.y >= 0, `${name}: lies from ${last.min.y} to ${last.max.y} m`);
    assert.ok(last.min.x > 1.2, `${name}: clear of the craft, ${last.min.x} m`);
    assert.ok(boxOf(lines).max.y < 4, `${name}: lines to ${boxOf(lines).max.y} m`);
    f.dispose();
  }
});
/**
 * A capsule let down on the sea or the pad, `down` and `along` m/s fast, seen in pictures `warp` sixtieths of a second
 * apart: seconds from the first touch until the canopy lets go and until its top has sunk by half a metre against the
 * canopy that comes down with its craft, and until it lies.
 */
function touchdown({sea, down, along = 0, warp = 1}) {
  const f = new Flight(preset('recovery'), sea ? 'water' : 'drop', 1000),
    {world, canopy} = model(),
    p = f.parts.find(p => f.chutes.has(p.id)),
    up = f.pos.clone().sub(center).normalize(),
    side = new T.Vector3(0, 0, 1).cross(up).normalize(),
    seen = {touch: null, lets: null, lies: null, again: false, crashed: false};
  if (!sea) f.pos.addScaledVector(up, 4 - f.pos.clone().sub(center).length() + PLANET.radius + f.floor);
  else f.pos.addScaledVector(up, 5);
  f.vel.copy(surfaceVelocity(f.pos, f.universalTime)).addScaledVector(up, -down).addScaledVector(side, along);
  Object.assign(only(f), {status: 'open', fraction: 1});
  let before = null;
  for (let frame = 0; frame < (14 * 60) / warp; frame++) {
    for (let i = 0; i < warp * 2; i++) f.step(1 / 120);
    if (seen.touch === null && (f.afloat || f.telemetry.groundContact)) seen.touch = f.universalTime;
    showCanopy(canopy, f, p, only(f), f.pos);
    const lying = world.children[1];
    if (lying && seen.lets === null) {
      seen.lets = f.universalTime - seen.touch;
      seen.first = boxOf(lying.children[0]).max.y;
    } else if (lying && before === null) before = boxOf(lying.children[0]).max.y;
    if (seen.lets !== null && canopy.visible) seen.again = true;
    if (seen.lets !== null && seen.lies === null && !canopySinks(f)) seen.lies = f.universalTime - seen.touch;
  }
  seen.sunk = (seen.first - before) / (warp / 60);
  seen.state = only(f).status;
  seen.crashed = f.crashed;
  f.dispose();
  return seen;
}
for (const [name, how] of [
  ['on the sea at the usual speed', {sea: true, down: 7}],
  ['on the sea, fast', {sea: true, down: 12}],
  ['on the sea, slowly', {sea: true, down: 2}],
  ['on the sea, drifting sideways', {sea: true, down: 7, along: 6}],
  ['on the sea at four times the time', {sea: true, down: 7, warp: 4}],
  ['on the ground', {sea: false, down: 7}]
])
  test(`The canopy sags as the craft touches down: ${name}`, () => {
    const t = touchdown(how),
      told = JSON.stringify(t);
    assert.ok(t.touch !== null && t.lets !== null, told);
    assert.ok(t.lets <= 0.2, told);
    // It goes on down with the speed it had, and stops for nothing.
    assert.ok(t.sunk > 0.4 * Math.min(how.down, 7), told);
    assert.ok(t.lies > 2 && t.lies < 4.5, told);
    assert.ok(!t.again, `up again: ${told}`);
    if (!t.crashed) assert.equal(t.state, 'landed', told);
  });
test('A drag chute stays up behind a craft that rolls fast, and a craft that climbs away has its canopy again', () => {
  const f = new Flight(preset('recovery'), 'drop', 1000),
    {canopy} = model(),
    p = f.parts.find(p => f.chutes.has(p.id)),
    up = f.pos.clone().sub(center).normalize(),
    side = new T.Vector3(0, 0, 1).cross(up).normalize(),
    ground = center.clone().addScaledVector(up, PLANET.radius + f.floor),
    move = (height, along, contact) => {
      f.pos.copy(ground).addScaledVector(up, height);
      f.vel.copy(surfaceVelocity(f.pos, f.universalTime)).addScaledVector(side, along);
      f.telemetry.groundContact = contact;
      showCanopy(canopy, f, p, only(f), f.pos);
      return canopy.visible;
    };
  Object.assign(only(f), {status: 'open', fraction: 1});
  assert.equal(move(0, 60, true), true, 'rolls');
  assert.equal(move(0, 3, true), false, 'slows down');
  assert.equal(move(2, 3, false), false, 'a hop');
  assert.equal(canopySinks(f), true);
  assert.equal(move(40, 3, false), true, 'flies again');
  assert.equal(canopySinks(f), false);
  f.dispose();
});
test('Found lying, it lies at once, and the same way as before', () => {
  const f = new Flight(preset('recovery'), 'drop', 20),
    p = f.parts.find(p => f.chutes.has(p.id)),
    lay = seen => {
      const {world, canopy} = model();
      f.pos.set(0, f.floor, 0);
      if (seen) {
        Object.assign(only(f), {status: 'open', fraction: 1});
        showCanopy(canopy, f, p, only(f), f.pos);
      }
      Object.assign(only(f), {status: 'landed', fraction: 0});
      showCanopy(canopy, f, p, only(f), f.pos);
      const lying = world.children[1];
      return {box: boxOf(lying.children[0]), way: new T.Vector3(1, 0, 0).applyQuaternion(lying.quaternion)};
    },
    loaded = lay(false),
    fell = lay(true);
  f.dispose();
  assert.ok(fell.box.max.y > 11, 'seen to fall');
  assert.ok(loaded.box.max.y < 1.1, `${loaded.box.max.y} m`);
  assert.ok(loaded.way.dot(fell.way) > 0.999);
});
test('Nothing of the cloth lies nearer than the hem should, whatever its folds', () => {
  for (let seed = 0; seed < 1; seed += 0.13)
    for (let along = 0; along <= 1; along += 0.05)
      for (let round = -Math.PI; round < Math.PI; round += 0.1) {
        const lie = {rest: 1.7, reach: 3, pack: 2, lift: 0.03, seed, full: 1},
          [x, y] = lyingAt(along, round, lie);
        assert.ok(x > lie.rest && y >= lie.lift && y < 1, `${x} ${y}`);
      }
});
