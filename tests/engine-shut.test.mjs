// A rocket so strong that all its fuel carries it too high: the sixth of a newcomer (n6-far) rose to 3,586 km, came down
// 158 km from the pad three hours later, and was told that this was the best it could do. The same craft went 1,414 km with
// the engine shut on the way.
import test from 'node:test';
import assert from 'node:assert/strict';
import {first, sixth} from './support/far-craft.mjs';
import {fly} from './support/hall-craft.mjs';
import {bodyUp} from '../dist/celestial.js';
import {weightOf} from '../dist/craft-figures.js';
import {CraftBuilder} from '../dist/craft-builder.js';
import {spec} from '../dist/catalog.js';
import {beginTrack, comeSoFar, fallAhead, followTrack} from '../dist/fall-ahead.js';
import {farWishes, reachWords} from '../dist/far-words.js';
import {countLeanFrom, leanOf} from '../dist/flight-lean.js';
import {flightGoal, guidePrompt} from '../dist/flight-guide.js';
import {flightOutcome} from '../dist/flight-result.js';
import {foresee, underEngine} from '../dist/foresight.js';
import {judge} from '../dist/shot-judge.js';
import {trial} from '../dist/shot-trial.js';
import {PRIMARY_ROTATION_PERIOD} from '../dist/surface-frame.js';

