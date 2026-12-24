import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {part, spec, nodes, nodePoint} from '../dist/catalog.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {
  closedEnd,
  fitBody,
  fitShell,
  limitCut,
  limitShape,
  sectionAt,
  withEnd,
  wrapEngine
} from '../dist/shape-fit.js';
import {followers, jointOf, neighbourAt, withJoint} from '../dist/shape-neighbours.js';
import {withStation} from '../dist/shape.js';
import {stationAt} from '../dist/shape-skin.js';
import {roomForSection, withSection} from '../dist/shape-fit.js';
import {assertShape, normalizeShape, shapeKey} from '../dist/shape.js';
import {freeStretch, keepLead, leadOf, newCut} from '../dist/shape-panel.js';
import {partName} from '../dist/shape-names.js';
import {completeShapes, reshape} from '../dist/reshape.js';
import {standing} from '../dist/smart-snap.js';

const card = id => SHAPE_CARDS.find(c => c.id === id),
  round = d => ({w: d, h: d, n: 2}),
  close = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) < by, a + ' ' + b);

test('every card is a sound part with a name, and flies what it says', () => {
  for (const c of SHAPE_CARDS) {
    assert.doesNotThrow(() => assertShape(c.shape), c.id);
    assert.equal(shapeKey(normalizeShape(c.shape)), shapeKey(c.shape), c.id + ' is in canonical form');
    const d = spec({type: c.type, shape: c.shape});
    // (A blister is less than a kilogram of glass fibre.)
    assert.ok(d.mass > 0.5 && d.mass < 20000, c.id);
    assert.ok(partName({type: c.type, shape: c.shape}).length > 1);
  }
  assert.ok(spec({type: 'shapedBody', shape: card('tank').shape}).fuel > 1000);
});
test('a body in the hand takes the section it is held to and keeps its proportions', () => {
  for (const [id, end] of [
    ['tank', 'front'],
    ['nose', 'rear'],
    ['tail', 'front'],
    ['deck', 'rear'],
    ['adapter', 'front']
  ]) {
    const {shape} = card(id);
    for (const to of [round(2.5), round(0.625), {w: 1.8, h: 1.4, n: 3}, round(6)]) {
      const fit = normalizeShape(fitBody(shape, end, to));
      assert.doesNotThrow(() => assertShape(fit), id + JSON.stringify(to));
      close(fit[end].w, to.w, 1e-3);
      close(fit[end].h, to.h, 1e-3);
      assert.ok(fit.length > shape.length === to.w * to.h > shape[end].w * shape[end].h, id);
    }
  }
  const tank = fitBody(card('tank').shape, 'front', round(2.5));
  assert.deepEqual([tank.length, tank.rear.w], [4, 2.5], 'as the stock 2.5 m tank');
});
test('stock parts and shaped ones offer their sections, a closed end none', () => {
  assert.deepEqual(sectionAt(part('tankLarge'), 0), round(2.5));
  assert.equal(sectionAt(part('wing'), 0), null);
  const nose = {type: 'shapedBody', shape: card('nose').shape};
  assert.equal(closedEnd(nose, 0), true);
  assert.equal(closedEnd(nose, 1), false);
  assert.equal(sectionAt(nose, 0), null);
});
test('whatever a hand asks for comes back within the limits', () => {
  const wild = [
    {...card('nose').shape, front: round(40), length: 0.01},
    {...card('tail').shape, rear: {w: 0.01, h: 9, n: 99}, shift: [50, -50]},
    {...card('wing').shape, span: 300, root: 0.01, tip: 90, sweep: 3, thick: [1, 0], camber: 1, fillet: -1}
  ];
  for (const s of wild) assert.doesNotThrow(() => assertShape(limitShape(s)), JSON.stringify(s));
  const grown = withEnd(card('nose').shape, 'front', round(2.5));
  close(grown.caps.front.length, 2 * card('nose').shape.caps.front.length);
});
test('a control surface keeps clear of its neighbours and finds the free stretch', () => {
  const wing = card('wing').shape,
    [flap, aileron] = wing.cuts;
  const wide = limitCut(wing, {...flap, to: 0.9});
  close(wide.to, aileron.from);
  assert.equal(freeStretch(wing), null);
  const bare = {...wing, cuts: [flap]},
    free = freeStretch(bare);
  assert.ok(free.from > flap.to && free.to > 0.9);
  const level = {r: [Math.PI / 2, 0, 0]},
    standing = {r: [Math.PI / 2, 0, Math.PI / 2]},
    cut = newCut(level, bare, free.from, free.to);
  assert.equal(cut.role, 'aileron');
  assert.notEqual(cut.key, flap.key);
  assert.equal(newCut(level, {...wing, cuts: []}, 0.05, 0.4).role, 'flap');
  const stands = new T.Vector3(1, 0, 0).applyEuler(new T.Euler(...standing.r));
  if (Math.abs(stands.y) > 0.9) assert.equal(newCut(standing, {...wing, cuts: []}, 0.05, 0.4).role, 'rudder');
});
test('a longer wing keeps the sweep of its leading edge', () => {
  const wing = card('wing').shape,
    longer = keepLead(wing, {span: 6});
  close(leadOf(longer), leadOf(wing), 1e-3);
  assert.equal(longer.span, 6);
});
/** Three bodies in line and a wing on the middle one. */
function hull() {
  const lying = [Math.PI / 2, Math.PI, 0],
    make = (id, shape, z, parent, extra) => ({
      id,
      type: 'shapedBody',
      p: [0, 2, z],
      r: lying,
      parent,
      stage: 0,
      shape,
      ...extra
    }),
    joint = {attachment: {mode: 'node', parentNode: 1, ownNode: 0}},
    straight = card('tank').shape;
  return completeShapes([
    make('a', straight, 0, null),
    make('b', straight, -2, 'a', joint),
    make('c', straight, -4, 'b', joint)
  ]);
}
test('the neighbours of a flush body come along at the joint, one that stood apart does not', () => {
  const before = hull(),
    b = before.find(p => p.id === 'b');
  assert.equal(neighbourAt(before, b, 'front').part.id, 'a');
  assert.equal(neighbourAt(before, b, 'rear').part.id, 'c');
  const wide = withEnd(b.shape, 'rear', {w: 2, h: 1.6, n: 3}),
    after = reshape(before, 'b', wide, {also: followers(before, 'b', wide)}),
    c = after.find(p => p.id === 'c');
  assert.deepEqual(c.shape.front, {w: 2, h: 1.6, n: 3});
  assert.equal(c.shape.rear.w, 1.25);
  assert.ok(c.shape.slope.front, 'and runs on smoothly');
  const joint = p =>
    new T.Vector3(...nodePoint(nodes(p)[0])).applyEuler(new T.Euler(...p.r)).add(new T.Vector3(...p.p));
  close(joint(c).z, -3);
});
test('a wing on a body that widens stays level with its chord along the flight', () => {
  const craft = hull(),
    shape = card('wing').shape,
    withWing = completeShapes([
      ...craft,
      {
        id: 'w',
        type: 'shapedWing',
        p: [0.625 + shape.span / 2, 2, -2],
        r: [Math.PI / 2, 0, 0],
        parent: 'b',
        stage: 0,
        attachment: {mode: 'surface'},
        shape
      }
    ]),
    b = withWing.find(p => p.id === 'b'),
    after = reshape(withWing, 'b', withEnd(b.shape, 'rear', round(2.4))),
    chord = new T.Vector3(0, 1, 0).applyEuler(new T.Euler(...after.find(p => p.id === 'w').r));
  close(chord.z, 1, 1e-9);
  assert.ok(after.find(p => p.id === 'w').p[0] > withWing.find(p => p.id === 'w').p[0], 'out with the skin');
});
test('a fin put beside the crest of a lying body stands up, leaning out a little; on the side it is left alone', () => {
  const axis = new T.Vector3(0, 0, -1),
    at = deg => new T.Vector3(Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180), 0),
    lean = deg =>
      (at(deg)
        .applyQuaternion(standing(at(deg), axis))
        .angleTo(at(0)) *
        180) /
      Math.PI;
  for (const deg of [30, 45, 60, -45]) assert.ok(Math.abs(lean(deg) - 18) < 1e-6, String(deg));
  assert.equal(standing(at(10), axis), null);
  assert.equal(standing(at(85), axis), null);
  assert.equal(standing(new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0)), null, 'a rocket on end');
  const tip = standing(at(90), axis, true);
  assert.ok(tip && Math.abs(at(90).applyQuaternion(tip).angleTo(at(18))) < 1e-6, 'a winglet');
  // Under the body it hangs down.
  assert.ok(
    Math.abs(
      at(140)
        .applyQuaternion(standing(at(140), axis))
        .angleTo(at(180)) -
        (18 * Math.PI) / 180
    ) < 1e-9
  );
});

