// What the keys of the hall reach while a field has the focus.
import test from 'node:test';
import assert from 'node:assert/strict';
import {keyIsFree} from '../dist/hall-keys.js';
import {viewOfKey} from '../dist/workshop-view.js';

const key = (code, more = {}) => ({code, ctrlKey: false, metaKey: false, shiftKey: false, ...more}),
  ctrl = code => key(code, {ctrlKey: true}),
  slider = {tagName: 'INPUT', type: 'range'},
  number = {tagName: 'INPUT', type: 'number'},
  text = {tagName: 'INPUT', type: 'text'};
test("Ctrl+Z after a slider or a number that was entered is the craft's, while typing it is the field's", () => {
  for (const field of [slider, number, text]) {
    assert.equal(keyIsFree(field, ctrl('KeyZ'), false), true);
    assert.equal(keyIsFree(field, ctrl('KeyZ'), true), false);
  }
  assert.equal(keyIsFree({tagName: 'TEXTAREA'}, ctrl('KeyZ'), false), false);
});
test('letters and digits are taken from nobody who types, a slider keeps the keys that move it', () => {
  for (const code of ['KeyG', 'Digit2', 'KeyX', 'Slash', 'Delete', 'Backspace']) {
    assert.equal(keyIsFree(text, key(code), false), false);
    assert.equal(keyIsFree(number, key(code), false), false);
    assert.equal(keyIsFree({tagName: 'SELECT'}, key(code), false), false);
    assert.equal(keyIsFree(slider, key(code), false), true);
    assert.equal(keyIsFree(null, key(code), false), true);
  }
  assert.equal(keyIsFree(slider, key('ArrowUp'), false), false);
  assert.equal(keyIsFree({tagName: 'INPUT', type: 'checkbox'}, key('Space'), false), false);
  assert.equal(keyIsFree(text, ctrl('KeyV'), false), false);
  assert.equal(keyIsFree(text, ctrl('KeyS'), true), true);
});
test('the digits are the tools; Shift with them, or the number pad, is the views', () => {
  assert.equal(viewOfKey('Digit2', false), null);
  assert.equal(viewOfKey('Digit2', true), 'top');
  assert.equal(viewOfKey('Numpad1', false), 'side');
  assert.equal(viewOfKey('Digit6', true), null);
  assert.equal(viewOfKey('KeyG', true), null);
});
