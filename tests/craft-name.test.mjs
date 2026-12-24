import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {Flight} from '../dist/core.js';
import {part, preset} from '../dist/catalog.js';
import {cleanName, cutText, renameCraft, NAME_LIMIT} from '../dist/craft-name.js';
import {separationName} from '../dist/separation-name.js';
import {dockVessels, undockVessel} from '../dist/docking.js';
import {saveFlight, loadFlight} from '../dist/flight-save.js';
import {flightFromWorld, validateWorld, worldFromFlight} from '../dist/world-save.js';
import {
  launchWorld,
  renameWorldVessel,
  retireWorldVessel,
  worldTrackingList
} from '../dist/world-operations.js';

test('A typed name is one trimmed line of at most 80 characters, and never an empty one', () => {
  assert.equal(cleanName('  Vega 7 ', 'old'), 'Vega 7');
  assert.equal(cleanName('a\tb\r\nc', 'old'), 'a b c');
  for (const nothing of ['', '   ', '\u3000\u3000', '\u200b\u200d', '\n'])
    assert.equal(cleanName(nothing, 'old'), 'old');
  assert.equal(cleanName('<b>x</b> & "y"', 'old'), '<b>x</b> & "y"');
  assert.equal(cleanName('ひかり 🚀 सितारा نجم', 'old'), 'ひかり 🚀 सितारा نجم');
  assert.equal(cleanName('abc\u202edef', 'old'), 'abc def');
  assert.equal(cleanName('x'.repeat(100), 'old').length, NAME_LIMIT);
  // The limit falls into an emoji: it goes as a whole.
  const cut = cleanName('x'.repeat(79) + '🚀', 'old');
  assert.equal(cut, 'x'.repeat(79));
  assert.equal(cutText('🚀🚀', 3), '🚀');
  assert.ok(separationName('🚀'.repeat(40), 1).isWellFormed());
});
test('Stages dropped after a renaming take the new name, those dropped before keep theirs', () => {
  const f = new Flight(preset('returner'), 'orbit');
  f.vesselName = 'Pioneer';
  try {
    f.stageNext();
    f.stageNext();
    renameCraft(f, 'Vega');
    f.stageNext();
    assert.deepEqual(
      f.detached.map(v => v.vesselName),
      ['Pioneer / 分離 1', 'Vega / 分離 2']
    );
    renameCraft(f.detached[0], 'Old tank');
    const back = loadFlight(saveFlight(f));
    assert.deepEqual(
      [back, ...back.detached].map(v => v.vesselName),
      ['Vega', 'Old tank', 'Vega / 分離 2']
    );
    back.dispose();
  } finally {
    f.dispose();
  }
});
function pair() {
  const vessel = name => {
    const core = part('probe'),
      f = new Flight([core, part('dockingPort', [0, 0.321, 0], [0, 0, 0], core.id)], 'orbit');
    f.vesselName = name;
    return f;
  };
  const a = vessel('Station'),
    b = vessel('Ferry');
  a.q.identity();
  b.q.setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI);
  a.pos.set(0, 80000, 0);
  b.pos.set(0, 80000 + 0.884, 0);
  for (const v of [a, b]) v.vel.set(0, 0, 0);
  a.detached.push(b);
  return [a, b, a.parts[1].id, b.parts[1].id];
}
test('A docked whole is renamed with the craft it is named after; the other gets its own name back', () => {
  const [a, b, ai, bi] = pair();
  let f = dockVessels(a, b, ai, bi);
  assert.equal(f.vesselName, 'Station');
  renameCraft(f, 'Harbour');
  f = loadFlight(saveFlight(f));
  assert.equal(f.vesselName, 'Harbour');
  f = undockVessel(f, ai);
  assert.deepEqual(
    [f, ...f.detached].map(v => v.vesselName),
    ['Harbour', 'Ferry']
  );
  // Renamed apart, docked and undocked once more: the names of the first docking do not come back.
  renameCraft(f.detached[0], 'Ferry 2');
  f = undockVessel(dockVessels(f, f.detached[0], ai, bi), ai);
  assert.deepEqual(
    [f, ...f.detached].map(v => v.vesselName),
    ['Harbour', 'Ferry 2']
  );
  f.dispose();
});
test('A vessel of the parked world is renamed in a new world; its history keeps the name of its time', () => {
  let world = worldFromFlight(null, {universalTime: 100});
  world = launchWorld(world, {parts: preset('rocket'), name: 'One', environment: 'orbit'});
  const first = world.activeVesselId;
  world = launchWorld(world, {parts: preset('rover'), name: 'Two', environment: 'land'});
  const before = structuredClone(world),
    renamed = renameWorldVessel(world, first, '<i>星</i>');
  assert.deepEqual(world, before);
  assert.deepEqual(renamed.vessels.map(v => v.vesselName).sort(), ['<i>星</i>', 'Two'].sort());
  assert.equal(renamed.flightMeta.name, 'Two');
  assert.equal(renameWorldVessel(world, world.activeVesselId, 'Three').flightMeta.name, 'Three');
  assert.deepEqual(renamed.history, before.history);
  assert.equal(JSON.stringify(validateWorld(JSON.parse(JSON.stringify(renamed)))), JSON.stringify(renamed));
  const rows = worldTrackingList(renamed);
  assert.deepEqual(
    rows.map(r => [r.vesselName, r.name]),
    [
      ['Two', 'Two / 操作中'],
      ['<i>星</i>', '<i>星</i>']
    ]
  );
  assert.equal(loadFlight(flightFromWorld(renamed)).detached[0].vesselName, '<i>星</i>');
  assert.equal(retireWorldVessel(renamed, first, 'terminate').world.history.at(-1).name, '<i>星</i>');
  assert.throws(() => renameWorldVessel(world, 'nobody', 'x'));
  assert.throws(() => renameWorldVessel(world, first, 'x'.repeat(81)));
});
