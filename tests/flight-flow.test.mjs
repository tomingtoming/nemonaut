import test from 'node:test';
import assert from 'node:assert/strict';
import {guidePrompt, turnTilt, flightGoal, reachedSpace} from '../dist/flight-guide.js';
import {flightOutcome} from '../dist/flight-result.js';
import {warpRefusal} from '../dist/warp-refusal.js';
import {ownDesignName} from '../dist/design-name.js';
import {craftSummary} from '../dist/craft-summary.js';
import {worstFirst} from '../dist/craft-findings.js';
import {beginnerRocket, isStarterCraft, BEGINNER_NAME} from '../dist/beginner-craft.js';
import {stagingHazards} from '../dist/stage-defaults.js';
import {Flight} from '../dist/core.js';
import {preset} from '../dist/catalog.js';

const flying = {
  rocket: true,
  aircraft: false,
  fromHome: true,
  backHome: false,
  started: true,
  onGround: false,
  crashed: false,
  controllable: true,
  piloted: false,
  altitude: 2000,
  vertical: 120,
  speed: 120,
  thrusting: true,
  tilt: 2,
  apoapsis: 5000,
  periapsis: -600000,
  nextStage: [],
  chute: 'stowed',
  chuteStays: true,
  planned: false,
  maxAltitude: 2000,
  touch: false
};
test('the prompt chain goes on after lift-off: up, turn, space, and the way home', () => {
  assert.match(guidePrompt({...flying, altitude: 1500}).text, /まっすぐ上へ/);
  // From 2 km the hint follows the turn the automatic ascent flies: 60° from vertical at 35 km.
  assert.deepEqual(
    [500, 2000, 10000, 20000, 35000, 60000].map(a => Math.round(turnTilt(a))),
    [0, 2, 16, 34, 60, 60]
  );
  assert.match(guidePrompt({...flying, altitude: 10000}).text, /東.*目標 16° · いま 2°/);
  assert.match(guidePrompt({...flying, altitude: 10000, tilt: 14}).text, /よい傾き · 目標 16° · いま 14°/);
  assert.match(
    guidePrompt({...flying, altitude: 12000, tilt: 45}).text,
    /目標より寝ています.* · 目標 20° · いま 45°/
  );
  assert.equal(guidePrompt({...flying, tilt: 50}).level, 'warn', 'far from vertical low in the air');
  assert.match(guidePrompt({...flying, altitude: 20000, reachesOrbit: false}).text, /70 km/);
  assert.match(guidePrompt({...flying, altitude: 40000}).text, /東/);
  assert.equal(guidePrompt({...flying, altitude: 71000, thrusting: false}).key, 'M');
  const space = {...flying, altitude: 71000, thrusting: false};
  assert.match(guidePrompt({...space, thrusting: true}).text, /目標 60°/, 'no map hint over a burn');
  assert.equal(guidePrompt({...space, planned: true}), null, 'nor with a plan fixed');
  assert.equal(guidePrompt({...space, periapsis: 75000}), null, 'nor in orbit');
  assert.match(guidePrompt({...flying, altitude: 50000, thrusting: false, apoapsis: 90000}).text, /90 km/);
  const down = {...flying, vertical: -80, thrusting: false, altitude: 60000};
  assert.deepEqual(
    [guidePrompt({...down, nextStage: ['separate']}).key, guidePrompt({...down, nextStage: ['chute']}).key],
    ['Space', 'Space']
  );
  assert.equal(guidePrompt({...down, nextStage: []}).key, 'H', 'a chute outside the staging is armed with H');
  assert.equal(guidePrompt({...down, nextStage: [], touch: true}).key, 'パラシュート');
  assert.match(guidePrompt({...down, chute: 'armed'}).text, /5 km/);
  assert.match(guidePrompt({...down, chute: 'open'}).text, /降下中/);
  assert.equal(guidePrompt({...down, chute: 'none', altitude: 9000}).level, 'warn');
  assert.equal(guidePrompt({...flying, fromHome: false}), null, 'practice starts keep their own guides');
  assert.equal(guidePrompt({...flying, piloted: true}), null, 'an autopilot is flying');
});
test('an aircraft on its take-off run is told which control lifts the nose', () => {
  const run = {...flying, rocket: false, aircraft: true, onGround: true, speed: 40, vertical: 0};
  assert.equal(guidePrompt(run).key, 'S');
  assert.equal(guidePrompt({...run, touch: true}).key, 'スティック');
  assert.equal(guidePrompt({...run, speed: 5}), null);
});
test('the goal line names space, then orbit or the way home, and offers the helpers', () => {
  assert.equal(flightGoal({...flying, started: false, onGround: true}).action, 'ascent');
  assert.equal(
    flightGoal({...flying, started: false, onGround: true, reachesOrbit: false}).action,
    null,
    'a rocket that cannot reach orbit is not offered the automatic ascent'
  );
  assert.match(flightGoal(flying).text, /あと 68 km/);
  assert.match(flightGoal({...flying, altitude: 80000, maxAltitude: 80000}).text, /帰る/);
  assert.match(flightGoal({...flying, altitude: 80000, maxAltitude: 80000, chute: 'none'}).text, /軌道/);
  assert.equal(flightGoal({...flying, maxAltitude: 90000, periapsis: 75000}).done, true);
  // In orbit the line names one next step, until the map has been seen.
  const inOrbit = {...flying, maxAltitude: 90000, periapsis: 75000};
  assert.match(flightGoal(inOrbit).text, /つぎは軌道マップ（M）/);
  // The way home stays in sight for a craft that can come down by itself.
  assert.equal(flightGoal({...inOrbit, chute: 'stowed'}).action, 'home');
  assert.equal(flightGoal({...inOrbit, chute: 'none'}).action, null);
  assert.equal(flightGoal({...inOrbit, chute: 'stowed', piloted: true}).action, null);
  assert.equal(flightGoal({...inOrbit, chute: 'stowed', periapsis: 30000, orbited: true}).action, 'home');
  assert.doesNotMatch(flightGoal({...inOrbit, touch: true}).text, /（M）/);
  assert.doesNotMatch(flightGoal({...inOrbit, mapSeen: true}).text, /つぎは/);
  assert.equal(flightGoal({...flying, maxAltitude: 90000, backHome: true}).done, true);
  assert.equal(flightGoal({...flying, rocket: false, aircraft: true}).action, 'landing');
  assert.equal(flightGoal({...flying, rocket: false}), null, 'a rover or a boat has no flying goal');
  assert.equal(
    guidePrompt({...flying, rocket: false, onGround: true, speed: 40}),
    null,
    'S is reverse on a rover: no nose-up hint'
  );
  assert.equal(flightGoal({...flying, fromHome: false}), null);
  assert.equal(reachedSpace(69000, 70500), true);
  assert.equal(reachedSpace(71000, 72000), false, 'said once');
  assert.equal(reachedSpace(null, 80000), false, 'a flight that begins in space is not told');
});
test('the result card says what broke in plain words, or that the craft came home', () => {
  const base = {
    crashed: false,
    failure: null,
    settled: null,
    flew: true,
    reached: new Set(),
    maxAltitude: 1200,
    time: 75,
    chute: true,
    chuteUsed: true
  };
  assert.equal(flightOutcome(base), null, 'still flying');
  assert.equal(flightOutcome({...base, settled: 'land', flew: false}), null, 'never left the pad');
  const landed = flightOutcome({
    ...base,
    settled: 'land',
    reached: new Set(['space']),
    maxAltitude: 97000
  });
  assert.equal(landed.kind, 'landed');
  assert.match(landed.lines.join(' '), /宇宙/);
  assert.match(landed.figures.join(' '), /最高高度,97 km.*飛行時間,1分15秒/);
  assert.equal(flightOutcome({...base, settled: 'water'}).kind, 'splashed');
  const crash = flightOutcome({
    ...base,
    crashed: true,
    chuteUsed: false,
    failure: {type: 'capsule', cause: 'impact', speed: 82.4}
  });
  assert.equal(crash.kind, 'crashed');
  assert.doesNotMatch(crash.lines[0], /CP-1/, 'the part by its name, not its code');
  assert.match(crash.lines[0], /秒速 82 m/);
  assert.match(crash.wishes.map(w => w.how).join(), /パラシュートを用意/);
  assert.match(
    flightOutcome({
      ...{...base, crashed: true, chute: false},
      failure: {type: 'capsule', cause: 'impact', speed: 82.4}
    }).wishes.at(-1).how,
    /パラシュート/
  );
  assert.match(flightOutcome({...base, crashed: true, flew: false}).wishes.at(-1).how, /段/);
  const remnant = flightOutcome({
    ...base,
    settled: 'land',
    failure: {type: 'engine', cause: 'impact', speed: 19}
  });
  assert.equal(
    remnant.kind,
    'crashed',
    'a capsule lying in the grass after the rocket broke is not a landing'
  );
  assert.match(
    flightOutcome({
      ...{...base, crashed: true, maxAltitude: 64},
      failure: {type: 'engine', cause: 'impact', speed: 19}
    }).wishes[0].how,
    /まっすぐ上へ/
  );
});
test('a part lost on the Moon does not make the landing at home a break-up', () => {
  const home = flightOutcome({
    crashed: false,
    failure: null,
    lost: {type: 'truss', cause: 'scrape'},
    settled: 'land',
    flew: true,
    reached: new Set(['space', 'orbit', 'moon-arrival', 'moon-orbit', 'moon-landing']),
    maxAltitude: 11952000,
    time: 65024,
    chute: true,
    chuteUsed: true
  });
  assert.equal(home.kind, 'landed');
  assert.equal(home.title, 'モナカから帰ってきました！');
  assert.ok(
    home.lines.includes('構造フレーム は、途中で地面にこすって、なくしました。'),
    home.lines.join(' / ')
  );
});
test('the card of a voyage tells how far from home it was, not a height over the last world', () => {
  const told = voyage =>
      Object.fromEntries(
        flightOutcome({
          ...{crashed: false, failure: null, lost: null, settled: 'water', flew: true, time: 2.4e7},
          ...{reached: new Set(['space', 'orbit', 'azuki-orbit']), chute: true, chuteUsed: true},
          ...{maxAltitude: 83559000, fastest: 3420, ...(voyage && {voyage})}
        }).figures.map(([label, ...rest]) => [label, rest])
      ),
    far = told({farthest: 2.003e10, bySun: 10239});
  assert.deepEqual(far['母星からいちばん遠く'], ['20,030,000 km']);
  assert.equal('最高高度' in far, false);
  assert.deepEqual(far['最大の速さ'], ['3,420 m/s', '太陽のまわりで 10,239 m/s']);
  // Loaded on the way: nobody saw how far it was, and no figure stands for that.
  const loaded = told({farthest: null, bySun: 0});
  assert.equal('母星からいちばん遠く' in loaded || '最高高度' in loaded, false);
  assert.ok('最高高度' in told(null));
});
test('a refused warp gives the one reason that applies', () => {
  const free = {
    docking: false,
    burnDue: false,
    autoBurn: false,
    ascent: '',
    autopilot: false,
    captureSoon: false,
    transferSoon: false,
    altitude: 90000,
    floor: 30000,
    throttle: 0,
    keys: false,
    crashed: false,
    touch: false
  };
  assert.equal(warpRefusal(free), '');
  assert.match(warpRefusal({...free, throttle: 1}), /スロットルが 100% です/);
  assert.match(warpRefusal({...free, throttle: 1}), /X/);
  assert.match(warpRefusal({...free, throttle: 1, touch: true}), /推力0/);
  assert.match(warpRefusal({...free, altitude: 12000}), /高度 30 km より下.*12\.0 km/);
  assert.match(warpRefusal({...free, keys: true}), /操縦キー/);
  assert.doesNotMatch(warpRefusal({...free, throttle: 0.5, altitude: 100}), /高度/, 'one reason, not a list');
});
test('a changed sample is saved under its own name', () => {
  assert.equal(ownDesignName('Meridian / 41', preset('crew-launcher'), 'land'), 'Meridian / 41');
  const changed = preset('crew-launcher').slice(0, -1);
  assert.equal(ownDesignName('Meridian / 41', changed, 'land'), 'Meridian / 41 Mk2');
  assert.equal(ownDesignName('わたしのロケット', changed, 'land'), 'わたしのロケット');
  assert.equal(ownDesignName(BEGINNER_NAME, beginnerRocket(), 'land'), BEGINNER_NAME);
  assert.equal(ownDesignName(BEGINNER_NAME, beginnerRocket().slice(0, -1), 'land'), BEGINNER_NAME + ' Mk2');
});
test('the craft panel says what was noticed in one line, the worst first, and passes no verdict', () => {
  assert.deepEqual(craftSummary([]), {ok: true, text: 'いつでも「出発」で試せます'});
  const found = worstFirst([
    {text: '安定が弱い', grave: 45},
    {text: 'エンジンがありません', grave: 90},
    {text: '回ってしまう', grave: 72}
  ]);
  assert.deepEqual(craftSummary(found), {
    ok: false,
    text: 'このままだと · エンジンがありません（ほかに 2 つ）'
  });
  assert.deepEqual(craftSummary(found.slice(2)), {ok: false, text: 'このままだと · 安定が弱い'});
});
test('the beginner rocket reaches space and brings its capsule home under the parachute', () => {
  const parts = beginnerRocket();
  assert.equal(isStarterCraft(parts), true);
  assert.equal(isStarterCraft([{...parts[0], paint: 'plain'}, ...parts.slice(1)]), false, 'painted over');
  assert.equal(isStarterCraft(preset('plane')), false);
  assert.deepEqual(stagingHazards(parts), []);
  const f = new Flight(parts, 'land');
  try {
    f.throttle = 1;
    f.stageNext();
    let max = 0,
      separated = false,
      chute = false;
    for (let i = 0; i < 120 * 1500 && !f.crashed; i++) {
      f.step(1 / 120);
      max = Math.max(max, f.orbit.altitude);
      // As the prompts tell it: on the way down Space releases the capsule, Space again readies the chute.
      if (f.orbit.vertical < -5 && i > 120 * 20) {
        if (!separated) {
          f.stageNext();
          separated = true;
        } else if (!chute) {
          f.stageNext();
          chute = true;
        }
      }
      if (chute && f.landed) break;
    }
    assert.ok(max > 70000, 'reaches space: ' + Math.round(max));
    assert.equal(f.crashed, false);
    assert.equal(f.landed, true);
    assert.deepEqual(f.failureEvents, []);
    assert.ok(
      f.parts.some(p => /^capsule(Early)?$/.test(p.type)) && !f.parts.some(p => p.type.startsWith('engine'))
    );
  } finally {
    f.dispose();
  }
});

