// The number said before Delete is the number of parts that go: the set, and all that hangs on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {state} from '../dist/app-state.js';
import {descendants} from '../dist/core.js';
import {goingAlong, goingSet} from '../dist/goes-along.js';

test('what goes with a part is told whole: with its set while they are linked, and with what stands on it', () => {
  const craft = preset('booster-launcher'),
    booster = craft.find(p => /^radialDecoupler/.test(p.type)),
    one = descendants(craft, booster.id).size,
    sides = craft.filter(p => p.symmetryGroup === booster.symmetryGroup).length;
  state.parts = craft;
  state.linkSymmetry = true;
  assert.ok(one > 1 && sides > 1);
  assert.equal(goingSet(booster.id).length, sides);
  assert.equal(goingAlong(booster.id).size, one * sides);
  assert.equal(goingAlong(booster.id, true).size, one, 'this one alone');
  state.linkSymmetry = false;
  assert.equal(goingAlong(booster.id).size, one);
  for (const id of goingAlong(booster.id)) assert.ok(craft.some(p => p.id === id));
});
