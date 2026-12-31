// A world as target: held beside the craft that the core knows, and what the line of the flight offers on the way there.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Flight} from '../dist/core.js';
import {part, preset, spec} from '../dist/catalog.js';
import {ICE_MOON, MOON, PRIMARY, orbitingById} from '../dist/bodies.js';
import {bodyOrbitState} from '../dist/celestial.js';
import {centerOfMass} from '../dist/center-of-mass.js';
import {instrumentForward} from '../dist/command-frame.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {LightPilot, NOT_LIT} from '../dist/light-pilot.js';
import {ManeuverSession} from '../dist/maneuver-session.js';
import {advanceCoastFleet} from '../dist/coast-flight.js';
import {moonStepNode} from '../dist/moon-mission.js';
import {orbitCapability} from '../dist/orbit-capability.js';
import {setTarget} from '../dist/relative-navigation.js';
import {withRendezvousTarget} from '../dist/rendezvous-practice.js';
import {steer, steering, steeringRefusal, stepSteering} from '../dist/steered-attitude.js';
import {wayInput} from '../dist/target-facts.js';
import {meetNode, meetOn} from '../dist/target-meet.js';
import {wayOn} from '../dist/target-way.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';
import {launchWorld} from '../dist/world-operations.js';
import {WorldRuntime} from '../dist/world-runtime.js';
import {keepWorld, worldReading, worldTarget} from '../dist/world-target.js';
import '../dist/examples.js';

const lit = (id, environment) => {
  const f = new Flight(preset(id), environment, 0);
  f.stageNext();
  f.throttle = 0;
  return f;
};
const guide = (f, more = {}) => {
  const o = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
  return {
    ...{touch: false, rocket: f.rocketAxes, onGround: /land|surface/.test(f.environment), started: true},
    ...{flown: false, crashed: false, controllable: true, piloted: false, thrusting: false, between: false},
    fromHome: f.environment === 'land' && o.bodyId === PRIMARY.id,
    orbited: o.bodyId !== PRIMARY.id || o.periapsis > 70000,
    altitude: o.altitude,
    maxAltitude: o.altitude,
    pending: !!f.maneuver && !f.maneuver.complete,
    ignitionIn: f.maneuver ? f.maneuver.universalTime - f.universalTime : undefined,
    nodeLeft: f.maneuver ? Math.hypot(...f.maneuver.remaining) : undefined,
    legs: f.parts.some(p => spec(p).landingLeg),
    chute: f.parts.some(p => spec(p).parachute) ? 'stowed' : 'none',
    returnsAlone: true,
    reached: new Set(),
    engineReady: f.parts.some(p => spec(p).thrust && f.active.has(p.id)),
    nextStage: f.active.size ? [] : ['engine'],
    ...more
  };
};
const light = (f, to) => {
  try {
    return {to, takes: new LightPilot().glance(f, to), why: '', stage: null};
  } catch ({message}) {
    return {to, takes: null, why: message, stage: message === NOT_LIT ? 'light' : null};
  }
};
/** What the line says and offers. */
function way(f, world, more) {
  keepWorld(f, world);
  const o = bodyOrbitState(centerOfMass(f), f.vel, f.universalTime);
  return wayOn(
    wayInput(f, worldReading(f), o, {
      guide: guide(f, more),
      reach: orbitCapability(f.parts, f.environment),
      light
    })
  );
}
const offered = (f, world, more) => way(f, world, more)?.offer?.act ?? null;

