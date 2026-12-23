// Burns planned one after the other (maneuver-chain.ts, chain-flight.ts): where the later ones stand when an
// earlier one is changed or flown, what they say when they have no place any more, what a save keeps, and whole
// chains flown by the automatic burn against the orbits they promised.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';
import {orbitInclination} from '../dist/ascent-plane.js';
import {advanceChain, craftDeltaV, followFlight, orbitNow} from '../dist/chain-flight.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {
  addLater,
  captureEstimate,
  chainOf,
  chainSnapshot,
  CHAIN_LIMIT,
  clearPlans,
  lostPlans,
  placedNode,
  planCount,
  planLabel,
  removePlan,
  restoreSnapshot,
  startChain
} from '../dist/maneuver-chain.js';
import {followEncounter} from '../dist/moon-encounter.js';
import {moonStepNode} from '../dist/moon-mission.js';
import {append, km, lastOrbit, planned, runAll} from './chain-pilot.mjs';

function craft(kind = 'launcher', stages = 3) {
  const f = new Flight(preset(kind), 'orbit');
  for (let i = 0; i < stages; i++) f.stageNext();
  f.step(1 / 120);
  return f;
}
const near = (actual, wanted, tolerance, what) =>
  assert.ok(Math.abs(actual - wanted) <= tolerance, `${what}: ${actual} instead of ${wanted}`);
