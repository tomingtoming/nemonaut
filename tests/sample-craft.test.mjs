// The sample craft made of shapes: they load, stand together, balance and fly as their players will fly them.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {stagingHazards} from '../dist/stage-defaults.js';
import {examples} from '../dist/examples.js';
import {part, preset, spec} from '../dist/catalog.js';
import {climbStability} from '../dist/aero-stability.js';
import {bodyAltitude, bodyUp} from '../dist/celestial.js';
import {releasableCargo} from '../dist/cargo-drop.js';
import {fleet} from '../dist/fleet.js';
import {setGear} from '../dist/landing-gear.js';
import {setPartAction} from '../dist/part-actions.js';
import {stagePerformance} from '../dist/resources.js';
import {surfaceAngularVelocity, surfaceRelativeVelocity} from '../dist/surface-frame.js';
import {Flight, statistics, validateCraft} from '../dist/core.js';
import {aeroPoint, craftSurfaceForces, neutralPoint} from '../dist/aero.js';
import {bodyDrag, createBodyAerodynamics} from '../dist/body-drag.js';
import {loadCraft, saveCraft} from '../dist/craft-save.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {orbitCapability} from '../dist/orbit-capability.js';
import {AscentPrototype} from '../dist/ascent-prototype.js';
import {TakeoffPrototype} from '../dist/takeoff-prototype.js';
import {
  fouledScrews,
  liftOffOf,
  rudderStrengthOf,
  strengthOf,
  waterlineOf,
  weightOf
} from '../dist/craft-figures.js';
import {craftTraits} from '../dist/metrics.js';

const KINDS = [
    'sport-jet',
    'regional-twin',
    'heavy-lifter',
    'scout-rover',
    'research-ship',
    'research-sub',
    'space-tug',
    'fairing-launcher',
    'booster-launcher',
    'crew-ship',
    'crew-launcher',
    'first-rocket',
    'moon-expedition',
    'moon-lander'
  ],
  run = (f, seconds, input = () => ({})) => {
    const from = f.time;
    for (let i = 0; i < seconds * 120 && !f.crashed; i++) f.step(1 / 120, input(f.time - from));
  };
/** Static margin (share of the main chord) with this share of the fuel. */
function margin(parts, share) {
  const fuel = new Map(parts.filter(p => spec(p).fuel).map(p => [p.id, spec(p).fuel * share])),
    {com} = statistics(parts, fuel),
    model = createBodyAerodynamics(parts);
  try {
    return neutralPoint(parts, com, (v, density, sound) =>
      bodyDrag(model, new T.Quaternion(), v, density, sound, com)
    ).staticMargin;
  } finally {
    model.dispose();
  }
}

test('every sample of shapes is an example that saves, loads and answers for itself', () => {
  for (const kind of KINDS) {
    const parts = preset(kind),
      loaded = loadCraft(JSON.parse(JSON.stringify(saveCraft(parts, examples[kind][0]))));
    validateCraft({version: 1, parts});
    assert.deepEqual(
      loaded.map(p => [p.type, p.shape, p.stage]),
      parts.map(p => [p.type, p.shape, p.stage])
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(parts)).map(p => [p.p, p.r]),
      parts.map(p => [p.p, p.r]),
      'no number changes in a file'
    );
    assert.ok(parts.filter(p => !p.parent).length === 1, kind + ' is one craft');
    assert.ok(
      parts.some(p => spec(p).control),
      kind + ' has a pilot'
    );
    assert.ok(craftTraits(parts), kind);
  }
});

test('the aircraft are stable with full and with nearly empty tanks', () => {
  for (const kind of ['sport-jet', 'regional-twin', 'heavy-lifter'])
    for (const share of [1, 0.5, 0.1]) {
      const m = margin(preset(kind), share);
      assert.ok(m > 0.05 && m < 0.3, `${kind} at ${share}: ${m}`);
    }
});