test('one target: a craft takes the place of a world, and clearing clears either', () => {
  const f = loadFlight(
    flightFromWorld(
      withRendezvousTarget(
        launchWorld(worldFromFlight(null), {parts: preset('space-tug'), environment: 'orbit', name: 'Tug'})
      )
    )
  );
  keepWorld(f, MOON);
  setTarget(f, f, f.detached[0]);
  assert.equal(worldTarget(f), null);
  setTarget(f, f, null);
  keepWorld(f, MOON);
  assert.equal(f.navigationTarget, null, 'the core never sees a world');
  setTarget(f, f, null);
  assert.equal(worldTarget(f), null);
  f.dispose();
});
test('a world as target is kept in the save, with the SAS that points there', () => {
  const f = lit('crew-ship', 'orbit');
  keepWorld(f, ICE_MOON);
  steer(f, {mode: 'towards', heading: 0, pitch: 0, roll: null});
  const g = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
  assert.equal(worldTarget(g).id, ICE_MOON.id);
  assert.equal(steering(g).mode, 'towards');
  const broken = {...saveFlight(f), targetWorld: 'nowhere'};
  assert.throws(() => loadFlight(broken));
  keepWorld(f, null);
  assert.equal('targetWorld' in saveFlight(f), false);
  assert.match(stepSteering(f, 1 / 60, false, false), /目標がなくなった/);
  f.dispose();
  g.dispose();
});
test('the SAS turns to a world and away from it', () => {
  const f = lit('crew-ship', 'orbit');
  assert.notEqual(steeringRefusal(f, 'towards'), '');
  keepWorld(f, MOON);
  for (const [mode, sign] of [
    ['towards', 1],
    ['antitarget', -1]
  ]) {
    steer(f, {mode, heading: 0, pitch: 0, roll: null});
    for (let i = 0; i < 120 * 120; i++) {
      stepSteering(f, 1 / 120, false, false);
      f.step(1 / 120);
    }
    const nose = instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q);
    assert.ok(nose.dot(worldReading(f).direction) * sign > 0.999, mode);
  }
  f.dispose();
});
test('what is offered follows from where the craft is and what it can do', () => {
  assert.equal(offered(new Flight(preset('crew-launcher'), 'land', 0), MOON, {started: false}), 'ascent');
  const small = way(new Flight(preset('first-rocket'), 'land', 0), MOON, {started: false});
  assert.equal(small.offer, null);
  assert.match(small.text, /軌道まで あと [\d,]+ m\/s/);
  const orbit = way(lit('crew-ship', 'orbit'), MOON);
  assert.equal(orbit.offer.act, 'plan');
  assert.match(orbit.text, /^モナカへ \d+・回るのに \d+・帰りに 約 \d+ · 残り [\d,]+ m\/s：足ります$/);
  // The engine is a press of the stage key away: said, not offered.
  const cold = way(new Flight(preset('crew-ship'), 'orbit', 0), MOON);
  assert.equal(cold.offer, null);
  assert.match(cold.text, /次の段に点火/);
  // About the target: down where it has legs, home where it has none or has been.
  const lander = lit('moon-lander', 'moon-orbit');
  assert.equal(offered(lander, MOON), 'land');
  assert.ok(way(lander, MOON).others.some(o => o.act === 'back'));
  assert.equal(offered(lander, MOON, {reached: new Set(['moon-landing'])}), 'back');
  assert.equal(offered(lit('crew-ship', 'moon-orbit'), MOON), 'back');
  assert.equal(offered(new Flight(preset('moon-lander'), 'moon-surface', 0), MOON), 'ascent');
  // To another planet from a moon: by way of home, and said so.
  assert.match(way(lander, orbitingById('azuki')).text, /^アズキへは、まずラムネを回る軌道へ/);
  // Climbing by hand, engines lit: the ascent can still be given over.
  const climb = {onGround: false, orbited: false, thrusting: true, ascentReady: true};
  assert.equal(offered(new Flight(preset('crew-launcher'), 'land', 0), MOON, climb), 'ascent');
  // A flight that began at the Moon falls home and has never been in an orbit there: that is no climb.
  const falling = lit('moon-lander', 'orbit');
  falling.vel.multiplyScalar(0.99);
  const down = {orbited: false, ascentReady: true, reached: new Set(['space', 'moon-landing'])};
  assert.equal(way(falling, MOON, down).offer?.act, 'home');
  // An autopilot, a wreck and an aircraft are offered nothing.
  assert.equal(offered(lander, MOON, {piloted: true}), null);
  assert.equal(way(lander, MOON, {crashed: true}), null);
  assert.equal(way(new Flight(preset('sport-jet'), 'runway', 0), MOON), null);
});
test('before leaving for a planet the whole trip is told: the fuel for both ways, and the days', async () => {
  const f = lit('crew-ship', 'orbit'),
    azuki = orbitingById('azuki');
  way(f, azuki);
  await new Promise(done => setTimeout(done, 50));
  const w = way(f, azuki),
    [, out, stay, home] = /^アズキへ ([\d,]+)・回るのに ([\d,]+)・帰りに 約 ([\d,]+) · 残り/
      .exec(w.text)
      .map(t => Number(t.replace(',', '')));
  // (As flown: 1,039 out, 783 into the circle, 688 home, 1,128 days in all.)
  assert.ok(Math.abs(out - 1070) < 60 && Math.abs(stay - 785) < 40 && home >= 680 && home < 800, w.text);
  assert.match(w.text, /：足ります · 出発まで .* · 往復 約 1,[01]\d\d日間（うち待ち \d{3}日間）$/);
  for (const [id, kg] of f.fuel) f.fuel.set(id, kg * 0.7);
  assert.match(way(f, azuki).text, /回って帰るには、あと 約 \d+ m\/s/);
  // A phone has the sum and the days.
  assert.match(
    way(f, azuki, {touch: true}).text,
    /^アズキとの往復に 約 2,\d{3} · 残り .* · 約 1,[01]\d\d日間$/
  );
});
test('the second correction on the way is told as the finish, and says how near the path is now', () => {
  const f = lit('crew-ship', 'orbit'),
    azuki = orbitingById('azuki'),
    o = {...bodyOrbitState(centerOfMass(f), f.vel, 0), bodyId: 'sun'},
    said = (mended, enters) =>
      wayOn({
        ...{world: azuki, orbit: o, distance: 1e9, guide: guide(f), have: 2400, reach: null, mended},
        step: () => ({
          ...{kind: 'correction', moon: azuki, action: '作る', refusal: '', arrival: null, planned: false},
          note: 'アズキの最接近を 80.0 km に直します：Δv 約 0.7 m/s・あと 38時間'
        }),
        pass: () => ({altitude: 1.9e6, enters}),
        light: () => null
      });
  assert.match(said(null, true).text, /^アズキの最接近を .*（今は 1900.0 km）$/);
  const last = said('azuki', true);
  assert.match(last.text, /^アズキに届く道すじです · 仕上げに、/);
  assert.equal(last.key, 'finish-azuki');
  assert.equal(last.offer.label, '仕上げのマニューバを作る');
  assert.doesNotMatch(said('azuki', false).text, /届く/);
});
test('landing without the fuel to leave is offered, and said', () => {
  const f = lit('moon-lander', 'moon-orbit'),
    {fuel} = f;
  for (const [id, kg] of fuel) fuel.set(id, kg * 0.22);
  const w = way(f, MOON);
  assert.equal(w.offer.act, 'land');
  assert.match(w.text, /降りられます · 帰る分は足りません/);
});
test('the light drive comes first, lit or not; the planner has the second word', () => {
  const f = new Flight(preset('light-ship'), 'orbit', 0),
    cold = way(f, orbitingById('oboro'));
  assert.equal(cold.offer, null);
  assert.match(cold.text, /光子ドライブに点火/);
  f.stageNext();
  f.throttle = 0;
  const w = way(f, orbitingById('oboro'));
  assert.equal(w.offer.act, 'light');
  assert.equal(w.offer.label, 'オボロへ光子ドライブで');
  assert.ok(w.others.some(o => o.act === 'plan'));
  const back = way(lit('light-ship', 'moon-orbit'), PRIMARY);
  assert.equal(back.offer.label, 'ラムネへ帰る');
});
test('a craft that only makes its electricity from grains is not told of a light drive', () => {
  const parts = preset('crew-ship'),
    [root] = parts,
    more = part('kompeitoGenerator', [0, -30, 0], [0, 0, 0], root.id),
    f = new Flight([...parts, more], 'orbit', 0);
  assert.equal(way(f, MOON)?.key, 'leave-moon');
});
test('the time the line gives for a trip under light is near that of the way itself', () => {
  const f = lit('light-ship', 'orbit'),
    to = orbitingById('oboro'),
    about = new LightPilot().glance(f, to),
    {takes, wait} = new LightPilot().look(f, to);
  assert.ok(Math.abs(about - (takes - wait)) < 0.1 * takes, `${about} ${takes} ${wait}`);
});
test('a plan that was made is burnt next, and then the way is only told', () => {
  const f = lit('crew-ship', 'orbit');
  f.maneuver = moonStepNode(f, f.orbit ?? bodyOrbitState(centerOfMass(f), f.vel, 0), 'departure', MOON);
  assert.equal(offered(f, MOON), 'burn');
  f.dispose();
});
test('another craft: a transfer, the speeds matched, and the ports, each offered in its turn', () => {
  const f = loadFlight(
    flightFromWorld(
      withRendezvousTarget(
        launchWorld(worldFromFlight(null), {parts: preset('space-tug'), environment: 'orbit', name: 'Tug'})
      )
    )
  );
  setTarget(f, f, f.detached[0]);
  // No engine is lit yet: the planner would refuse, so it is said and not offered.
  const cold = meetOn(f, guide(f));
  assert.equal(cold.offer, null);
  assert.match(cold.text, /次の段に点火/);
  f.stageNext();
  f.throttle = 0;
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const {offer} = meetOn(f, guide(f));
    seen.push(offer?.act);
    if (!offer || offer.act === 'dock') break;
    if (offer.act !== 'burn') {
      f.maneuver = meetNode(f, offer.act);
      continue;
    }
    const wait = f.maneuver.universalTime - f.universalTime - 60;
    if (wait > 30) advanceCoastFleet(f, wait, {maxSteps: 10000});
    const session = new ManeuverSession(),
      runtime = new WorldRuntime(f);
    session.start(f);
    for (let n = 0; n < 360 * 120 && session.owner; n++) {
      session.step(f, 1 / 120);
      runtime.replace(f);
      runtime.step(1 / 120);
    }
    f.maneuver = null;
  }
  assert.deepEqual(seen, ['meet', 'burn', 'stop', 'burn', 'dock']);
  f.dispose();
});