test('a shell never leaves its limits, whatever a hand does to it', () => {
  const shells = SHAPE_CARDS.map(c => c.shape).filter(s => s.kind === 'shell');
  assert.equal(shells.length, 3);
  for (const shell of shells)
    for (const length of [0, 0.4, 3, 90])
      for (const inset of [-1, 0.2, 50])
        for (const w of [0.1, 1.25, 40]) {
          assertShape(limitShape({...shell, length, inset}));
          for (const end of ['front', 'rear']) {
            assertShape(limitShape(withEnd({...shell, length, inset}, end, {w, h: w * 0.8, n: 3})));
            if (w > 1 && w < 9) assertShape(limitShape(fitShell(shell, end, {w, h: w, n: 2})));
          }
        }
});
test('an interstage under an engine reaches up round it to the stage above', () => {
  const {shape} = SHAPE_CARDS.find(c => c.id === 'interstage'),
    worn = limitShape(wrapEngine(shape, {w: 2.5, h: 2.5, n: 2}, 1.8));
  assertShape(worn);
  assert.equal(worn.front.w, 2.5);
  assert.ok(Math.abs(worn.inset - 1.8) < 1e-6);
  assert.ok(worn.length > 1.8);
});
test('a hold and an intake keep their openings inside the body', () => {
  const card = id => SHAPE_CARDS.find(c => c.id === id).shape;
  assertShape(limitShape({...card('bay'), bay: {from: -1, to: 0.1, half: 9}}));
  assertShape(limitShape({...card('trunk'), intake: {rake: -7}}));
  assert.ok(closedEnd({type: 'shapedBody', shape: card('trunk')}, 0), 'nothing stands in the mouth');
});
test('middle sections stay in order and within limits, and grow with the ends', () => {
  const card = id => SHAPE_CARDS.find(c => c.id === id).shape,
    base = withStation(withStation(card('fuselage'), stationAt(card('fuselage'), 0.5)), {
      ...stationAt(card('fuselage'), 0.8),
      w: 0.9
    });
  assertShape(limitShape(base));
  // Pulled past its neighbour, off the end, too large, far aside: still a shape.
  for (const change of [{at: 0.79}, {at: 3}, {at: -1}, {w: 50}, {h: 0.01}, {shift: [9, -9]}])
    for (const i of [0, 1]) assertShape(limitShape(withSection(base, i, change)));
  const wide = fitBody(base, 'rear', {w: base.rear.w * 2, h: base.rear.h * 2, n: 2});
  assert.ok(Math.abs(wide.sections[1].w - 1.8) < 1e-6, 'the whole body is twice as wide');
  const front = withEnd(base, 'front', {...base.front, w: base.front.w * 2});
  assert.ok(Math.abs(front.sections[0].w / base.sections[0].w - 1.5) < 1e-6, 'halfway, half of the growth');
  assert.equal(front.rear.w, base.rear.w);
  assert.ok(Math.abs(roomForSection(card('tank')) - 0.5) < 1e-9);
  let full = card('tank');
  while (roomForSection(full) !== null) full = withStation(full, stationAt(full, roomForSection(full)));
  assertShape(limitShape(full));
  assert.ok(full.sections.length <= 6);
});
test('nothing joins the front of a bow, a propeller or an escape tower; their other end is open', () => {
  for (const type of ['bowSonar', 'bowResearch', 'airscrewSmall', 'escapeTower']) {
    assert.equal(closedEnd({type}, 0), true, type);
    assert.equal(closedEnd({type}, 1), false, type);
  }
  for (const type of ['engine', 'capsule', 'pressureHull', 'dockingPort'])
    assert.equal(closedEnd({type}, 0), false, type);
  assert.equal(closedEnd({type: 'engine'}, 1), false, 'a ring hangs under an engine');
});
test('a joint is one curve, a corner of one size, or two ends that go their own ways', () => {
  const tank = (length, front, rear) =>
      normalizeShape({
        kind: 'body',
        length,
        front: {w: front, h: front, n: 2},
        rear: {w: rear, h: rear, n: 2},
        use: 'tank'
      }),
    upper = {...part('shapedBody', [0, 4, 0]), shape: tank(2, 1, 1.5)},
    ring = part('decoupler', [0, 5.11, 0], [0, 0, 0], upper.id),
    lower = {...part('shapedBody', [0, 1.5, 0], [0, 0, 0], upper.id), shape: tank(3, 1.5, 2)};
  lower.attachment = {mode: 'node', parentNode: 1, ownNode: 0};
  ring.attachment = {mode: 'node', parentNode: 0, ownNode: 1};
  upper.shape = tank(2, 1.25, 1.5);
  const at = parts => id => parts.find(p => p.id === id),
    join = (parts, id, end, to) => {
      const {shape, also} = withJoint(parts, at(parts)(id), end, to);
      return reshape(parts, id, shape, {also});
    };
  let parts = completeShapes([upper, ring, lower]);
  assert.equal(jointOf(parts, at(parts)(upper.id), 'rear'), 'flow');
  assert.ok(at(parts)(lower.id).shape.slope?.front, 'both take one slope');
  parts = join(parts, upper.id, 'rear', 'size');
  assert.equal(jointOf(parts, at(parts)(lower.id), 'front'), 'size');
  assert.equal(at(parts)(lower.id).shape.slope, undefined);
  parts = join(parts, lower.id, 'front', 'free');
  assert.equal(jointOf(parts, at(parts)(upper.id), 'rear'), 'free');
  const wide = withEnd(at(parts)(upper.id).shape, 'rear', {w: 1.8, h: 1.8, n: 2});
  assert.deepEqual(followers(parts, upper.id, wide), []);
  parts = join(reshape(parts, upper.id, wide), lower.id, 'front', 'flow');
  assert.equal(at(parts)(lower.id).shape.front.w, 1.8, 'joined again it takes the size of the other');
  assert.equal(jointOf(parts, at(parts)(upper.id), 'rear'), 'flow');
  // Beside a stock ring a body runs out straight when it is told to flow.
  assert.equal(jointOf(parts, at(parts)(upper.id), 'front'), 'size');
  parts = join(parts, upper.id, 'front', 'flow');
  assert.deepEqual(at(parts)(upper.id).shape.slope.front, {w: 0, h: 0, x: 0, z: 0});
});
