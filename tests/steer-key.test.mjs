// The key the ascent hint names must be the one that moves the nose there, however the craft is rolled.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {launchIntoFleet} from '../dist/launch-fleet.js';
import {preset} from '../dist/catalog.js';
import {examples} from '../dist/examples.js';
import {orbitCapability} from '../dist/orbit-capability.js';
import {climbFigures, climbSteering, nodeKey, steerKey, steerKeyName} from '../dist/steer-key.js';
import {yawCommand} from '../dist/flight-keyboard.js';
import {instrumentForward} from '../dist/command-frame.js';
import {compassFrame} from '../dist/navigation.js';
import {bodyUp} from '../dist/celestial.js';
import {guidePrompt, isDry} from '../dist/flight-guide.js';
import {climbAim, insertionRuns, judge, MOON_CLIMB} from '../dist/climb-coach.js';
import {moonClimb} from '../dist/moon-climb-coach.js';
import {stagePlan} from '../dist/staging.js';

// As the frame loop makes it for a rocket: A is a negative yaw there.
const yaw = key => ({yaw: yawCommand(new Set([key]), true)}),
  INPUT = {KeyW: {pitch: 1}, KeyS: {pitch: -1}, KeyA: yaw('KeyA'), KeyD: yaw('KeyD')};
test('the named key turns the nose east at every roll, flown with the real physics', () => {
  for (const name of ['launcher', 'lunar-expedition'])
    for (const roll of [0, 80, 170, 260]) {
      const f = new Flight(preset(name), 'orbit');
      try {
        f.sas = false;
        const up = bodyUp(f.pos, f.universalTime),
          {east} = compassFrame(f.pos, f.universalTime),
          nose = () => instrumentForward(f.rocketAxes, f.instrumentRotation).applyQuaternion(f.q);
        f.q
          .setFromAxisAngle(up, (roll * Math.PI) / 180)
          .multiply(
            new T.Quaternion().setFromUnitVectors(instrumentForward(f.rocketAxes, f.instrumentRotation), up)
          );
        const wanted = up.clone().multiplyScalar(0.9).addScaledVector(east, 0.436).normalize(),
          before = nose().angleTo(wanted),
          key = steerKey(f, wanted);
        for (let i = 0; i < 120; i++) f.step(1 / 60, INPUT[key]);
        assert.ok(
          nose().angleTo(wanted) < before - 1e-4,
          `${name} ${roll} ${key}: ${before} → ${nose().angleTo(wanted)}`
        );
      } finally {
        f.dispose();
      }
    }
  assert.equal(steerKeyName('KeyW', false), 'W');
  assert.equal(steerKeyName('KeyD', true), '姿勢 →');
});
test('the ascent hint names the key, measures the lean toward the east and corrects a wrong heading', () => {
  const climb = {
    rocket: true,
    aircraft: false,
    fromHome: true,
    backHome: false,
    started: true,
    onGround: false,
    crashed: false,
    controllable: true,
    piloted: false,
    altitude: 15000,
    vertical: 300,
    speed: 330,
    thrusting: true,
    throttled: false,
    engineReady: true,
    aborted: false,
    tilt: 14,
    heading: 92,
    leanKey: 'W',
    headingKey: 'S',
    apoapsis: 20000,
    periapsis: -600000,
    nextStage: [],
    chute: 'none',
    planned: false,
    maxAltitude: 15000,
    touch: false
  };
  assert.deepEqual(
    [guidePrompt(climb).key, /目標 25° · いま 14°/.test(guidePrompt(climb).text)],
    ['W', true]
  );
  // The tester's flight: 19° of lean, but toward 043°.
  const off = guidePrompt({...climb, tilt: 19, heading: 43});
  assert.equal(off.key, 'S');
  assert.match(off.text, /043°.*090°/);
  assert.match(
    guidePrompt({...climb, tilt: 3, heading: 300}).text,
    /東.*へかたむける · 目標 東へ 25° · いま 北西へ 3°/,
    'upright: no heading yet'
  );
  // The player's flight: 5° to the west where 3° to the east were due. Not "too far", but the other way.
  const west = guidePrompt({...climb, altitude: 2507, vertical: 230, tilt: 5, heading: 270});
  assert.equal(west.key, 'W');
  assert.match(west.text, /向きが反対です。東.*へかたむける · 目標 東へ 3° · いま 西へ 5°/);
  assert.doesNotMatch(west.text, /寝かせすぎ|-\d/);
  for (const [tilt, heading] of [
    [1, 270],
    [2, 200],
    [4, 90]
  ])
    assert.doesNotMatch(
      guidePrompt({...climb, altitude: 2507, tilt, heading}).text,
      /反対|-\d/,
      `${tilt}° toward ${heading}°`
    );
  assert.match(guidePrompt({...climb, altitude: 1500, tilt: 1}).text, /使うのは W/);
});
test('a climb flown by the named keys alone stays on course, also after a wrong key turned it north-east', () => {
  const f = new Flight(preset('launcher'), 'land');
  try {
    f.throttle = 1;
    f.stageNext();
    f.step(1 / 60);
    let press = '',
      until = 0,
      next = 0,
      worst = 0;
    for (let t = 0; f.orbit.altitude < 33000; t += 1 / 60) {
      const steering = climbSteering(
          f,
          {altitude: f.orbit.altitude, vertical: 1, apoapsis: 0, periapsis: 0, thrusting: true},
          false
        ),
        nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
        tilt = (nose.angleTo(bodyUp(f.pos, f.universalTime)) * 180) / Math.PI,
        hint = guidePrompt({
          ...{rocket: true, fromHome: true, started: true, controllable: true, thrusting: true},
          ...{
            onGround: f.orbit.altitude < 60,
            crashed: f.crashed,
            engineReady: true,
            nextStage: [],
            chute: 'none'
          },
          ...{altitude: f.orbit.altitude, vertical: f.orbit.vertical, apoapsis: f.orbit.apoapsis},
          ...{periapsis: f.orbit.periapsis, tilt, ...steering}
        });
      if (t >= next && INPUT['Key' + hint?.key]) {
        press = 'Key' + hint.key;
        until = t + 0.5;
        next = t + 3;
      }
      const wrong = t > 50 && t < 52.5;
      if (![...f.active].some(id => f.networks.network.get(id)?.tanks.some(x => f.fuel.get(x.id) > 0)))
        f.stageNext();
      f.step(1 / 60, wrong ? INPUT.KeyD : t < until ? INPUT[press] : {});
      if (t > 50) worst = Math.max(worst, Math.abs((steering.heading ?? 90) - 90));
      assert.ok(t < 200 && !f.crashed);
    }
    const {heading} = climbSteering(
        f,
        {altitude: 33000, vertical: 1, apoapsis: 0, periapsis: 0, thrusting: true},
        false
      ),
      lean =
        (new T.Vector3(0, 1, 0).applyQuaternion(f.q).angleTo(bodyUp(f.pos, f.universalTime)) * 180) / Math.PI;
    assert.ok(worst > 20, `the wrong key was felt: ${worst}`);
    assert.ok(Math.abs(heading - 90) < 15 && lean > 45, `${heading} ${lean}`);
  } finally {
    f.dispose();
  }
});
/** Flies a craft by nothing but what the hint says: the key it names, for as long as a hand would hold it. */
function flyByHints(name, {wrongKey = null, seconds = 1500, moon = false} = {}) {
  const f = launchIntoFleet(null, {parts: preset(name), environment: moon ? 'moon-surface' : 'land', name}),
    named = {lean: null, node: null},
    seen = [],
    misled = [],
    m = {max: 0, orbited: false, inserting: false};
  let press = '',
    next = 0,
    first = '',
    climbDone = false,
    last = '';
  try {
    f.throttle = 1;
    f.stageNext();
    for (let t = 0; t < seconds && !f.crashed; t += 1 / 60) {
      const o = f.orbit,
        thrusting = (f.telemetry.engineForce?.lengthSq() ?? 0) > 1;
      if (o && Math.round(t * 60) % 15 === 0) {
        m.max = Math.max(m.max, o.altitude);
        if (moon ? climbDone : o.periapsis >= 70000) {
          m.orbited = true;
          if (!thrusting) break;
        }
        const nose = new T.Vector3(0, 1, 0).applyQuaternion(f.q),
          following = stagePlan(f.parts).find(s => s.stage === f.stage + 1),
          nextStage = following ? following.actions.filter(a => a.effective).map(a => a.kind) : [],
          engineReady = [...f.active].some(id =>
            f.networks.network.get(id)?.tanks.some(x => f.fuel.get(x.id) > 0.001)
          ),
          figures = climbFigures(f),
          climb = {
            altitude: o.altitude,
            vertical: o.vertical,
            apoapsis: o.apoapsis,
            periapsis: o.periapsis,
            thrusting,
            reachesOrbit: true,
            ...figures,
            inserting: m.inserting,
            dry: isDry({thrusting, engineReady, nextStage, stageAbove: figures.stageAbove}),
            throttled: f.throttle === 0,
            ...(moon ? {programme: MOON_CLIMB, guided: moonClimb(f, thrusting)} : {})
          },
          steering = climbSteering(f, climb, false, named),
          tilt = (nose.angleTo(bodyUp(f.pos, f.universalTime)) * 180) / Math.PI,
          correcting = (m.correcting =
            judge(climbAim(climb), tilt, steering.heading, m.correcting) !== 'good'),
          hint = guidePrompt({
            ...climb,
            ...{
              rocket: true,
              fromHome: !moon,
              started: true,
              controllable: true,
              touch: false,
              chute: 'none'
            },
            ...{
              onGround: moon ? f.landed : o.altitude < 60,
              moon: moon ? 'falling' : null,
              crashed: false
            },
            engineReady,
            nextStage,
            maxAltitude: m.max,
            orbited: m.orbited,
            tilt,
            correcting,
            ...steering
          });
        if (climb.dry && /まだ上がります/.test(hint?.text ?? '')) misled.push(Math.round(t));
        climbDone = !!climb.guided?.done;
        m.inserting = insertionRuns(climb) && (m.inserting || !m.orbited);
        first ||= /使うのは (.)/.exec(hint?.text ?? '')?.[1] ?? '';
        const said = hint ? hint.key + '|' + hint.text.replace(/[-\d.]+/g, '#') : '';
        if (said && said !== last) {
          seen.push([Math.round(t), Math.round(o.altitude / 100) / 10, hint.key, hint.text]);
          last = said;
        }
        if (hint?.key === 'X') f.throttle = 0;
        if (hint?.key === 'Z') f.throttle = 1;
        if (hint?.key === 'Space' && t >= next) {
          f.stageNext();
          next = t + 1;
        }
        // The key is held until the swing will carry the nose the rest of the way.
        const want = /目標 (-?\d+)° · いま (-?\d+)°/.exec(hint?.text ?? ''),
          off = want ? Math.abs(want[1] - want[2]) : 20;
        press =
          INPUT['Key' + hint?.key] && (f.omega.length() * 180) / Math.PI < off / (thrusting ? 1.5 : 6)
            ? 'Key' + hint.key
            : '';
      }
      const wrong = wrongKey && t > 60 && t < 62;
      f.step(1 / 60, wrong ? INPUT[wrongKey] : (INPUT[press] ?? {}));
    }
    return {
      orbited: m.orbited,
      crashed: f.crashed,
      seen,
      rammed: [f, ...f.detached].flatMap(v => v.failureEvents).filter(e => e.origin).length,
      misled,
      first,
      periapsis: f.orbit.periapsis,
      apoapsis: f.orbit.apoapsis
    };
  } finally {
    f.dispose();
  }
}

