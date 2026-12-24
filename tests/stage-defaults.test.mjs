import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, preset} from '../dist/catalog.js';
import {Flight} from '../dist/core.js';
import {examples} from '../dist/examples.js';
import {stagePerformance} from '../dist/resources.js';
import {chuteHazard, placementStages, stagingHazards, repairStaging} from '../dist/stage-defaults.js';
import {symmetricParts} from '../dist/symmetry-placement.js';
import * as T from 'three';

/** Places `groups` (arrays of parts placed by one click) on `parts` in turn, each with stage 0 as the workshop creates them. */
function place(parts, groups) {
  let built = structuredClone(parts);
  for (const group of groups) {
    const result = placementStages(
      built,
      group.map(p => ({...structuredClone(p), stage: 0}))
    );
    built = [...result.parts, ...result.created];
  }
  return built;
}
/** A preset rebuilt part by part from its root, in tree order; parts in `together` lists are placed by one click. */
function rebuilt(kind, together = []) {
  const source = preset(kind),
    order = [],
    visit = id => {
      for (const p of source.filter(p => p.parent === id)) {
        order.push(p);
        visit(p.id);
      }
    };
  visit(null);
  const groups = [],
    grouped = new Set(together.flat());
  for (const ids of together)
    groups.push({at: Math.min(...ids.map(id => order.findIndex(p => p.id === id))), ids});
  const clicks = [];
  for (const [i, p] of order.entries()) {
    const group = groups.find(g => g.at === i);
    if (group) clicks.push(group.ids.map(id => source.find(p => p.id === id)));
    else if (!grouped.has(p.id)) clicks.push([p]);
  }
  const result = place([], clicks);
  return {source, stages: id => result.find(p => p.id === id).stage};
}
const stagedTypes = p => PARTS[p.type].thrust || PARTS[p.type].decoupler || PARTS[p.type].parachute;

/** The starter rocket with a pair of side boosters: radial separator, tank and engine on each side. */
function boosted(stageOf = null) {
  const core = preset('rocket'),
    donor = preset('asparagus'),
    rings = donor.filter(p => p.type.startsWith('radialDecoupler')),
    tank = core.find(p => p.type === 'tank'),
    donorCore = donor.find(p => !p.parent),
    lift = tank.p[1] - donorCore.p[1],
    clicks = [];
  const moved = (p, parent, id) => ({
    ...structuredClone(p),
    id,
    parent,
    p: [p.p[0], p.p[1] + lift, p.p[2]],
    fuelCrossfeed: undefined
  });
  const pairs = {ring: [], tank: [], engine: []};
  for (const [i, ring] of rings.entries()) {
    const boosterTank = donor.find(p => p.parent === ring.id && p.type === 'tank'),
      engine = donor.find(p => p.parent === boosterTank.id && PARTS[p.type].thrust);
    pairs.ring.push(moved(ring, tank.id, 'ring' + i));
    pairs.tank.push(moved(boosterTank, 'ring' + i, 'boosterTank' + i));
    pairs.engine.push({...moved(engine, 'boosterTank' + i, 'boosterEngine' + i), type: 'engine'});
  }
  clicks.push(pairs.ring, pairs.tank, pairs.engine);
  const parts = place(core, clicks);
  if (stageOf) for (const p of parts) p.stage = stageOf(p);
  return parts;
}

test('placing the example rockets part by part gives the staging they ship with', () => {
  for (const kind of ['rocket', 'launcher', 'returner', 'atlas']) {
    const {source, stages} = rebuilt(kind);
    for (const p of source.filter(stagedTypes)) assert.equal(stages(p.id), p.stage, kind + ' ' + p.type);
  }
  // Trident's two radial separators are one symmetric placement.
  const rings = preset('asparagus')
    .filter(p => p.type.startsWith('radialDecoupler'))
    .map(p => p.id);
  const {source, stages} = rebuilt('asparagus', [rings]);
  for (const p of source.filter(stagedTypes)) assert.equal(stages(p.id), p.stage, 'asparagus ' + p.type);
});

