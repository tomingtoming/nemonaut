import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptsFlightKey, throttleDown, throttleAdjustLabel} from '../dist/flight-keyboard.js';

test('focused sliders allow piloting but retain native range keys', () => {
  const range = {tagName: 'INPUT', type: 'range'};
  for (const code of [
    'KeyW',
    'KeyS',
    'KeyA',
    'KeyD',
    'KeyQ',
    'KeyE',
    'KeyZ',
    'KeyX',
    'KeyP',
    'KeyF',
    'CapsLock',
    // The stage, the action groups, the zoom, the next vessel: a slider uses none of them (p5 0181).
    'Space',
    'Digit1',
    'Digit0',
    'Equal',
    'BracketRight',
    'Escape'
  ])
    assert.equal(acceptsFlightKey(range, code), true, code);
  for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'Tab'])
    assert.equal(acceptsFlightKey(range, code), false);
});
test('typing and selecting never becomes flight input', () => {
  for (const target of [
    {tagName: 'INPUT', type: 'text'},
    {tagName: 'INPUT', type: 'number'},
    {tagName: 'SELECT', matches: selector => selector === ':open'},
    {tagName: 'INPUT', type: 'search'},
    {tagName: 'TEXTAREA'},
    {tagName: 'DIV', isContentEditable: true}
  ])
    assert.equal(acceptsFlightKey(target, 'KeyS'), false);
  assert.equal(acceptsFlightKey({tagName: 'BODY'}, 'KeyS'), true);
});
test('throttle down is C; Ctrl is not a flight key, so browser shortcuts stay with the browser', () => {
  assert.deepEqual([...throttleDown.codes], ['KeyC']);
  assert.equal(throttleAdjustLabel, 'Shift / C');
  const range = {tagName: 'INPUT', type: 'range'};
  assert.equal(acceptsFlightKey(range, 'KeyC'), true);
  for (const code of ['ControlLeft', 'ControlRight']) assert.equal(acceptsFlightKey(range, code), false);
});
test('a focused button passes every key on: floating windows keep only the keys of fields', () => {
  for (const code of ['KeyW', 'Space', 'KeyM', 'KeyP', 'KeyV', 'Enter'])
    assert.equal(acceptsFlightKey({tagName: 'BUTTON'}, code), true);
});
test('time warp keys step through the list as in KSP and stop at its ends', async () => {
  const {warpKeyIndex, warpKeys} = await import('../dist/flight-keyboard.js');
  assert.deepEqual(Object.keys(warpKeys), ['Period', 'Comma', 'Slash']);
  assert.equal(warpKeyIndex('Period', 2, 7), 3);
  assert.equal(warpKeyIndex('Period', 6, 7), 6);
  assert.equal(warpKeyIndex('Comma', 2, 7), 1);
  assert.equal(warpKeyIndex('Comma', 0, 7), 0);
  assert.equal(warpKeyIndex('Slash', 5, 7), 0);
  assert.equal(acceptsFlightKey({tagName: 'INPUT', type: 'range'}, 'Period'), true);
});
test('a closed list and a checkbox keep only the keys they use: X always cuts the throttle', () => {
  const list = {tagName: 'SELECT', matches: () => false},
    old = {
      tagName: 'SELECT',
      matches: () => {
        throw new SyntaxError('no :open here');
      }
    };
  for (const target of [list, old, {tagName: 'SELECT'}, {tagName: 'INPUT', type: 'checkbox'}]) {
    for (const code of ['KeyX', 'KeyZ', 'KeyW', 'KeyM', 'Period', 'Slash', 'ShiftLeft', 'Digit3'])
      assert.equal(acceptsFlightKey(target, code), true, code);
    for (const code of ['Space', 'Enter', 'ArrowDown', 'Home', 'Tab', 'Escape'])
      assert.equal(acceptsFlightKey(target, code), false, code);
  }
});
