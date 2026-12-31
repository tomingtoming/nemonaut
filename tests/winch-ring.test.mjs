// The hidden parts of a ship that parts in two and turns: the places of ring and frames, what would meet a cable, the sample.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import '../dist/examples.js';
import {PARTS, nodes, preset, spec} from '../dist/catalog.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {Flight, validateCraft} from '../dist/core.js';
import {dockVessels, undockVessel} from '../dist/docking.js';
import {exampleGroups} from '../dist/examples.js';
import {HIDDEN_PARTS, carriesLight} from '../dist/kompeito.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import {CABLE_ANGLES, CABLE_RADIUS, HINGE, WINCHES, crewSide, inTheWay} from '../dist/winch-ring.js';
import {fitWinch, showWinch, winchPieces} from '../dist/winch-show.js';

const gltf = file => {
  const data = readFileSync(new URL('../src/assets/parts/' + file, import.meta.url));
  return JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)));
};
/** A ship with a ring: a cabin of `long` metres over it, stores under it. */
function ship(long = 6, from = 'crew') {
  const c = new CraftBuilder('vab'),
    wide = round(3.75);
  if (from === 'crew') {
    const pod = c.root('capsuleWide', [0, 20, 0]),
      cabin = c.join(c.join(pod, body(1, round(1.25), wide)), body(long, wide, wide, {use: 'cabin'})),
      ring = c.join(cabin, 'winchRing'),
      stores = c.join(ring, body(3, wide, wide));
    return {c, cabin, ring, stores};
  }
  const stores = c.root(body(3, wide, wide), [0, 5, 0]),
    ring = c.join(stores, 'winchRing', {}, 0),
    cabin = c.join(ring, body(long, wide, wide, {use: 'cabin'}), {}, 0);
  return {c, cabin, ring, stores};
}
/** What is in the way in the finished craft (which stands lower than it was built). */
const caught = ({c, ring}) => {
  const parts = c.done();
  return inTheWay(
    parts,
    parts.find(p => p.id === ring.id)
  );
};
test('ring and frames are earned; a craft with them alone does not push with light', () => {
  for (const type of ['winchRing', 'thrustFrameThree', 'thrustFrameFour']) {
    assert.ok(HIDDEN_PARTS.has(type), type);
    assert.equal(carriesLight([{type}]), false);
  }
  assert.ok(carriesLight([{type: 'kompeitoTank'}]));
});
test('the model has its hinge, its yoke and its drums where the cables run', () => {
  for (const file of ['winchRing.glb', 'winchRing.lod1.glb']) {
    const {nodes: list} = gltf(file),
      at = name => list.find(n => n.name === name)?.translation;
    for (const name of ['Yoke', 'Upper']) assert.ok(Math.abs(at(name)[1] - HINGE) < 1e-6, name);
    for (const [i, a] of CABLE_ANGLES.entries()) {
      const [x, , z] = at('Drum' + i);
      assert.ok(Math.abs(Math.atan2(z, x) - Math.atan2(Math.sin(a), Math.cos(a))) < 1e-4);
      assert.ok(
        Math.abs(Math.hypot(x, z) + 0.15 - CABLE_RADIUS) < 1e-4,
        'the cable leaves the drum at its rim'
      );
    }
  }
});
test('the crew side is found whichever half the ship was begun with', () => {
  for (const from of ['crew', 'stores']) {
    const {c, cabin, ring, stores} = ship(6, from),
      ids = crewSide(c.done(), ring).map(p => p.id);
    assert.ok(ids.includes(cabin.id) && !ids.includes(stores.id) && !ids.includes(ring.id), from);
  }
});
test('a round hull of the ring’s width goes through, however long; what stands out into a cable does not', () => {
  for (const long of [2, 6, 14])
    for (const from of ['crew', 'stores']) {
      assert.deepEqual(caught(ship(long, from)), [], `${long} m`);
    }
  // A wing on the cabin's +Z side comes to lie, turned half round, where the cable at the back runs; on the other side it
  // stands in the open mouth of the yoke.
  for (const side of [1, -1]) {
    const {c, cabin, ring} = ship(),
      [wing] = c.mount(cabin, 'solarLarge', [0, cabin.p[1], 1.875 * side], [0, 0, side]);
    assert.deepEqual(caught({c, ring}), side > 0 ? [wing.id] : []);
  }
  // On the other half: well under the ring it may stand; reaching past it, it is met.
  const low = ship(),
    under = low.stores.p[1] - 1;
  low.c.mount(low.stores, 'solarLarge', [1.875, under, 0], [1, 0, 0], {copies: 'mirror'});
  assert.deepEqual(caught(low), []);
});
test('a frame has a node for its stack and one for each stack below, none of them touching', () => {
  for (const [type, count, top] of [
    ['thrustFrameThree', 3, 2.5],
    ['thrustFrameFour', 4, 3.75]
  ]) {
    const [head, ...feet] = nodes({type});
    assert.deepEqual(head.slice(3), [0, 1, 0]);
    assert.equal(PARTS[type].stackDiameters[0], top);
    assert.equal(feet.length, count);
    for (const [i, a] of feet.entries())
      for (const b of feet.slice(0, i)) assert.ok(Math.hypot(a[0] - b[0], a[2] - b[2]) > 2.5);
    const middle = feet.reduce((s, n) => [s[0] + n[0], s[1] + n[2]], [0, 0]);
    assert.ok(Math.hypot(...middle) < 1e-9, 'the push goes through the axis');
  }
});
test('yoke and plate move off, the plate turns, cables reach exactly from the winches to the yoke', () => {
  const o = new T.Group(),
    visual = new T.Group();
  for (const name of ['Yoke', 'Upper', 'Drum0', 'Drum1', 'Drum2']) {
    const g = new T.Group();
    g.name = name;
    visual.add(g);
  }
  o.add(visual);
  fitWinch(o, visual);
  const {yoke, upper, cables, jets, drums} = winchPieces(o);
  showWinch(o, {paid: 0, turn: 0, jets: 0});
  assert.equal(cables.visible, false);
  showWinch(o, {paid: 40, turn: Math.PI, jets: 1});
  o.updateMatrixWorld(true);
  assert.equal(yoke.position.y, HINGE + 40);
  assert.equal(yoke.rotation.x, 0, 'the yoke lies square to its cables');
  assert.equal(upper.rotation.x, Math.PI);
  const box = new T.Box3().setFromObject(cables);
  assert.ok(Math.abs(box.min.y) < 1e-6 && box.max.y > 40 && box.max.y < 40 + HINGE);
  assert.ok(drums.every(d => d.drum.quaternion.w !== 1));
  assert.equal(jets.filter(j => j.plume.visible).length, 4, 'a pair at each end');
  // The push of either pair turns the ship the same way: about +X.
  const torque = way => {
    showWinch(o, {paid: 40, turn: Math.PI, jets: way});
    o.updateMatrixWorld(true);
    return jets
      .filter(j => j.plume.visible)
      .map(({plume}) => {
        const at = plume.getWorldPosition(new T.Vector3()).sub(new T.Vector3(0, 20, 0)),
          push = new T.Vector3(0, 1, 0).applyQuaternion(plume.getWorldQuaternion(new T.Quaternion()));
        return at.cross(push).x;
      });
  };
  assert.ok(torque(1).every(x => x > 10));
  assert.ok(torque(-1).every(x => x < -10));
  showWinch(new T.Group(), {paid: 1, turn: 0, jets: 0});
});
test('the sample is a sound craft in two docked halves, whose crew part clears the cables; only the earned see it', () => {
  const parts = preset('light-ship');
  validateCraft({version: 1, parts});
  const ring = parts.find(p => spec(p).winch);
  assert.deepEqual(inTheWay(parts, ring), []);
  const ports = parts.filter(p => p.dockPartner);
  assert.equal(ports.length, 2);
  const [a, b] = ports.map(p =>
    new T.Vector3(0, spec(p).dockFace, 0).applyEuler(new T.Euler(...p.r)).add(new T.Vector3(...p.p))
  );
  assert.ok(a.distanceTo(b) < 1e-6, 'face to face');
  assert.equal(parts.filter(p => p.type === 'lightDrive').length, 3);
  const shown = exampleGroups.filter(g => g.keys.includes('light-ship'));
  assert.ok(shown.length === 1 && shown[0].earned);
  assert.equal(WINCHES.length, spec(ring).winch.cables);
});
test('its halves are craft that fly by themselves, and docked again they are the ship', () => {
  const whole = new Flight(preset('light-ship'), 'orbit'),
    count = whole.parts.length,
    port = whole.parts.find(p => p.dockPartner),
    partner = port.dockPartner;
  const f = undockVessel(whole, port.id),
    [other] = f.detached;
  for (const half of [f, other]) assert.ok(half.parts.some(p => spec(p).control));
  const ship = dockVessels(f, other, port.id, partner),
    ring = ship.parts.find(p => spec(p).winch);
  assert.equal(ship.parts.length, count);
  assert.deepEqual(inTheWay(ship.parts, ring), []);
  assert.ok(crewSide(ship.parts, ring).some(p => p.type === 'capsuleWide'));
  assert.ok(!crewSide(ship.parts, ring).some(p => p.type === 'lightDrive'));
  ship.dispose();
});
test('one drive put on a frame with symmetry puts one on every foot', () => {
  for (const [type, count] of [
    ['thrustFrameThree', '3'],
    ['thrustFrameFour', '4']
  ]) {
    const c = new CraftBuilder('vab'),
      frame = c.root(type, [0, 6, 0]),
      [x, y, z] = nodes(frame)[1],
      made = symmetricParts(
        c.parts,
        'kompeitoTank',
        {
          pos: new T.Vector3(x, 6 + y - spec({type: 'kompeitoTank'}).size[1] / 2, z),
          q: new T.Quaternion(),
          parent: frame.id,
          attachment: {mode: 'node', parentNode: 1, ownNode: 0}
        },
        count,
        'vab'
      );
    assert.deepEqual(made.map(p => p.attachment.parentNode).sort(), [1, 2, 3, 4].slice(0, +count));
  }
});