test('side boosters on new separators light with the core and leave on the next press', () => {
  const parts = boosted(),
    stage = id => parts.find(p => p.id === id).stage;
  assert.equal(stage('ring0'), 1);
  assert.equal(stage('ring1'), 1);
  assert.equal(stage('boosterEngine0'), 0);
  assert.equal(stage('boosterEngine1'), 0);
  assert.equal(parts.find(p => p.type === 'engine' && !p.id.startsWith('booster')).stage, 0);
  assert.deepEqual(stagingHazards(parts), []);
  const f = new Flight(parts, 'land');
  try {
    f.throttle = 1;
    f.stageNext();
    assert.equal(f.active.size, 3, 'core and both boosters burn');
    assert.equal(f.detached.length, 0, 'nothing leaves at ignition');
    for (let i = 0; i < 120 * 5; i++) f.step(1 / 120);
    assert.equal(f.crashed, false);
    assert.equal(f.parts.length, parts.length);
    assert.ok(f.orbit.altitude > 20, 'climbing: ' + f.orbit.altitude);
    f.stageNext();
    assert.equal(f.detached.length, 2, 'both boosters leave');
    assert.equal(f.parts.length, preset('rocket').length);
    for (let i = 0; i < 120 * 3; i++) f.step(1 / 120);
    assert.equal(f.crashed, false);
  } finally {
    f.dispose();
  }
});

test('everything in stage 0 is reported as a hazard; the example craft are not', () => {
  const wrecked = boosted(() => 0),
    hazards = stagingHazards(wrecked);
  assert.equal(hazards.length, 1);
  assert.equal(hazards[0].stage, 0);
  assert.deepEqual(hazards[0].separators.sort(), ['ring0', 'ring1']);
  assert.deepEqual(hazards[0].engines.sort(), ['boosterEngine0', 'boosterEngine1']);
  for (const kind of Object.keys(examples)) assert.deepEqual(stagingHazards(preset(kind)), [], kind);
});

test('the workshop figures count boosters that stay on for the first burn', () => {
  const plain = stagePerformance(preset('rocket')),
    separatedAtIgnition = stagePerformance(boosted(() => 0)),
    good = stagePerformance(boosted());
  // Boosters cut loose on the ignition press never burn: the forecast is the bare rocket's.
  assert.equal(separatedAtIgnition[0].thrust, plain[0].thrust);
  assert.ok(Math.abs(separatedAtIgnition[0].dv - plain[0].dv) < 1e-6);
  assert.equal(good[0].thrust, plain[0].thrust * 3);
  assert.ok(good[0].mass > plain[0].mass);
  assert.notEqual(
    good.reduce((s, p) => s + p.dv, 0).toFixed(1),
    plain.reduce((s, p) => s + p.dv, 0).toFixed(1)
  );
});

test('a second pair of boosters joins the first; a separator on another section opens a stage', () => {
  const parts = boosted(),
    tank = parts.find(p => p.type === 'tank' && p.parent && !p.id.startsWith('booster')),
    ring = parts.find(p => p.id === 'ring0');
  const more = placementStages(parts, [
    {...structuredClone(ring), id: 'ring2', p: [0, ring.p[1], 1], parent: tank.id, stage: 0}
  ]);
  assert.equal(more.created[0].stage, 1);
  assert.deepEqual(
    more.parts.map(p => p.stage),
    parts.map(p => p.stage)
  );
  // A parachute goes last; a separator placed afterwards still fires before it.
  const chute = placementStages(parts, [
    {id: 'chute', type: 'parachute', p: [0, 9, 0], r: [0, 0, 0], parent: parts[0].id, stage: 0}
  ]);
  assert.equal(chute.created[0].stage, 2);
  const plain = place(preset('rocket'), [
    [{id: 'chute', type: 'parachute', p: [0, 9, 0], r: [0, 0, 0], parent: preset('rocket')[0].id, stage: 0}]
  ]);
  assert.equal(plain.at(-1).stage, 1);
  const late = placementStages(plain, [
    {...structuredClone(ring), id: 'ring2', parent: plain[1].id, stage: 0}
  ]);
  assert.equal(late.created[0].stage, 1);
  assert.equal(late.parts.find(p => p.id === 'chute').stage, 2);
});

