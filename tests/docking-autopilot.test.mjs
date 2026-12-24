import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {DockingAutopilot, segmentClear} from '../dist/docking-autopilot.js';
import {preset} from '../dist/catalog.js';
import {worldFromFlight, flightFromWorld} from '../dist/world-save.js';
import {launchWorld} from '../dist/world-operations.js';
import {withRendezvousTarget} from '../dist/rendezvous-practice.js';
import {loadFlight} from '../dist/flight-save.js';
import {WorldRuntime} from '../dist/world-runtime.js';
import {portGuidance} from '../dist/port-navigation.js';
import {dockingStatus, dockVessels, DOCK_LIMITS} from '../dist/docking.js';
import {VESSEL_COLLISION} from '../dist/vessel-collision.js';
import '../dist/practice-craft.js';

// Orbital tug next to its target; the own port is moved to (axial, horizontal, vertical) in the
// target port frame, keeping the tug's attitude.
function fixture(axial, horizontal, vertical = 0) {
  const f = loadFlight(
    flightFromWorld(
      withRendezvousTarget(
        launchWorld(worldFromFlight(null), {
          parts: preset('space-tug'),
          environment: 'orbit',
          name: 'Auto dock'
        }),
        {close: true}
      )
    )
  );
  const nav = portGuidance(f, f.dockingPorts.own, f.navigationTarget, f.dockingPorts.target);
  const goal = nav.target.position
    .clone()
    .addScaledVector(nav.outward, axial)
    .addScaledVector(nav.right, horizontal)
    .addScaledVector(nav.top, vertical);
  f.pos.add(goal.sub(nav.own.position));
  return f;
}
function fly(f, limit = 1800) {
  const pilot = new DockingAutopilot(),
    runtime = new WorldRuntime(f),
    contacts = [],
    states = new Set();
  VESSEL_COLLISION.onContact = e => contacts.push(e);
  try {
    const target = f.navigationTarget,
      ports = {...f.dockingPorts};
    pilot.start(f);
    for (let i = 0; i < limit * 120 && pilot.active && pilot.state !== 'docking'; i++) {
      const input = pilot.step(f, 1 / 120);
      states.add(pilot.state);
      assert.ok(Object.values(input).every(v => Number.isFinite(v) && Math.abs(v) <= 1));
      runtime.replace(f);
      runtime.step(1 / 120, input);
    }
    return {
      pilot,
      target,
      ports,
      contacts,
      states,
      status: dockingStatus(f, ports.own, target, ports.target)
    };
  } finally {
    VESSEL_COLLISION.onContact = null;
  }
}
for (const [name, axial, horizontal, vertical] of [
  ['in front', 30, 0, 0],
  ['25 m to the side', 10, 25, 0],
  ['behind the target', -15, 3, 2]
])
  test('automatic docking from ' + name + ' reaches the docking condition without touching the target', t => {
    const f = fixture(axial, horizontal, vertical);
    try {
      const r = fly(f);
      assert.equal(r.pilot.state, 'docking', r.pilot.message);
      assert.ok(r.status.ready, JSON.stringify(r.status));
      assert.equal(
        r.contacts.length,
        0,
        'never touches the target outside the facing ports: ' + JSON.stringify(r.contacts.slice(0, 2))
      );
      assert.ok(
        r.status.speed <= DOCK_LIMITS.speed && r.pilot.peak.speed <= 1.5,
        'gentle: ' + r.pilot.peak.speed
      );
      if (axial < 0 || horizontal > 10) assert.ok(r.states.has('routing'), 'moved around the target');
      t.diagnostic(
        JSON.stringify({
          time: +r.pilot.elapsed.toFixed(1),
          peak: +r.pilot.peak.speed.toFixed(2),
          states: [...r.states]
        })
      );
      const docked = dockVessels(f, r.target, r.ports.own, r.ports.target);
      assert.equal(docked.parts.length, 32);
      docked.dispose();
    } catch (e) {
      f.dispose();
      throw e;
    }
  });
