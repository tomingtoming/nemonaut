// The bar speaks of the next part, or of the set that is chosen; what is set for the next part comes back untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mountWorkshopSymmetry, nextStanding} from '../dist/workshop-symmetry.js';

function made(changed) {
  const fake = () => ({value: '1', disabled: false, dataset: {}, textContent: '', classList: {toggle() {}}}),
    parts = [fake(), fake(), fake(), fake()],
    bar = mountWorkshopSymmetry(...parts, changed);
  return {bar, select: parts[0], axis: parts[2], words: parts[3]};
}
test('X counts for the next part while nothing is chosen, and for the set while one is', () => {
  const {bar, select, words} = made(),
    asked = [];
  assert.equal(bar.cycle(), 'next');
  assert.equal(bar.cycle(), 'next');
  assert.equal(select.value, '3');
  bar.lend({value: '2', words: '選んだ2部品', change: v => asked.push(v)});
  assert.equal(words.textContent, '選んだ2部品');
  assert.equal(select.value, '2');
  assert.equal(bar.cycle(), 'set');
  assert.deepEqual(asked, ['3']);
  assert.equal(select.value, '2', 'the bar shows what stands until it has changed');
  bar.lend(null);
  assert.equal(select.value, '3');
  assert.equal(words.textContent, '次に置く部品');
});
test('a copy in the hand has a number of its own, and leaves the setting as it was', () => {
  const {bar, select, axis} = made();
  bar.setBay('sph');
  assert.equal(select.value, 'mirror');
  bar.lend({value: '1', words: '手の中の部品'});
  assert.equal(select.value, '1');
  bar.cycle();
  assert.equal(select.value, 'mirror');
  bar.lend({value: '4', axis: 'parent', words: '手の中の部品'});
  assert.deepEqual([select.value, axis.dataset.axis], ['4', 'parent']);
  bar.lend(null);
  assert.deepEqual([select.value, axis.dataset.axis], ['mirror', 'vessel']);
});

test('a key that counts never takes a side of the craft away: from two it does not go to one', () => {
  const round = (value, mode, reverse) => nextStanding(value, mode, reverse);
  assert.deepEqual(
    ['1', '2', '3', '4', '6', '8'].map(v => round(v, 'radial')),
    ['2', '3', '4', '6', '8', '2']
  );
  assert.deepEqual(
    ['8', '4', '3', '2', '1'].map(v => round(v, 'radial', true)),
    ['6', '3', '2', null, null]
  );
  assert.deepEqual([round('mirror', 'mirror'), round('mirror', 'mirror', true)], [null, null]);
  assert.equal(round('1', 'mirror'), 'mirror');
  const {bar} = made(),
    asked = [];
  bar.setBay('sph');
  bar.lend({value: 'mirror', words: '選んだ2部品', change: v => asked.push(v)});
  assert.equal(bar.cycle(), 'none');
  assert.equal(bar.cycle(true), 'none');
  assert.deepEqual(asked, []);
});
test('whoever shows what is in the hand hears of every change at once, and of none for a set that stands', () => {
  let heard = 0;
  const {bar} = made(() => heard++);
  bar.cycle();
  bar.toggle();
  bar.toggleAxis();
  assert.equal(heard, 3);
  bar.lend({value: '2', words: 'x', change: () => {}});
  bar.cycle();
  bar.toggleAxis();
  assert.equal(heard, 3);
});
test('R twice brings back the number that stood before: of the next part, of a copy, and of a set on the craft', () => {
  const {bar, select} = made(),
    twice = () => (bar.toggle(), bar.toggle(), select.value);
  bar.cycle();
  bar.cycle();
  assert.equal(select.value, '3');
  bar.toggle();
  assert.equal(select.value, 'mirror');
  bar.toggle();
  assert.equal(select.value, '3');
  bar.setBay('sph');
  assert.equal(twice(), 'mirror');
  bar.cycle();
  assert.equal(select.value, '1');
  assert.equal(twice(), '1', 'and none stays none');
  bar.lend({value: '6', words: '手の中の部品'});
  assert.equal(twice(), '6');
  // A set that stands: the hall carries the number out, and may name another part of the set by it.
  const hall = {count: 0, value: '4'},
    stand = (value, id) => {
      hall.value = value;
      bar.lend({
        id,
        value,
        words: 'x',
        change: v => stand(v, id === 'left' ? 'left' : 'part ' + ++hall.count)
      });
    };
  for (const id of ['left', 'part 0']) {
    stand('4', id);
    bar.toggle();
    assert.equal(hall.value, 'mirror');
    bar.toggle();
    assert.equal(hall.value, '4');
    bar.toggle();
    bar.cycle();
    assert.equal(hall.value, 'mirror');
  }
  // Two mirrored ones that the hall names 「軸対称 ×2」, as it does in the upright hall.
  const upright = v => bar.lend({id: 'a', value: v === 'mirror' ? '2' : v, words: 'x', change: upright});
  upright('3');
  bar.toggle();
  assert.equal(select.value, '2');
  bar.toggle();
  assert.equal(select.value, '3');
  // Another set that is mirrored has no number of that kind to go back to.
  stand('mirror', 'other');
  bar.toggle();
  assert.equal(hall.value, '2');
});
