// A ship that parts at its winch ring: what is kept (path, momentum, propellant told), what it refuses, saves, warp, a cable
// that breaks, and the halves coming together as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import '../dist/examples.js';
import {ringShip} from './fixtures/tether.mjs';
import {angularMomentum} from '../dist/angular-momentum.js';
import {part as makePart, preset} from '../dist/catalog.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {undockVessel} from '../dist/docking.js';
import {fleet} from '../dist/fleet.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {
  WEIGHTS,
  heaviestPlan,
  bringTogether,
  crewHalf,
  goOut,
  haltTether,
  part,
  reelAnyway,
  ringOf,
  setTetherGrain,
  tetherMoves,
  tetherOf,
  tetherPlan,
  tetherReading
} from '../dist/tether.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';

const ready = (parts = ringShip()) => {
  const f = new Flight(parts, 'orbit', 1000);
  f.throttle = 0;
  f.step(1 / 120, {});
  return f;
};
const poses = f => f.parts.map(p => [p.id, p.p, p.r, p.paintPose ?? null]);
const run = (f, seconds, until = () => false) => {
  let t = 0;
  for (; t < seconds && !until(); t += 1 / 120) f.step(1 / 120, {});
  return t;
};
const steady = f => () => tetherReading(f)?.phase === 'steady';
test('It parts, turns the crew half round, spins up to the weight asked for, and comes together as it was', () => {
  const f = ready(),
    free = ready(ringShip()),
    before = poses(f),
    has = f.fuel.get(ringOf(f).id),
    plan = tetherPlan(f, 1);
  assert.equal(plan.refusal, '');
  part(f, 1);
  let swung = null;
  const long = run(f, 400, () => {
    const r = tetherReading(f);
    if (swung === null && r.turn > 0) swung = r.paid;
    return r.phase === 'steady';
  });
  const r = tetherReading(f);
  assert.ok(Math.abs(r.weight - 1) < 1e-3 && r.upright && r.locked && r.paid === 100, JSON.stringify(r));
  assert.ok(Math.abs(r.rate / plan.rate - 1) < 0.01 && Math.abs(r.pull / plan.pull - 1) < 0.01);
  assert.ok(Math.abs(r.tension * 3 - r.pull) < 1e-6 && Math.abs(long - plan.takes) < 15);
  assert.ok(Math.abs((has - r.propellant) / plan.up - 1) < 0.02);
  // The crew half has room to swing: its whole length past the hinge lies between the two then.
  assert.ok(swung > 5.5, String(swung));
  // Weight at the floor is the turn rate squared times the way from the middle; the middle stays on its path.
  run(free, long);
  assert.ok(centerOfMass(f).distanceTo(centerOfMass(free)) < 0.5 && f.vel.distanceTo(free.vel) < 0.02);
  // It keeps its turn, whatever the solver makes of a free one, and does not wander.
  const nose = f.omega.clone().normalize();
  run(f, 120);
  assert.ok(Math.abs(tetherReading(f).weight - 1) < 1e-3 && f.omega.angleTo(nose) < 1e-3);
  // No engine and no SAS meanwhile.
  f.throttle = 1;
  f.sas = true;
  f.step(1 / 120, {});
  assert.ok(f.throttle === 0 && !f.sas);
  bringTogether(f);
  run(f, 500, () => !tetherOf(f));
  assert.equal(tetherOf(f), null);
  assert.deepEqual(poses(f), before);
  assert.ok(f.omega.length() < 1e-3 && f.sas);
  assert.ok(f.fuel.get(ringOf(f).id) > 0);
  f.dispose();
  free.dispose();
});
test('Its momentum stays while the cables run, and it can be held and turned back at any moment', () => {
  setTetherGrain(0.05);
  const f = ready();
  part(f, WEIGHTS[0]);
  run(f, 20);
  const held = tetherReading(f).paid;
  haltTether(f);
  assert.equal(tetherMoves(f), false);
  run(f, 10);
  assert.equal(tetherReading(f).paid, held);
  goOut(f);
  run(f, 300, steady(f));
  // Reeled in although it turns: faster and heavier as it gets shorter, with the same momentum.
  const momentum = angularMomentum(f.body, f.q, f.omega).length(),
    {rate, pull} = tetherReading(f);
  haltTether(f);
  bringTogether(f);
  haltTether(f);
  reelAnyway(f);
  run(f, 80);
  const r = tetherReading(f);
  assert.ok(r.paid < 60 && r.rate > 2 * rate && r.pull > 4 * pull, JSON.stringify(r));
  assert.ok(Math.abs(angularMomentum(f.body, f.q, f.omega).length() / momentum - 1) < 0.01);
  f.dispose();
  setTetherGrain(0.25);
});
test('Cables pulled too hard break: two craft, each with the speed it had, built as before', () => {
  const f = ready(),
    built = new Map(poses(f).map(([id, p, r]) => [id, [p, r]]));
  part(f, 1);
  run(f, 400, steady(f));
  bringTogether(f);
  haltTether(f);
  reelAnyway(f);
  const mass = () => fleet(f).reduce((sum, v) => sum + v.stats.mass, 0),
    path = () =>
      fleet(f)
        .reduce((sum, v) => sum.addScaledVector(v.vel, v.stats.mass), new T.Vector3())
        .divideScalar(mass());
  let before = path();
  run(f, 200, () => {
    if (f.failureEvents.length) return true;
    before = path();
    return false;
  });
  assert.equal(f.failureEvents[0].type, 'winchRing');
  assert.equal(tetherOf(f), null);
  const [crew, rest, ring] = fleet(f);
  assert.deepEqual([crew, rest, ring].map(v => v.parts.length).sort(), [1, 2, 4]);
  assert.ok(!crew.crashed && !rest.crashed && ring.crashed);
  assert.ok(crew.vel.distanceTo(rest.vel) > 20);
  assert.ok(path().distanceTo(before) < 0.2);
  for (const v of fleet(f))
    for (const p of v.parts) {
      const [at, turn] = built.get(p.id);
      assert.deepEqual([...p.p], [...at]);
      assert.deepEqual([...p.r], [...turn]);
    }
  run(f, 5);
  f.dispose();
});
test('Saved and loaded in the middle it goes on; an older build finds it closed; the world keeps it', () => {
  const f = ready();
  part(f, 0.5);
  run(f, 30);
  const saved = JSON.parse(JSON.stringify(saveFlight(f))),
    closed = ringShip();
  for (const [i, p] of saved.parts.entries()) assert.deepEqual(p.p, closed[i].p);
  const back = loadFlight(saved),
    [a, b] = [tetherReading(f), tetherReading(back)];
  assert.ok(Math.abs(a.paid - b.paid) < 0.26 && a.phase === b.phase);
  assert.ok(centerOfMass(back).distanceTo(centerOfMass(f)) < 0.3);
  run(back, 400, steady(back));
  assert.ok(Math.abs(tetherReading(back).weight - 0.5) < 1e-3);
  // Through the world's own record, and on rails: the turn is kept.
  const again = loadFlight(flightFromWorld(worldFromFlight(saveFlight(back)))),
    turn = again.omega.clone();
  assert.ok(Math.abs(tetherReading(again).weight - 0.5) < 1e-3);
  const {advanced} = advanceCoastFleet(again, 3000, {maxSteps: 10000});
  assert.ok(advanced > 2900 && again.omega.distanceTo(turn) < 1e-9);
  const {tether, ...older} = JSON.parse(JSON.stringify(saveFlight(back)));
  assert.ok(tether);
  const plain = loadFlight(older);
  assert.equal(tetherOf(plain), null);
  assert.deepEqual(plain.parts[0].p, closed[0].p);
  for (const bad of [{paid: 101}, {turn: -1}, {axis: [1, 1, 0]}, {phase: 'x'}, {ring: 'x'}])
    assert.throws(() => loadFlight({...older, tether: {...tether, ...bad}}), /綱の保存値/);
  for (const v of [f, back, again, plain]) v.dispose();
});
test('A craft nobody flies keeps its turn, and its cables stand still', () => {
  const f = ready(),
    g = ready([makePart('capsule')]);
  part(f, 0.5);
  run(f, 400, steady(f));
  bringTogether(f);
  const {rate, propellant} = tetherReading(f);
  g.pos.copy(f.pos).add(new T.Vector3(3000, 0, 0));
  g.vel.copy(f.vel);
  g.universalTime = f.universalTime;
  g.detached = [f];
  run(g, 60);
  const r = tetherReading(f);
  assert.ok(Math.abs(r.rate - rate) < 1e-6 && r.propellant === propellant && r.paid === 100);
  g.dispose();
});
test('It says in one line why it does not part', () => {
  const why = (f, weight = 0.5) => {
    const {refusal} = tetherPlan(f, weight);
    if (refusal) assert.throws(() => part(f, weight), new RegExp(refusal.slice(0, 6)));
    return refusal;
  };
  const f = ready();
  f.omega.set(0.1, 0, 0);
  assert.match(why(f), /回転を止めてから/);
  f.omega.set(0, 0, 0);
  f.throttle = 0.5;
  assert.match(why(f), /エンジンを止めて/);
  f.throttle = 0;
  assert.match(why(f, 0.05), /軽すぎて/);
  f.fuel.set(ringOf(f).id, 100);
  assert.equal(why(f, WEIGHTS[0]).slice(0, 5), 'リングの推');
  assert.match(why(f), /推進剤が足りません（回して止めるのに 約 \d+ kg、残り 100 kg）。燃料移送/);
  f.pos.y -= 20000;
  f.step(1 / 120, {});
  assert.match(why(f), /空気に近すぎます/);
  f.dispose();
  assert.match(why(ready([makePart('capsule')])), /ウインチリングがありません/);
  assert.match(
    why(
      ready(
        ringShip()
          .slice(2)
          .map((p, i) => (i ? p : {...p, parent: null}))
      )
    ),
    /両側に部品/
  );
  const pad = new Flight(ringShip(), 'land');
  assert.match(why(pad), /宇宙へ上がって|空気に近すぎます/);
  pad.dispose();
});
test('The sample ship parts though its halves are docked; ports past the ring, undocking and burns wait', () => {
  const f = ready(preset('light-ship')),
    ring = ringOf(f),
    crew = crewHalf(f.parts, ring),
    port = f.parts.find(p => p.dockPartner);
  assert.ok(crew.size > 3 && !crew.has(port.id) && !crew.has(port.dockPartner));
  assert.equal(tetherPlan(f, 1).refusal, '');
  const odd = f.parts.find(p => crew.has(p.id)),
    own = port.dockPartner;
  port.dockPartner = odd.id;
  assert.match(tetherPlan(f, 1).refusal, /またいでドッキング/);
  port.dockPartner = own;
  part(f, 1);
  run(f, 60);
  assert.throws(() => undockVessel(f, port.id), /綱で分かれています/);
  f.maneuver = null;
  assert.throws(() => new ManeuverSession().start(f), /綱で分かれています/);
  run(f, 300, steady(f));
  assert.ok(Math.abs(tetherReading(f).weight - 1) < 1e-3);
  f.dispose();
});
test('One press: 1 g, or as much as the propellant in the ring and its cables allow', () => {
  const f = ready(),
    ring = ringOf(f).id,
    full = heaviestPlan(f);
  assert.equal(full.refusal, '');
  assert.equal(full.weight, 1);
  // (A ring that holds less than there and back at 1 g.)
  f.fuel.set(ring, full.up);
  const less = heaviestPlan(f);
  assert.equal(less.refusal, '');
  assert.ok(less.weight > 0.15 && less.weight < 1, 'weight ' + less.weight);
  assert.ok(2 * less.up <= 0.95 * less.has && 2 * less.up > 0.93 * less.has);
  f.fuel.set(ring, 5);
  assert.match(heaviestPlan(f).refusal, /推進剤が足りません.*燃料移送/);
  f.dispose();
});