test('manual piloting settings cancel the autopilot and restore the previous settings', () => {
  const f = fixture(30, 0);
  try {
    f.sas = false;
    f.rcsEnabled = false;
    const pilot = new DockingAutopilot(),
      runtime = new WorldRuntime(f);
    pilot.start(f);
    for (let i = 0; i < 240; i++) {
      runtime.replace(f);
      runtime.step(1 / 120, pilot.step(f, 1 / 120));
    }
    assert.equal(pilot.active, true);
    f.sasMode = 'hold';
    pilot.step(f, 1 / 120);
    assert.equal(pilot.state, 'cancelled');
    assert.equal(f.sasMode, 'hold', 'the pilot keeps the change the player made');
    assert.equal(f.rcsEnabled, false, 'other settings return to before');
  } finally {
    f.dispose();
  }
});
test('a completed automatic docking leaves RCS as it was before the autopilot switched it on', () => {
  for (const before of [false, true]) {
    const f = fixture(30, 0);
    let docked = null;
    try {
      f.rcsEnabled = before;
      const r = fly(f);
      assert.equal(r.pilot.state, 'docking', r.pilot.message);
      assert.equal(f.rcsEnabled, true, 'the autopilot flies on RCS');
      docked = dockVessels(f, r.target, r.ports.own, r.ports.target);
      assert.equal(docked.rcsEnabled, true, 'the coupled vessel copies the owner');
      r.pilot.step(docked, 1 / 120);
      assert.equal(r.pilot.state, 'complete');
      assert.equal(docked.rcsEnabled, before);
    } finally {
      (docked ?? f).dispose();
    }
  }
});
test('started with the ports already within the docking condition, the autopilot waits for the coupling', () => {
  // Found by the round-3 monkey: right after an undock the ports still meet the docking condition. The
  // first step saw the condition and returned before switching to the docking settings; the next step,
  // before the docking wait coupled the vessels, read the untouched settings as a manual change and
  // cancelled with "操縦設定の変更" although the vessels then docked.
  const f = fixture(0.05, 0);
  let docked = null;
  try {
    f.sas = true;
    f.sasMode = 'hold';
    f.rcsEnabled = false;
    const ports = {...f.dockingPorts},
      target = f.navigationTarget;
    assert.ok(dockingStatus(f, ports.own, target, ports.target).ready, 'fixture starts within the condition');
    const pilot = new DockingAutopilot();
    pilot.start(f);
    for (let i = 0; i < 3; i++) pilot.step(f, 1 / 120);
    assert.equal(pilot.state, 'docking', pilot.message);
    assert.equal(pilot.active, true);
    docked = dockVessels(f, target, ports.own, ports.target);
    pilot.step(docked, 1 / 120);
    assert.equal(pilot.state, 'complete');
    assert.equal(docked.rcsEnabled, false, 'RCS stays as the player left it');
    assert.equal(docked.sasMode, 'hold');
  } finally {
    (docked ?? f).dispose();
  }
});
test('clearing the autopilot when the flight ends restores the settings and leaves it idle', () => {
  const f = fixture(30, 0);
  try {
    f.sas = false;
    f.rcsEnabled = false;
    const pilot = new DockingAutopilot();
    pilot.start(f);
    for (let i = 0; i < 30; i++) pilot.step(f, 1 / 30);
    assert.equal(f.rcsEnabled, true, 'the pilot switched RCS on');
    pilot.clear();
    assert.equal(pilot.active, false);
    assert.equal(pilot.state, 'idle', 'no cancellation message carries over to the next flight');
    assert.equal(f.sas, false);
    assert.equal(f.rcsEnabled, false);
  } finally {
    f.dispose();
  }
});
test('start refuses unsafe conditions', () => {
  const f = fixture(30, 0);
  try {
    f.throttle = 0.5;
    assert.throws(() => new DockingAutopilot().start(f), /主エンジン/);
    f.throttle = 0;
    f.vel.add(new T.Vector3(3, 0, 0));
    assert.throws(() => new DockingAutopilot().start(f), /1 m\/s/);
  } finally {
    f.dispose();
  }
});
test('the straight-segment clearance check', () => {
  const c = new T.Vector3();
  assert.equal(segmentClear(new T.Vector3(-10, 0, 0), new T.Vector3(10, 0, 0), c, 5), false);
  assert.equal(segmentClear(new T.Vector3(-10, 6, 0), new T.Vector3(10, 6, 0), c, 5), true);
});
