import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {extractBranch} from '../dist/assembly-branch.js';
import {moveLinkedBranch, placeSymmetricBranch} from '../dist/symmetric-branch.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import {nodeConnection} from '../dist/attachment-nodes.js';
import {readShelf} from '../dist/part-shelf-store.js';

let serial = 0;
const id = () => 'id' + serial++,
  node = (parent, parentNode, ownNode) => ({parent, attachment: {mode: 'node', parentNode, ownNode}}),
  part = (id, type, p, more = {}) => ({id, type, p, r: [0, 0, 0], parent: null, stage: 0, ...more});
/** Two tanks, four side separators on the upper one, a painted booster with its engine on each. */
function rocket() {
  let parts = [
    part('pod', 'capsule', [0, 4.15, 0]),
    part('upper', 'tank', [0, 2.5, 0], node('pod', 1, 0)),
    part('lower', 'tank', [0, 0.5, 0], node('upper', 1, 0))
  ];
  const put = (type, pos, parent, attachment, mode = '4') => {
    const made = symmetricParts(
      parts,
      type,
      {pos: new T.Vector3(...pos), q: new T.Quaternion(), parent, attachment},
      mode,
      'vab',
      'vessel',
      id
    );
    parts = [...parts, ...made];
    return made;
  };
  const rings = put('radialDecoupler', [0.747, 2.5, 0], 'upper', {mode: 'surface'}),
    tanks = put('tankSmall', [0.747 + 0.15 + 0.298, 2.5, 0], rings[0].id, {mode: 'surface'});
  for (const t of tanks) t.paint = 'graphite';
  put('engineSeaSmall', [0.747 + 0.15 + 0.298, 1.6, 0], tanks[0].id, {
    mode: 'node',
    parentNode: 1,
    ownNode: 0
  });
  return {parts, rings, tanks};
}
const near = (a, b) =>
  assert.ok(new T.Vector3(...a).distanceTo(new T.Vector3(...b)) < 1e-6, a.join() + ' ' + b.join());

test('one of a set moved to another tank takes the others and their children along', () => {
  const {parts, rings} = rocket(),
    moved = moveLinkedBranch(
      parts,
      rings[0].id,
      {position: [0.747, 0.5, 0], rotation: [0, 0, 0], parent: 'lower', attachment: {mode: 'surface'}},
      true
    );
  assert.equal(moved.alone, false);
  assert.equal(moved.count, 12);
  const after = moved.parts.filter(p => p.type === 'radialDecoupler');
  assert.ok(after.every(p => p.parent === 'lower' && Math.abs(p.p[1] - 0.5) < 1e-9));
  assert.equal(new Set(after.map(p => p.symmetryGroup)).size, 1);
  for (const e of moved.parts.filter(p => p.type === 'engineSeaSmall')) {
    assert.ok(Math.abs(e.p[1] + 0.4) < 1e-6);
    assert.ok(nodeConnection(moved.parts, e), 'the engines are still joined');
  }
  assert.ok(moved.parts.filter(p => p.type === 'tankSmall').every(p => p.paint === 'graphite'));
});
test('a set that cannot follow lets the one part go alone', () => {
  const {parts, rings} = rocket(),
    pose = {
      position: [0, -0.5 - 0.4, 0],
      rotation: [0, 0, 0],
      parent: 'lower',
      attachment: {mode: 'surface'}
    },
    moved = moveLinkedBranch(parts, rings[1].id, pose, true);
  assert.equal(moved.alone, true);
  assert.equal(moved.count, 3);
  assert.equal(moved.parts.filter(p => p.type === 'radialDecoupler' && p.parent === 'upper').length, 3);
});
test('a copied booster goes down four times with paint and children, every part in a set of its own kind', () => {
  const {parts, rings} = rocket(),
    branch = extractBranch(parts, rings[0].id),
    source = {
      pos: new T.Vector3(0.747, 0.5, 0),
      q: new T.Quaternion(),
      parent: 'lower',
      attachment: {mode: 'surface'}
    },
    placed = placeSymmetricBranch(parts, branch, source, '4', 'vab', 'vessel', id),
    fresh = placed.parts.filter(p => !parts.some(q => q.id === p.id));
  assert.equal(placed.count, 12);
  assert.equal(new Set(fresh.map(p => p.symmetryGroup)).size, 3);
  assert.equal(new Set(fresh.map(p => p.id)).size, 12);
  assert.ok(fresh.filter(p => p.type === 'tankSmall').every(p => p.paint === 'graphite'));
  near(fresh.filter(p => p.type === 'tankSmall')[2].p, [-1.195, 0.5, 0]);
  // The set just placed moves as a set.
  const again = moveLinkedBranch(
    placed.parts,
    placed.rootId,
    {position: [0.747, 0.8, 0], rotation: [0, 0, 0], parent: 'lower', attachment: {mode: 'surface'}},
    true
  );
  assert.equal(again.count, 12);
});
test('a mirrored copy of a wing with its aileron is the wing of the other side', () => {
  const lying = [Math.PI / 2, Math.PI, 0],
    body = [part('tank', 'tank', [0, 2, 0], {r: lying})],
    wing = part('w', 'wing', [0, 0, 0]),
    flap = part('f', 'aileron', [0.4, -0.95, 0], {parent: 'w', attachment: {mode: 'surface'}}),
    q = new T.Quaternion().setFromEuler(new T.Euler(Math.PI / 2, 0, 0)),
    placed = placeSymmetricBranch(
      body,
      {rootId: 'w', parts: [wing, flap]},
      {pos: new T.Vector3(1.6, 2, 0), q, parent: 'tank', attachment: {mode: 'surface'}},
      'mirror',
      'sph',
      'vessel',
      id
    ),
    [right, left] = placed.parts.filter(p => p.type === 'aileron');
  near(left.p, [-right.p[0], right.p[1], right.p[2]]);
  const span = p => new T.Vector3(1, 0, 0).applyEuler(new T.Euler(...p.r));
  assert.ok(span(right).x * span(left).x < 0, 'each root towards the hull');
  assert.notEqual(right.parent, left.parent);
});
test('a stored shelf gives back what is sound and leaves out the rest', () => {
  const {parts, rings} = rocket(),
    branch = extractBranch(parts, rings[0].id),
    good = {id: 'a', name: 'ブースター', branch, picture: 'data:image/jpeg;base64,AAAA'};
  const read = readShelf(
    JSON.stringify([
      good,
      {...good, id: 'b', branch: {rootId: 'nobody', parts: branch.parts}},
      {...good, id: 'c', branch: {rootId: branch.rootId, parts: [{...branch.parts[0], type: 'nothing'}]}},
      {...good, id: 'd', picture: 'javascript:alert(1)'},
      null,
      7
    ])
  );
  assert.deepEqual(
    read.map(i => [i.id, i.picture !== '', i.branch.parts.length]),
    [
      ['a', true, 3],
      ['d', false, 3]
    ]
  );
  for (const raw of [null, '', '{', '{}', '"x"']) assert.deepEqual(readShelf(raw), []);
});
