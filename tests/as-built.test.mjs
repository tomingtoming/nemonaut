// A craft looks as it did when it left the hall: after its stages have gone, docked, saved, loaded in a page that knows nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/sample-craft.js';
import {builtOf, forgetBuilts} from '../dist/as-built.js';
import {keepBefore, readBefore} from '../dist/before-blast.js';
import {preset} from '../dist/catalog.js';
import * as T from 'three';
import {craftDress, frozenLivery} from '../dist/craft-livery.js';
import {CraftBuilder, body, round} from '../dist/craft-builder.js';
import {Flight} from '../dist/core.js';
import {dockVessels, undockVessel} from '../dist/docking.js';
import {craftDresser, dressCode, fittings, flyingDresser} from '../dist/dress.js';
import {examples} from '../dist/examples.js';
import {fleet} from '../dist/fleet.js';
import {loadFlight, saveFlight} from '../dist/flight-save.js';
import {freshLaunchParts, launchIntoFleet} from '../dist/launch-fleet.js';
import {readSave, saveText} from '../dist/paint-save.js';
import {surroundAll} from '../dist/part-visuals.js';
import {retireWorldVessels} from '../dist/world-operations.js';
import {flightFromWorld, worldFromFlight} from '../dist/world-save.js';

/** All that a part's looks are made of, by its name. */
function looks(parts) {
  const craft = flyingDresser(parts, 'high', all => craftDress(all, false)),
    around = surroundAll(parts, true, craft);
  return new Map(
    parts.map(p => [
      p.id,
      JSON.stringify([dressCode(p, craft), fittings(p, craft), p.shape ? around.get(p.id) : null])
    ])
  );
}
const looksOf = f => new Map(fleet(f).flatMap(v => [...looks(v.parts)])),
  /** The flight as another page reads it: through the text of a save, with nothing remembered. */
  anew = f => {
    const text = saveText(saveFlight(f));
    forgetBuilts();
    return loadFlight(readSave(text));
  },
  same = (now, then, what) => {
    assert.ok(now.size > 0);
    for (const [id, look] of now) assert.equal(look, then.get(id), what);
  };
const launch = key =>
  launchIntoFleet(null, {parts: preset(key), environment: 'orbit', name: 'Meridian', universalTime: 0});

test('the last stages of every sample look as in the whole craft, before and after a load in a new page', () => {
  for (const key of Object.keys(examples)) {
    const f = launch(key),
      whole = looks(f.parts);
    assert.equal(saveFlight(f).built, undefined, 'whole, it needs nobody to tell');
    for (let i = 0; i < 9 && f.parts.length > 1; i++) {
      const count = f.parts.length;
      f.stageNext();
      if (f.parts.length === count) continue;
      same(looksOf(f), whole, `${key}, stage ${i} gone`);
      const back = anew(f);
      same(looksOf(back), whole, `${key}, stage ${i} gone, loaded`);
      back.dispose();
    }
    f.dispose();
  }
});

