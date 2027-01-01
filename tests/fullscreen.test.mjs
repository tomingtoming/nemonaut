import test from 'node:test';
import assert from 'node:assert/strict';
import {mountFullscreen} from '../dist/fullscreen.js';

// A second click, a system gesture and denial can all leave the API in different states.
function setup(t, prefix = '') {
  const doc = new EventTarget(),
    root = {},
    notice = {},
    bar = [];
  const enabled = prefix ? 'webkitFullscreenEnabled' : 'fullscreenEnabled',
    request = prefix ? 'webkitRequestFullscreen' : 'requestFullscreen',
    exit = prefix ? 'webkitExitFullscreen' : 'exitFullscreen',
    element = prefix ? 'webkitFullscreenElement' : 'fullscreenElement';
  const change = active => {
    doc[element] = active ? root : null;
    doc.dispatchEvent(new Event(prefix + 'fullscreenchange'));
  };
  doc.documentElement = root;
  doc.querySelector = selector => (selector === '#centerNotice' ? notice : null);
  doc.createElement = () => ({
    setAttribute(name, value) {
      this[name] = value;
    },
    classList: {toggle() {}}
  });
  doc[enabled] = true;
  root[request] = () => change(true);
  doc[exit] = () => change(false);
  const old = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  });
  return {
    doc,
    root,
    notice,
    change,
    button: () => {
      mountFullscreen({prepend: b => bar.push(b)});
      return bar[0];
    }
  };
}

for (const prefix of ['', 'webkit'])
  test('fullscreen follows browser state and system exit (' + (prefix || 'standard') + ')', async t => {
    const {button, change} = setup(t, prefix),
      b = button();
    assert.equal(b.title, '全画面');
    await b.onclick();
    assert.equal(b['aria-label'], '全画面を終了');
    change(false);
    assert.equal(b.title, '全画面');
    change(true);
    await b.onclick();
    assert.equal(b.title, '全画面');
  });

test('no fullscreen button for a disabled API or a video-only browser', t => {
  const {doc, root, button} = setup(t);
  doc.fullscreenEnabled = false;
  assert.equal(button(), undefined);
  doc.fullscreenEnabled = true;
  delete root.requestFullscreen;
  assert.equal(button(), undefined);
});

test('a rejected request is visible and leaves the player able to retry', async t => {
  const {root, button, notice} = setup(t),
    b = button(),
    enter = root.requestFullscreen;
  root.requestFullscreen = () => Promise.reject(new Error('denied'));
  await b.onclick();
  assert.equal(b.disabled, false);
  assert.equal(b.title, '全画面');
  assert.ok(notice.textContent);
  root.requestFullscreen = enter;
  await b.onclick();
  assert.equal(b.title, '全画面を終了');
});