const inclination = o => orbitInclination(o.r, o.relativeVelocity);
/** Flies the chain and holds every burn against what the plans before the first burn promised. */
function fly(t, f, name, options, tolerance = 3000) {
  const wanted = planned(f),
    flown = runAll(f, options);
  assert.equal(flown.length, wanted.length);
  for (const [i, p] of wanted.entries()) {
    const {orbit, deltaV} = flown[i];
    t.diagnostic(
      `${name} ${p.number}: Δv ${p.deltaV.toFixed(1)} -> ${deltaV.toFixed(1)} m/s, planned ${km(p.orbit.apoapsis)} / ${km(p.orbit.periapsis)} km, reached ${km(orbit.apoapsis)} / ${km(orbit.periapsis)} km`
    );
    near(orbit.apoapsis, p.orbit.apoapsis, tolerance, name + ' apoapsis ' + p.number);
    near(orbit.periapsis, p.orbit.periapsis, tolerance, name + ' periapsis ' + p.number);
    near(inclination(orbit), inclination(p.orbit), 0.1, name + ' inclination ' + p.number);
    near(deltaV, p.deltaV, Math.max(1, p.deltaV * 0.01), name + ' Δv ' + p.number);
  }
  return flown;
}
const hohmann = f => {
  append(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 250e3});
  append(f, {operation: 'circularize', schedule: 'apoapsis'});
  append(f, {operation: 'inclination', schedule: 'soon', inclination: 5});
};
test('a pair of transfer burns and a change of plane, planned at once, end where they were planned', t => {
  const f = craft();
  try {
    hohmann(f);
    assert.deepEqual(
      planned(f).map(p => p.number + '/' + p.total),
      ['1/3', '2/3', '3/3']
    );
    fly(t, f, 'transfer');
    assert.equal(planCount(f), 0);
    assert.equal(planLabel(f), 'マニューバ 3/3');
  } finally {
    f.dispose();
  }
});
test('a stop in the first burn and the keys held in the second change nothing at the end', t => {
  const f = craft();
  let stopped = false,
    held = 0;
  try {
    hohmann(f);
    const left = () => Math.hypot(...f.maneuver.remaining);
    fly(t, f, 'interrupted', {
      hook: (_, s) => {
        if (stopped || s.state !== 'burning' || left() > 60) return '';
        stopped = true;
        assert.equal(planCount(f), 3, 'a stop keeps all plans');
        return 'stop';
      },
      control: (_, s) =>
        chainOf(f).done === 1 && (held || (s.state === 'burning' && left() < 70)) && held++ < 300
          ? {pitch: 1}
          : null
    });
    assert.ok(stopped && held > 200);
  } finally {
    f.dispose();
  }
});
test('hand-shaped burns keep their Δv and their place on the orbit when the first is changed, then are flown', t => {
  const f = craft();
  try {
    append(f, {at: 900, burn: {prograde: 120}});
    append(f, {at: 1050, burn: {prograde: 60, radial: 20}});
    append(f, {at: 2000, burn: {normal: 50}});
    const place = p => {
        const r = p.base.r.clone().fromArray(p.node.position).sub(p.base.center),
          side = p.base.normal.clone().cross(p.base.evec);
        return (
          (Math.atan2(r.dot(side) / p.base.eccentricity, r.dot(p.base.evec) / p.base.eccentricity) * 180) /
          Math.PI
        );
      },
      chain = chainOf(f),
      before = chain.later.map(p => ({
        angle: place(p),
        deltaV: Math.hypot(...p.node.impulse),
        at: p.node.universalTime
      }));
    // The first one becomes larger and later.
    const {later} = chain;
    clearPlans(f);
    append(f, {at: 1200, burn: {prograde: 200}});
    chainOf(f).later = later;
    followFlight(f);
    for (const [i, p] of later.entries()) {
      assert.equal(p.refusal, '');
      near(place(p), before[i].angle, 0.01, 'angle from the periapsis of plan ' + (i + 2));
      near(Math.hypot(...p.node.impulse), before[i].deltaV, 0.01, 'Δv of plan ' + (i + 2));
      assert.ok(p.node.universalTime > before[i].at + 100, 'the clock is not what counts');
    }
    fly(t, f, 'edited');
  } finally {
    f.dispose();
  }
});
test('a plan made for a goal is computed again, and one that has no place says why', () => {
  const f = craft();
  try {
    append(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 250e3});
    append(f, {operation: 'circularize', schedule: 'apoapsis'});
    append(f, {operation: 'periapsis', schedule: 'soon', periapsis: 100e3});
    const [round, lower] = chainOf(f).later,
      first = f.maneuver;
    near(round.orbit.periapsis, 250e3, 10, 'round orbit');
    // The first burn now leads to 400 km: the second follows it up there.
    const {later} = chainOf(f);
    clearPlans(f);
    append(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 400e3});
    chainOf(f).later = later;
    followFlight(f);
    near(round.orbit.periapsis, 400e3, 50, 'the round orbit follows');
    near(lower.orbit.periapsis, 100e3, 50, 'and the one after it');
    // Without the burn that raises the apoapsis there is nothing to circularise.
    f.maneuver = {...first, impulse: [0, 0, 1], remaining: [0, 0, 1], velocity: f.vel.toArray()};
    followFlight(f, orbitNow(f));
    assert.match(round.refusal, /すでにその軌道/);
    assert.equal(round.orbit, null);
    assert.match(lower.refusal, /前のマニューバ/);
    assert.equal(planCount(f), 3, 'they stay in the list');
  } finally {
    f.dispose();
  }
});
test('plans taken out, put back, and at most eight', () => {
  const f = craft();
  try {
    hohmann(f);
    const whole = chainSnapshot(f),
      times = planned(f).map(p => p.deltaV);
    removePlan(f, 1);
    followFlight(f);
    assert.equal(planCount(f), 2);
    restoreSnapshot(f, whole);
    followFlight(f);
    for (const [i, p] of planned(f).entries()) near(p.deltaV, times[i], 0.01, 'put back ' + i);
    // The next one takes the place of the first, on the orbit being flown.
    removePlan(f, 0);
    assert.equal(advanceChain(f).kind, 'refused', 'a round orbit has no apoapsis');
    assert.equal(f.maneuver, null);
    assert.equal(planCount(f), 2, 'the plans wait');
    restoreSnapshot(f, chainSnapshot(f));
    assert.equal(planCount(f), 2);
    clearPlans(f);
    assert.equal(planCount(f), 0);
    for (let i = 0; i < CHAIN_LIMIT; i++) append(f, {at: 600, burn: {prograde: 5}});
    assert.equal(planCount(f), CHAIN_LIMIT);
    assert.throws(() => append(f, {at: 600, burn: {prograde: 5}}), /8件/);
    assert.ok(craftDeltaV(f) > 1000);
  } finally {
    f.dispose();
  }
});
test('a save keeps the chain, a single plan is saved as before, and a damaged chain is refused', () => {
  const f = craft();
  let loaded, plain;
  try {
    append(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 250e3});
    assert.equal('maneuverChain' in saveFlight(f), false);
    append(f, {operation: 'circularize', schedule: 'apoapsis'});
    append(f, {at: 700, burn: {normal: 30}});
    chainOf(f).all = true;
    const saved = JSON.parse(JSON.stringify(saveFlight(f))),
      wanted = planned(f);
    loaded = loadFlight(saved);
    followFlight(loaded);
    assert.equal(chainOf(loaded).all, true);
    for (const [i, p] of planned(loaded).entries()) {
      near(p.deltaV, wanted[i].deltaV, 0.01, 'Δv ' + i);
      near(p.orbit.apoapsis, wanted[i].orbit.apoapsis, 1, 'apoapsis ' + i);
    }
    // A reader that does not know the chain finds the next burn where it always was.
    const {maneuverChain: _, ...older} = saved;
    plain = loadFlight(older);
    assert.equal(planCount(plain), 1);
    for (const damage of [
      c => (c.plans = 5),
      c => (c.done = -1),
      c => (c.all = 'yes'),
      c => (c.since = -4),
      c => (c.plans = Array(20).fill(c.plans[0])),
      c => (c.plans[0].node = null),
      c => (c.plans[0].node.impulse = [1, 2]),
      c => (c.plans[0].node.complete = true),
      c => (c.plans[0].place = {at: 'nowhere'}),
      c => (c.plans[0].place.turns = -1),
      c => (c.plans[1].place.burn.normal = 1e9),
      c => delete c.plans[1].place.direction,
      c => delete c.plans[0].node.goal
    ]) {
      const bad = structuredClone(saved);
      damage(bad.maneuverChain);
      assert.throws(() => loadFlight(bad).dispose(), damage.toString());
    }
  } finally {
    f.dispose();
    loaded?.dispose();
    plain?.dispose();
  }
});
test('staging keeps the chain; a craft that breaks up loses it, and it is said how many plans went', () => {
  const f = craft('launcher', 2);
  try {
    hohmann(f);
    f.stageNext();
    assert.equal(planCount(f), 3);
    assert.match(lostPlans(f), /3件/);
    // The break-up of the craft clears its plan (fracture.ts): the later ones go with it.
    f.maneuver = null;
    assert.equal(planCount(f), 0);
    assert.equal(lostPlans(f), '');
  } finally {
    f.dispose();
  }
});
test('to the Moon and into an orbit about it, planned from the parking orbit', t => {
  const f = craft('lunar-expedition', 1);
  try {
    startChain(f, moonStepNode(f, orbitNow(f)));
    const base = lastOrbit(f),
      pass = followEncounter(base),
      placed = captureEstimate(base);
    near(placed.orbit.periapsis, pass.altitude, 100, 'the burn stands at the lowest point of the pass');
    near(placed.universalTime, pass.time, 1, 'and at its time');
    addLater(f, 1, placedNode(placed, null, f.time + base.universalTime - f.universalTime), {at: 'moon'});
    followFlight(f);
    // A burn about the Moon after that; nothing on the transfer once the Moon has the craft.
    append(f, {operation: 'inclination', schedule: 'soon', inclination: 178, lead: 1500});
    assert.deepEqual(
      chainOf(f).later.map(p => p.estimate),
      [true, true]
    );
    const wanted = planned(f),
      flown = runAll(f, {limit: 100 * 3600});
    assert.equal(flown.length, 3);
    assert.equal(orbitNow(f).bodyId, 'moon');
    for (const i of [1, 2]) {
      const {orbit, deltaV} = flown[i];
      t.diagnostic(
        `Moon ${i + 1}: Δv ${wanted[i].deltaV.toFixed(1)} -> ${deltaV.toFixed(1)} m/s, planned ${km(wanted[i].orbit.apoapsis)} / ${km(wanted[i].orbit.periapsis)} km, reached ${km(orbit.apoapsis)} / ${km(orbit.periapsis)} km`
      );
      near(orbit.periapsis, wanted[i].orbit.periapsis, 15000, 'periapsis about the Moon');
      near(deltaV, wanted[i].deltaV, wanted[i].deltaV * 0.05, 'Δv about the Moon');
    }
  } finally {
    f.dispose();
  }
});
test('Trident flies its chain on an empty battery', t => {
  const f = craft('asparagus', 1),
    drain = () => {
      for (const id of f.charge.keys()) f.charge.set(id, 0);
    };
  try {
    drain();
    append(f, {operation: 'apoapsis', schedule: 'soon', apoapsis: 250e3, lead: 900});
    append(f, {operation: 'circularize', schedule: 'apoapsis'});
    fly(t, f, 'no electricity', {hook: drain});
  } finally {
    f.dispose();
  }
});
