// What is taken off with Ctrl+X and put back is as if it had never been off: its symmetric set, its stage, to the last digit.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {descendants} from '../dist/core.js';
import {putBack, stackNeighbours, takeOff, takeOffSet} from '../dist/craft-apart.js';
import {withSetMode, symmetrySet} from '../dist/symmetry-number.js';
import {symmetryTargets} from '../dist/symmetry.js';
import {unlikeTwins} from '../dist/symmetry-twins.js';

const off = (craft, id) => {
    const joint = stackNeighbours(craft, id).find(n => n.joint.child === id)?.joint ?? null;
    return takeOff(craft, descendants(craft, id), joint, id);
  },
  /** Laid aside in the hall it is moved. */
  aside = piece => ({...piece, parts: piece.parts.map(p => ({...p, p: [p.p[0] + 4, p.p[1], p.p[2]]}))}),
  marks = parts => parts.map(p => [p.id, p.symmetryGroup, p.symmetryFrame, p.stage, p.parent]);
const rocket = preset('booster-launcher'),
  booster = rocket.find(p => /^radialDecoupler/.test(p.type)).id,
  jet = preset('sport-jet'),
  wing = jet.find(p => p.shape?.kind === 'wing' && p.symmetryGroup).id;
for (const [name, craft, id, bay] of [
  ['one of two boosters', rocket, booster, 'vab'],
  ['one of four boosters', withSetMode(rocket, booster, '4', 'vab').parts, booster, 'vab'],
  ['a wing of a jet', jet, wing, 'sph']
])
  test(name + ' goes back into its set', () => {
    const {stays, piece} = off(craft, id),
      back = putBack(stays, aside(piece)).parts;
    assert.deepEqual(marks(back), marks(craft));
    assert.equal(symmetrySet(back, id, bay).mode, symmetrySet(craft, id, bay).mode);
    assert.deepEqual(unlikeTwins(back, id), []);
    for (const [i, p] of craft.entries()) assert.ok(p.p.every((v, k) => Math.abs(v - back[i].p[k]) < 1e-9));
  });
test('where the others were changed meanwhile it comes back by itself', () => {
  const {stays, piece} = off(rocket, booster),
    twin = rocket.find(
      p => p.id !== booster && p.symmetryGroup === rocket.find(q => q.id === booster).symmetryGroup
    ),
    moved = stays.map(p => (p.id === twin.id ? {...p, p: [p.p[0], p.p[1] + 0.5, p.p[2]]} : p)),
    back = putBack(moved, aside(piece)).parts;
  assert.equal(back.find(p => p.id === booster).symmetryGroup, undefined);
});
for (const [name, craft, id, bay] of [
  ['four boosters', withSetMode(rocket, booster, '4', 'vab').parts, booster, 'vab'],
  ['both wings', jet, wing, 'sph']
])
  test(name + ' come off together, as Delete and Ctrl+C take them, and go back as they were', () => {
    const joint = stackNeighbours(craft, id).find(n => n.joint.child === id)?.joint ?? null,
      set = symmetrySet(craft, id, bay),
      {stays, piece} = takeOffSet(craft, id, joint, set),
      all = symmetryTargets(craft, id);
    assert.equal(craft.length - stays.length, all.length * descendants(craft, id).size);
    assert.equal(piece.parts.length, descendants(craft, id).size);
    assert.equal(piece.set.mode, set.mode);
    const back = putBack(stays, aside(piece)).parts;
    assert.deepEqual(marks(back), marks(craft));
    assert.deepEqual(unlikeTwins(back, id), []);
    // Where what they stood on has moved, only the one that knows its place goes back.
    const on = piece.others.on[0].id,
      pushed = stays.map(p => (p.id === on ? {...p, p: [p.p[0], p.p[1] + 0.3, p.p[2]]} : p));
    assert.equal(putBack(pushed, aside(piece)).parts.length, stays.length + piece.parts.length);
  });
