// The hint pill over situations × craft: every example that stands on the pad, at every stage it can be
// flown in. What it says is irreversible when it is obeyed (Space drops an engine), so the table asks for
// each hint when it may be given at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chuteStays, flightGoal, guidePrompt, returning, turnTilt} from '../dist/flight-guide.js';
import {examples} from '../dist/examples.js';
import {preset, spec} from '../dist/catalog.js';
import {stagePlan} from '../dist/staging.js';
import {apart, climbAim, tolerance} from '../dist/climb-coach.js';
import {removeFor} from './fixtures/stages.mjs';

const km = 1000,
  base = {
    rocket: true,
    aircraft: false,
    fromHome: true,
    backHome: false,
    started: true,
    onGround: false,
    crashed: false,
    controllable: true,
    piloted: false,
    speed: 1000,
    thrusting: false,
    throttled: true,
    aborted: false,
    tilt: 80,
    heading: 90,
    planned: false,
    pending: false,
    orbited: true,
    touch: false
  },
  orbit = {altitude: 180 * km, apoapsis: 181 * km, periapsis: 110 * km, maxAltitude: 181 * km},
  // `home`: only here is the craft coming down for certain.
  situations = {
    'orbit, sinking towards the periapsis': {...orbit, vertical: -40},
    'orbit, climbing': {...orbit, vertical: 40},
    'circularisation burn at the apoapsis': {...orbit, vertical: -8, thrusting: true, throttled: false},
    'a plan waits': {...orbit, vertical: -40, planned: true, pending: true},
    'raising the periapsis out of the air by hand': {
      ...orbit,
      periapsis: 40 * km,
      vertical: -8,
      thrusting: true,
      throttled: false
    },
    'low periapsis left by a burn, still in space': {...orbit, periapsis: 60 * km, vertical: -90},
    'deorbited, still above the air': {...orbit, altitude: 90 * km, periapsis: 25 * km, vertical: -120},
    'a high pass through the thin air': {
      altitude: 66 * km,
      apoapsis: 11000 * km,
      periapsis: 60 * km,
      vertical: -90,
      maxAltitude: 11000 * km
    },
    'autopilot circularises': {...orbit, vertical: -8, piloted: true},
    'coast to the first apoapsis': {
      altitude: 90 * km,
      apoapsis: 100 * km,
      periapsis: -500 * km,
      vertical: 200,
      maxAltitude: 90 * km,
      orbited: false
    },
    'just past the first apoapsis, late for the burn': {
      altitude: 99 * km,
      apoapsis: 100 * km,
      periapsis: -500 * km,
      vertical: -30,
      maxAltitude: 100 * km,
      orbited: false
    },
    'braking burn in the air': {
      altitude: 30 * km,
      apoapsis: 60 * km,
      periapsis: -100 * km,
      vertical: -400,
      maxAltitude: 120 * km,
      thrusting: true,
      throttled: false
    },
    'entry after a deorbit': {
      altitude: 55 * km,
      apoapsis: 100 * km,
      periapsis: 25 * km,
      vertical: -150,
      maxAltitude: 180 * km,
      home: true
    },
    'falling in the low air': {
      altitude: 12 * km,
      apoapsis: 13 * km,
      periapsis: -580 * km,
      vertical: -180,
      maxAltitude: 180 * km,
      home: true
    }
  },
  crafts = Object.keys(examples)
    .filter(kind => examples[kind][3] === 'land')
    .concat([
      'rocket',
      'launcher',
      'returner',
      'atlas',
      'asparagus',
      'tug-launcher',
      'lunar-expedition',
      'lunar-surface-expedition'
    ])
    .map(kind => [kind, preset(kind)])
    .filter(([, parts]) => parts.some(p => spec(p).thrustMedium === 'independent'));

