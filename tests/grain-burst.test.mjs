// Grains that go off, as they are seen and heard: by the energy and the distance, one soft flash and never a flicker, a cloud
// that belongs to its world, a blast that comes late.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {OBORO, MOON, PRIMARY} from '../dist/bodies.js';
import {puffsOf} from '../dist/burst-cloud.js';
import {shine} from '../dist/burst-sky.js';
import {
  FlashVeil,
  VEIL,
  blastArrives,
  blastLevel,
  cloudRisen,
  cloudSize,
  fireballRadius,
  intoAir,
  kilotons,
  lightDelay,
  sunsAt,
  veilOf
} from '../dist/grain-burst.js';
import {SCATTER_LASTS, scatterWay} from '../dist/grain-scatter.js';
import {blastHits} from '../dist/sound-mix.js';

/** Milliseconds from the blast to the dialog that names the losses. */
const SEEN = Number(
    /SEEN = (\d+)/.exec(readFileSync(new URL('../src/blast-aftermath.ts', import.meta.url), 'utf8'))[1]
  ),
  C = 299792458,
  GRAM = 1e-3 * C * C,
  FULL = 100 * C * C;
test('a gram and a full tank are not alike', () => {
  assert.ok(Math.abs(kilotons(GRAM) - 21.5) < 0.5 && Math.abs(kilotons(FULL) / 1e6 - 2.15) < 0.05);
  // Seen from 1000 km the one is a star, the other takes the view.
  assert.ok(veilOf(sunsAt(GRAM, 1e6)) === 0 && veilOf(sunsAt(FULL, 1e6)) > 0.8);
  assert.ok(sunsAt(FULL, 2e6) * 4 - sunsAt(FULL, 1e6) < 1e-9);
  // The rules of real explosions: 21 kt some 170 m of fire and 13 km of cloud, 50 Mt four and seventy kilometres.
  assert.ok(Math.abs(fireballRadius(21) - 170) < 20 && Math.abs(fireballRadius(5e4) - 3800) < 400);
  assert.ok(
    Math.abs(cloudSize(21, 1e6).height - 12700) < 1000 && Math.abs(cloudSize(5e4, 1e6).height - 70000) < 4000
  );
  assert.ok(cloudSize(2e6, PRIMARY.atmosphereTop).height < PRIMARY.atmosphereTop, 'no cloud without air');
});
test('anywhere a craft is lost by it the view is white', () => {
  // (grain-blast.test.mjs: a pod within 67 km of 100 kg in space, a small station within 149.)
  assert.ok(veilOf(sunsAt(FULL, 149e3)) === VEIL.most && veilOf(sunsAt(FULL, 67e3)) === VEIL.most);
  assert.ok(veilOf(sunsAt(FULL, 5e6)) < 0.5 * VEIL.most);
  // Near the ground it is 43 to 65 km: the fire is smaller than that, the blast there as loud as it can be.
  const kt = kilotons(intoAir({energy: FULL, density: 1.2}));
  assert.ok(fireballRadius(kt) < 43000 && fireballRadius(kt) > 10000);
  assert.ok(blastLevel(kt, 43000) === 1 && blastLevel(kt, 65000) > 0.9 && blastLevel(kt, 400000) < 0.4);
});
test('the light takes its time between two worlds', () => {
  assert.ok(lightDelay(1.2e7) < 0.05 && Math.abs(lightDelay(9e9) - 30) < 0.1);
});
test('in space there is no fire: only air takes half of it', () => {
  const at = {energy: FULL, time: 0, at: new T.Vector3()};
  assert.equal(intoAir({...at, body: MOON, density: 0}), 0);
  assert.ok(intoAir({...at, body: PRIMARY, density: 1.2}) > 0.48 * FULL);
  assert.ok(intoAir({...at, body: OBORO, density: 5}) <= 0.5 * FULL);
});
test('one flash, soft in and out, however many go off and however fast time runs', () => {
  const veil = new FlashVeil(),
    levels = [];
  for (let t = 0; t < 4.9; t += 1 / 60) {
    // A tank every tenth of a second.
    if (Math.floor(t * 10) !== Math.floor((t - 1 / 60) * 10)) veil.flash(0.9, t);
    levels.push(veil.level(t));
  }
  const steps = levels.slice(1).map((v, i) => v - levels[i]),
    turns = steps.filter((d, i) => i && Math.sign(d) !== Math.sign(steps[i - 1]) && d < 0).length;
  assert.ok(Math.max(...levels) > 0.8 && Math.max(...levels) <= VEIL.most);
  assert.equal(turns, 1, 'it rises once and falls once');
  assert.ok(Math.max(...steps.map(Math.abs)) < 0.2, 'no jump from one picture to the next');
  assert.ok(steps.slice(20).every(d => d <= 0));
  // It goes altogether, before the dialog comes that names what was lost, and a later one comes again.
  const once = new FlashVeil();
  once.flash(0.9, 0);
  assert.ok(FlashVeil.OVER < SEEN / 1000);
  assert.equal(once.level(FlashVeil.OVER), 0);
  assert.ok(once.level(2) < 0.15);
  once.flash(0.5, 21);
  assert.ok(once.level(21.3) > 0.3);
  once.clear();
  assert.equal(once.level(21.3), 0);
});
test('whoever asked for little motion gets a pale veil that comes slowly', () => {
  assert.ok(veilOf(1e9, true) <= VEIL.calm && VEIL.calm < 0.2);
  const veil = new FlashVeil();
  veil.flash(veilOf(1e9, true), 0, true);
  let most = 0;
  for (let t = 0; t < 3; t += 1 / 60) most = Math.max(most, veil.level(t + 1 / 60) - veil.level(t));
  assert.ok(most < 0.02);
  assert.ok(shine(-1) === 0 && shine(0.1) > 0.7 && shine(3) < 0.1);
});
test('the cloud climbs from its place and is even all round, few puffs or many', () => {
  const kt = kilotons(FULL / 2);
  for (const count of [56, 240]) {
    let before = 0;
    for (const age of [5, 60, 300]) {
      const puffs = puffsOf(count, {kt, age, height: 2000, top: 70000}),
        top = Math.max(...puffs.map(p => p.y + p.size)),
        cap = puffs.slice(0, Math.round(0.58 * count)),
        middle = k => cap.reduce((n, p) => n + p[k], 0) / cap.length,
        wide = Math.max(...cap.map(p => Math.hypot(p.x, p.z)));
      assert.ok(puffs.every(p => Object.values(p).every(Number.isFinite)));
      assert.ok(top > before, `${age} s`);
      assert.ok(top < 76000, `${age} s: ${top}, clear of a low orbit`);
      assert.ok(Math.hypot(middle('x'), middle('z')) < 0.1 * wide, 'not lopsided');
      before = top;
    }
  }
  assert.ok(cloudRisen(0) === 0 && cloudRisen(240) > 0.9);
});
test('the blast comes with the sound, and is not heard in space', () => {
  assert.equal(blastArrives(34000), 100);
  const kt = kilotons(GRAM / 2);
  assert.ok(blastLevel(kt, 1000) === 1 && blastLevel(kt, 20000) < 0.35 && blastLevel(kt, 3e6) === 0);
  assert.deepEqual(blastHits(1, 0), []);
  const near = blastHits(1, 1.2),
    far = blastHits(0.1, 1.2);
  assert.ok(near.length > far.length && near[0].level > far[0].level && near[0].cut > far[0].cut);
  assert.ok(
    near.some(h => h.delay > 0.5),
    'it rolls on'
  );
});
test('grains out of a tank fly on in space, and are held by air', () => {
  assert.equal(scatterWay(SCATTER_LASTS, 0), SCATTER_LASTS);
  assert.ok(scatterWay(SCATTER_LASTS, 1) < 1);
});