test('in flight it wears the very fittings it had in the hall', () => {
  for (const key of ['moon-expedition', 'sport-jet', 'research-ship', 'booster-launcher']) {
    const parts = preset(key),
      hall = craftDresser(parts, craftDress(parts, true, 'Meridian'), 'high'),
      f = launch(key),
      flies = flyingDresser(f.parts, 'high', all => craftDress(all, false));
    assert.equal(f.parts.length, parts.length);
    for (const [i, p] of parts.entries()) {
      assert.equal(f.parts[i].type, p.type);
      assert.deepEqual(
        flies.built.get(f.parts[i].id).craft.details.get(f.parts[i].id),
        hall.details.get(p.id),
        key
      );
    }
    f.dispose();
  }
});
/** The upper stage of the Moon rocket, everything under it gone for good. */
function upperStage(key = 'moon-expedition') {
  const f = launch(key),
    whole = looks(f.parts),
    count = f.parts.length;
  while (f.parts.length === count) f.stageNext();
  for (const v of f.detached.splice(0)) v.dispose();
  return {f, whole};
}
test('an upper tank in foam is not taken for the first stage of a craft of its own', () => {
  const {f, whole} = upperStage(),
    // As it was: the design on the stand, measured as it stands.
    alone = craftDresser(f.parts, craftDress(f.parts, true, 'Meridian'), 'high'),
    tank = f.parts.find(p => p.shape?.kind === 'body' && p.shape.use === 'tank');
  assert.notEqual(
    JSON.stringify([dressCode(tank, alone)]),
    JSON.stringify([JSON.parse(whole.get(tank.id))[0]])
  );
  const back = anew(f);
  same(looksOf(back), whole, 'the upper stage alone');
  // Again and again, and from any vessel of the world.
  const more = anew(back);
  same(looksOf(more), whole, 'twice');
  for (const v of [f, back, more]) v.dispose();
});
test('what comes back after a blast looks as before it, in a new page too', () => {
  const {f, whole} = upperStage(),
    kept = new Map(),
    storage = {
      getItem: k => kept.get(k) ?? null,
      setItem: (k, v) => void kept.set(k, v),
      removeItem: k => void kept.delete(k)
    };
  keepBefore(storage, {record: saveFlight(f), ids: [f.vesselId], lost: ['Meridian'], others: 0});
  f.dispose();
  forgetBuilts();
  const back = loadFlight(readBefore(storage).record);
  same(looksOf(back), whole, 'the way back');
  back.dispose();
});
test('a world keeps it whoever is flown, and when a stage of it is cleared away', () => {
  const f = launch('moon-expedition'),
    whole = looks(f.parts),
    count = f.parts.length;
  while (f.parts.length === count) f.stageNext();
  let world = JSON.parse(JSON.stringify(worldFromFlight(saveFlight(f))));
  forgetBuilts();
  const [dropped] = world.vessels.filter(v => v.vesselId !== world.activeVesselId);
  const other = loadFlight(flightFromWorld(world, {activeVesselId: dropped.vesselId}));
  same(looksOf(other), whole, 'the stage that was let go, flown');
  other.dispose();
  ({world} = retireWorldVessels(world, [{id: dropped.vesselId, mode: 'terminate'}]));
  world = JSON.parse(JSON.stringify(world));
  forgetBuilts();
  const back = loadFlight(flightFromWorld(world));
  same(looksOf(back), whole, 'after the other was cleared away');
  back.dispose();
  f.dispose();
});
/** A tug whose lower stage has gone, its port on top. */
function tug(name) {
  const c = new CraftBuilder('vab'),
    core = c.root('probe', [0, 9, 0]),
    upper = c.join(core, body(2, round(1.25), round(1.25), {use: 'tank'})),
    light = c.join(upper, 'engine', {stage: 1}),
    ring = c.join(light, 'decoupler', {stage: 1}),
    lower = c.join(ring, body(4, round(1.25), round(1.25), {use: 'tank'}));
  c.join(core, 'dockingPort', {}, 0);
  c.join(lower, 'engine');
  const f = new Flight(frozenLivery(freshLaunchParts(c.done()), name), 'orbit'),
    whole = looks(f.parts);
  for (let i = 0; i < 3; i++) f.stageNext();
  for (const v of f.detached.splice(0)) v.dispose();
  assert.equal(f.parts.length, 4);
  return {f, whole, port: f.parts.find(p => p.type === 'dockingPort').id};
}
test('two craft that dock go on looking like themselves, together and apart', () => {
  const a = tug('Asagi'),
    b = tug('Benkei'),
    whole = new Map([...a.whole, ...b.whole]);
  a.f.q.identity();
  b.f.q.setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI);
  a.f.pos.set(0, 80000, 0);
  b.f.pos.set(0, 80000 + 2 * a.f.parts.find(p => p.id === a.port).p[1] + 0.242, 0);
  a.f.vel.set(0, 0, 0);
  b.f.vel.set(0, 0, 0);
  a.f.detached = [b.f];
  const merged = dockVessels(a.f, b.f, a.port, b.port);
  same(looksOf(merged), whole, 'docked');
  const back = anew(merged);
  same(looksOf(back), whole, 'docked, loaded');
  const apart = undockVessel(back, a.port);
  same(looksOf(apart), whole, 'parted again');
  const again = anew(apart);
  same(looksOf(again), whole, 'parted again, loaded');
  again.dispose();
});
test('an old save opens: what stands is dressed by the frame it took off in; what is no craft is passed over', () => {
  const {f, whole} = upperStage(),
    save = JSON.parse(JSON.stringify(saveFlight(f))),
    tank = f.parts.find(p => p.shape?.kind === 'body' && p.shape.use === 'tank');
  assert.ok(save.built.length === 1);
  const {built, ...old} = save;
  forgetBuilts();
  const back = loadFlight(old);
  // (The stuff it is made of comes from the frame; its fittings are laid out on what is left, as before.)
  assert.equal(looks(back.parts).size, f.parts.length);
  assert.equal(
    JSON.parse(looks(back.parts).get(tank.id))[0].split(',')[1],
    JSON.parse(whole.get(tank.id))[0].split(',')[1]
  );
  back.dispose();
  for (const broken of [
    null,
    7,
    'x',
    [null],
    [{parts: 3}],
    [{parts: ['nobody']}],
    [{parts: [{id: 'a', type: 'none'}]}],
    [{...built[0], parts: built[0].parts.slice(1)}]
  ]) {
    forgetBuilts();
    const one = loadFlight({...structuredClone(old), built: broken});
    assert.equal(one.parts.length, f.parts.length);
    assert.equal(looks(one.parts).size, f.parts.length);
    one.dispose();
  }
  f.dispose();
});
test('what a save carries for it is no more than the parts that are gone', () => {
  for (const key of Object.keys(examples)) {
    const f = launch(key),
      whole = saveText(saveFlight(f)).length;
    for (let i = 0; i < 9; i++) f.stageNext();
    for (const v of f.detached.splice(0)) v.dispose();
    const save = saveFlight(f);
    assert.ok(saveText(save).length < 1.2 * whole + 2000, `${key}: ${saveText(save).length} of ${whole}`);
    for (const p of f.parts) assert.ok(builtOf(p.id), key);
    f.dispose();
  }
});