/** The craft at each stage it can be flown in: what is left of it and what Space does next. */
function* states(parts) {
  const last = Math.max(...parts.map(p => p.stage));
  for (let stage = 0; stage <= last; stage++) {
    const kept = removeFor(parts, stage),
      next = stagePlan(kept).find(s => s.stage === stage + 1),
      chute = kept.some(p => spec(p).parachute) ? 'stowed' : 'none',
      engine = kept.some(p => spec(p).thrust && p.stage <= stage);
    for (const engineReady of engine ? [true, false] : [false])
      yield {
        stage,
        kept,
        input: {
          nextStage: next ? next.actions.filter(a => a.effective).map(a => a.kind) : [],
          chute,
          chuteStays: chuteStays(kept, stage),
          engineReady
        }
      };
  }
}
test('advice for the way home comes only on the way home, for every craft at every stage', () => {
  let asked = 0,
    separations = 0;
  for (const [kind, parts] of crafts)
    for (const {stage, input} of states(parts))
      for (const reachesOrbit of [true, false])
        for (const [name, {home = false, ...now}] of Object.entries(situations)) {
          const i = {...base, ...now, ...input, reachesOrbit},
            hint = guidePrompt(i),
            where = `${kind} stage ${stage}, ${name}: ${hint?.text}`;
          asked++;
          assert.equal(returning(i), home, where);
          if (!home)
            assert.ok(
              !hint || !/帰り道|パラシュート/.test(hint.text),
              'return advice away from it: ' + where
            );
          if (hint?.key === 'Space') {
            const drops = input.nextStage.includes('separate');
            if (/帰り道/.test(hint.text)) {
              separations++;
              assert.ok(drops && input.chuteStays, 'nothing left to land with: ' + where);
            } else if (/点火/.test(hint.text))
              assert.ok(!input.engineReady, 'drops an engine that still has fuel: ' + where);
            else assert.ok(input.nextStage.includes('chute'), where);
          }
        }
  assert.ok(crafts.length >= 10 && asked > 1000, `${crafts.length} craft, ${asked} situations`);
  assert.ok(separations > 0, 'the way home itself keeps its hint');
});
test('in orbit Space is named for one thing: an empty stage under a plan', () => {
  const i = {
    ...base,
    ...orbit,
    vertical: -40,
    nextStage: ['engine', 'separate'],
    chute: 'stowed',
    chuteStays: true
  };
  assert.equal(guidePrompt({...i, engineReady: false}), null);
  assert.equal(guidePrompt({...i, engineReady: false, planned: true, pending: true}).key, 'Space');
  assert.equal(guidePrompt({...i, engineReady: true, planned: true, pending: true}), null);
});
test('the lean is always told against its target, and the target moves smoothly with the height', () => {
  const climb = {
    ...base,
    vertical: 300,
    thrusting: true,
    throttled: false,
    engineReady: true,
    nextStage: [],
    chute: 'none',
    apoapsis: 20 * km,
    periapsis: -590 * km,
    orbited: false,
    leanKey: 'W',
    headingKey: 'D'
  };
  let before = turnTilt(1900);
  for (let altitude = 2000; altitude < 60 * km; altitude += 100) {
    const aim = turnTilt(altitude);
    assert.ok(aim >= before && aim - before < 0.2, 'no steps in the target');
    before = aim;
    for (const lean of [0, 5, 11, 21, 34, 50, 70]) {
      const hint = guidePrompt({...climb, altitude, maxAltitude: altitude, tilt: lean});
      assert.match(hint.text, new RegExp(`目標 ${Math.round(aim)}° · いま ${lean}°`));
      // One verdict per difference: too steep an answer at one height is not praised a kilometre on.
      if (lean > aim + 10) assert.match(hint.text, /目標より/);
      if (Math.abs(lean - aim) <= 4) assert.match(hint.text, /よい傾き/);
    }
  }
});

// Every attitude × height × phase × speed of a climb by hand. What a hint claims is checked against the
// geometry, not against the code that wrote it.
const climbs = {
    'low in the air': {thrusting: true, apoapsis: 20 * km, vertical: 200},
    'the highest point still in the air': {thrusting: true, apoapsis: 60 * km, vertical: 500},
    'the highest point reached': {
      thrusting: true,
      apoapsis: 90 * km,
      vertical: 590,
      topIn: 112,
      insertion: 70
    },
    'coasting up': {thrusting: false, apoapsis: 90 * km, vertical: 300, topIn: 80, insertion: 70},
    'the burn at the top is due': {
      thrusting: false,
      apoapsis: 90 * km,
      vertical: 100,
      topIn: 30,
      insertion: 70
    },
    'the burn at the top runs': {thrusting: true, apoapsis: 90 * km, vertical: 40, topIn: 20, insertion: 70},
    'past the top, still burning': {
      thrusting: true,
      apoapsis: 90 * km,
      vertical: -40,
      topIn: 1400,
      insertion: 30
    }
  },
  handFlown = {
    ...base,
    engineReady: true,
    nextStage: [],
    chute: 'none',
    periapsis: -400 * km,
    orbited: false,
    leanKey: 'LEAN',
    headingKey: 'HEAD',
    reachesOrbit: true,
    course: 90
  };
