// The way back from a test flight: when the world before it can be had back, what of an old test makes room for the next,
// and which parts of the design a flight has cost.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {fleet} from '../dist/fleet.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {failureDetail, failureHistory, ownFirst} from '../dist/failure-feedback.js';
import {recordFailure} from '../dist/failure-events.js';
import {
  isTheTest,
  lostParts,
  noteSince,
  oldTests,
  placeOfPart,
  revertRefusal,
  tornOff
} from '../dist/test-flight.js';
import {launchWorld, retireWorldVessels} from '../dist/world-operations.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';

const empty = () => worldFromFlight(null, {universalTime: 0}),
  /** A departure as launch-ui.ts remembers it. */
  depart = (world, name, environment = 'land', kind = 'rocket') => {
    const design = {parts: preset(kind), name, environment, bay: 'vab'},
      next = launchWorld(world, design),
      flight = loadFlight(flightFromWorld(next)),
      last = {
        world,
        design,
        partIds: new Set(flight.parts.map(p => p.id)),
        origins: new Map(flight.parts.map((p, i) => [p.id, design.parts[i].id])),
        since: ''
      };
    return {world: next, flight, last};
  };

test('the world before a departure can be had back while the flight is that test, whatever is left of it', () => {
  const {flight, last} = depart(empty(), '試験機');
  try {
    assert.equal(revertRefusal(flight, last), '');
    flight.stageNext();
    for (let i = 0; i < 60; i++) flight.step(1 / 60);
    flight.stageNext();
    assert.ok(isTheTest(flight, last));
    // Its own pieces do not spoil it; another craft does, and the first reason stands.
    for (const v of fleet(flight)) noteSince(last, v.parts, 'x');
    assert.equal(revertRefusal(flight, last), '');
    noteSince(last, [{id: 'station'}], 'ステーションを操縦した');
    noteSince(last, [{id: 'other'}], 'あとの理由');
    assert.equal(revertRefusal(flight, last), 'ステーションを操縦した');
  } finally {
    flight.dispose();
  }
});
test('it says why not: after a reload, and after another departure', () => {
  const {flight, last} = depart(empty(), '一号', 'runway'),
    second = depart(empty(), '二号');
  try {
    assert.match(revertRefusal(flight, null), /開きなおした/);
    assert.match(revertRefusal(flight, second.last), /別の機体が出発した/);
    assert.equal(revertRefusal(null, last) === '', false);
  } finally {
    flight.dispose();
    second.flight.dispose();
  }
});
test('an old test on the pad is found with its pieces, and gone the next one departs', () => {
  const first = depart(empty(), '試験機');
  first.flight.dispose();
  let blockers = null;
  try {
    launchWorld(first.world, first.last.design);
  } catch (e) {
    assert.equal(e.code, 'launch_site_occupied');
    ({blockers} = e);
  }
  const ids = blockers.map(b => b.id),
    old = oldTests(first.world.vessels, ids, [first.last.partIds], () => true);
  assert.equal(old.length, 1);
  const {world} = retireWorldVessels(
    first.world,
    old.map(v => ({id: v.vesselId, mode: 'terminate'}))
  );
  assert.equal(launchWorld(world, first.last.design).vessels.length, 1);
});
test('a craft of another visit is no old test; of the same departure only what is still there goes', () => {
  const v = (id, ...parts) => ({vesselId: id, parts: parts.map(p => ({id: p}))}),
    launch = new Set(['a', 'b', 'c']),
    vessels = [v('pad', 'a'), v('wreck', 'b'), v('orbit', 'c'), v('station', 's')],
    near = x => x.vesselId !== 'orbit';
  assert.deepEqual(
    oldTests(vessels, ['pad'], [launch], near).map(x => x.vesselId),
    ['pad', 'wreck']
  );
  assert.equal(oldTests(vessels, ['station'], [launch], near), null);
  assert.equal(oldTests(vessels, ['pad', 'station'], [launch], near), null);
  assert.equal(oldTests(vessels, [], [launch], near), null);
});
test('what a flight has cost is told by the parts of the design', () => {
  const origins = new Map([
    ['f1', 'd1'],
    ['f2', 'd2'],
    ['f3', 'd3'],
    ['f4', 'd4']
  ]);
  assert.ok(
    tornOff('Tobi / 分裂 2') && tornOff('Tobi / 残骸 1') && !tornOff('Tobi / 分離 1') && !tornOff(null)
  );
  assert.deepEqual(
    lostParts(
      {
        failureEvents: [{partId: 'f1'}, {partId: 'f1'}, {partId: 'stranger'}],
        detached: [
          {vesselName: 'Tobi / 分裂 1', parts: [{id: 'f2'}], failureEvents: []},
          // Let go on purpose: only what broke of it counts.
          {vesselName: 'Tobi / 分離 1', parts: [{id: 'f3'}, {id: 'f4'}], failureEvents: [{partId: 'f4'}]}
        ]
      },
      origins
    ),
    ['d1', 'd4', 'd2']
  );
});
test('a part is named with its side, its number and what it hangs on', () => {
  const p = (id, x, parent, type) => ({id, type, p: [x, 0, 0], parent}),
    parts = [
      p('body', 0, null, '胴体'),
      p('l', 2, 'body', '翼'),
      p('r', -2, 'body', '翼'),
      p('l1', 3, 'l', '動翼'),
      p('l2', 4, 'l', '動翼')
    ],
    name = id => placeOfPart(id, parts, q => q.type);
  assert.equal(name('body'), '胴体');
  assert.equal(name('l'), '左の翼（胴体）');
  assert.equal(name('r'), '右の翼（胴体）');
  assert.equal(name('l2'), '左の動翼 2（翼）');
  assert.equal(name('gone'), null);
});
test('the record tells the flown craft first, and a torn-off piece apart from a dropped stage', () => {
  const {flight} = depart(empty(), '試験機');
  try {
    flight.stageNext();
    const piece = {
        failureEvents: [],
        detached: [],
        parts: [{type: 'finSmall'}],
        vesselName: '試験機 / 分裂 1'
      },
      stage = {failureEvents: [], detached: [], parts: [{type: 'tank'}], vesselName: '試験機 / 分離 1'},
      note = (v, i, time) => {
        const e = recordFailure(
          {...flight, failureEvents: [], universalTime: time},
          flight.parts[i],
          'impact',
          {speed: 9}
        );
        v.failureEvents.push(e);
      },
      f = {failureEvents: [], universalTime: 100, detached: [stage, piece], parts: [{type: 'capsule'}]};
    note(f, 0, 50);
    note(stage, 1, 90);
    note(piece, 2, 80);
    const told = ownFirst(failureHistory(f)).map(e => failureDetail(e, '左のフィン'));
    assert.match(told[0], /^UT 50\.0 · 左のフィン · 衝突で破損/);
    assert.match(told[1], /切り離した段：/);
    assert.match(told[2], /はずれた部分：/);
    assert.ok(saveFlight);
  } finally {
    flight.dispose();
  }
});