const done = work => {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
};
/** Laid over by hand to a lean; the engine shut once it would come down so far away (m). Until it is down, or until `until`. */
function shot(lean, cut, until = () => false) {
  return fly(sixth(), 'land', f => {
    f.throttle = 1;
    f.stageNext();
    f.step(1 / 120);
    beginTrack(f);
    const up = bodyUp(f.pos, f.universalTime);
    countLeanFrom(f, up);
    let laid = false,
      most = 0;
    for (let i = 0; f.time < 20000 && !f.crashed; i++) {
      const fast = (f.telemetry.surfaceSpeed ?? 0) > 60;
      laid ||= fast && leanOf(f) >= lean;
      f.step(1 / 120, fast && !laid ? {yaw: 0.5} : {});
      if (i % 120) continue;
      followTrack(f);
      const ahead = fallAhead(f);
      if (f.lastThrust > 0 && f.orbit.altitude > 25000) most = Math.max(most, ahead?.distance ?? 0);
      if (cut && (ahead?.distance ?? 0) >= cut) f.throttle = 0;
      if (until(f) || (f.time > 30 && (f.landed || f.telemetry.groundContact))) break;
    }
    return {
      most,
      came: comeSoFar(f)?.distance ?? 0,
      ahead: fallAhead(f),
      top: f.orbit.apoapsis,
      lean: leanOf(f)
    };
  });
}
const verdict = done(judge(sixth()));
test('the rebuilt rocket is the sixth', () => {
  const parts = sixth();
  assert.equal(parts.length, 11);
  assert.ok(Math.abs(weightOf(parts).mass - 11180) < 20);
});
test('burnt out it comes down near the start: the planet has turned under it for hours', () => {
  const {most, ahead, top} = shot(52, 0, f => f.time > 60 && f.lastThrust === 0);
  assert.ok(top > 3e6, 'as high as his: ' + top);
  assert.ok(ahead.distance < most / 2, ahead.distance + ' of ' + most);
  assert.ok((ahead.time / PRIMARY_ROTATION_PERIOD) * 360 > 120, 'turned ' + ahead.time);
});
test('a rocket that could reach an orbit is told a distance all the same, and it is flown', () => {
  const {best} = verdict;
  assert.ok(best.range > 1.3e6 && best.range < Infinity, String(best.range));
  assert.match(reachWords(verdict), /^遠くへ撃てば 約 1,\d+ km（かたむき \d\d°/);
  // Told where to shut the engine, at a lean that all its fuel would not do: flown to the ground, within a tenth.
  const {stop} = trial(sixth(), {lean: 60}),
    {came} = shot(60, stop.range);
  assert.ok(Math.abs(came / stop.range - 1) < 0.1, came + ' for ' + stop.range);
  assert.match(
    reachWords({
      full: null,
      limit: null,
      best: {lean: 60, throttle: 1, range: stop.range, stop: stop.height}
    }),
    /かたむき 60°・途中で止める）$/
  );
});
test('after 158 km nobody is told that this was the best', () => {
  const wishes = farWishes(verdict, [], 158000, 55);
  assert.ok(wishes.length > 0);
  for (const {how} of wishes) assert.doesNotMatch(how, /一番|まで飛びました/);
  assert.match(wishes[0].how, /かたむけ.*約 1,\d+ km/);
});
const up = {
  ...{rocket: true, aircraft: false, fromHome: true, started: true, onGround: false, crashed: false},
  ...{
    controllable: true,
    piloted: false,
    altitude: 45000,
    vertical: 1500,
    speed: 2200,
    thrusting: true,
    tilt: 56
  },
  ...{apoapsis: 9e5, periapsis: -4e5, nextStage: [], chute: 'none', planned: false, maxAltitude: 45000},
  ...{touch: false, reachesOrbit: true, aim: 'far', farBefore: 1449000, leanKey: 'D', shooter: true}
};
test('when to shut the engine is said as it comes, and then that it only has to fall', () => {
  const way = {lean: 60, throttle: 1, now: 1, fast: false, stop: 1410000};
  assert.match(guidePrompt({...up, tilt: 59, shotWay: way}).text, /約 1410 km 先になったら止める$/);
  assert.deepEqual(
    [guidePrompt({...up, shotWay: way, shutNow: 1296000})].map(({key, text}) => [
      key,
      /約 1296 km 先/.test(text)
    ]),
    [['X', true]]
  );
  assert.equal(guidePrompt({...up, touch: true, shutNow: Infinity}).key, '推力0');
  const shut = {...up, thrusting: false, throttled: true, engineReady: true, ahead: 1296000};
  assert.match(guidePrompt(shut).text, /落ちるのを待つ/);
  const pad = {...up, started: false, onGround: true, thrusting: false, maxAltitude: 0, altitude: 0};
  assert.match(flightGoal({...pad, shotWay: way}).text, /かたむき 60°、途中でエンジンを止める$/);
});
test('the card says that it burnt past the best moment', () => {
  const past = '高度 43 km でエンジンを止めていれば、約 1,296 km 先でした。',
    told = flightOutcome({
      ...{crashed: false, failure: null, reached: new Set(), settled: 'land', flew: true, craft: 'rocket'},
      ...{maxAltitude: 3586000, time: 11400, chute: false, chuteUsed: false, distance: 158000, past}
    });
  assert.ok(told.lines.includes(past));
});
test('the lean beside PITCH is counted as the hint counts it', () => {
  const {lean} = shot(40, 0, f => f.time > 30);
  assert.ok(Math.abs(lean - 40) < 8, String(lean));
});
test('an engine put on under another is named, and one press leaves the one that was meant', () => {
  const parts = first(),
    old = parts.find(p => spec(p).thrust);
  assert.deepEqual(underEngine(parts), []);
  const c = new CraftBuilder('vab');
  const under = {
    ...structuredClone(old),
    id: c.id?.() ?? 'under',
    type: 'engineSeaMedium',
    parent: old.id,
    p: [old.p[0], old.p[1] - 1, old.p[2]]
  };
  delete under.attachment;
  const both = [...parts, under];
  assert.deepEqual(underEngine(both), [under]);
  const says = foresee({text: '', id: 'doubled', grave: 86, parts: [under.id]}, 'rocket', both),
    made = says.offer.make();
  assert.match(says.text, /もう1つエンジン/);
  assert.deepEqual(
    made.filter(p => spec(p).thrust).map(p => [p.id, p.type]),
    [[old.id, 'engineSeaMedium']]
  );
});
