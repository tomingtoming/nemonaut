// Solar wings that fold: the pack lies on the hull inside its box, the state counts in power, mass and collider, and
// opening one in flight leaves the craft's motion alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PARTS, part, spec} from '../dist/catalog.js';
import {partCenter} from '../dist/aero.js';
import {bodyDragBoxes} from '../dist/body-drag.js';
import {Flight, validateCraft} from '../dist/core.js';
import {loadCraft, saveCraft} from '../dist/craft-save.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {assignActionGroup} from '../dist/action-groups.js';
import {fireActionGroup} from '../dist/action-group-fire.js';
import {partActions, setPartAction} from '../dist/part-actions.js';
import {angularMomentum} from '../dist/angular-momentum.js';
import {fineModelUrl, partModelUrl} from '../dist/hero-parts.js';
import {solarGeneration} from '../dist/power.js';
import {sunStrength, sunward} from '../dist/celestial.js';
import {drainText, powerReport} from '../dist/power-report.js';
import {flightAlerts} from '../dist/flight-prompt.js';
import {SHUT_IN, wingsShutIn} from '../dist/enclosed.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import {makeSolarWing, poseSolarWing, updateSolarVisual} from '../dist/solar-wing-visual.js';
import {
  SOLAR_TRAVEL_TIME,
  foldedBox,
  foldsUp,
  isFolded,
  setSolarWings,
  trackAngle,
  windTooStrong,
  wingsState
} from '../dist/solar-wings.js';

const WINGS = Object.keys(PARTS).filter(foldsUp);
async function model(url) {
  const data = await readFile(new URL('../dist/' + url, import.meta.url));
  return (
    await new GLTFLoader().parseAsync(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      ''
    )
  ).scene;
}
// (Without the drum of its drive, which reaches into the hull.)
const boundsOf = o => {
  o.updateMatrixWorld(true);
  const box = new T.Box3(),
    add = q => {
      if (/^Reach/.test(q.name)) return;
      if (q.isMesh) box.union(new T.Box3().setFromObject(q, true));
      q.children.forEach(add);
    };
  add(o);
  return box;
};
const near = (a, b, e, message) => assert.ok(Math.abs(a - b) <= e, `${message ?? ''} ${a} vs ${b}`);

test('three wings fold; the panel that lies on a deck does not', () => {
  assert.deepEqual(WINGS, ['solar', 'solarLarge', 'solarArray']);
  assert.equal(foldsUp('solarDeck'), false);
});
for (const type of WINGS)
  for (const url of [partModelUrl(type), fineModelUrl(type)])
    test(`${type}, ${url}: open it fills its box, folded it lies flat on the hull in its pack's box`, async () => {
      const wing = await model(url),
        size = spec(part(type)).size;
      makeSolarWing(wing, {type});
      const open = boundsOf(wing);
      for (const [i, axis] of ['x', 'y', 'z'].entries()) {
        near(open.min[axis], -size[i] / 2, 0.02, axis);
        near(open.max[axis], size[i] / 2, 0.02, axis);
      }
      poseSolarWing(wing, 0);
      const folded = boundsOf(wing),
        box = foldedBox(type);
      for (const [i, axis] of ['x', 'y', 'z'].entries()) {
        assert.ok(folded.min[axis] >= box.center[i] - box.size[i] / 2 - 0.012, `${axis} ${folded.min[axis]}`);
        assert.ok(folded.max[axis] <= box.center[i] + box.size[i] / 2 + 0.012, `${axis} ${folded.max[axis]}`);
      }
      assert.ok(box.size[0] < 0.25 * size[0], 'a pack is much shorter than the wing');
      // On its way it never swings back through the hull it stands on.
      for (let open = 0; open <= 1; open += 0.05) {
        poseSolarWing(wing, open);
        assert.ok(boundsOf(wing).min.x > -size[0] / 2 - 0.05, `at ${open.toFixed(2)}`);
      }
    });

