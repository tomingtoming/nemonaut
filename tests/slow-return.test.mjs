// The automatic return of slow craft: a solar glider at 16 m/s, a battery craft and a light aircraft under 40 m/s
// come home over a circuit of their own measure (slow-approach.ts), from both ends of the runway.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/examples.js';
import {preset, spec} from '../dist/catalog.js';
import {bodyAltitude} from '../dist/celestial.js';
import {builtLight} from '../dist/shape.js';
import {drainText, powerReport} from '../dist/power-report.js';
import {flightAlerts} from '../dist/flight-prompt.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {strengthOf, weightOf} from '../dist/craft-figures.js';
import {homeForecast} from '../dist/home-forecast.js';
import {reshape} from '../dist/reshape.js';
import {ReturnSession} from '../dist/return-session.js';
import {ReturnPilot} from '../dist/runway-return-pilot.js';
import {RUNWAY, runwayApproach} from '../dist/runway-navigation.js';
import {approachShape} from '../dist/slow-approach.js';
import {airborne, planner} from './fixtures/airborne.mjs';
import {lightAircraft} from './fixtures/light-shapes.mjs';
/** Flies the return to its end; `watch` sees every step. */
async function home(f, end, watch = () => {}, seconds = 1500) {
  const s = new ReturnSession(planner());
  s.start(f, {end, speed: 120});
  const from = f.time;
  while (s.owner && !f.crashed && f.time - from < seconds) {
    f.step(1 / 120, s.step(f, 1 / 120));
    while (s.pending) await new Promise(resolve => setImmediate(resolve));
    watch(s);
  }
  return {s, took: f.time - from, at: runwayApproach(f.pos, f.universalTime, end)};
}
const CRAFT = {
  'solar glider, morning': [() => preset('solar-glider'), 16, 19800],
  'solar glider, afternoon': [() => preset('solar-glider'), 16, 5000],
  'electric aircraft': [() => preset('electric-plane'), 36, 19800],
  'light aircraft': [lightAircraft, 41, 19800]
};
for (const [name, [parts, speed, time]] of Object.entries(CRAFT))
  for (const [end, along, course] of [
    ['09', -3000, 90],
    ['27', 3500, 180]
  ])
    test(`${name}: home and down on ${end} at the first approach, as long as foretold`, async () => {
      const f = airborne(parts(), {north: 700, along, course, speed, time}),
        whole = f.parts.length;
      try {
        const told = homeForecast(f, 120, end);
        assert.equal(told.warning, '');
        const {s, took, at} = await home(f, end);
        assert.equal(s.state, 'landed', s.message);
        assert.equal(s.attempts, 1);
        assert.equal(f.parts.length, whole);
        assert.ok(at.remaining < 0 && at.remaining > -RUNWAY.length, `${at.remaining} m`);
        assert.ok(Math.abs(at.crossTrack) < 4, `${at.crossTrack} m beside the line`);
        assert.ok(Math.abs(told.seconds / took - 1) < 0.25, `${told.seconds} s for ${took}`);
        assert.ok(took < 780, `${took} s`);
      } finally {
        f.dispose();
      }
    });