test('Kestrel leaves the runway by hand, climbs and comes back from a save in the air', () => {
  const f = new Flight(preset('sport-jet'), 'runway');
  let g;
  try {
    f.throttle = 1;
    f.stageNext();
    run(f, 25, t => ({pitch: t > 9 ? -0.6 : 0}));
    assert.equal(f.crashed, false);
    assert.equal(f.telemetry.contacts, 0);
    assert.ok(f.orbit.altitude > 50 && f.orbit.vertical > 5);
    g = loadFlight(saveFlight(f));
    assert.ok(g.pos.distanceTo(f.pos) < 1e-3);
    assert.equal(g.parts.length, f.parts.length);
  } finally {
    f.dispose();
    g?.dispose();
  }
});

test('the take-off pilot has Heron off the runway in half its length at full fuel', () => {
  const f = new Flight(preset('regional-twin'), 'runway', 161700),
    pilot = new TakeoffPrototype(f, {speed: 90, rotation: 8});
  try {
    f.stageNext();
    const start = f.pos.clone();
    let left = null;
    for (let i = 0; i < 60 * 120 && !f.crashed && left === null; i++) {
      f.step(1 / 120, pilot.update(f, 1 / 120));
      if (!f.telemetry.contacts && f.orbit.altitude > 15) left = f.time;
    }
    assert.ok(left !== null && left < 25, String(left));
    assert.ok(f.pos.distanceTo(start) > 0);
    assert.equal(f.failureEvents.length, 0);
  } finally {
    f.dispose();
  }
});

test('Meridian reaches orbit on the automatic ascent with fuel to come home', () => {
  const parts = preset('crew-launcher');
  assert.equal(orbitCapability(parts, 'land').verdict, 'enough');
  assert.equal(orbitCapability(preset('first-rocket'), 'land').verdict, 'short');
  const f = new Flight(parts, 'land'),
    pilot = new AscentPrototype({altitude: 120000});
  try {
    for (let i = 0; i < 700 * 120 && !pilot.done && !f.crashed; i++) {
      pilot.update(f);
      f.step(1 / 120);
    }
    assert.equal(f.crashed, false);
    assert.ok(f.orbit.periapsis > 110000, String(f.orbit.periapsis));
    assert.ok(f.fuelRatio > 0.5, 'the upper stage has most of its fuel left');
  } finally {
    f.dispose();
  }
});

test('Skylark goes to the edge of space and its capsule lands under the parachute', () => {
  const f = new Flight(preset('first-rocket'), 'land');
  try {
    f.throttle = 1;
    f.stageNext();
    let top = 0,
      released = false,
      touch = 0;
    for (let i = 0; i < 1200 * 120 && !f.crashed && !(f.landed && f.time > 60); i++) {
      f.step(1 / 120, {});
      top = Math.max(top, f.orbit.altitude);
      if (!released && f.time > 5 && f.fuelRatio <= 1e-6) {
        f.stageNext();
        f.stageNext();
        released = true;
      }
      if (!f.telemetry.contacts) touch = f.orbit.vertical;
    }
    assert.ok(top > 95000, String(top));
    assert.equal(f.crashed, false);
    assert.ok(f.landed && touch > -9, String(touch));
  } finally {
    f.dispose();
  }
});

test('the aircraft turn back into the wind at an approach’s angle of attack', () => {
  for (const kind of ['sport-jet', 'regional-twin', 'heavy-lifter']) {
    const parts = preset(kind),
      {com} = statistics(parts, new Map()),
      model = createBodyAerodynamics(parts),
      yaw = side => {
        const flow = new T.Vector3(side * 4, -10, 75),
          total = bodyDrag(model, new T.Quaternion(), flow, 1.2, 340, com).moment;
        for (const [id, load] of craftSurfaceForces(parts, {velocity: flow, density: 1.2, soundSpeed: 340}))
          total.add(
            aeroPoint(parts.find(p => p.id === id))
              .sub(com)
              .cross(load.force)
          );
        return total.y;
      };
    try {
      // Sliding to +X, the nose (+Z) swings toward +X: a positive moment about the vertical.
      assert.ok(yaw(1) > 0 && yaw(-1) < 0, `${kind}: ${yaw(1)}`);
    } finally {
      model.dispose();
    }
  }
});

