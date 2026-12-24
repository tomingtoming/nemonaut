import test from 'node:test';
import assert from 'node:assert/strict';

// A page reduced to what the veil touches: elements with attributes and classes, animation frames that
// run on the next timer, and the error report of an uncaught exception.
function element() {
  const attributes = new Map(),
    classes = new Set();
  return {
    attributes,
    classes,
    children: [],
    style: {},
    dataset: {},
    hidden: false,
    textContent: '',
    offsetWidth: 0,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
    hasAttribute: name => attributes.has(name),
    append(...nodes) {
      this.children.push(...nodes);
    },
    classList: {
      add: (...names) => names.forEach(n => classes.add(n)),
      remove: (...names) => names.forEach(n => classes.delete(n))
    }
  };
}
const body = element(),
  reported = [],
  keyListeners = [];
globalThis.document = {body, createElement: element, hidden: false};
globalThis.requestAnimationFrame = fn => setTimeout(fn, 1);
globalThis.addEventListener = (type, fn) => type === 'keydown' && keyListeners.push(fn);
globalThis.reportError = e => reported.push(e);

const {transit, transitPending} = await import('../dist/transition-veil.js'),
  {pictureShown} = await import('../dist/shader-gate.js');
// The frame loop.
setInterval(pictureShown, 1).unref();
const veil = () => body.children[0];
/** Work that keeps the thread for `ms`, as building a screen does. */
const block = ms => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

test('the press is answered first, the work runs after a painted frame, and the veil goes after it', async () => {
  const control = element();
  let ran = 0;
  const done = transit('発射台へ移動中…', () => ran++, control);
  // At once: the control is busy and the veil is on the page with its text; the work has not run.
  assert.equal(ran, 0);
  assert.equal(transitPending(), true);
  assert.equal(control.attributes.get('aria-busy'), 'true');
  assert.equal(body.dataset.transit, '1');
  assert.equal(veil().hidden, false);
  assert.equal(veil().classes.has('on'), true);
  assert.equal(veil().children.at(-1).children[0].textContent, '発射台へ移動中…');
  assert.equal(await done, true);
  assert.equal(ran, 1);
  assert.equal(transitPending(), false);
  assert.equal(control.attributes.has('aria-busy'), false);
  assert.equal(body.dataset.transit, undefined);
  // It never became visible (the work was quicker than the veil's delay): it is taken away without a fade.
  assert.equal(veil().hidden, true);
  assert.equal(veil().classes.size, 0);
});

test('a second activation while one is pending is ignored, and keys do nothing meanwhile', async () => {
  let first = 0,
    second = 0;
  const done = transit('a', () => first++);
  assert.equal(await transit('b', () => second++), false);
  const key = {stopped: false, prevented: false};
  key.stopImmediatePropagation = () => (key.stopped = true);
  key.preventDefault = () => (key.prevented = true);
  keyListeners[0](key);
  assert.deepEqual([key.stopped, key.prevented], [true, true]);
  // A browser shortcut keeps its default action.
  const shortcut = {ctrlKey: true, stopImmediatePropagation() {}, preventDefault: () => assert.fail()};
  keyListeners[0](shortcut);
  await done;
  assert.deepEqual([first, second], [1, 0]);
  // Afterwards keys pass again.
  const later = {stopImmediatePropagation: () => assert.fail(), preventDefault: () => assert.fail()};
  keyListeners[0](later);
  assert.equal(await transit('c', () => second++), true);
  assert.equal(second, 1);
});

test('a visible veil fades out from the opacity it reached', async () => {
  await transit('a', () => block(300));
  assert.equal(veil().classes.has('out'), true);
  assert.equal(veil().classes.has('on'), false);
  assert.equal(veil().style.opacity, '0');
  assert.equal(veil().hidden, false);
  // The next transition takes the fading veil over.
  await transit('b', () => {});
  assert.equal(veil().hidden, true);
});

test('a failing transition takes the veil away at once and reports the error', async () => {
  const control = element(),
    failure = Error('部品を読み込めませんでした');
  const arrived = await transit(
    'a',
    () => {
      block(400);
      throw failure;
    },
    control
  );
  assert.equal(arrived, false);
  assert.equal(veil().hidden, true);
  assert.equal(transitPending(), false);
  assert.equal(control.attributes.has('aria-busy'), false);
  assert.deepEqual(reported, [failure]);
});
