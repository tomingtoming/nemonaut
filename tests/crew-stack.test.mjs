import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {nodes, part, spec} from '../dist/catalog.js';
import {assemblyInterferences} from '../dist/assembly-interference.js';
import {stagePlan} from '../dist/staging.js';
import {placementStages, repairStaging, stagingHazards} from '../dist/stage-defaults.js';
import {stagePerformance} from '../dist/resources.js';

/** Puts a part's node `own` on the node `at` of its parent, both along the stack. */
function stacked(type, parent, at, own, stage = 0) {
  const p = part(type, [0, 0, 0], [0, 0, 0], parent.id, stage);
  p.p = [0, parent.p[1] + nodes(parent)[at][1] - nodes(p)[own][1], 0];
  p.attachment = {mode: 'node', parentNode: at, ownNode: own};
  return p;
}
function crewed() {
  const pod = part('capsule'),
    nose = stacked('capsuleNose', pod, 0, 1, 3),
    tower = stacked('escapeTower', nose, 0, 1, 1),
    shield = stacked('heatShieldSmall', pod, 1, 0),
    ring = stacked('capsuleRing', shield, 1, 0, 2),
    parts = [pod, nose, tower, shield, ring];
  let last = ring;
  for (let i = 0; i < 3; i++) parts.push((last = stacked('tank', last, 1, 0)));
  parts.push(stacked('engineSeaMedium', last, 1, 0));
  return parts;
}

test('the crew stack closes: the ring’s lip reaches up to the shield’s rim, and nothing is reported as pushed in', () => {
  const parts = crewed(),
    at = type => parts.find(p => p.type === type),
    lip = at('capsuleRing').p[1] + spec(at('capsuleRing')).size[1] / 2,
    rim = at('heatShieldSmall').p[1] + 0.004,
    gap = rim - lip;
  assert.ok(gap > 0.005 && gap < 0.03, `gap of ${gap} m`);
  const boxes = new Map(
    parts.map(p => {
      const half = new T.Vector3(...spec(p).size).multiplyScalar(0.5);
      return [p.type, new T.Box3(half.clone().negate(), half)];
    })
  );
  assert.deepEqual(
    assemblyInterferences(parts, boxes)
      .pairs.map(({a, b}) => [a, b].map(id => parts.find(p => p.id === id).type))
      .filter(pair => pair.some(type => /capsule|escape|Shield/.test(type))),
    []
  );
});
test('the escape tower lights as it lets go and flies clear of the climbing rocket, which goes on', () => {
  const parts = crewed(),
    kinds = stagePlan(parts)[1].actions.map(a => a.kind);
  assert.deepEqual(kinds.sort(), ['engine', 'separate']);
  const f = new Flight(parts, 'land');
  f.throttle = 0.5;
  f.sas = true;
  f.stageNext();
  for (let i = 0; i < 60 * 15; i++) f.step(1 / 60);
  f.stageNext();
  const [tower] = f.detached;
  assert.deepEqual(
    tower.parts.map(p => p.type),
    ['escapeTower']
  );
  const nose = () => new T.Vector3(0, 1, 0).applyQuaternion(f.q);
  let nearest = Infinity;
  for (let i = 1; i <= 60 * 12; i++) {
    f.step(1 / 60);
    const off = tower.pos.clone().sub(f.pos),
      ahead = off.dot(nose());
    if (i === 90) assert.ok(ahead > 40, `after 1.5 s only ${ahead} m ahead`);
    if (process.env.SHOW && i % 60 === 0) console.log(i / 60, ahead, off.length(), f.vel.length());
    if (i > 90) nearest = Math.min(nearest, off.length());
  }
  assert.ok(nearest > 8, `came back to ${nearest} m`);
  assert.equal(f.crashed, false);
  assert.ok(f.parts.some(p => p.type === 'capsuleNose'));
  assert.equal(f.parts.length, 8);
});
test('the tower’s own stage is no hazard, and placed last it goes on the press after the first ignition', () => {
  const parts = crewed();
  assert.deepEqual(stagingHazards(parts), []);
  assert.deepEqual(
    repairStaging(parts).map(p => p.stage),
    parts.map(p => p.stage)
  );
  const tower = parts.find(p => p.type === 'escapeTower'),
    rest = parts.filter(p => p !== tower).map(p => ({...p, stage: p.stage && p.stage - 1})),
    placed = placementStages(rest, [{...tower, stage: 0}]);
  assert.equal(placed.created[0].stage, 1);
  assert.deepEqual(
    placed.parts.map(p => [p.type, p.stage]),
    rest.map(p => [p.type, p.stage && p.stage + 1])
  );
});
