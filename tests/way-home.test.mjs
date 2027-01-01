// What the way home takes, against the searches that fly it, and what is said when it is not there.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {part, preset, spec} from '../dist/catalog.js';
import {MOON, bodyOrbitState, bodyState} from '../dist/celestial.js';
import {searchLunarReturn} from '../dist/lunar-return.js';
import {deltaVLeft, homeNeed, refuelWay, returnMissing, strandedBy, strandedWays} from '../dist/way-home.js';
import {dockVessels, portPose} from '../dist/docking.js';
import {setPartAction} from '../dist/part-actions.js';
import '../dist/sample-craft.js';
import {moonStepNode} from '../dist/moon-mission.js';
import {flightGoal} from '../dist/flight-guide.js';

/** A circle about the Moon, tilted out of the plane it moves in about the line to the planet (the worst way). */
function circle(altitude, tilt, time = 30000) {
  const moon = bodyState(MOON, time),
    out = moon.position
      .clone()
      .sub(bodyState({id: 'planet'}).position)
      .normalize(),
    along = moon.velocity
      .clone()
      .normalize()
      .applyAxisAngle(out, (tilt * Math.PI) / 180),
    r = MOON.radius + altitude;
  return {
    pos: out.multiplyScalar(r).add(moon.position),
    vel: along.multiplyScalar(Math.sqrt(MOON.mu / r)).add(moon.velocity),
    time
  };
}
function put(name, {pos, vel, time}, fuel = 1) {
  const f = new Flight(preset(name), 'orbit');
  f.stageNext();
  f.pos.copy(pos);
  f.vel.copy(vel);
  f.universalTime = time;
  f.throttle = 0;
  for (const [id, kg] of f.fuel) f.fuel.set(id, kg * fuel);
  f.orbit = bodyOrbitState(pos, vel, time);
  return f;
}
test('the least Δv home is a little under what the search finds, from every circle about the Moon', () => {
  for (const altitude of [10000, 20000, 100000, 500000]) {
    const {pos, vel, time} = circle(altitude, 0),
      need = homeNeed(bodyOrbitState(pos, vel, time)),
      found = searchLunarReturn(pos, vel, time).deltaV;
    assert.ok(need <= found && need > found * 0.94, `${altitude}: ${need} for ${found}`);
  }
});
test('a return that is not found says what is missing: fuel, or the moment', () => {
  // The player's orbit: 19.7 km, 32.8° off.
  const orbit = circle(19700, 32.8),
    why = fuel => {
      const f = put('lunar-return', orbit, fuel);
      try {
        return {
          have: deltaVLeft(f),
          said: (() => {
            try {
              moonStepNode(f, f.orbit, 'return');
              return '';
            } catch (error) {
              return error.message;
            }
          })()
        };
      } finally {
        f.dispose();
      }
    };
  const rich = why(1);
  assert.ok(rich.have > 400, String(rich.have));
  assert.match(rich.said, /今のモナカの位置では、傾斜角.*で作れます.*燃料は足りています/);
  let share = 1;
  while (why(share).have > 244) share *= 0.93;
  const poor = why(share);
  assert.match(poor.said, /必要なΔvは少なくとも \d+ m\/s、残りは \d+ m\/s：あと約 \d+ m\/s 足りません/);
  assert.doesNotMatch(poor.said, /探索範囲/);
});
test('the goal line stops offering the way home once no fuel can take the craft there', () => {
  // The end of that flight: out of the Moon's reach, periapsis 2,960 km, 2 m/s left.
  const centre = bodyState({id: 'planet'}).position,
    high = 600000 + 13094700,
    low = 600000 + 2960000,
    speed = Math.sqrt((2 * 3.5316e12 * low) / (high * (high + low))),
    f = put(
      'lunar-return',
      {pos: centre.clone().add(new T.Vector3(0, -high, 0)), vel: new T.Vector3(0, 0, speed), time: 0},
      0.002
    ),
    goal = {
      ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
      ...{controllable: true, piloted: false, thrusting: false, chute: 'stowed', maxAltitude: 1.3e7},
      ...{altitude: 1.25e7, apoapsis: 13094700, periapsis: 2960000, orbited: true, nextStage: []},
      reached: new Set(['space', 'orbit', 'moon-arrival', 'moon-orbit', 'moon-landing'])
    };
  try {
    assert.equal(f.orbit.bodyId, 'planet');
    const stranded = strandedBy(f, f.orbit);
    assert.ok(stranded && stranded.need > 100 && stranded.need < 300, JSON.stringify(stranded));
    assert.equal(flightGoal({...goal, stranded: null}).action, 'home');
    const said = flightGoal({...goal, stranded});
    assert.equal(said.action, 'stranded');
    assert.match(said.text, /モナカに降りた機体です。.*残りの燃料は \d+ m\/s、母星へ帰るには/);
    assert.equal(homeNeed({...f.orbit, periapsis: 50000}), 0, 'falling home already');
  } finally {
    f.dispose();
  }
  assert.equal(
    flightGoal({...goal, reached: new Set(), chute: 'none', stranded: {need: 60, have: 0}}).action,
    null
  );
});