// Every rocket of the list that starts from the pad and can reach an orbit, and the stock ones its tests fly.
const LAUNCHERS = [
  ...Object.keys(examples).filter(
    k => examples[k][3] === 'land' && orbitCapability(preset(k), 'land')?.verdict === 'enough'
  ),
  'launcher',
  'atlas',
  'lunar-expedition'
].filter((k, i, all) => all.indexOf(k) === i);
test('the list has its launchers', () => {
  for (const k of ['crew-launcher', 'fairing-launcher', 'booster-launcher', 'moon-expedition'])
    assert.ok(LAUNCHERS.includes(k), LAUNCHERS.join());
});
for (const name of LAUNCHERS)
  test(`${name} reaches orbit by the hints alone, also after a wrong key`, () => {
    // Two seconds of a wrong key at the worst moment tumble the 100 t Atlas: no hint flies that out.
    for (const wrongKey of name === 'atlas' ? [null] : [null, 'KeyW']) {
      const flown = flyByHints(name, {wrongKey}),
        told = flown.seen.map(s => s.join(' ')).join('\n');
      if (process.env.COACH_LOG)
        console.log(name, wrongKey, flown.first, flown.periapsis, flown.apoapsis, '\n' + told);
      assert.equal(flown.first, 'D', 'off the pad D is the way east');
      assert.deepEqual(flown.misled, [], 'an empty stage under a full one is named');
      assert.equal(flown.rammed, 0, 'and no stage that is let go strikes the craft');
      assert.ok(flown.orbited && !flown.crashed, told);
      assert.ok(flown.periapsis >= 70000 && flown.apoapsis < 300000, told);
    }
  });

for (const name of ['moonlander', 'lunar-expedition', 'moon-lander'])
  test(`${name} leaves the Moon for an orbit by the hints alone`, () => {
    const flown = flyByHints(name, {moon: true, seconds: 5000}),
      told = flown.seen.map(s => s.join(' ')).join('\n');
    if (process.env.COACH_LOG)
      console.log('moon ' + name, flown.first, flown.periapsis, flown.apoapsis, '\n' + told);
    assert.ok(flown.orbited && !flown.crashed, told);
    assert.ok(
      flown.periapsis >= 15000 && flown.apoapsis < 45000,
      `${flown.periapsis} ${flown.apoapsis}\n${told}`
    );
  });