test('a slow craft goes round again from where it is, and the reason stays on the screen', async () => {
  const f = airborne(lightAircraft(), {along: -3000, speed: 41}),
    said = new Set();
  let away = 0,
    broken = false;
  try {
    const {s} = await home(f, '09', s => {
      away = Math.max(away, Math.abs(runwayApproach(f.pos, f.universalTime, '09').distance));
      if (s.message) said.add(s.message);
      if (!broken && s.state === 'approach' && bodyAltitude(f.pos, f.universalTime) < 40) {
        // As the pilot does it that finds itself beside the line.
        broken = true;
        s.landing.pilot.phase = 'go-around';
        s.landing.pilot.abort = {reasons: ['cross-track']};
      }
    });
    assert.equal(s.state, 'landed', s.message);
    assert.equal(s.attempts, 2);
    assert.ok(away < 5500, `${away} m off`);
    assert.ok(
      [...said].some(m => /再進入 2\/3 · .*中心線/.test(m)),
      [...said].join(' | ')
    );
  } finally {
    f.dispose();
  }
});
test('what cannot climb after a broken approach turns back instead of flying away', () => {
  const f = airborne(preset('sport-jet'), {along: -7000, height: 350, speed: 110, throttle: 0.4}),
    pilot = new ReturnPilot(f, {speed: 90, end: '09'});
  try {
    for (const p of f.parts) if (spec(p).thrust) p.thrustLimit = 0.12;
    pilot.recover('試し');
    let far = 0;
    for (let i = 0; i < 700 * 120 && pilot.running && !f.crashed; i++) {
      f.step(1 / 120, pilot.update(f, 1 / 120));
      far = Math.max(far, runwayApproach(f.pos, f.universalTime, '09').distance);
      if (pilot.phase === 'recovery-hold') break;
    }
    assert.ok(far < 25000, `${far} m`);
  } finally {
    f.dispose();
  }
});
test('it is told beforehand that the electricity or the daylight will not do', () => {
  const low = airborne(preset('electric-plane'), {along: -8000, course: 270, speed: 36}),
    dusk = airborne(preset('solar-glider'), {along: -6000, course: 270, speed: 16, time: 6900});
  try {
    for (const [id, charge] of low.charge) low.charge.set(id, charge * 0.4);
    assert.match(homeForecast(low, 120, '09').warning, /電気/);
    assert.match(homeForecast(dusk, 120, '09').warning, /電気|日が沈/);
  } finally {
    low.dispose();
    dusk.dispose();
  }
});
test('the circuit of aircraft from 45 m/s up is what it was', () => {
  const f = airborne(preset('sport-jet'), {height: 350, speed: 110});
  try {
    const {slow, height, near, far, least, leg, radius} = approachShape(f, 79);
    assert.deepEqual(
      [slow, height, near, far, least, leg, radius],
      [false, 350, 5000, 10000, 40, 8850 + 46 * 79, 2500]
    );
  } finally {
    f.dispose();
  }
});
test('a film wing breaks at the same speed whatever its length, and no advice says otherwise', () => {
  const parts = preset('solar-glider'),
    wing = parts.find(p => p.shape?.kind === 'wing' && p.shape.span > 10),
    short = reshape(parts, wing.id, {...wing.shape, span: 10}),
    speed = p => strengthOf(p, weightOf(p)).speed;
  assert.ok(Math.abs(speed(parts) - speed(short)) < 1.5, `${speed(parts)} and ${speed(short)} m/s`);
  assert.equal(builtLight(wing), true);
  assert.equal(builtLight(preset('sport-jet').find(p => p.shape?.kind === 'wing')), false);
});
test('words that are true: full batteries, night', () => {
  const quiet = {started: true, landed: false, crashed: false, thrust: true, fuelRatio: 1, heat: 'ok'},
    [alert] = flightAlerts({...quiet, stalled: false, starved: true, plenty: true});
  assert.doesNotMatch(alert.text, /足りない/);
  assert.equal(alert.level, 'info');
  const f = airborne(preset('solar-glider'), {speed: 16, time: 9000});
  try {
    assert.equal(powerReport(f).sun, 'night');
    assert.match(drainText(powerReport(f), 0, false), /夜/);
  } finally {
    f.dispose();
  }
});
test('the goal line says what the way home takes, where a craft came down, and when it is broken', () => {
  const air = {
      rocket: false,
      aircraft: true,
      fromHome: true,
      started: true,
      onGround: false,
      crashed: false,
      controllable: true,
      maxAltitude: 200,
      altitude: 200,
      speed: 16,
      vertical: 0,
      nextStage: [],
      chute: 'none'
    },
    risk = {homeTakes: '約9分 · 着く前に日が沈みます（約5分後）', homeAtRisk: true};
  assert.match(flightGoal({...air, ...risk}).text, /約9分/);
  assert.match(flightGoal({...air, ...risk, first: 'high'}).text, /約9分/);
  assert.doesNotMatch(flightGoal({...air, homeTakes: '約9分', first: 'high'}).text, /約9分/);
  const down = {...air, onGround: true, backHome: true};
  assert.match(flightGoal(down).text, /帰ってきました/);
  assert.match(flightGoal({...down, awayFromRunway: 9800}).text, /9\.8 km/);
  const rolling = {...air, onGround: true, rollingOut: true, throttled: true, braked: false};
  assert.match(guidePrompt(rolling).text, /着陸しました/);
  assert.doesNotMatch(guidePrompt({...rolling, broken: true}).text, /着陸しました/);
  // A glider that flies at 10 m/s is told to lift its nose long before 25.
  assert.equal(guidePrompt({...air, onGround: true, speed: 12, liftSpeed: 10}).key, 'S');
});