/** Docks `b` to `a`, port to port, and moves what it can from any tank of `b` into one of `a` that feeds an engine. */
function refuel(a, b) {
  const port = f => f.parts.find(p => spec(p).docking && !p.dockPartner),
    mine = new Set(a.parts.map(p => p.id)),
    own = portPose(a, port(a).id);
  b.q.setFromUnitVectors(
    portPose(b, port(b).id).normal.applyQuaternion(b.q.clone().invert()),
    own.normal.negate()
  );
  b.pos.add(own.position.sub(portPose(b, port(b).id).position));
  b.vel.copy(a.vel);
  b.omega.copy(a.omega);
  a.detached = [b];
  const joined = dockVessels(a, b, port(a).id, port(b).id);
  try {
    return joined.networks.groups
      .filter(g => g.engines.some(e => mine.has(e.id) && spec(e).oxidizerSource === 'onboard'))
      .flatMap(g => g.tanks)
      .filter(t => mine.has(t.id))
      .reduce((sum, to) => {
        for (const from of joined.parts)
          if (!mine.has(from.id) && spec(from).fuel) sum += joined.transferFuel(from.id, to.id, 50);
        return sum;
      }, 0);
  } finally {
    joined.dispose();
  }
}
test('refuelling is offered to a craft that can really be refuelled, and to no other', () => {
  const lander = preset('moon-lander'),
    pod = lander.find(p => p.type === 'capsule'),
    // On the pod, as one would put it: the separator under the pod stands between it and the tanks.
    ported = [...lander, part('dockingPort', [0, pod.p[1] + 2, 0], [0, 0, 0], pod.id)];
  assert.equal(refuelWay({parts: lander}), null, 'no port');
  assert.equal(refuelWay({parts: preset('space-tug')}), 'open');
  assert.equal(refuelWay({parts: ported}), 'shut');
  assert.equal(
    refuelWay({parts: preset('space-tug').map(p => (spec(p).docking ? {...p, dockPartner: 'x'} : p))}),
    null,
    'its only port is taken'
  );
  // What is said is what happens when another craft does come.
  const at = circle(20000, 0);
  for (const [parts, open, moves] of [
    [ported, false, false],
    [ported, true, true],
    [preset('space-tug'), false, true]
  ]) {
    const a = new Flight(structuredClone(parts), 'orbit'),
      b = new Flight(preset('space-tug'), 'orbit');
    for (const f of [a, b]) {
      f.pos.copy(at.pos);
      f.vel.copy(at.vel);
      f.universalTime = at.time;
    }
    for (const id of a.fuel.keys()) a.fuel.set(id, 0);
    if (open)
      for (const p of a.parts)
        if (spec(p).decoupler) assert.ok(setPartAction(a, p.id, 'fuelCrossfeed', true));
    assert.equal(refuelWay(a), moves ? 'open' : 'shut');
    assert.equal(refuel(a, b) > 0, moves);
  }
});
test('the ways on say nothing that this craft cannot do', () => {
  const lander = preset('moon-lander'),
    tug = preset('space-tug'),
    said = (parts, landed, practice = false, others = []) =>
      strandedWays({parts, landed, detached: others.map(parts => ({parts}))}, practice).join('');
  assert.doesNotMatch(said(lander, true), /ドッキングできれば|むかえ|飛びつづけて|宇宙に残せます/);
  assert.match(said(lander, true), /ここに残せます.*つぎの機体に.*ドッキングポートも/);
  assert.match(said(lander, false), /宇宙に残せます。飛びつづけて/);
  assert.match(said(tug, false), /ドッキングできれば、給油して帰れます/);
  assert.doesNotMatch(said(tug, false), /燃料通過/);
  assert.match(
    said(
      tug.map(p => (spec(p).docking ? {...p, fuelCrossfeed: false} : p)),
      false
    ),
    /「燃料通過」を入れてください/
  );
  // A practice keeps no craft, and nobody can come to it but what it put up itself.
  assert.match(said(tug, true, true), /この機体は残りません/);
  assert.doesNotMatch(said(tug, true, true), /残せます|追跡施設|給油/);
  assert.match(said(tug, false, true, [tug]), /ドッキングできれば、給油して帰れます/);
  assert.doesNotMatch(said(tug, false, true, [lander]), /給油/);
  const {pos, vel, time} = circle(20000, 0),
    orbit = bodyOrbitState(pos, vel, time),
    empty = parts => ({parts, fuel: new Map(parts.map(p => [p.id, 0]))});
  assert.match(returnMissing(empty(tug), orbit, null, 0), /足りません。燃料のある機体とドッキングして/);
  assert.match(returnMissing(empty(lander), orbit, null, 0), /足りません$/);
});