const craft = open => {
  const probe = part('probe'),
    wing = {...part('solarLarge', [4.6, 0, 0], [0, 0, 0], probe.id), solarOpen: open};
  return [probe, wing];
};
test('power, drag and mass centre follow the state; without the setting a wing is open', () => {
  const [probe, wing] = craft(false),
    day = sunward(new T.Vector3(), 0).multiplyScalar(680000),
    q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), sunward(day, 0));
  assert.equal(solarGeneration([wing], day, q), 0);
  near(solarGeneration([{...wing, solarOpen: undefined}], day, q), 6.4 * sunStrength(day, 0), 1e-6);
  assert.ok(partCenter(wing).x < 1 && partCenter({...wing, solarOpen: true}).x === 4.6);
  const reach = open =>
    Math.max(...bodyDragBoxes([probe, {...wing, solarOpen: open}]).map(b => b.center.x + b.half.x));
  assert.ok(reach(false) < 1.6 && reach(true) > 8);
  assert.equal(isFolded({type: 'probe', solarOpen: false}), false);
});
test('an open wing turns about its boom to the sun, from whichever side it shines; along the boom it gets nothing', () => {
  const day = sunward(new T.Vector3(), 0).multiplyScalar(680000),
    sun = sunward(day, 0),
    full = 0.8 * sunStrength(day, 0),
    wing = r => part('solar', [0, 0, 0], r),
    looking = from => new T.Quaternion().setFromUnitVectors(from.clone().normalize(), sun),
    gives = (from, p = wing([0, 0, 0])) => solarGeneration([p], day, looking(from));
  for (const from of [
    [0, 0, 1],
    [0, 0, -1],
    [0, 1, 0],
    [0, -1, 0],
    [0, 2, -1]
  ])
    near(gives(new T.Vector3(...from)), full, 1e-9, String(from));
  near(gives(new T.Vector3(1, 0, 1)), full * Math.SQRT1_2, 1e-9, 'one axis only');
  near(gives(new T.Vector3(1, 0, 0)), 0, 1e-6, 'the boom at the sun');
  // The pair of a craft is lit as a whole, however its second wing was put on.
  const pair = turn => solarGeneration([wing([0, 0, 0]), wing(turn)], day, looking(new T.Vector3(0, 0, -1)));
  near(pair([0, 0, Math.PI]), 2 * full, 1e-9);
  near(pair([0, Math.PI, 0]), 2 * full, 1e-9);
  // What lies on a deck stays as it lies, and a folded wing gives nothing.
  assert.equal(gives(new T.Vector3(0, 0, -1), part('solarDeck')), 0);
  assert.equal(gives(new T.Vector3(0, 0, 1), {...wing([0, 0, 0]), solarOpen: false}), 0);
});
test('it is seen to turn, slowly, by the way its cells are reckoned to look, and only when it is spread', async () => {
  const wing = await model(partModelUrl('solarLarge')),
    o = new T.Object3D(),
    p = {...part('solarLarge'), solarOpen: false},
    day = sunward(new T.Vector3(), 0).multiplyScalar(680000),
    sun = sunward(day, 0),
    q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0.3, -1, -0.2).normalize(), sun),
    f = {universalTime: 0, pos: day, q},
    yoke = wing.getObjectByName('SolarYoke');
  makeSolarWing(wing, p);
  o.add(wing);
  o.userData.solarWing = wing;
  updateSolarVisual(o, f, p);
  assert.equal(yoke.rotation.x, 0);
  p.solarOpen = true;
  f.universalTime = 0.5 * SOLAR_TRAVEL_TIME;
  updateSolarVisual(o, f, p);
  assert.equal(yoke.rotation.x, 0, 'not while it unfolds');
  for (let i = 0; i < 8; i++) {
    f.universalTime += 1;
    updateSolarVisual(o, f, p);
  }
  const angle = trackAngle(p, q, sunward(day, f.universalTime));
  assert.ok(Math.abs(yoke.rotation.x) > 0.1 && Math.abs(yoke.rotation.x) < Math.abs(angle), 'on its way');
  f.universalTime += 100;
  updateSolarVisual(o, f, p);
  const cells = new T.Vector3(0, 0, 1).applyEuler(new T.Euler(yoke.rotation.x, 0, 0)).applyQuaternion(q),
    now = sunward(day, f.universalTime),
    boom = new T.Vector3(1, 0, 0).applyQuaternion(q);
  near(cells.dot(now), Math.sqrt(1 - boom.dot(now) ** 2), 1e-6, 'as near as one axis takes it');
  // It turns about its boom: a quarter turn swaps its height and its depth.
  poseSolarWing(wing, 1, Math.PI / 2);
  const box = boundsOf(wing);
  assert.ok(box.max.z - box.min.z > 1.9 && Math.abs(box.max.z + box.min.z) < 0.1);
});
test('opening a wing in flight keeps the centre of mass and the angular momentum', () => {
  const f = new Flight(craft(false), 'orbit');
  try {
    f.omega.set(0.1, 0.2, -0.05);
    f.step(1 / 120);
    const heart = () => f.pos.clone().add(f.stats.com.clone().applyQuaternion(f.q)),
      at = heart(),
      turning = angularMomentum(f.body, f.q, f.omega),
      velocity = f.vel.clone();
    assert.equal(wingsState(f.parts), 'folded');
    assert.equal(powerReport(f).sun, 'folded');
    assert.match(drainText(powerReport(f), 0, false), /たたんだまま/);
    assert.equal(setSolarWings(f, true), true);
    assert.equal(setSolarWings(f, true), false, 'nothing left to open');
    assert.ok(heart().distanceTo(at) < 1e-6);
    assert.ok(angularMomentum(f.body, f.q, f.omega).distanceTo(turning) < 1e-6 * (1 + turning.length()));
    assert.ok(f.vel.distanceTo(velocity) < 1e-9);
    assert.ok(f.omega.length() < 0.2, 'spread wide it turns more slowly');
    for (let i = 0; i < 120; i++) f.step(1 / 120);
    assert.equal(f.crashed, false);
  } finally {
    f.dispose();
  }
});
test('the part window and an action group work it, and it is saved', () => {
  const made = craft(false),
    parts = assignActionGroup(made, made[1].id, 'solarOpen', 3),
    [, wing] = parts;
  assert.deepEqual(wing.actionGroups, {solarOpen: [3]});
  const f = new Flight(parts, 'orbit');
  try {
    assert.equal(partActions(f, wing.id).find(a => a.key === 'solarOpen').on, false);
    assert.equal(setPartAction(f, wing.id, 'solarOpen', true), true);
    assert.equal(partActions(f, wing.id).find(a => a.key === 'solarOpen').on, true);
    const {ran} = fireActionGroup(f, 3);
    assert.deepEqual(ran, [{operation: 'solarOpen', on: false, count: 1}]);
    const back = loadFlight(JSON.parse(JSON.stringify(saveFlight(f))));
    assert.equal(wingsState(back.parts), 'folded');
    back.dispose();
  } finally {
    f.dispose();
  }
  const kept = loadCraft(JSON.parse(JSON.stringify(saveCraft(craft(false), 'x'))));
  assert.equal(kept[1].solarOpen, false);
});
test('in a closed hold a wing stays folded and says why; with the doors open it opens', () => {
  const round = {w: 3.2, h: 3.2, n: 2},
    hold = {
      ...part('shapedBody'),
      shape: {
        kind: 'body',
        length: 8,
        front: round,
        rear: round,
        use: 'bay',
        bay: {from: 0.15, to: 0.85, half: 1.2}
      }
    },
    probe = {...part('probe', [0, 0, 0], [0, 0, 0], hold.id)},
    wing = {...part('solar', [1.63, 0, 0], [0, 0, 0], probe.id), solarOpen: false},
    f = new Flight([hold, probe, wing], 'orbit');
  try {
    assert.deepEqual([...wingsShutIn(f.parts)], [wing.id]);
    assert.match(SHUT_IN, /扉を開いて/);
    assert.equal(setPartAction(f, wing.id, 'solarOpen', true), false);
    assert.equal(wingsState(f.parts), 'folded');
    assert.equal(setPartAction(f, hold.id, 'cargoOpen', true), true);
    assert.equal(wingsShutIn(f.parts).size, 0);
    assert.equal(setPartAction(f, wing.id, 'solarOpen', true), true);
    assert.equal(wingsState(f.parts), 'open');
  } finally {
    f.dispose();
  }
});
test('a wing put on a rocket starts folded, one built lying down starts open', () => {
  const tank = part('tank'),
    put = bay =>
      symmetricParts(
        [tank],
        'solar',
        {
          pos: new T.Vector3(1.6, 0, 0),
          q: new T.Quaternion(),
          parent: tank.id,
          attachment: {mode: 'surface'}
        },
        'mirror',
        bay
      );
  assert.deepEqual(
    put('vab').map(p => p.solarOpen),
    [false, false]
  );
  assert.deepEqual(
    put('sph').map(p => p.solarOpen),
    [undefined, undefined]
  );
});
test('open wings in a strong wind are warned of, folded ones are not', () => {
  assert.equal(windTooStrong(craft(true), 5000), true);
  assert.equal(windTooStrong(craft(false), 5000), false);
  assert.equal(windTooStrong(craft(true), 100), false);
  const calm = {
    started: true,
    landed: false,
    crashed: false,
    thrust: true,
    fuelRatio: 1,
    heat: 'ok',
    stalled: false
  };
  assert.deepEqual(flightAlerts(calm), []);
  assert.deepEqual(
    flightAlerts({...calm, wind: true}).map(a => [a.level, a.text]),
    [['warn', '太陽翼に強い風']]
  );
});
test('on screen a wing takes its time by the clock of the flight', async () => {
  const o = new T.Group(),
    wing = await model(partModelUrl('solar')),
    // (Its cells to the sun, so that it only unfolds.)
    pos = sunward(new T.Vector3(), 0).multiplyScalar(680000),
    q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), sunward(pos, 0)),
    at = universalTime => ({universalTime, pos, q}),
    p = {...part('solar'), solarOpen: false};
  makeSolarWing(wing, p);
  o.add(wing);
  o.userData.solarWing = wing;
  const width = () => boundsOf(wing).getSize(new T.Vector3()).x;
  updateSolarVisual(o, at(0), p);
  const folded = width();
  p.solarOpen = true;
  updateSolarVisual(o, at(SOLAR_TRAVEL_TIME / 2), p);
  assert.ok(width() > folded + 0.1 && width() < 1.95);
  updateSolarVisual(o, at(SOLAR_TRAVEL_TIME * 1.01), p);
  near(width(), 2, 0.03);
});

test('a craft file with a bad wing setting is refused', () => {
  const wing = {id: 'w', type: 'solar', parent: null, p: [0, 0, 0], r: [0, 0, 0], stage: 0};
  assert.throws(() => validateCraft({version: 1, parts: [{...wing, solarOpen: 'yes'}]}), /操作設定が不正/);
  assert.throws(
    () => validateCraft({version: 1, parts: [{...wing, type: 'solarDeck', solarOpen: true}]}),
    /太陽翼の開閉/
  );
});