test('a parachute put on first stays last while the rocket is built under it, unless the player moved it', () => {
  let parts = [];
  const add = (type, on, at) => {
    const result = placementStages(parts, [
      {id: type + parts.length, type, p: [0, at, 0], r: [0, 0, 0], parent: on, stage: 0}
    ]);
    parts = [...result.parts, ...result.created];
    return parts.at(-1).id;
  };
  // The order of a player's clicks: pod, parachute, then everything from the top down.
  const pod = add('capsule', null, 0);
  add('parachute', pod, 1);
  let last = pod,
    y = -1;
  for (const type of ['decoupler', 'tank', 'engineVacMedium', 'decoupler', 'tank', 'engineSeaMedium'])
    last = add(type, last, y--);
  const stage = type => parts.filter(p => p.type === type).map(p => p.stage);
  assert.deepEqual(
    [stage('engineSeaMedium'), stage('engineVacMedium'), stage('decoupler'), stage('parachute')],
    [[0], [1], [2, 1], [3]]
  );
  assert.equal(chuteHazard(parts), null);
  // Given a place among the others by the player it keeps it, and the check says what that means.
  parts.find(p => p.type === 'parachute').stage = 1;
  add('decoupler', last, y);
  assert.equal(parts.find(p => p.type === 'parachute').stage, 1);
  assert.equal(chuteHazard(parts), 1);
  for (const kind of Object.keys(examples)) assert.equal(chuteHazard(preset(kind)), null, kind);
});

test('ten stages are the limit: a new separator shares the last one instead of pushing parts past it', () => {
  const parts = preset('rocket');
  parts.find(p => p.type === 'engine').stage = 9;
  const ring = preset('asparagus').find(p => p.type.startsWith('radialDecoupler'));
  const result = placementStages(parts, [
    {...structuredClone(ring), id: 'ring', parent: parts[1].id, stage: 0}
  ]);
  assert.equal(result.created[0].stage, 9);
  assert.ok(result.parts.every(p => p.stage <= 9));
  // Passive parts and input arrays are left alone.
  const fin = placementStages(parts, [{...parts.at(-1), id: 'fin9'}]);
  assert.equal(fin.created[0].stage, parts.at(-1).stage);
});

test('the repair moves only the separators, to the press after the ignition', () => {
  const wrecked = boosted(() => 0),
    fixed = repairStaging(wrecked);
  assert.deepEqual(stagingHazards(fixed), []);
  for (const p of fixed) assert.equal(p.stage, p.type.startsWith('radialDecoupler') ? 1 : 0, p.id);
  assert.ok(
    wrecked.every(p => p.stage === 0),
    'the input is untouched'
  );
  // A parachute in the stage the separators move to goes one later.
  const withChute = [
    ...wrecked,
    {id: 'chute', type: 'parachute', p: [0, 9, 0], r: [0, 0, 0], parent: wrecked[0].id, stage: 1}
  ];
  assert.equal(repairStaging(withChute).find(p => p.id === 'chute').stage, 2);
  const safe = preset('returner');
  assert.deepEqual(repairStaging(safe), safe);
});

test('a symmetric pair placed on a symmetric pair of separators hangs one on each', () => {
  const core = preset('rocket'),
    tank = core.find(p => p.type === 'tank'),
    click = (parts, type, pos, parent) =>
      symmetricParts(
        parts,
        type,
        {pos: new T.Vector3(...pos), q: new T.Quaternion(), parent, attachment: {mode: 'surface'}},
        '2',
        'vab'
      );
  const rings = click(core, 'radialDecoupler', [0, tank.p[1], 0.75], tank.id),
    withRings = [...core, ...rings],
    tanks = click(withRings, 'tankSmall', [0, tank.p[1], 1.3], rings[0].id);
  assert.deepEqual(
    tanks.map(p => p.parent),
    rings.map(p => p.id)
  );
  // A parent without a counterpart there keeps every copy, as before.
  const fins = click(withRings, 'tankSmall', [0, tank.p[1] + 0.5, 0.7], tank.id);
  assert.deepEqual(
    fins.map(p => p.parent),
    [tank.id, tank.id]
  );
});
