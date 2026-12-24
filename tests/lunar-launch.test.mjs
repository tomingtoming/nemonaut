import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {AscentSession} from '../dist/ascent-session.js';
import {ascentPlane} from '../dist/ascent-plane.js';
import {preset, PARTS} from '../dist/catalog.js';
import {MOON, bodyState} from '../dist/celestial.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {Flight} from '../dist/core.js';
import {flightGoal} from '../dist/flight-guide.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {
  HOMEWARD_OPEN,
  headingPlane,
  homewardAngle,
  homewardIn,
  homewardPlane,
  launchHeading
} from '../dist/homeward-window.js';
import {fromGround, homeBudget, meantOrbit, planLunarLaunch, wayHome} from '../dist/lunar-launch.js';
import {idealLaunch, planClimb} from '../dist/lunar-launch-law.js';
import {
  homeText,
  launchReadout,
  launchWarning,
  plannedRows,
  startNote
} from '../dist/lunar-launch-readout.js';
import {lunarLaunchSettings, setLunarLaunch} from '../dist/lunar-launch-settings.js';
import {searchLunarReturn} from '../dist/lunar-return.js';
import {Thrust} from '../dist/lander-guidance.js';
import {moonClimbGuide} from '../dist/moon-climb-guide.js';
import {homeWarning} from '../dist/landing-readout.js';
import {moonStep} from '../dist/moon-mission.js';
import {standHeight} from '../dist/rocket-landing.js';
import {pointUnit} from '../dist/surface-point.js';
import {orbit} from './fixtures/landing.mjs';
const STAGES = {lander: 1, 'lunar-surface-expedition': 3, 'lunar-return': 1, 'lunar-expedition': 2};
/** The craft with its landing stage lit, on its legs on the Moon; `lean`: degrees, held as after a slope. */
function onGround(kind, latitude = 0, longitude = 0, lean = 0) {
  const f = new Flight(preset(kind), 'moon-surface');
  for (let i = 0; i < STAGES[kind]; i++) f.stageNext();
  for (const c of f.detached) c.dispose();
  f.detached = [];
  const up = pointUnit({latitude, longitude}),
    at = bodyState(MOON, f.universalTime),
    side = new T.Vector3(1, 0, 0).cross(up).normalize();
  f.q
    .setFromUnitVectors(new T.Vector3(0, 1, 0), up)
    .premultiply(new T.Quaternion().setFromAxisAngle(side, (lean * Math.PI) / 180));
  f.holdQ = f.q.clone();
  f.omega.set(0, 0, 0);
  f.pos
    .copy(at.position)
    .addScaledVector(up, MOON.radius + standHeight(f) + 0.02 + 2 * Math.sin((lean * Math.PI) / 180))
    .sub(f.stats.com.clone().applyQuaternion(f.q));
  f.vel.copy(at.velocity);
  f.throttle = 0;
  for (let i = 0; i < (lean ? 1 : 240); i++) f.step(1 / 120, {});
  return f;
}
/** Flies until the ascent ends or `until` says so; on rails where the coast is long and the nose is set. */
function fly(f, s, {until = () => false, manual = () => false} = {}) {
  const began = f.universalTime;
  while (s.owner && f.universalTime - began < 9000 && !until(s.pilot, f.universalTime - began)) {
    const p = s.pilot,
      held = manual(f.universalTime - began);
    s.step(f, 1 / 120, held);
    if (s.owner && p.coastRemaining > 120 && p.off < 0.02 && f.omega.length() < 0.003)
      advanceCoastFleet(f, Math.min(p.coastRemaining - 60, 300), {maxSteps: 10000, passed: () => true});
    f.step(1 / 120, held ? {pitch: 1} : {});
  }
}
function arrived(f, s, altitude, inclination, said) {
  const o = f.orbit;
  assert.equal(s.state, 'complete', said + ': ' + s.message);
  assert.equal(f.crashed, false, said);
  assert.equal(f.throttle, 0, said);
  for (const h of [o.apoapsis, o.periapsis])
    assert.ok(Math.abs(h - altitude) <= 1500, said + ' ' + o.apoapsis + ' / ' + o.periapsis);
  const flown = (Math.acos(o.normal.x) * 180) / Math.PI;
  assert.ok(Math.abs(flown - inclination) < 0.3, said + ' inclination ' + flown);
}
test('from the ground of the Moon into the orbit asked for, for the Δv that was told', () => {
  for (const [kind, latitude, longitude, altitude, inclination, lean] of [
    ['lunar-surface-expedition', 0, 0, 30000, null, 0],
    ['lunar-surface-expedition', 85, 20, 15000, null, 0],
    ['lander', -60, 180, 100000, 75, 0],
    ['lander', 30, -100, 10000, 30, 8],
    ['lunar-return', 0, 90, 15000, 180, 0]
  ]) {
    const f = onGround(kind, latitude, longitude, lean),
      s = new AscentSession(),
      said = [kind, latitude, longitude, altitude].join(' ');
    try {
      setLunarLaunch(f, {altitude, inclination, south: false});
      const plan = planLunarLaunch(f, lunarLaunchSettings(f)),
        stage = f.stage;
      assert.equal(fromGround(f), true);
      s.start(f);
      const p = s.pilot;
      assert.equal(p.inclination, plan.orbit.inclination);
      fly(f, s);
      arrived(f, s, altitude, plan.orbit.inclination, said);
      assert.equal(f.stage, stage, 'nothing that still has fuel is dropped');
      assert.ok(Math.abs(p.spent - plan.need) < 20, said + ' flown ' + p.spent + ' told ' + plan.need);
      const ideal = idealLaunch(MOON.radius + 3, MOON.radius + altitude, MOON.mu);
      assert.ok(p.spent < ideal * 1.08, said + ' flown ' + p.spent + ' ideal ' + ideal);
    } finally {
      f.dispose();
    }
  }
});
test('stopped on the way, it goes on from where the craft is, and from a saved flight', () => {
  for (const [name, until, wait] of [
    ['in the climb, and falling', (p, t) => t >= 14, 25],
    ['in the coast', p => p.leg === 'coast' && p.off < 0.02, 20],
    ['in the last burn', p => p.leg === 'circle' && p.circleDv < 10, 5]
  ]) {
    let f = onGround('lunar-surface-expedition', 20);
    const s = new AscentSession();
    try {
      setLunarLaunch(f, {altitude: 30000, inclination: 20, south: false});
      s.start(f);
      fly(f, s, {until});
      assert.ok(s.owner, name);
      s.stop();
      assert.equal(f.throttle, 0);
      const saved = JSON.parse(JSON.stringify(saveFlight(f)));
      f.dispose();
      f = loadFlight(saved);
      assert.deepEqual(lunarLaunchSettings(f), {altitude: 30000, inclination: 20, south: false});
      for (let i = 0; i < wait * 120; i++) f.step(1 / 120, {});
      s.start(f);
      assert.equal(s.joined, true);
      fly(f, s);
      arrived(f, s, 30000, 20, name);
    } finally {
      f.dispose();
    }
  }
});
test('without electricity, with hardly any thrust to spare, and with a hand on the stick', () => {
  for (const [name, prepare, manual] of [
    ['empty battery', f => [...f.charge.keys()].forEach(id => f.charge.set(id, 0))],
    [
      'thrust 1.14 times the weight',
      f => {
        for (const p of f.parts) if (PARTS[p.type].thrust) p.thrustLimit = 0.115;
      }
    ],
    ['the nose pulled round for four seconds', () => {}, t => t > 15 && t < 19]
  ]) {
    const f = onGround('lander'),
      s = new AscentSession();
    try {
      prepare(f);
      setLunarLaunch(f, {altitude: 30000, inclination: 0, south: false});
      s.start(f);
      fly(f, s, {manual});
      arrived(f, s, 30000, 0, name);
    } finally {
      f.dispose();
    }
  }
});
test('a landing stage is left where it stands once it is dry, and in flight when it runs dry', () => {
  for (const left of [0, 0.03]) {
    const f = onGround('lunar-expedition'),
      s = new AscentSession();
    try {
      const lower = f.parts.filter(p => f.active.has(p.id)).map(p => p.id),
        tanks = new Set(lower.flatMap(id => f.networks.network.get(id).tanks.map(t => t.id)));
      for (const id of tanks) f.fuel.set(id, f.fuel.get(id) * left);
      f.stats = f.vesselStats();
      setLunarLaunch(f, {altitude: 15000, inclination: 0, south: false});
      s.start(f);
      const p = s.pilot;
      fly(f, s);
      arrived(f, s, 15000, 0, 'left ' + left);
      assert.ok(!f.parts.some(q => lower.includes(q.id)));
      assert.ok(f.parts.some(q => PARTS[q.type].parachute));
      assert.ok(p.spent < 660, 'flown ' + p.spent);
    } finally {
      f.dispose();
    }
  }
});
test('refused with the reason and the numbers before anything is lit', () => {
  const f = onGround('lander', 30),
    ask = (values, why) =>
      assert.throws(
        () => planLunarLaunch(f, {altitude: 30000, inclination: null, south: false, ...values}),
        why
      );
  try {
    ask({inclination: 20}, /緯度 30\.0° 以上・150\.0° 以下/);
    assert.ok(planLunarLaunch(f, {altitude: 30000, inclination: 30, south: false}).need > 600);
    assert.throws(() => setLunarLaunch(f, {altitude: 9000, inclination: null, south: false}), /10〜500 km/);
    const full = [...f.fuel];
    for (const [id, kg] of full) f.fuel.set(id, kg * 0.12);
    f.stats = f.vesselStats();
    ask({}, /Δvが足りません（軌道まで約 \d+ m\/s・残り \d+ m\/s）/);
    for (const [id, kg] of full) f.fuel.set(id, kg);
    f.stats = f.vesselStats();
    for (const p of f.parts) if (PARTS[p.type].thrust) p.thrustLimit = 0.05;
    ask({}, /重量を下回/);
  } finally {
    f.dispose();
  }
  const leaning = onGround('lander', 0, 0, 30),
    high = onGround('lander');
  try {
    assert.throws(() => planLunarLaunch(leaning, lunarLaunchSettings(leaning)), /30° 傾いています/);
    orbit(high, MOON, 60000);
    assert.throws(
      () => planLunarLaunch(high, {altitude: 30000, inclination: null, south: false}),
      /すでにモナカを回る軌道/
    );
  } finally {
    leaning.dispose();
    high.dispose();
  }
});
test('the plane of the way home: what the search of the map finds is what is said', () => {
  const r = MOON.radius + 30000,
    speed = Math.sqrt(MOON.mu / r);
  for (const [latitude, longitude, time] of [
    [0, 0, 0],
    [30, 0, 0],
    [60, 90, 50000],
    [-85, 200, 90000]
  ]) {
    const up = pointUnit({latitude, longitude}),
      plane = homewardPlane(up, time),
      normal = ascentPlane(up, plane.inclination, plane.south),
      moon = bodyState(MOON, time),
      found = searchLunarReturn(
        moon.position.add(up.clone().multiplyScalar(r)),
        moon.velocity.add(normal.clone().cross(up).normalize().multiplyScalar(speed)),
        time
      );
    assert.ok(plane.inclination >= Math.abs(latitude) - 1e-6);
    assert.ok(found.deltaV < 290, latitude + ' ' + found.deltaV);
    assert.equal(homewardIn(normal, time), 0);
    const back = headingPlane(up, launchHeading(up, plane));
    assert.ok(Math.abs(back.inclination - plane.inclination) < 1e-6 && back.south === plane.south);
  }
  assert.ok(homewardPlane(pointUnit({latitude: 0, longitude: 70}), 0).inclination < 1e-6);
  // A plane the Moon does not move in: nothing now, and the search agrees; the wait ends where it is open.
  const across = bodyState(MOON, 0).velocity.normalize(),
    wait = homewardIn(across, 0);
  assert.ok(homewardAngle(across, 0) > 89 && wait > 20000 && wait < 40000);
  assert.ok(homewardAngle(across, wait) <= HOMEWARD_OPEN);
  assert.match(homeText(wayHome(across, 30000, 0)), /待つ/);
  assert.ok(wayHome(across, 30000, wait).deltaV < 320);
});
test('what the window and the map say', () => {
  const f = onGround('lunar-surface-expedition'),
    s = new AscentSession();
  try {
    setLunarLaunch(f, {altitude: 30000, inclination: null, south: false});
    const plan = planLunarLaunch(f, lunarLaunchSettings(f)),
      home = wayHome(plan.orbit.normal, 30000, f.universalTime);
    assert.equal(meantOrbit(f, lunarLaunchSettings(f)).automatic, true);
    assert.ok(Math.abs(plan.orbit.heading - 90) < 1e-3);
    assert.match(plannedRows(plan, home)[2][1], /約 26\d m\/s/);
    assert.equal(launchWarning(plan, home), '');
    assert.match(launchWarning({...plan, available: plan.need + 100}, home), /残らない見込み/);
    assert.match(startNote(plan, home), /約 91\d m\/s（軌道まで 65\d m\/s・帰る噴射 26\d m\/s）/);
    const site = pointUnit({latitude: 0, longitude: 0}),
      budget = homeBudget(f, 500, site, f.universalTime);
    assert.ok(
      Math.abs(budget.ascent + budget.burn - 915) < 15 && Math.abs(plan.available - 500 - budget.left) < 1,
      JSON.stringify([budget, plan.available])
    );
    assert.equal(homeWarning(budget), '');
    assert.match(homeWarning({...budget, left: 700}), /足りない見込み/);
    s.start(f);
    s.step(f, 1 / 120);
    const {phase, next, rows} = launchReadout(s.pilot, f);
    assert.equal(phase, '垂直上昇');
    assert.match(next, /地面から離れて加速へ/);
    assert.equal(rows.length, 8);
    assert.match(moonStep({...f, landed: true, parts: f.parts}, f.orbit).refusal, /自動投入/);
  } finally {
    f.dispose();
  }
  const there = {rocket: true, crashed: false, moon: 'landed', reached: new Set(['moon-landing'])};
  assert.equal(flightGoal(there).action, 'ascent');
  assert.equal(flightGoal({...there, piloted: true, ascending: true}).action, null);
  assert.match(flightGoal({...there, ascending: true, moon: 'falling'}).text, /軌道に乗る/);
  assert.equal(flightGoal({...there, moon: 'falling'}).action, 'ascent');
});
test('flown by hand after the guide alone: the orbit is reached, for the Δv of the autopilot', () => {
  const f = onGround('lander', 20, 40);
  try {
    const orbit = meantOrbit(f, {altitude: 30000, inclination: 40, south: false}),
      need = planLunarLaunch(f, {altitude: 30000, inclination: 40, south: false}).need;
    let end = null,
      act = '',
      spent = 0;
    const seen = [];
    for (let i = 0; i < 1500 * 10 && act !== 'done'; i++) {
      // A tenth of a second between two looks, as slow as an instrument.
      const g = moonClimbGuide(f, orbit, end);
      assert.ok(g, 'at ' + f.universalTime);
      end = g.end;
      if (g.act !== act) seen.push((act = g.act));
      f.sas = true;
      f.sasMode = 'hold';
      f.holdQ = new T.Quaternion()
        .setFromUnitVectors(new T.Vector3(0, 1, 0).applyQuaternion(f.q), g.direction)
        .multiply(f.q);
      const off = new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(g.direction);
      f.throttle =
        g.act === 'coast' || g.act === 'done'
          ? 0
          : off > 0.35 && g.act === 'climb'
            ? 0.25
            : Math.min(1, Math.max(0.03, g.deltaV / 20));
      if (g.act === 'climb')
        assert.ok(g.tilt < 111 && g.heading > 0 && g.heading < 90, g.tilt + ' ' + g.heading);
      for (let k = 0; k < 12; k++) {
        f.step(1 / 120, {});
        spent += f.lastThrust / f.stats.mass / 120;
      }
    }
    assert.deepEqual(seen, ['rise', 'climb', 'coast', 'circularise', 'done']);
    assert.ok(Math.abs(spent - need) < 25, JSON.stringify([spent, need, seen]));
  } finally {
    f.dispose();
  }
});
test('a saved orbit for the Moon that makes no sense is refused; without one the usual applies', () => {
  const f = new Flight(preset('moonlander'), 'moon-surface');
  let g;
  try {
    const plain = saveFlight(f);
    assert.equal('moonAscent' in plain, false);
    g = loadFlight(plain);
    assert.equal(lunarLaunchSettings(g).inclination, null);
    for (const bad of [
      {},
      7,
      {altitude: 30000, inclination: 'x', south: false},
      {altitude: 5, inclination: 0, south: false}
    ])
      assert.throws(() => loadFlight({...plain, moonAscent: bad}));
  } finally {
    g?.dispose();
    f.dispose();
  }
});
test('the plan of the climb: the cut-off clears the hills, for weak and strong engines', () => {
  const ground = MOON.radius + 3,
    top = MOON.radius + 30000;
  for (const acceleration of [1.75, 2.5, 5, 16, 40]) {
    const p = planClimb(
      {r: ground, up: 0, along: 0, across: 0},
      () => new Thrust([{dv: 4000, acceleration, exhaust: 3000}]),
      top,
      MOON,
      ground
    );
    assert.ok(p.end.r - ground >= 2000 && p.lowest > -0.5, String(acceleration));
  }
  assert.equal(
    planClimb(
      {r: ground, up: 0, along: 0, across: 0},
      () => new Thrust([{dv: 4000, acceleration: 1.5, exhaust: 3000}]),
      top,
      MOON,
      ground
    ),
    null,
    'less thrust than weight'
  );
});
