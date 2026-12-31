// Glowing grains that are burnt go off: what that takes, what stands behind a world or far enough off, and that every craft
// that is lost comes back with the state from before.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {lightShip} from './fixtures/light.mjs';
import {PRIMARY} from '../dist/bodies.js';
import {LooksBack, forgetBefore, keepBefore, lostWords, readBefore, stillLost} from '../dist/before-blast.js';
import {part, preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import '../dist/examples.js';
import {recordFailure, takeBurntGrains} from '../dist/failure-events.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {fleet} from '../dist/fleet.js';
import {
  BREAKS,
  blastPressure,
  blastsOf,
  grainEnergy,
  isLost,
  reaches,
  vapourAt,
  wallBears
} from '../dist/grain-blast.js';
import {isGone} from '../dist/gone.js';
import {WorldRuntime} from '../dist/world-runtime.js';
import {flightFromWorld, validateWorld, worldFromFlight} from '../dist/world-save.js';

const CENTRE = new T.Vector3(0, -PRIMARY.radius, 0);
/** A craft at rest against the others at a height over home, `angle` (rad) round it from straight up. */
function at(parts, altitude, angle = 0, name = 'X') {
  const f = new Flight(parts, 'orbit', 1000),
    r = PRIMARY.radius + altitude;
  f.pos.set(0, r * Math.cos(angle), r * Math.sin(angle)).add(CENTRE);
  f.vel.set(0, -Math.sin(angle), Math.cos(angle)).multiplyScalar(Math.sqrt(PRIMARY.mu / r));
  f.vesselName = name;
  return f;
}
const station = () => {
  const parts = [part('capsule', [0, 0, 0])];
  let y = -0.65;
  for (const type of ['tank', 'tank', 'dockingPort']) {
    const p = part(type, [0, 0, 0], [0, 0, 0], parts.at(-1).id),
      high = type === 'dockingPort' ? 0.242 : preset('rocket').length && 2;
    p.p = [0, y - high / 2, 0];
    y -= high;
    parts.push(p);
  }
  return parts;
};
const tankOf = f => f.parts.find(p => p.type === 'kompeitoTank');
/** The tank fails as it does of heat. */
function heat(f, cause = 'thermal') {
  const tank = tankOf(f);
  recordFailure(f, tank, cause, {position: new T.Vector3(...tank.p).applyQuaternion(f.q).add(f.pos)});
}
test('What a gram, a kilogram and a hundred are worth, and how far they reach in space and over the ground', () => {
  assert.ok(Math.abs(grainEnergy(100) / 9e18 - 1) < 0.01);
  const up = altitude => new T.Vector3(0, PRIMARY.radius + altitude, 0).add(CENTRE),
    // In space: the light alone, thinning with the square of the way.
    far = reaches(up(4e6), up(4e6 + 850e3), grainEnergy(100), 1000);
  assert.ok(Math.abs(far.light / 1e6 - 1) < 0.02 && far.pressure === 0);
  const wall = wallBears(part('capsule'));
  assert.ok(wall > 1e8 && wall < 2e8 && wallBears(part('tankLarge')) < wall);
  assert.ok(wallBears(part('capsule'), 1000) < 0.2 * wall);
  // Behind home nothing of it arrives.
  assert.equal(reaches(up(3e5), new T.Vector3(0, -PRIMARY.radius - 3e5, 0).add(CENTRE), 1e30, 1000).light, 0);
  // On the ground: a kiloton breaks what stands within half a kilometre, not at two.
  assert.ok(
    blastPressure(4.184e12 / 2, 400, 101325) > BREAKS && blastPressure(4.184e12 / 2, 2000, 101325) < BREAKS
  );
  const ground = reaches(up(5), up(5).add(new T.Vector3(0, 0, 5000)), grainEnergy(1), 1000);
  assert.ok(ground.pressure > BREAKS && ground.light > 0);
});
test('It takes the craft near it, whole, and leaves what is far, or in the shadow of the world', () => {
  const f = at(lightShip(), 3e5, 0, 'ship'),
    near = at(station(), 3e5, 0.02, 'near'),
    far = at(station(), 3e5, 0.6, 'far'),
    behind = at(station(), 3e5, Math.PI, 'behind'),
    wreck = at([part('tankLarge')], 3e5, 0.01, 'piece');
  f.detached = [near, far];
  near.detached = [behind];
  far.detached = [wreck];
  far.navigationTarget = near;
  heat(f);
  f.step(1 / 120, {});
  const [blast, ...more] = blastsOf(f);
  assert.equal(more.length, 0);
  assert.ok(Math.abs(blast.grains - 100) < 1e-6 && blast.flown && f.crashed && blast.density === 0);
  assert.deepEqual(blast.lost.map(l => [l.vesselName, l.craft]).sort(), [
    ['near', true],
    ['piece', false]
  ]);
  const left = fleet(f).map(v => v.vesselName);
  assert.ok(
    left.includes('far') && left.includes('behind') && left.includes('near') && left.includes('piece')
  );
  // At 20 km it is broken, one wreck, and not gone; the ship that carried the grains is.
  assert.ok(near.crashed && near.failureDynamics && near.parts.length === 4 && wreck.crashed);
  assert.ok(blast.lost.every(l => !l.gone) && blast.gone?.gone && !f.parts.length);
  assert.equal(far.navigationTarget, null);
  // It goes off once, and the world goes on.
  for (let i = 0; i < 30; i++) f.step(1 / 120, {});
  assert.equal(blastsOf(f).length, 1);
  assert.ok(!far.crashed && !behind.crashed);
  f.dispose();
});
test('A tank that is only knocked open scatters its grains, and one that is empty does nothing', () => {
  for (const [cause, left] of [
    ['impact', 100],
    ['structural', 100],
    ['thermal', 0]
  ]) {
    const f = at(lightShip(), 3e5),
      g = at(station(), 3e5, 0.001);
    f.fuel.set(tankOf(f).id, left);
    f.detached = [g];
    heat(f, cause);
    assert.equal(takeBurntGrains(f).length, 0);
    f.step(1 / 120, {});
    assert.equal(blastsOf(f).length, 0, cause);
    assert.ok(fleet(f).includes(g) && !g.crashed);
    f.dispose();
  }
});
test('Other tanks of grains that the flash reaches go off with it, further than the first alone would', () => {
  const f = at(lightShip(), 3e5),
    second = at(lightShip(0), 3e5, 0.05, 'second'),
    // Too far from the first (180 km), near the second.
    third = at(station(), 3e5, 0.2, 'third');
  f.detached = [second, third];
  assert.equal(
    isLost(
      third,
      third.parts.filter(p => reaches(f.pos, third.pos, grainEnergy(100), 1000).light > wallBears(p))
    ),
    false
  );
  heat(f);
  f.step(1 / 120, {});
  const [blast] = blastsOf(f);
  assert.ok(Math.abs(blast.grains - 200) < 1e-6);
  assert.deepEqual(
    blast.lost.map(l => l.vesselName),
    ['second', 'third']
  );
  f.dispose();
});
test('A beam that burns a tank of grains sets it off', () => {
  const f = at(lightShip(), 2e6),
    g = at(lightShip(), 2e6, 0, 'target');
  f.stageNext();
  f.throttle = 1;
  f.q.identity();
  f.holdQ = f.q.clone();
  g.pos.copy(f.pos).add(new T.Vector3(0, -10000, 0));
  g.vel.copy(f.vel);
  // Its drive stands first in the light; what is left of it, the tank as well, comes next.
  g.q.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(0, -1, 0));
  f.detached = [g];
  for (let i = 0; i < 240 && !blastsOf(f).length; i++) f.step(1 / 120, {});
  assert.equal(blastsOf(f).length, 1);
  assert.ok(blastsOf(f)[0].grains > 100);
  f.dispose();
});
test('Going back brings back every craft: a station of several parts, on its orbit and on the ground', () => {
  const f = at(lightShip(), 3e5, 0, 'ship'),
    // (1 km off: nothing is left of it.)
    g = at(station(), 3e5, 0.001, 'station'),
    looks = new LooksBack(),
    memory = new Map(),
    storage = {
      getItem: k => memory.get(k) ?? null,
      setItem: (k, v) => memory.set(k, v),
      removeItem: k => memory.delete(k)
    };
  f.detached = [g];
  f.step(1 / 120, {});
  // The world before the departure (the way back to the hall and to the pad), a quick save, and the look back.
  const world = worldFromFlight(saveFlight(f, {name: 'ship', worldHistory: []})),
    quick = JSON.stringify(saveFlight(f));
  assert.ok(looks.due(f, 0));
  looks.keep(f, 0, saveFlight(f));
  assert.equal(looks.due(f, 5000), false);
  assert.ok(looks.due({}, 5000));
  for (let i = 1; i <= 6; i++) looks.keep(f, 15000 * i, {...saveFlight(f), meta: {name: String(i)}});
  heat(f);
  f.step(1 / 120, {});
  assert.deepEqual(
    blastsOf(f)[0].lost.map(l => l.vesselName),
    ['station']
  );
  assert.ok(!fleet(f).includes(g));
  // (Not the look of a moment ago: there is time to do otherwise.)
  const record = looks.before(f);
  assert.equal(record.meta.name, '2');
  assert.equal(looks.before({}), null);
  keepBefore(storage, {record, ids: [g.vesselId], lost: ['station'], others: 2});
  // A save of the state after it lies beside that, not over it.
  const after = saveFlight(f);
  assert.ok(!JSON.stringify(after).includes('"station"'));
  const kept = readBefore(storage);
  assert.ok(stillLost(kept, fleet(f)));
  assert.ok(stillLost(kept, [{vesselId: g.vesselId, crashed: true}]));
  assert.equal(stillLost(kept, [g, f]), false);
  assert.equal(lostWords(kept), '「station」、切り離した部品 ×2');
  assert.equal(lostWords({lost: ['a', 'b', 'c', 'd'], others: 0}), '「a」「b」「c」 ほか1機');
  for (const saved of [kept.record, JSON.parse(quick), flightFromWorld(world)]) {
    const back = loadFlight(saved),
      again = fleet(back).find(v => v.vesselName === 'station');
    assert.ok(again && !again.crashed && again.parts.length === 4);
    assert.ok(!back.crashed && tankOf(back) && back.fuel.get(tankOf(back).id) === 100);
    for (let i = 0; i < 20; i++) back.step(1 / 120, {});
    assert.equal(blastsOf(back).length, 0);
    back.dispose();
  }
  forgetBefore(storage);
  assert.equal(readBefore(storage), null);
  memory.set([...memory.keys()][0] ?? 'x', '{');
  assert.equal(readBefore(storage), null);
  f.dispose();
});
/** A pod on a boom, and so many kg of grains at the other end of it, `long` m from the pod. */
function onBoom(kg, long = 20) {
  const pod = part('capsule', [0, 0, 0]),
    boom = part('tank', [0, -2, 0], [0, 0, 0], pod.id),
    tank = part('kompeitoTank', [0, -long, 0], [0, 0, 0], boom.id),
    f = at([pod, boom, tank], 3e5);
  f.fuel.set(tank.id, kg);
  heat(f);
  f.step(1 / 120, {});
  return {f, pod, blast: blastsOf(f)[0]};
}
test('Vapour, pieces, or scorched and whole: by the grains and the way to them', () => {
  const pod = part('capsule'),
    mass = 620,
    gone = vapourAt(pod, mass);
  // 14 MJ for each kg, taken by a quarter of its skin.
  assert.ok(gone > 60 * wallBears(pod) && Math.abs(gone / 1.2e10 - 1) < 0.02);
  for (const [kg, left, crashed] of [
    [100, 0, true],
    [1e-3, 0, true],
    [5e-4, 1, true],
    [1e-4, 1, true],
    [2e-6, 1, false]
  ]) {
    const {f, pod: seat, blast} = onBoom(kg),
      mine = fleet(f).flatMap(v => v.parts);
    assert.equal(mine.filter(p => p.id === seat.id).length, left, kg + ' kg');
    assert.equal(f.crashed, crashed, kg + ' kg');
    assert.equal(!!blast.gone, left === 0);
    if (left) assert.equal(f.parts[0].id, seat.id);
    else if (kg > 1) assert.equal(mine.length, 0);
    // The tank itself is a tank burnt open: in pieces only where there is next to nothing in it.
    for (let i = 0; i < 60; i++) f.step(1 / 120, {});
    for (const v of fleet(f)) assert.ok([...v.pos, ...v.vel, ...v.stats.com].every(Number.isFinite));
    f.dispose();
  }
});
test('Pieces that already fly are gone as well, and what broke off in the same step', () => {
  const f = at(lightShip(), 3e5),
    wreck = at([part('tankLarge')], 3e5);
  wreck.pos.copy(f.pos).add(new T.Vector3(40, 0, 0));
  wreck.crashed = wreck.failureDynamics = true;
  f.detached = [wreck];
  // As the air or a beam does it: the craft comes apart first.
  heat(f);
  f.fractureParts([tankOf(f).id]);
  f.step(1 / 120, {});
  assert.deepEqual(
    fleet(f).map(v => v.parts.length),
    [0]
  );
  assert.ok(blastsOf(f)[0].lost.every(l => l.gone));
  f.dispose();
});
test('A flight without its craft stands still, goes on, and is saved and loaded; the world has it no longer', () => {
  const f = at(lightShip(), 3e5, 0, 'ship'),
    far = at(station(), 3e5, 1, 'far'),
    names = f.parts.map(p => p.id),
    before = f.pos.clone();
  f.detached = [far];
  heat(f);
  f.step(1 / 120, {});
  assert.ok(isGone(f) && f.crashed && !f.parts.length && f.pos.distanceTo(before) < 60);
  const height = f.pos.distanceTo(CENTRE);
  for (let i = 0; i < 600; i++) f.step(1 / 120, {pitch: 1, throttle: 1});
  new WorldRuntime(f).coast(600);
  assert.ok(Math.abs(f.pos.distanceTo(CENTRE) - height) < 1);
  assert.ok(Object.values(f.stats).every(v => typeof v !== 'number' || Number.isFinite(v)));
  const record = JSON.parse(JSON.stringify(saveFlight(f)));
  // (An older build passes over the mark, and has a broken craft with all its parts.)
  assert.deepEqual(
    record.parts.map(p => p.id),
    names
  );
  assert.ok(record.gone && record.state.crashed);
  const back = loadFlight(record);
  assert.ok(isGone(back) && !back.parts.length && back.pos.distanceTo(f.pos) < 1e-6);
  back.step(1 / 120, {});
  assert.ok(isGone(loadFlight(saveFlight(back))));
  const world = worldFromFlight(record);
  assert.deepEqual(
    world.vessels.map(v => v.vesselName),
    ['far']
  );
  assert.equal(world.activeVesselId, null);
  assert.equal(validateWorld(JSON.parse(JSON.stringify(world))).vessels.length, 1);
  f.detached = [];
  assert.equal(worldFromFlight(saveFlight(f)).vessels.length, 0);
  assert.throws(() => loadFlight({...record, state: {...record.state, crashed: false}}));
  f.dispose();
  back.dispose();
});
