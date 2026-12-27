import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {preset} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {craftChange} from '../dist/craft-change.js';
import {descendants} from '../dist/core.js';
import {withSetMode} from '../dist/symmetry-number.js';
import {nudgeOf} from '../dist/nudge.js';

const parts = preset('sport-jet'),
  draft = (list, more = {}) => ({parts: structuredClone(list), aside: [], name: 'x', ...more}),
  edited = (type, change) => parts.map(p => (p.type === type ? {...p, ...change(p)} : p));
test('a change has its name: what was added, removed, moved, shaped, painted, staged, set', () => {
  const kind = (a, b) => craftChange(draft(a), draft(b)).kind,
    gear = parts.filter(p => p.type === 'gearMainLight'),
    without = parts.filter(p => !gear.includes(p)),
    body = parts.find(p => p.shape?.kind === 'body');
  assert.equal(kind(without, parts), 'added');
  assert.match(craftChange(draft(without), draft(parts)).text, /「軽ジェット主脚」 ×2を付けた/);
  assert.equal(kind(parts, without), 'removed');
  const back = edited('gearMainLight', p => ({p: [p.p[0], p.p[1], p.p[2] - 0.1]}));
  assert.equal(kind(parts, back), 'moved');
  const thick = parts.map(p => (p === body ? {...p, shape: {...p.shape, length: p.shape.length + 0.1}} : p));
  assert.equal(kind(parts, thick), 'shaped');
  assert.equal(
    kind(
      parts,
      edited('gearMainLight', () => ({paint: 'z'}))
    ),
    'painted'
  );
  assert.equal(
    kind(
      parts,
      edited('gearMainLight', () => ({stage: 4}))
    ),
    'staged'
  );
  assert.equal(
    kind(
      parts,
      edited('gearMainLight', () => ({steeringEnabled: false}))
    ),
    'set'
  );
  assert.equal(kind(parts, []), 'other');
  assert.equal(kind(parts, parts), 'none');
});
test('a change counts its parts as the shelf does, and a new name is a change by itself', () => {
  const tail = parts.filter(p => p.shape?.kind === 'wing' || p.shape?.kind === 'cut'),
    rest = parts.filter(p => !tail.includes(p));
  assert.ok(tail.some(p => p.shape.kind === 'cut'));
  assert.match(
    craftChange(draft(parts), draft(rest)).text,
    new RegExp('^「[^」]+」 ほか' + (tail.length - 1) + 'を外した$')
  );
  const named = craftChange(draft(parts, {name: 'Tobi-01'}), draft(parts, {name: 'Tobi-02'}));
  assert.equal(named.kind, 'named');
  assert.equal(named.text, '名前を「Tobi-01」から「Tobi-02」に変えた');
});
test('another number for a set is told as that, up and down, and not as parts put on or taken off', () => {
  const rocket = preset('booster-launcher'),
    id = rocket.find(p => /^radialDecoupler/.test(p.type)).id,
    four = withSetMode(rocket, id, '4', 'vab').parts,
    three = withSetMode(four, id, '3', 'vab').parts,
    text = (a, b) => craftChange(draft(a), draft(b)).text;
  assert.match(text(rocket, four), /^「側面分離装置[^」]*」の対称を 2 → 4 にした$/);
  assert.match(text(four, three), /の対称を 4 → 3 にした$/);
  assert.match(text(three, four), /の対称を 3 → 4 にした$/);
  // One taken away by name is taken off.
  const gone = descendants(four, id);
  assert.match(
    text(
      four,
      four.filter(p => !gone.has(p.id))
    ),
    /を外した$/
  );
});
test('the arrows go where the player sees them go', () => {
  const v = (...a) => new T.Vector3(...a).normalize(),
    ask = (code, right, forward) => nudgeOf(code, v(...right), v(...forward));
  // From the right side, level: the nose is on the left, up is up.
  assert.deepEqual(ask('ArrowLeft', [0, 0, -1], [-1, 0, 0]), {axis: 2, sign: 1});
  assert.deepEqual(ask('ArrowUp', [0, 0, -1], [-1, 0, 0]), {axis: 1, sign: 1});
  // From above and behind: up on the screen is away from the viewer.
  assert.deepEqual(ask('ArrowUp', [-1, 0, 0], [0, -1, 1]), {axis: 2, sign: 1});
  assert.deepEqual(ask('ArrowRight', [-1, 0, 0], [0, -1, 1]), {axis: 0, sign: -1});
  assert.deepEqual(ask('PageDown', [1, 0, 0], [0, -1, 0]), {axis: 1, sign: -1});
  assert.equal(ask('KeyA', [1, 0, 0], [0, -1, 0]), null);
});
