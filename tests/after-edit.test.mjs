// What follows an edit in the workshop comes after its picture, in short turns, and never twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {AfterEdit} from '../dist/after-edit.js';

/** A screen with frames and a clock of its own: every step takes `cost` ms. */
function screen(cost = 2) {
  const it = {time: 0, frames: [], done: [], away: false, let: 0};
  it.row = new AfterEdit({
    next: then => void it.frames.push(then),
    now: () => it.time,
    away: () => it.away
  });
  it.work = (name, steps) =>
    it.row.later(name, function* () {
      try {
        for (let i = 0; i < steps; i++) {
          it.time += cost;
          it.done.push(name + i);
          yield;
        }
      } finally {
        it.let++;
      }
    });
  it.frame = () => it.frames.shift()?.();
  return it;
}
test('nothing is done in the edit itself; then a few milliseconds a frame, one thing after the other', () => {
  const it = screen();
  it.work('figures', 5);
  it.work('lists', 2);
  assert.deepEqual(it.done, []);
  assert.equal(it.frames.length, 1);
  it.frame();
  assert.deepEqual(it.done, ['figures0', 'figures1', 'figures2']);
  while (it.frames.length) it.frame();
  assert.deepEqual(it.done.slice(3), ['figures3', 'figures4', 'lists0', 'lists1']);
  assert.ok(it.row.idle);
});
test('another edit begins it anew and lets go of what was held', () => {
  const it = screen();
  it.work('figures', 9);
  it.frame();
  it.work('figures', 1);
  assert.equal(it.let, 1);
  while (it.frames.length) it.frame();
  assert.deepEqual(it.done, ['figures0', 'figures1', 'figures2', 'figures0']);
});
test('it can be had at once, dropped, and goes when the hall is left', () => {
  const it = screen();
  it.work('figures', 9);
  it.row.finish();
  assert.equal(it.done.length, 9);
  it.work('lists', 3);
  it.row.drop('lists');
  while (it.frames.length) it.frame();
  assert.equal(it.done.length, 9);
  it.work('lists', 9);
  it.frame();
  it.away = true;
  it.frame();
  assert.ok(it.row.idle);
  assert.equal(it.frames.length, 0);
});
test('a step may ask for more of its own kind', () => {
  const it = screen();
  let again = true;
  const make = function* () {
    it.done.push('a');
    if (again) {
      again = false;
      it.row.later('a', make);
    }
    yield;
    it.done.push('b');
  };
  it.row.later('a', make);
  while (it.frames.length) it.frame();
  assert.deepEqual(it.done, ['a', 'a', 'b']);
});
test('no style asks for what is inside an element to style all of its children', async () => {
  // (A selector like `.a:has(.b) > *` makes the browser work out the style of the whole page anew whenever any element
  // comes, goes or changes its text: 20 ms on a phone, several times in every click.)
  const css = (await readFile(new URL('../src/style.css', import.meta.url), 'utf8')).replace(
      /\/\*[^]*?\*\//g,
      ''
    ),
    found = [...css.matchAll(/[^{};]*:has\([^{};]*\{/g)]
      .flatMap(([rule]) => rule.slice(0, -1).split(/,(?![^(]*\))/))
      .filter(s => /:has\(.*\)\)?\s*[>+~ ]\s*(\*|:(?!is\()[^ ].*)$/.test(s.trim()));
  assert.deepEqual(found, []);
});