test('with the throttle closed on a stage that still has fuel the hint is the throttle, not the next stage', () => {
  const stopped = {
    ...flying,
    altitude: 8000,
    thrusting: false,
    throttled: true,
    engineReady: true,
    nextStage: ['engine', 'separate'],
    apoapsis: 12000
  };
  assert.equal(guidePrompt(stopped).key, 'Z');
  assert.match(guidePrompt(stopped).text, /推力0%/);
  assert.equal(guidePrompt({...stopped, touch: true}).key, '全推力');
  assert.match(guidePrompt({...stopped, apoapsis: 95000}).text, /最高点は 95 km/);
  assert.equal(
    guidePrompt({...stopped, engineReady: false}).key,
    'Space',
    'a dry stage: the next one is due'
  );
  const falling = {...stopped, vertical: -40, maxAltitude: 12000, chute: 'stowed'};
  assert.equal(guidePrompt({...falling, aborted: true}).key, 'Z', 'an autopilot stopped in the climb');
  assert.equal(guidePrompt(falling).key, 'Space', 'a first flight on its way home still drops the stage');
  assert.equal(
    guidePrompt({...falling, reachesOrbit: true}).key,
    'Z',
    'a rocket for orbit that falls out of its climb keeps its engine'
  );
});
test('after touch-down the aircraft is told to stop, not to take off again', () => {
  const roll = {
    ...flying,
    rocket: false,
    aircraft: true,
    onGround: true,
    speed: 66,
    vertical: 0,
    thrusting: false,
    throttled: true,
    rollingOut: true,
    braked: false,
    liftSpeed: 62
  };
  assert.equal(flightGoal(roll).text, '減速中');
  assert.deepEqual([guidePrompt(roll).key, guidePrompt({...roll, touch: true}).key], ['B', 'BRAKE']);
  assert.match(guidePrompt({...roll, braked: true}).text, /減速中/);
  assert.equal(guidePrompt({...roll, throttled: false}).key, 'X');
  assert.match(guidePrompt({...roll, braked: null}).text, /減速中/, 'no wheels, no brake to ask for');
  // Stopped, or the throttle opened for another start: the take-off words again.
  const again = {...roll, rollingOut: false, thrusting: true, throttled: false};
  assert.equal(guidePrompt(again).key, 'S');
  assert.match(guidePrompt({...again, speed: 40}).text, /約 62 m\/sで機首上げ/);
  assert.equal(guidePrompt({...again, speed: 40, thrusting: false}), null);
  assert.equal(flightGoal(again).text, '目標：離陸する');
  assert.match(flightGoal({...again, runwayBlocked: '滑走路の 330 m先に「X」がいます'}).text, /330 m先/);
  assert.equal(flightGoal({...roll, onGround: false}).runway, true, 'in the air the runway is the goal');
  assert.equal(flightGoal(roll).runway, undefined);
  assert.equal(flightGoal(flying).runway, undefined, 'a rocket has another goal');
});
test('the advice after a crash fits the craft and names what it hit', () => {
  const crash = {
    crashed: true,
    settled: null,
    flew: true,
    reached: new Set(),
    maxAltitude: 39,
    time: 37,
    chute: false,
    chuteUsed: false,
    failure: {type: 'stabilizerLarge', cause: 'impact', speed: 15}
  };
  const words = o => {
      const {lines, wishes} = flightOutcome({...crash, ...o});
      return [...lines, ...wishes.map(w => w.wish + w.how)];
    },
    struck = {name: 'Swift / 03', speed: 58.7, parked: true, own: false};
  assert.match(words({craft: 'rocket'}).join(), /低いうちは、まっすぐ上へ/);
  for (const craft of ['aircraft', 'other'])
    for (const maxAltitude of [39, 2000])
      for (const flew of [true, false])
        for (const cause of ['impact', 'structural', 'scrape'])
          assert.doesNotMatch(
            words({craft, maxAltitude, flew, failure: {...crash.failure, cause}}).at(-1),
            /打ち上げ|発射台|パラシュート/
          );
  const parked = words({craft: 'aircraft', struck});
  assert.match(parked[0], /止めてあった「Swift \/ 03」に 秒速 59 m/);
  assert.match(parked.at(-1), /回収するか/);
  assert.match(words({craft: 'aircraft', struck: {...struck, parked: false}})[0], /飛んでいた機体「/);
  assert.match(words({craft: 'aircraft', struck: {...struck, own: true}}).at(-1), /速度を落としてから/);
  assert.match(
    words({craft: 'aircraft', struck, failure: {...crash.failure, cause: 'thermal'}})[0],
    /熱/,
    'a hit is no cause of a burn'
  );
});
