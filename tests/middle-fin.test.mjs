// A single tail fin on a round back: in the middle and upright, put there by the hall, or with one press later.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {spec} from '../dist/catalog.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {SHAPE_CARDS} from '../dist/shape-cards.js';
import {skinPose} from '../dist/smart-snap.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import {editSymmetryPose} from '../dist/symmetry-geometry.js';
import {partRotation} from '../dist/part-frame.js';
import {isRudderFin, lies, middleOf, uprightInMiddle} from '../dist/middle-fin.js';

const card = SHAPE_CARDS.find(c => isRudderFin({shape: c.shape}));
/** The round body as the hall shows it. */
const model = hull => {
  const mesh = new T.Mesh(new T.CylinderGeometry(0.6, 0.6, 5, 64));
  mesh.position.set(...hull.p);
  mesh.quaternion.copy(partRotation(hull));
  mesh.updateMatrixWorld();
  return mesh;
};
function tail(x, copies = '1') {
  const c = new CraftBuilder('sph'),
    hull = c.root(body(5, round(1.2), round(1.2)), [0, 2, 0]),
    a = Math.asin(x / 0.6),
    held = {type: 'shapedWing', shape: card.shape},
    // Square to the skin, as the hall puts a fin on it.
    pose = skinPose(
      held,
      {part: hull, position: new T.Vector3(...hull.p), rotation: partRotation(hull)},
      {
        point: new T.Vector3(x, 2 + 0.6 * Math.cos(a), -1.5),
        normal: new T.Vector3(Math.sin(a), Math.cos(a), 0)
      }
    ),
    made = symmetricParts(
      c.parts,
      held,
      {...pose, parent: hull.id, attachment: {mode: 'surface'}},
      copies,
      'sph'
    ),
    [fin] = made;
  c.parts.push(...made);
  return {parts: c.parts, hull, fin};
}
const upOf = p =>
  new T.Vector3(...(spec(p).surfaceMount ?? []).slice(3)).applyQuaternion(partRotation(p)).negate();
test('a fin that stands beside the middle and leans goes to the middle, upright, at the same station, with what is on it', () => {
  const {parts, hull, fin} = tail(-0.25),
    root = model(hull);
  assert.ok(lies(hull) && Math.abs(upOf(fin).x) > 0.2, 'it leans');
  const to = uprightInMiddle(fin, hull, root),
    e = new T.Euler().setFromQuaternion(to.q),
    rider = {
      ...structuredClone(fin),
      id: 'lamp',
      type: 'battery',
      shape: undefined,
      parent: fin.id,
      symmetryGroup: undefined
    };
  delete rider.shape;
  delete rider.symmetryGroup;
  const next = editSymmetryPose(
      [...parts, rider],
      fin.id,
      {position: to.pos.toArray(), rotation: [e.x, e.y, e.z]},
      false
    ),
    now = next.find(p => p.id === fin.id),
    lamp = next.find(p => p.id === 'lamp');
  assert.ok(Math.abs(now.p[0]) < 1e-3, String(now.p));
  assert.ok(Math.abs(upOf(now).x) < 1e-3 && upOf(now).y > 0.999);
  assert.ok(Math.abs(now.p[2] - fin.p[2]) < 0.05);
  assert.ok(new T.Vector3(...lamp.p).distanceTo(new T.Vector3(...now.p)) < 1e-6, 'what is on it comes along');
  assert.equal(uprightInMiddle(now, hull, root), null, 'and there it stays');
});
test('a pair, a fin out at the side and one that stands right are left alone', () => {
  const pair = tail(0.25, 'mirror');
  assert.equal(uprightInMiddle(pair.fin, pair.hull, model(pair.hull)), null);
  const right = tail(0);
  assert.equal(uprightInMiddle(right.fin, right.hull, model(right.hull)), null);
  const side = tail(0.58);
  assert.equal(uprightInMiddle(side.fin, side.hull, model(side.hull)), null);
});
test('the middle of the back and of the belly', () => {
  const {hull} = tail(0),
    top = middleOf(model(hull), 0, 1),
    low = middleOf(model(hull), 0, 1, true);
  assert.ok(Math.abs(top.point.y - 2.6) < 0.01 && top.normal.y > 0.999 && top.point.x === 0);
  assert.ok(Math.abs(low.point.y - 1.4) < 0.01 && low.normal.y < -0.999);
  assert.equal(middleOf(model(hull), 0, 9), null);
});
