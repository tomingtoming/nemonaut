import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {preset} from '../dist/catalog.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {flightFromWorld, validateWorld, worldFromFlight} from '../dist/world-save.js';
import {
  launchWorld,
  retireWorldVessel,
  retireWorldVessels,
  worldTrackingList
} from '../dist/world-operations.js';
import {cleanupCounts, cleanupOf, namesLine, picked, pressRow} from '../dist/cleanup-choice.js';

/** A crewed craft in control in orbit with two dropped pieces, a probe in orbit, a crewed jet and a probe rover on the ground. */
function busyWorld() {
  let world = worldFromFlight(null, {universalTime: 1000});
  const go = (craft, name, environment) =>
    (world = launchWorld(world, {parts: preset(craft), name, environment}));
  const run = work => {
    const f = loadFlight(flightFromWorld(world));
    work(f);
    world = worldFromFlight(saveFlight(f, {name: f.vesselName, worldHistory: world.history}));
    f.dispose();
  };
  go('sport-jet', 'Jet', 'runway');
  go('rover', 'Rover', 'land');
  run(f => {
    for (let i = 0; i < 600; i++) f.step(1 / 60);
  });
  go('orbital-tug', 'Tug', 'orbit');
  go('returner', 'Flown', 'orbit');
  run(f => {
    f.stageNext();
    f.stageNext();
    f.throttle = 0;
    f.step(1 / 60);
  });
  return world;
}
const world = busyWorld(),
  rows = worldTrackingList(world),
  named = ids => rows.filter(r => ids.includes(r.id)).map(r => r.vesselName);

test('The quick picks leave out the craft in control, except all, and take crewed craft', () => {
  assert.deepEqual(named(picked(rows, 'all')).length, rows.length);
  assert.ok(named(picked(rows, 'debris')).every(n => /分離/.test(n)));
  assert.ok(picked(rows, 'debris').length > 0);
  for (const pick of ['debris', 'landed', 'orbit'])
    for (const id of picked(rows, pick)) {
      const row = rows.find(r => r.id === id);
      assert.ok(!row.active, pick + ' takes ' + row.vesselName);
    }
  assert.deepEqual(named(picked(rows, 'landed')).sort(), ['Jet', 'Rover']);
  assert.deepEqual(named(picked(rows, 'orbit')), ['Tug']);
  // None is in two of the three.
  const three = ['debris', 'landed', 'orbit'].flatMap(p => picked(rows, p));
  assert.equal(new Set(three).size, three.length);
  const crewed = rows.filter(r => r.crewed).map(r => r.vesselName);
  assert.ok(crewed.includes('Jet') && crewed.includes('Flown'));
  assert.ok(!crewed.includes('Tug'));
});
test('A wreck is debris and has nobody aboard', () => {
  const wreck = {...rows.find(r => r.vesselName === 'Jet'), id: 'w', controllable: false, crewed: false};
  assert.deepEqual(picked([wreck], 'debris'), ['w']);
  assert.deepEqual(picked([wreck], 'landed'), []);
});
test('Shift takes the run from the last row, also to let go of it', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual([...pressRow(new Set(), ids, 1, true, null)], ['b']);
  assert.deepEqual([...pressRow(new Set(['b']), ids, 3, true, 1)], ['b', 'c', 'd']);
  assert.deepEqual([...pressRow(new Set(ids), ids, 0, false, 2)], ['d', 'e']);
});
test('The question has the numbers and names whoever is at stake', () => {
  const plan = cleanupOf(rows, new Set(rows.map(r => r.id)));
  assert.equal(plan.recovered + plan.removed, rows.length);
  assert.ok(plan.recovered >= 1 && plan.removed >= 1);
  assert.deepEqual(plan.active, ['Flown']);
  assert.ok(plan.crewed.includes('Jet') && !plan.crewed.includes('Flown'));
  assert.equal(namesLine('有人の機体', ['A', 'B']), '有人の機体：A、B');
  assert.equal(namesLine('有人の機体', [...'ABCDEFG']), '有人の機体 7機：A、B、C、D、E、ほか2機');
  assert.equal(cleanupCounts({recovered: 3, removed: 12}), '回収 3機・片づけ 12機');
  assert.equal(cleanupCounts({recovered: 0, removed: 12}), '片づけ 12機');
  assert.equal(cleanupCounts({recovered: 0, removed: 0}), '');
});
test('Many in one step leave the very world that one after the other leaves', () => {
  const plan = cleanupOf(rows, new Set(rows.filter(r => r.vesselName !== 'Tug').map(r => r.id))),
    before = structuredClone(world),
    {world: once, removed} = retireWorldVessels(world, plan.items);
  let each = world;
  for (const {id, mode} of plan.items) each = retireWorldVessel(each, id, mode).world;
  assert.deepEqual(world, before);
  const plain = w => ({...w, history: w.history.map(e => ({...e, id: ''}))});
  assert.equal(JSON.stringify(plain(once)), JSON.stringify(plain(each)));
  assert.deepEqual(
    once.vessels.map(v => v.vesselName),
    ['Tug']
  );
  assert.equal(once.history.length, world.history.length + plan.items.length);
  assert.deepEqual(
    once.history.slice(-plan.items.length).map(e => [e.type, e.vesselId]),
    plan.items.map(i => [i.mode, i.id])
  );
  assert.deepEqual(
    removed.map(r => r.vesselId),
    plan.items.map(i => i.id)
  );
  assert.equal(JSON.stringify(validateWorld(JSON.parse(JSON.stringify(once)))), JSON.stringify(once));
});
test('Everything can go, and one that cannot be done stops all of it', () => {
  const all = cleanupOf(rows, new Set(rows.map(r => r.id)));
  const {world: empty} = retireWorldVessels(world, all.items);
  assert.equal(empty.vessels.length, 0);
  assert.equal(empty.activeVesselId, null);
  const flying = rows.find(r => r.vesselName === 'Tug').id;
  assert.throws(() => retireWorldVessels(world, [...all.items.slice(0, 1), {id: flying, mode: 'recover'}]));
  assert.throws(() => retireWorldVessels(world, [all.items[0], all.items[0]]));
  assert.equal(world.vessels.length, rows.length);
});
