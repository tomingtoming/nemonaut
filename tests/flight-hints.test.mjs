// The hint pill over situations × craft: every example that stands on the pad, at every stage it can be
// flown in. What it says is irreversible when it is obeyed (Space drops an engine), so the table asks for
// each hint when it may be given at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chuteStays, guidePrompt, returning, turnTilt} from '../dist/flight-guide.js';
import {examples} from '../dist/examples.js';
import {beginnerRocket} from '../dist/beginner-craft.js';
import {PARTS, preset} from '../dist/catalog.js';
import {stagePlan} from '../dist/staging.js';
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
    eastTilt: 80,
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
    .map(kind => [kind, preset(kind)])
    .concat([['beginner', beginnerRocket()]])
    .filter(([, parts]) => parts.some(p => PARTS[p.type].thrustMedium === 'independent'));

/** The craft at each stage it can be flown in: what is left of it and what Space does next. */
function* states(parts) {
  const last = Math.max(...parts.map(p => p.stage));
  for (let stage = 0; stage <= last; stage++) {
    const kept = removeFor(parts, stage),
      next = stagePlan(kept).find(s => s.stage === stage + 1),
      chute = kept.some(p => PARTS[p.type].parachute) ? 'stowed' : 'none',
      engine = kept.some(p => PARTS[p.type].thrust && p.stage <= stage);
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
      const hint = guidePrompt({...climb, altitude, maxAltitude: altitude, tilt: lean, eastTilt: lean});
      assert.match(hint.text, new RegExp(`目標 ${Math.round(aim)}° · いま ${lean}°`));
      // One verdict per difference: too steep an answer at one height is not praised a kilometre on.
      if (lean > aim + 10 && altitude < 35 * km) assert.match(hint.text, /すぎ/);
      if (Math.abs(lean - aim) <= 4) assert.match(hint.text, /よい傾き/);
    }
  }
});
