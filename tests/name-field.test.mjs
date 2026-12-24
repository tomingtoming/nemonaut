import test from 'node:test';
import assert from 'node:assert/strict';
import {nameField} from '../dist/name-field.js';

// As much of a page as the field uses.
class Node {
  dataset = {};
  listeners = {};
  children = [];
  hidden = false;
  textContent = '';
  setAttribute() {}
  append(...nodes) {
    this.children.push(...nodes);
  }
  addEventListener(type, f) {
    (this.listeners[type] ??= new Set()).add(f);
  }
  removeEventListener(type, f) {
    this.listeners[type]?.delete(f);
  }
  send(type, event = {}) {
    for (const f of [...(this.listeners[type] ?? [])])
      f({preventDefault() {}, stopPropagation() {}, ...event});
  }
  select() {}
  focus() {
    document.activeElement = this;
  }
  blur() {
    if (document.activeElement !== this) return;
    document.activeElement = null;
    this.send('blur');
  }
}
function field(options) {
  globalThis.window = {};
  globalThis.document = Object.assign(new Node(), {createElement: () => new Node(), activeElement: null});
  const renamed = [],
    made = nameField((id, name) => renamed.push([id, name]), options),
    [button, input] = made.element.children;
  made.show('a', 'Old', '1. ');
  const type = text => {
    button.onclick();
    input.value = text;
  };
  return {made, button, input, type, renamed};
}
test('Enter takes the name for the craft it was typed for and gives the keyboard back', () => {
  const {button, input, type, renamed} = field();
  type(' New ');
  assert.equal(input.defaultValue, 'Old');
  assert.equal(button.hidden, true);
  input.send('keydown', {code: 'Enter', key: 'Enter', isComposing: true});
  assert.deepEqual(renamed, []);
  input.send('keydown', {code: 'Enter', key: 'Enter'});
  assert.deepEqual(renamed, [['a', 'New']]);
  assert.equal(input.hidden, true);
  assert.equal(document.activeElement, null);
});
test('Escape, an empty name and an unchanged one rename nothing', () => {
  const {input, type, renamed} = field();
  type('New');
  input.send('keydown', {code: 'Escape', key: 'Escape'});
  type('  ');
  input.send('keydown', {code: 'Enter', key: 'Enter'});
  type('Old');
  input.blur();
  // The flight's own Escape (keyboard-return.ts): back to the default, then the focus goes.
  type('New');
  input.value = input.defaultValue;
  input.blur();
  assert.deepEqual(renamed, []);
});
test('A press elsewhere and a field that goes on to another craft take what was typed, for the old one', () => {
  const {made, input, type, renamed} = field();
  type('One');
  document.send('pointerdown', {target: input});
  assert.deepEqual(renamed, []);
  document.send('pointerdown', {target: null});
  type('Two');
  made.show('a', 'Old');
  assert.equal(renamed.length, 1);
  made.show('b', 'Other');
  assert.deepEqual(renamed, [
    ['a', 'One'],
    ['a', 'Two']
  ]);
});
test('Another window that takes the focus for a while does not end the typing', () => {
  const {input, type, renamed} = field();
  type('New');
  input.send('blur');
  assert.equal(input.hidden, false);
  assert.deepEqual(renamed, []);
});
