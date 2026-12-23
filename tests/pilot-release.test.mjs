import test from 'node:test';
import assert from 'node:assert/strict';
import {DockingAutopilot} from '../dist/docking-autopilot.js';
import {preset} from '../dist/catalog.js';
import {worldFromFlight, flightFromWorld} from '../dist/world-save.js';
import {launchWorld} from '../dist/world-operations.js';
import {withRendezvousTarget} from '../dist/rendezvous-practice.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {recordWithoutPilots, savedDemo, stoppedPilots} from '../dist/pilot-release.js';

function tugNextToTarget() {
  return loadFlight(
    flightFromWorld(
      withRendezvousTarget(
        launchWorld(worldFromFlight(null), {parts: preset('orbital-tug'), environment: 'orbit', name: 'Tug'}),
        {close: true}
      )
    )
  );
}
test('a record taken while auto docking runs holds the settings from before the pilot, and the live flight is untouched', () => {
  const f = tugNextToTarget();
  try {
    f.sas = false;
    f.rcsEnabled = false;
    f.portTranslationEnabled = false;
    const pilot = new DockingAutopilot();
    pilot.start(f);
    for (let i = 0; i < 30; i++) pilot.step(f, 1 / 30);
    assert.equal(f.sasMode, 'dock', 'the pilot switched to docking settings');
    const holdQ = f.holdQ?.clone();
    const {record, stopped} = recordWithoutPilots(f, [pilot.release(), null], () => saveFlight(f));
    assert.deepEqual(stopped, ['自動ドッキング']);
    assert.equal(record.state.sas, false);
    assert.equal(record.rcsEnabled, false);
    assert.equal(record.portTranslationEnabled, false);
    assert.notEqual(record.sasMode, 'dock');
    assert.equal(f.sasMode, 'dock', 'the live flight keeps flying the pilot');
    assert.equal(f.rcsEnabled, true);
    assert.ok(holdQ && f.holdQ.equals(holdQ));
    assert.equal(pilot.active, true);
  } finally {
    f.dispose();
  }
});
test('a pilot of another vessel and an idle pilot leave the record as it is', () => {
  const f = tugNextToTarget();
  try {
    const before = JSON.stringify(saveFlight(f));
    const idle = new DockingAutopilot();
    const {record, stopped} = recordWithoutPilots(
      f,
      [idle.release(), {name: 'x', owner: f.navigationTarget, settings: {sas: !f.sas}}],
      () => saveFlight(f)
    );
    assert.deepEqual(stopped, []);
    assert.equal(JSON.stringify(record), before);
  } finally {
    f.dispose();
  }
});
test('the names of stopped pilots survive the parked world and are read defensively', () => {
  const f = tugNextToTarget();
  try {
    const record = saveFlight(f, {name: 'Tug', stoppedPilots: ['自動ドッキング']});
    const world = worldFromFlight(record);
    assert.deepEqual(stoppedPilots(flightFromWorld(world).meta), ['自動ドッキング']);
    const other = world.vessels.find(v => v.vesselId !== world.activeVesselId);
    assert.deepEqual(
      stoppedPilots(flightFromWorld(world, {activeVesselId: other.vesselId})?.meta),
      [],
      'resuming another vessel does not report the parked vessel’s pilots'
    );
    assert.deepEqual(stoppedPilots({stoppedPilots: 'x'}), []);
    assert.deepEqual(stoppedPilots({stoppedPilots: [1, 'a'.repeat(40)]}), ['a'.repeat(24)]);
    assert.deepEqual(stoppedPilots(undefined), []);
  } finally {
    f.dispose();
  }
});

test("a save during the automatic burn keeps the player's own choice for the plan's cut-off", () => {
  const f = loadFlight(
    flightFromWorld(
      launchWorld(worldFromFlight(null), {parts: preset('rocket'), environment: 'orbit', name: 'R'})
    )
  );
  try {
    const release = {name: '自動噴射', owner: f, settings: {throttle: 0}, stopAtTarget: false},
      taken = () => recordWithoutPilots(f, [release], () => f.maneuver.stopAtTarget).record;
    f.maneuver = {stopAtTarget: true};
    assert.equal(taken(), false, 'the pilot armed it, not the player');
    assert.equal(f.maneuver.stopAtTarget, true, 'the live burn stays armed');
    release.stopAtTarget = true;
    assert.equal(taken(), true, 'the player had armed it');
  } finally {
    f.maneuver = null;
    f.dispose();
  }
});
test('a save of the removed demonstrations names the autopilot that takes over; anything else names none', () => {
  assert.equal(savedDemo({pilot: {kind: 'return', done: false, released: true}}), '自動着陸');
  assert.equal(savedDemo({pilot: {kind: 'launch', done: false, released: false}}), '自動投入');
  for (const pilot of [null, undefined, 7, 'return', {}, {kind: 'x'}, {kind: 'return', done: true}])
    assert.equal(savedDemo({pilot}), '');
  assert.equal(savedDemo(undefined), '');
});