test('Halcyon’s ship has the Δv for a landing, the way up and the way home, and stands wide on its legs', () => {
  const whole = stagePerformance(preset('moon-expedition')).map(s => s.dv),
    [descent, ascent] = stagePerformance(preset('moon-lander')).map(s => s.dv);
  assert.equal(whole.length, 4);
  assert.ok(whole[0] + whole[1] > 5000, 'the launcher takes it to the Moon');
  assert.ok(descent > 1600 && ascent > 1500, `${descent} ${ascent}`);
  assert.equal(climbStability(preset('moon-expedition')).loses, null, 'its fins hold the wide head');
  const f = new Flight(preset('moon-lander'), 'moon-surface');
  try {
    for (let i = 0; i < 10 * 120; i++) f.step(1 / 120, {});
    assert.equal(f.crashed, false);
    assert.equal(f.landed, true);
    assert.equal(f.failureEvents.length, 0);
  } finally {
    f.dispose();
  }
});

test('Wayfarer drives, and turns in a tight circle on its counter-steered rear wheels', () => {
  const radius = reverse => {
    const parts = preset('scout-rover');
    if (!reverse) for (const p of parts) delete p.steeringReverse;
    const f = new Flight(parts, 'land');
    try {
      f.sas = false;
      run(f, 2);
      f.stageNext();
      f.brake = false;
      f.throttle = 0.4;
      run(f, 10, t => ({pitch: t < 3 ? -1 : 0, yaw: 1}));
      assert.equal(f.telemetry.contacts, 6);
      const up = bodyUp(f.pos, f.universalTime);
      return (
        surfaceRelativeVelocity(f.pos, f.vel, f.universalTime).length() /
        Math.abs(f.omega.clone().sub(surfaceAngularVelocity()).dot(up))
      );
    } finally {
      f.dispose();
    }
  };
  const tight = radius(true);
  assert.ok(tight < 0.5 * radius(false), String(tight));
  assert.throws(
    () => validateCraft({version: 1, parts: [{...part('tank'), steeringReverse: true}]}),
    /逆向き操舵/
  );
});

test('Condor drops its probe through the belly doors without a scratch', () => {
  const f = new Flight(preset('heavy-lifter'), 'runway', 161700);
  try {
    // Lifted off its wheels and thrown along the runway's line at 110 m/s.
    const up = bodyUp(f.pos, f.universalTime),
      ahead = new T.Vector3(0, 0, 1).applyQuaternion(f.q);
    f.pos.addScaledVector(up, 800);
    f.vel.addScaledVector(ahead, 110);
    f.stageNext();
    f.throttle = 0.3;
    f.step(1 / 120);
    setGear(f, false);
    assert.ok(setPartAction(f, f.parts.find(p => spec(p).cargoBay).id, 'cargoOpen', true));
    run(f, 0.5);
    const [ring] = releasableCargo(f),
      before = f.parts.length;
    f.decouplePart(ring);
    run(f, 4);
    assert.ok(f.parts.length < before);
    assert.deepEqual(
      fleet(f).flatMap(v => v.failureEvents ?? []),
      []
    );
  } finally {
    f.dispose();
  }
});

