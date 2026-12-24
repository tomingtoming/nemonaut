// Which parts stand inside something closed and are not drawn, and that nothing else is left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import {preset, spec} from '../dist/catalog.js';
import {enclosedParts, hiddenIn} from '../dist/enclosed.js';
import {examples} from '../dist/examples.js';

const types = (parts, ids) => parts.filter(p => ids.has(p.id)).map(p => p.type);
test('an engine in an interstage is hidden only while a stage stands at both ends', t => {
  const parts = preset('crew-launcher'),
    shell = parts.find(p => p.shape?.kind === 'shell' && p.shape.form === 'interstage');
  if (!shell) return t.skip('its stages stand on open joints here');
  const hidden = types(parts, enclosedParts(parts));
  assert.ok(hidden.length > 0 && hidden.every(t => t.startsWith('engine')), hidden.join());
  const above = parts.filter(p => p.p[1] >= shell.p[1]),
    below = parts.filter(p => p.p[1] <= shell.p[1]);
  assert.deepEqual(types(above, enclosedParts(above)), []);
  assert.deepEqual(types(below, enclosedParts(below)), []);
});
test('whatever is hidden is small enough for what hides it, and wings, wheels and legs never are', () => {
  for (const kind of Object.keys(examples)) {
    const parts = preset(kind),
      hidden = enclosedParts(parts);
    // (A satellite with its thrusters under a fairing is more than half of a rocket's parts.)
    assert.ok(hidden.size < 0.7 * parts.length, kind);
    // With one half of the fairing gone all of it is seen.
    const half = parts.find(p => p.shape?.kind === 'shell' && p.shape.form === 'fairing'),
      left = parts.filter(p => p !== half);
    if (half) assert.ok(hidden.size > 0 && enclosedParts(left).size < hidden.size, kind);
    for (const p of parts)
      if (hidden.has(p.id)) assert.ok(p.shape?.kind !== 'wing' && !spec(p).leg && !spec(p).wheel, kind);
  }
});
test('the hold shows its load when its doors open', t => {
  const kind = Object.keys(examples).find(k => {
    const parts = preset(k);
    return parts.some(p => p.shape?.use === 'bay') && enclosedParts(parts).size;
  });
  if (!kind) return t.skip('no sample has a loaded hold here');
  const parts = preset(kind),
    shut = hiddenIn(parts).size,
    load = parts.find(p => hiddenIn(parts).has(p.id)),
    [x] = load.p;
  // Lifted out by hand it is seen at once.
  load.p[0] += 20;
  assert.ok(!hiddenIn(parts).has(load.id));
  load.p[0] = x;
  assert.equal(hiddenIn(parts).size, shut);
  for (const p of parts) if (p.shape?.use === 'bay') p.cargoOpen = true;
  assert.ok(hiddenIn(parts).size < shut);
});
