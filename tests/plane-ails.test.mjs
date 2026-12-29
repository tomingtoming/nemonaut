// The fighter a newcomer built (tests/fixtures/newcomer-fighter.json, as the hall had it): what is foreseen for it is what
// came, the worst first, and one set of small changes settles it without bringing another trouble.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {preset, spec} from '../dist/catalog.js';
import '../dist/sample-craft.js';
import {fly, follow, putOn} from './support/hall-craft.mjs';
import {ailsOf, mainWing, scaledWing, settle, tailOf, takeOffAil} from '../dist/plane-ails.js';
import {foresee, settledOffer} from '../dist/foresight.js';
import {nextPart, partOf} from '../dist/first-craft.js';
import {unfedEngines} from '../dist/resources.js';
import {presentAttitude} from '../dist/steered-attitude.js';

const {tipping, loops} = JSON.parse(
  readFileSync(new URL('./fixtures/newcomer-fighter.json', import.meta.url), 'utf8')
);
const settled = parts => {
    const search = settle(parts);
    for (let i = 0; i < 400; i++) {
      const next = search.next();
      if (next.done) return next.value;
    }
    throw Error('It does not end');
  },
  /** Takes off with the stick back from `pull` m/s on: how far the nose went up, and whether it came to a climb. */
  takeOff = (parts, pull) =>
    fly(parts, 'runway', f => {
      f.throttle = 1;
      f.stageNext();
      f.brake = false;
      let nose = 0,
        up = null;
      for (let t = 0; t < 40; t += 1 / 60) {
        const {pitch} = presentAttitude(f);
        f.step(1 / 60, {pitch: (f.telemetry.surfaceSpeed ?? 0) > pull && pitch < 12 ? -1 : 0});
        if (up === null && t > 3 && f.orbit.altitude > 3) up = t;
        if (up !== null) nose = Math.max(nose, presentAttitude(f).pitch);
        if (f.crashed || (up !== null && t > up + 5)) break;
      }
      return {nose, whole: !f.crashed && !f.failureEvents.length, up: up !== null && f.orbit.altitude > 30};
    });

test('the craft that looped: that is what is foreseen first, and not that it will not lift off', () => {
  const flown = takeOff(loops, 60);
  assert.ok(flown.nose > 40 && !flown.whole, JSON.stringify(flown));
  const [worst, ...more] = ailsOf(loops);
  assert.equal(worst.id, 'margin');
  assert.ok(
    !more.some(a => ['nolift', 'late', 'slow'].includes(a.id)),
    'no word on a speed that means nothing'
  );
  assert.match(foresee({...worst, text: ''}, 'plane', loops).text, /宙返り/);
  assert.equal(takeOffAil({off: 'none', margin: 0.1, room: 0.2}), 'nolift');
});
test('one press settles all of it, and it flies', () => {
  const {parts, changes, left} = settled(loops);
  assert.deepEqual(left, []);
  assert.deepEqual(ailsOf(parts), []);
  assert.equal(parts.length, loops.length, 'the same parts');
  for (const pull of [60, 100]) {
    const flown = takeOff(parts, pull);
    assert.ok(flown.up && flown.whole && flown.nose < 25, JSON.stringify(flown));
  }
  const offer = settledOffer({parts, changes, left}, loops);
  assert.equal(offer.label, 'まとめて変える');
  assert.match(offer.words, /主翼をうしろへ/);
});
test('a tail never outgrows the wing, however often it is asked for', () => {
  let parts = loops;
  for (let i = 0; i < 10; i++) {
    const made = scaledWing(parts, tailOf(parts)[0], 1.2);
    if (!made) break;
    parts = made;
  }
  assert.ok(spec(tailOf(parts)[0]).wing < 0.5 * spec(mainWing(parts)).wing);
  const {shape} = tailOf(settled(loops).parts)[0];
  assert.ok(shape.span < 0.71 * mainWing(loops).shape.span);
});
test('the plane the hall proposes and the samples want nothing', () => {
  assert.deepEqual(ailsOf(follow('plane')), []);
  for (const name of ['sport-jet', 'heavy-lifter', 'regional-twin'])
    assert.deepEqual(ailsOf(preset(name)), [], name);
});
test('the wheels go where the ring stands, and the craft does not sit down on its tail', () => {
  // With the wing far in front, over the place where the wheels belong nothing but the body.
  const bare = tipping.filter(p => !spec(p).wheel);
  let parts = putOn(bare, partOf('plane', 'main', bare), 'sph');
  parts = putOn(parts, partOf('plane', 'nose', parts), 'sph');
  assert.ok(ailsOf(tipping).some(a => a.id === 'tailheavy'));
  assert.ok(!ailsOf(parts).some(a => a.id === 'tailheavy'));
  assert.equal(partOf('plane', 'main', bare).out.y, -1);
});
test('an engine without fuel is named, and the tank that is offered feeds it', () => {
  let car = follow('car');
  const cabin = car.find(p => spec(p).control),
    jet = {
      id: 'jet',
      type: 'jet',
      p: [cabin.p[0], cabin.p[1], cabin.p[2] - spec(cabin).size[1] / 2 - 0.6],
      r: [Math.PI / 2, Math.PI, 0],
      parent: cabin.id,
      stage: 0,
      attachment: {mode: 'node', parentNode: 1, childNode: 0}
    };
  car = [...car, jet];
  assert.deepEqual(
    unfedEngines(car).map(p => p.id),
    ['jet']
  );
  const says = foresee({id: 'unfed', text: '', grave: 85, parts: ['jet']}, 'car', car);
  assert.match(says.text, /火がつきません/);
  assert.equal(says.offer.part.card, 'tank');
  assert.ok(says.offer.part.at.z < cabin.p[2] - 0.5, 'just before the engine');
  const tank = {
    id: 'tank',
    type: 'shapedBody',
    shape: says.offer.part.shape,
    p: jet.p,
    r: jet.r,
    parent: cabin.id,
    stage: 0
  };
  assert.deepEqual(unfedEngines([...car.filter(p => p !== jet), tank, {...jet, parent: 'tank'}]), []);
  assert.deepEqual(unfedEngines([tank, {...jet, parent: 'tank'}], new Map([['tank', 0]])).length, 1);
});
test('a car begun with a cockpit is asked for its wheels, before and behind', () => {
  let parts = [
    {
      id: 'root',
      type: 'cockpitFighter',
      p: [0, 5, 0],
      r: [Math.PI / 2, Math.PI, 0],
      parent: null,
      stage: 0,
      attachment: {mode: 'free'}
    }
  ];
  const asked = [];
  for (let next; (next = nextPart('car', parts)) && asked.length < 5;) {
    asked.push(next.id);
    parts = putOn(parts, next, 'sph');
  }
  assert.deepEqual(asked, ['front', 'rear']);
});