test('the aircraft leave the ground near the speed foretold, and hard pulls under SAS break nothing', () => {
  for (const [kind, load, from] of [
    ['sport-jet', 9, 300],
    ['regional-twin', 6, 200],
    ['heavy-lifter', 5, 200]
  ]) {
    const f = new Flight(preset(kind), 'runway');
    try {
      const weight = weightOf(f.parts),
        strength = strengthOf(f.parts, weight);
      assert.ok(strength.load > load, `${kind} bears ${strength.load} g`);
      f.throttle = 1;
      f.stageNext();
      f.brake = false;
      const pitch = () => new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime));
      run(f, 1);
      const level = pitch(),
        lifts = liftOffOf(f.parts, weight, (flow, density, sound) =>
          bodyDrag(f.bodyAerodynamics, new T.Quaternion(), flow, density, sound, weight.com)
        ).speed;
      for (let i = 0; i < 40 * 120 && f.telemetry.groundContact; i++) f.step(1 / 120, {pitch: -1});
      const flown = f.telemetry.surfaceSpeed;
      assert.ok(
        Math.abs(flown - lifts) < 0.3 * flown,
        `${kind} leaves the ground at ${flown}, foretold ${lifts}`
      );
      setGear(f, false);
      const climb = new TakeoffPrototype(f, {speed: 110, altitude: 800, integral: true, handoff: 'attitude'});
      run(f, 40, () => climb.update(f, 1 / 120));
      const parts = f.parts.length,
        ahead = new T.Vector3(0, 0, 1).applyQuaternion(f.q);
      f.sas = true;
      f.vel.addScaledVector(ahead, from - f.telemetry.surfaceSpeed);
      run(f, 3, () => ({pitch: -1}));
      run(f, 2, () => ({roll: 1, pitch: -1}));
      assert.equal(f.crashed, false, kind);
      assert.equal(f.parts.length, parts, `${kind} keeps its wings`);
    } finally {
      f.dispose();
    }
  }
});

test('the aircraft stand on their nose wheels with full and with empty tanks', () => {
  for (const kind of ['sport-jet', 'regional-twin', 'heavy-lifter'])
    for (const load of [1, 0.05]) {
      const f = new Flight(preset(kind), 'runway');
      try {
        for (const [id, amount] of f.fuel) f.fuel.set(id, amount * load);
        f.updateColliderMasses();
        run(f, 6);
        const nose = new T.Vector3(0, 0, 1).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime));
        assert.ok(Math.abs(nose) < 0.03, `${kind} leans by ${nose}`);
        const wheels = f.parts.filter(p => spec(p).wheel).map(p => p.p[2]),
          share = (f.vesselStats().com.z - Math.min(...wheels)) / (Math.max(...wheels) - Math.min(...wheels));
        assert.ok(share > 0.03 && share < 0.2, `${kind}: ${share} of its weight on the nose wheel`);
      } finally {
        f.dispose();
      }
    }
});

const surfaceVelocity = f => f.vel.clone().sub(surfaceRelativeVelocity(f.pos, f.vel, f.universalTime));
/** Heel and the depth (m) of the craft's origin line under the surface. */
const afloat = f => ({
  heel: Math.abs(Math.asin(new T.Vector3(1, 0, 0).applyQuaternion(f.q).dot(bodyUp(f.pos, f.universalTime)))),
  depth: -bodyAltitude(f.pos, f.universalTime)
});
test('Petrel lies level, makes ten metres a second and turns hard over without leaning', () => {
  const f = new Flight(preset('research-ship'), 'water');
  try {
    run(f, 10);
    assert.ok(afloat(f).heel < 0.03);
    f.throttle = 1;
    f.stageNext();
    run(f, 40);
    assert.ok(f.telemetry.surfaceSpeed > 9 && f.telemetry.surfaceSpeed < 14);
    const parts = f.parts.length,
      ahead = f.vel.clone().sub(surfaceVelocity(f)).normalize();
    run(f, 10, () => ({yaw: 1}));
    assert.ok(afloat(f).heel < 0.12, `${afloat(f).heel}`);
    assert.ok(f.vel.clone().sub(surfaceVelocity(f)).normalize().dot(ahead) < 0.8, 'it has turned 37 degrees');
    assert.equal(f.parts.length, parts, 'the rudders hold');
  } finally {
    f.dispose();
  }
});
test('Narwhal runs awash, dives with full tanks and comes up with empty ones', () => {
  const f = new Flight(preset('research-sub'), 'water');
  try {
    run(f, 10);
    const awash = afloat(f).depth;
    f.throttle = 1;
    f.stageNext();
    run(f, 30);
    assert.ok(f.telemetry.surfaceSpeed > 6);
    f.ballast = 1;
    f.updateColliderMasses();
    run(f, 20);
    assert.ok(afloat(f).depth > awash + 20);
    f.ballast = 0;
    f.updateColliderMasses();
    run(f, 40);
    assert.ok(afloat(f).depth < awash + 2);
    assert.ok(afloat(f).heel < 0.05);
  } finally {
    f.dispose();
  }
});