test('over the whole sphere of attitudes nothing is praised beyond the tolerance, and what is wrong has its key', () => {
  let praised = 0,
    corrected = 0;
  for (const [name, phase] of Object.entries(climbs))
    for (const altitude of [
      100, 500, 1900, 2100, 5000, 9900, 10100, 20000, 34900, 35100, 57200, 69900, 71000, 88000
    ]) {
      if (altitude > phase.apoapsis || (phase.vertical < 0 && altitude < 70 * km)) continue;
      for (let tilt = 0; tilt <= 180; tilt += 3)
        for (let heading = 0; heading < 360; heading += 15) {
          const i = {
              ...handFlown,
              ...phase,
              throttled: !phase.thrusting,
              altitude,
              maxAltitude: altitude,
              tilt,
              heading
            },
            aim = climbAim(i),
            off = apart(tilt, heading, aim.tilt, aim.course),
            hint = guidePrompt(i),
            where = `${name}, ${altitude} m, ${tilt}° toward ${heading}°: ${hint?.key} ${hint?.text}`;
          assert.ok(hint, where);
          if (/よい傾き|まっすぐ上へ。|向きはこのまま|いま点火|軌道に乗せる噴射/.test(hint.text)) {
            praised++;
            assert.ok(off <= tolerance(aim) + 1e-9, 'praised off the target: ' + where);
          }
          if (phase.thrusting && tilt > 105) {
            // Toward the ground: said before anything else, with the way out of it.
            assert.match(hint.text, /^地面へ向けて噴射/, where);
            assert.equal(hint.key, phase.apoapsis >= 85 * km ? 'X' : 'LEAN', where);
          } else if (aim.phase === 'cut') assert.equal(hint.key, 'X', where);
          else if (/推力0%/.test(hint.text)) assert.equal(hint.key, 'Z', where);
          else if (/高度50 kmをこえたら/.test(hint.text)) assert.ok(altitude < 50 * km, where);
          else if (off > tolerance(aim)) {
            corrected++;
            assert.ok(
              (tilt > 95 && phase.thrusting ? ['LEAN', 'HEAD', 'X'] : ['LEAN', 'HEAD']).includes(hint.key),
              'no key for it: ' + where
            );
          }
        }
    }
  assert.ok(praised > 200 && corrected > 5000, `${praised} praised, ${corrected} corrected`);
});
test("the player's moment: nose under the horizon at 57 km, the highest point at 90 km", () => {
  const moment = {
    ...handFlown,
    thrusting: true,
    altitude: 57200,
    vertical: 593,
    maxAltitude: 57200,
    apoapsis: 90 * km,
    periapsis: -475.9 * km,
    topIn: 112,
    insertion: 75,
    tilt: 132,
    heading: 87
  };
  assert.deepEqual([guidePrompt(moment).key, guidePrompt(moment).level], ['X', 'warn']);
  assert.match(guidePrompt(moment).text, /地面へ向けて噴射.*90 km/);
  const next = guidePrompt({...moment, tilt: 60});
  assert.equal(next.key, 'X');
  assert.match(next.text, /推力を切って.*点火まで 1分 15秒/);
  const coast = {...moment, thrusting: false, throttled: true, tilt: 89};
  assert.match(guidePrompt(coast).text, /慣性飛行.*点火まで/);
  assert.equal(guidePrompt({...coast, altitude: 88 * km, vertical: 90, topIn: 38}).key, 'Z');
  const orbit = {...coast, orbited: true, periapsis: 71 * km, vertical: -3, thrusting: true};
  assert.equal(guidePrompt({...orbit, inserting: true}).key, 'X', 'in orbit: the first burn ends');
  assert.equal(guidePrompt(orbit), null, 'a later burn of the pilot is his own');
  assert.match(guidePrompt({...coast, insertionDv: 950, dvLeft: 400}).text, /軌道まで あと 550 m\/s/);
});
test('with a plan fixed the climb hands over to the plan, and its burn is coached to the end', () => {
  const plan = {
    ...handFlown,
    altitude: 60 * km,
    maxAltitude: 60 * km,
    vertical: 300,
    apoapsis: 90 * km,
    topIn: 90,
    insertion: 60,
    tilt: 60,
    heading: 90,
    planned: true,
    pending: true,
    ignitionIn: 50,
    nodeOff: 30,
    nodeLeft: 900,
    nodeTime: 60,
    nodeKey: 'NODE'
  };
  assert.match(guidePrompt({...plan, thrusting: true}).text, /推力を切って.*点火まで 50秒/);
  assert.deepEqual(
    [guidePrompt(plan).key, /ずれ 30° · 点火まで 50秒/.test(guidePrompt(plan).text)],
    ['NODE', true]
  );
  assert.match(guidePrompt({...plan, nodeOff: 1}).text, /向きよし/);
  // "Now" comes with the end of the countdown beside it, not seconds before.
  assert.match(guidePrompt({...plan, nodeOff: 1, ignitionIn: 2}).text, /まもなく Z で全開 · 点火まで 2秒/);
  assert.equal(guidePrompt({...plan, nodeOff: 1, ignitionIn: 0.4}).key, 'Z');
  // A plan reckoned with a weak thrust asks for that thrust, not for all of it.
  const weak = guidePrompt({...plan, nodeOff: 1, ignitionIn: 0.4, nodePower: 0.1});
  assert.deepEqual([weak.key, /いま推力10%まで/.test(weak.text)], ['Shift', true]);
  const burn = {...plan, orbited: true, periapsis: 80 * km, thrusting: true, ignitionIn: -20, nodeOff: 1};
  assert.equal(guidePrompt({...burn, nodeTime: 30}).key, '');
  assert.equal(guidePrompt({...burn, nodeTime: 3}).key, '', 'the key only when it is due');
  assert.equal(guidePrompt({...burn, nodeTime: 0.4, nodeLeft: 5}).key, 'X');
  assert.equal(guidePrompt({...burn, nodeOff: 20}).key, 'NODE');
  assert.match(
    guidePrompt({...burn, nodeOff: 175, nodeLeft: 9, nodeOver: 9, nodeTime: 0.7}).text,
    /計画の分をこえました/
  );
  // About the Moon and in practice flights the same.
  assert.equal(guidePrompt({...burn, fromHome: false, nodeTime: 0.4}).key, 'X');
  assert.equal(guidePrompt({...plan, orbited: true, periapsis: 80 * km, ignitionIn: 4000}), null);
});

test('a capsule left over from an explosion is led home, not on to space', () => {
  const left = {
    ...base,
    orbited: false,
    altitude: 12 * km,
    apoapsis: 15 * km,
    periapsis: -597 * km,
    maxAltitude: 12 * km,
    vertical: 220,
    throttled: false,
    engineReady: false,
    powerless: true,
    rammed: true,
    nextStage: [],
    chute: 'stowed',
    reachesOrbit: true
  };
  assert.match(flightGoal(left).text, /爆発からぬけ出しました.*ぶじに地上へ帰る/);
  assert.equal(flightGoal(left).action, 'home');
  assert.match(guidePrompt(left).text, /最高点は 15 km · ゆっくり降ろすなら、そのあとパラシュート/);
  assert.equal(guidePrompt({...left, vertical: -20}).key, 'H');
  assert.equal(flightGoal({...left, vertical: -20}).text, '目標：ぶじに地上へ帰る');
  // Burnt out on a path that still leads to space, it goes on there.
  assert.match(flightGoal({...left, rammed: false, apoapsis: 100 * km}).text, /宇宙へ/);
  assert.match(flightGoal({...left, chute: 'none'}).text, /残っていません/);
});
