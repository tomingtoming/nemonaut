// What the tracking station says of each craft, and how its list is laid out.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {fleet} from '../dist/fleet.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';
import {launchWorld, worldTrackingList} from '../dist/world-operations.js';
import {
  STATES,
  answers,
  groupRows,
  holdWords,
  isDebris,
  kindWord,
  nextEvent,
  roughly,
  whereWords
} from '../dist/station-rows.js';

let world = worldFromFlight(null, {universalTime: 1000});
const go = (craft, name, environment) =>
    (world = launchWorld(world, {parts: preset(craft), name, environment})),
  run = work => {
    const f = loadFlight(flightFromWorld(world));
    work(f);
    world = worldFromFlight(saveFlight(f, {name: f.vesselName, worldHistory: world.history}));
    f.dispose();
  };
go('sport-jet', 'Jet', 'runway');
go('research-ship', 'Ship', 'water');
go('scout-rover', 'Rover', 'moon-surface');
run(f => {
  for (let i = 0; i < 720; i++) f.step(1 / 60);
});
go('space-tug', 'Survey', 'moon-orbit');
go('returner', 'Flown', 'orbit');
run(f => {
  f.stageNext();
  f.stageNext();
  f.throttle = 0;
  f.step(1 / 60);
});
const rows = worldTrackingList(world, {includeOrbit: true}),
  row = name => rows.find(r => r.vesselName === name),
  word = r => STATES[r.state][0];

test('A craft is said to be where it is: a ship that floats does not fly', () => {
  assert.equal(word(row('Jet')), '着地');
  assert.equal(word(row('Ship')), '着水');
  assert.equal(word(row('Rover')), '着地');
  assert.equal(word(row('Survey')), '周回軌道');
  assert.deepEqual(
    ['Jet', 'Ship', 'Rover', 'Survey'].map(n => kindWord(row(n))),
    ['飛行機', '船', '探査車', '宇宙船']
  );
  assert.equal(row('Rover').bodyName, 'モナカ');
});
test('A path that ends in the air or in the ground falls, one that can be flown in the air flies', () => {
  const f = loadFlight(flightFromWorld(world)),
    lowered = name => {
      const v = fleet(f).find(x => x.vesselName === name);
      v.vel.multiplyScalar(0.8);
      v.orbit = null;
    };
  lowered('Flown');
  const fallen = worldTrackingList(worldFromFlight(saveFlight(f, {name: 'Flown'})), {
    includeOrbit: true
  }).find(r => r.vesselName === 'Flown');
  f.dispose();
  assert.equal(word(fallen), '落ちていく');
  assert.match(nextEvent(fallen).text, /^大気まで \d+(秒|分)$/);
});
test('The next event is told at a glance, a missed burn as missed', () => {
  assert.deepEqual([roughly(59), roughly(3599), roughly(33 * 3600 + 1113)], ['59秒', '59分', '33時間']);
  assert.match(roughly(50 * 3600), /^8日 2時間$/);
  const flies = {state: 'orbit', arrival: null, universalTime: 100},
    burn = {time: 100 + 33 * 3600 + 5, overdue: false};
  assert.deepEqual(nextEvent({...flies, pendingBurns: [burn]}), {text: '噴射まで 33時間', late: false});
  assert.equal(nextEvent({...flies, pendingBurns: [{...burn, overdue: true}]}).late, true);
  assert.equal(nextEvent({...flies, pendingBurns: []}), null);
});
test('How high it goes is one number for a circle and two for an ellipse', () => {
  const at = {state: 'orbit', place: '', altitude: 90000};
  assert.equal(whereWords({...at, periapsis: 89500, apoapsis: 90500}), '高度 90.0 km');
  assert.equal(whereWords({...at, periapsis: 80000, apoapsis: 240000}), '高度 80–240 km');
});
test('The list goes by body from home outward, the craft in control first, debris apart', () => {
  const groups = groupRows(rows);
  assert.deepEqual(
    groups.map(g => g.name),
    ['ラムネ', 'モナカ']
  );
  assert.equal(groups[0].craft[0].vesselName, 'Flown');
  assert.ok(groups[0].debris.length > 0 && groups[0].debris.every(isDebris));
  assert.ok(groups.every(g => !g.craft.some(isDebris)));
  assert.equal(
    groups.reduce((n, g) => n + g.craft.length + g.debris.length, 0),
    rows.length
  );
});
test('The search takes names, kinds, bodies and states, every word of it', () => {
  assert.ok(answers(row('Rover'), 'rov'));
  assert.ok(answers(row('Rover'), 'モナカ 着地'));
  assert.ok(!answers(row('Rover'), 'モナカ 周回'));
  assert.deepEqual(
    groupRows(rows, '着水').flatMap(g => g.craft.map(r => r.vesselName)),
    ['Ship']
  );
  assert.deepEqual(groupRows(rows, 'xyz'), []);
});
test('A craft beside the flown one whose engine runs holds the time warp and says why; far off it does not', () => {
  assert.deepEqual(
    rows.filter(r => r.holds && !isDebris(r)).map(r => r.vesselName),
    []
  );
  const f = loadFlight(flightFromWorld(world)),
    tug = fleet(f).find(v => v.vesselName === 'Survey'),
    words = () =>
      holdWords(
        worldTrackingList(worldFromFlight(saveFlight(f, {name: 'Flown'})), {includeOrbit: true}).find(
          r => r.vesselName === 'Survey'
        )
      );
  for (let i = 0; i < 4; i++) tug.stageNext();
  tug.throttle = 1;
  // (Far from the flown craft its engine is shut as soon as time runs fast.)
  assert.equal(words() || null, null);
  tug.vel.copy(f.vel);
  tug.pos.copy(f.pos).addScaledVector(f.vel.clone().normalize(), 3000);
  assert.equal(words(), 'エンジンかモーターが動いている');
  f.dispose();
});
