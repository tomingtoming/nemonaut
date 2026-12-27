// A part exchanged for another of its kind where it stands.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {validateCraft} from '../dist/core.js';
import {nodeConnection, nodePose} from '../dist/attachment-nodes.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {canExchange, choicesFor, exchange, kindOf} from '../dist/craft-exchange.js';

const twoStages = () => {
    const c = new CraftBuilder('vab'),
      pod = c.root('capsuleEarly', [0, 9, 0]),
      upper = c.join(pod, body(1.5, round(1.25), round(1.25), {use: 'tank'})),
      light = c.join(upper, 'engine'),
      ring = c.join(light, 'decoupler'),
      lower = c.join(ring, body(3, round(1.25), round(1.25), {use: 'tank'})),
      first = c.join(lower, 'engine');
    return {
      parts: c.done().map(p => (p.id === light.id ? {...p, stage: 3, paint: 'z', thrustLimit: 0.5} : p)),
      pod,
      upper,
      light,
      ring,
      lower,
      first
    };
  },
  of = (parts, p) => parts.find(q => q.id === p.id),
  /** Every joint of the stack is closed. */
  closed = parts => {
    for (const p of parts) {
      const c = nodeConnection(parts, p);
      if (!c) continue;
      const on = parts.find(q => q.id === c.parent);
      assert.ok(
        nodePose(on, c.parentNode).position.distanceTo(nodePose(p, c.ownNode).position) < 1e-6,
        p.type
      );
    }
    validateCraft({version: 1, parts});
  };

test('an engine in the middle of the stack: what hangs on it, stage and paint stay, the rest closes up', () => {
  const {parts, light, ring, first, pod} = twoStages(),
    {parts: next, ids, size} = exchange(parts, light.id, {type: 'engineVacMedium'}),
    now = of(next, light);
  assert.deepEqual(ids, [light.id]);
  assert.equal(next.length, parts.length);
  assert.equal(now.type, 'engineVacMedium');
  assert.equal(now.stage, 3);
  assert.equal(now.paint, 'z');
  assert.equal(now.thrustLimit, 0.5);
  assert.deepEqual(now.r, of(parts, light).r);
  assert.equal(of(next, ring).parent, light.id);
  assert.deepEqual(of(next, pod).p, of(parts, pod).p);
  const longer = spec(now).size[1] - spec(of(parts, light)).size[1];
  assert.ok(Math.abs(of(parts, first).p[1] - of(next, first).p[1] - longer) < 0.02);
  closed(next);
  assert.equal(typeof size, 'string');
});
test('another diameter is done and told', () => {
  const {parts, ring} = twoStages(),
    wide = choicesFor(parts, ring.id).find(c => !c.fits);
  assert.ok(wide, 'a ring of another size is offered');
  const {parts: next, size} = exchange(parts, ring.id, wide);
  assert.match(size, /Ø/);
  closed(next);
});
test('counterparts go together, or one alone', () => {
  const c = new CraftBuilder('vab'),
    pod = c.root('capsuleEarly', [0, 9, 0]),
    tank = c.join(pod, body(6, round(1.25), round(1.25), {use: 'tank'})),
    solids = Object.keys(PARTS).filter(t => kindOf({type: t}) === 'solid' && !PARTS[t].hidden);
  c.mount(tank, solids[0], [0.625, tank.p[1], 0], [1, 0, 0], {copies: '2'});
  const parts = c.done(),
    pair = parts.filter(p => p.type === solids[0]);
  assert.equal(pair.length, 2);
  const both = exchange(parts, pair[0].id, {type: solids[1]});
  assert.equal(both.ids.length, 2);
  const now = both.parts.filter(p => p.type === solids[1]);
  assert.equal(now.length, 2);
  assert.equal(now[0].symmetryGroup, now[1].symmetryGroup);
  assert.ok(Math.abs(now[0].p[0] + now[1].p[0]) < 1e-6, 'opposite still');
  assert.equal(exchange(parts, pair[0].id, {type: solids[1]}, {linked: false}).ids.length, 1);
});
test('a stretch of hull keeps its outline and changes what it holds', () => {
  const {parts, upper} = twoStages(),
    old = of(parts, upper),
    held = {type: 'shapedBody', shape: body(4, round(2.5), round(2.5), {use: 'empty'})},
    now = of(exchange(parts, upper.id, held).parts, upper);
  assert.equal(now.shape.use, 'empty');
  assert.equal(now.shape.length, old.shape.length);
  assert.deepEqual(now.shape.front, old.shape.front);
  assert.equal(
    canExchange(old, {type: 'shapedBody', shape: {...held.shape, use: 'tank'}}),
    false,
    'the same again'
  );
});
test('only its own kind takes the place of a part', () => {
  const {parts, light, pod} = twoStages();
  assert.equal(canExchange(light, {type: 'decoupler'}), false);
  assert.equal(canExchange(light, {type: 'jet'}), false);
  assert.equal(canExchange(light, {type: 'engine'}), false);
  assert.throws(() => exchange(parts, light.id, {type: 'decoupler'}));
  assert.ok(choicesFor(parts, pod.id).every(c => kindOf(c) === 'command'));
  assert.ok(choicesFor(parts, light.id).length > 2);
  // What a sample is made of can be exchanged without breaking it.
  for (const key of ['sport-jet', 'rocket']) {
    const craft = preset(key);
    for (const p of craft)
      for (const c of choicesFor(craft, p.id).slice(0, 2))
        validateCraft({version: 1, parts: exchange(craft, p.id, c).parts});
  }
});
