import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {guarded, instrumentTick, onInstrumentTick} from '../dist/instrument-tick.js';

test('an instrument that fails is reported once and the others go on', t => {
  const said = t.mock.method(console, 'error', () => {});
  let after = 0;
  onInstrumentTick(() => {
    throw Error('broken');
  });
  onInstrumentTick(() => after++);
  instrumentTick();
  instrumentTick();
  assert.equal(after, 2);
  assert.equal(said.mock.callCount(), 1);
  guarded(() => {
    throw Error('another');
  });
  assert.equal(said.mock.callCount(), 2);
});

test('the frame loop calls no instrument unguarded: a failing one must not keep the picture from being drawn', () => {
  const loop = readFileSync(new URL('../src/frame-loop.ts', import.meta.url), 'utf8'),
    due = loop.slice(loop.indexOf('if (instrumentsDue(now)) {\n        const'));
  const block = due.slice(0, due.indexOf('state.infoTime = now'));
  for (const name of [
    'failureLog.update',
    'updateInfo',
    'updateOrbit',
    'updateNavigation',
    'updateDebrisList'
  ])
    assert.match(block, new RegExp(`guarded\\((\\(\\) => )?${name.replace('.', '\\.')}`), name);
});