test('Triton’s boosters run dry first, and Lodestar’s fairing leaves the tug whole', () => {
  const triton = new Flight(preset('booster-launcher'), 'land'),
    fed = p => triton.fuel.get(p.id);
  try {
    triton.throttle = 1;
    triton.stageNext();
    const core = triton.parts
        .filter(p => spec(p).fuel && !p.shape?.caps)
        .sort((a, b) => spec(b).fuel - spec(a).fuel)[0],
      sides = triton.parts.filter(p => p.shape?.kind === 'body' && p.shape.caps);
    assert.equal(sides.length, 2);
    for (let i = 0; i < 120 * 120 && fed(sides[0]) > 1; i++) triton.step(1 / 120, {});
    assert.ok(fed(core) > 0.98 * spec(core).fuel, 'the core is still full');
  } finally {
    triton.dispose();
  }
  const lodestar = new Flight(preset('fairing-launcher'), 'land');
  try {
    lodestar.throttle = 1;
    lodestar.stageNext();
    run(lodestar, 40);
    const before = lodestar.parts.length;
    lodestar.stageNext();
    run(lodestar, 10);
    assert.equal(lodestar.parts.length, before - 2);
    assert.equal(lodestar.crashed, false);
    assert.equal(lodestar.failureEvents.length, 0);
  } finally {
    lodestar.dispose();
  }
});

test('the hall tells the speed at which a rudder breaks hard over, and a rudder that stands in a screw', () => {
  const parts = preset('research-ship'),
    weight = weightOf(parts),
    {speed, weakest} = rudderStrengthOf(parts, weight, waterlineOf(parts, weight));
  assert.equal(parts.find(p => p.id === weakest).type, 'rudderSpade');
  assert.ok(speed > 25 && speed < 40, `${speed} m/s`);
  for (const [share, breaks] of [
    [0.8, false],
    [1.35, true]
  ]) {
    const f = new Flight(preset('research-ship'), 'water');
    try {
      run(f, 5);
      const nose = new T.Vector3(0, 0, 1).applyQuaternion(f.q);
      for (let i = 0; i < 90; i++) {
        // Held at that speed while the rudders go over.
        f.vel.copy(surfaceVelocity(f)).addScaledVector(nose, share * speed);
        f.step(1 / 120, {yaw: 1});
      }
      assert.equal(!f.parts.some(p => p.type === 'rudderSpade') || f.parts.length < parts.length, breaks);
    } finally {
      f.dispose();
    }
  }
  assert.deepEqual(fouledScrews(parts), []);
  const rudder = parts.find(p => p.type === 'rudderSpade'),
    screw = parts.find(p => p.type === 'screwLarge' && p.p[0] * rudder.p[0] > 0);
  rudder.p = [...screw.p];
  assert.deepEqual(fouledScrews(parts), [{part: rudder.id, screw: screw.id}]);
});
test('no sample is stopped at its departure for a staging that would wreck it', () => {
  for (const key of Object.keys(examples)) assert.deepEqual(stagingHazards(preset(key)), [], key);
});
