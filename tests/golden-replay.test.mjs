import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {replay} from '../tools/golden/replay-js.mjs';
import {compareGolden, assertGolden} from '../tools/golden/compare.mjs';
import {retired, retiredFields} from '../tools/golden/retired.mjs';
import {heatLoopCases} from '../tools/golden/vessel-heat-loop.mjs';
import {PARTS} from '../dist/catalog.js';
/** The comparison options of one case: its mode, the baseline's tolerances and its retired fields. */
function options(baseline, definition) {
  const fields = retiredFields(
    baseline.version,
    baseline.cases.map(c => c.definition.name)
  );
  return {mode: definition.mode, limits: baseline.tolerances, retired: fields.get(definition.name) ?? []};
}
const baseline = JSON.parse(
  readFileSync(new URL('./golden/js-v1.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')
);
for (const {definition, expected} of baseline.cases)
  test('golden v1 (recorded on the JS solver, replayed on Rust): ' + definition.name, () =>
    assertGolden(expected, replay(definition), options(baseline, definition))
  );
test('golden rejects control/topology/fuel regressions but tolerates numeric noise and quaternion sign', () => {
  const original = baseline.cases[0].expected,
    copy = () => structuredClone(original);
  let changed = copy();
  changed.samples[0].vessels[0].position[0] += 0.001;
  changed.samples[0].vessels[0].quaternion = changed.samples[0].vessels[0].quaternion.map(n => -n);
  assert.equal(compareGolden(original, changed).pass, true);
  for (const mutate of [
    v => (v.state.controllable = !v.state.controllable),
    v => v.parts.pop(),
    v => (v.resources[0].fuel += 1),
    v => (v.position[0] += 1),
    v => (v.velocity[0] = NaN)
  ]) {
    changed = copy();
    mutate(changed.samples[0].vessels[0]);
    assert.equal(compareGolden(original, changed).pass, false);
  }
});
test('impact golden permits divergent fragment trajectories but still rejects wrong failure causes', () => {
  const original = baseline.cases.find(c => c.definition.name === 'fuel-tank-impact').expected,
    changed = structuredClone(original);
  changed.samples.at(-1).vessels[0].position[0] += 10;
  assert.equal(compareGolden(original, changed, {mode: 'impact'}).pass, true);
  assert.equal(compareGolden(original, changed).pass, false);
  changed.samples.at(-1).events[0].cause = 'thermal';
  assert.equal(compareGolden(original, changed, {mode: 'impact'}).pass, false);
});

test('impact comparison still rejects nonfinite diagnostic trajectories', () => {
  const original = baseline.cases.find(c => c.definition.mode === 'impact').expected,
    changed = structuredClone(original);
  changed.samples.at(-1).vessels[0].position[0] = NaN;
  assert.equal(compareGolden(original, changed, {mode: 'impact'}).pass, false);
});

// Golden v2: the failed part is decided by contact impulse ranking.
const v2 = JSON.parse(
  readFileSync(new URL('./golden/js-v2.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')
);
for (const {definition, expected} of v2.cases)
  test('golden v2 (recorded on the JS solver, replayed on Rust): ' + definition.name, () =>
    assertGolden(expected, replay(definition), options(v2, definition))
  );
test('golden v2 rejects contact impulses that are read as zero', async () => {
  const R = (await import('../dist/physics.js')).default,
    original = R.World.prototype.contactPair;
  R.World.prototype.contactPair = function (a, b, callback) {
    original.call(this, a, b, m =>
      callback({numContacts: () => m.numContacts(), contactImpulse: () => 0}, false)
    );
  };
  try {
    for (const {definition, expected} of v2.cases)
      assert.equal(
        compareGolden(expected, replay(definition), options(v2, definition)).pass,
        false,
        definition.name
      );
  } finally {
    R.World.prototype.contactPair = original;
  }
});
test('a retired golden field is the only value not compared, and must still be a finite number', () => {
  assert.deepEqual(
    retired.map(({version, case: name, path}) => [version, name, path]),
    [
      [2, 'capsule-tank-impulse-ranking', 'result.samples[3].vessels[0].resources[0].charge'],
      [1, 'wing-overload', 'result.samples[1].vessels[0].resources[0].charge'],
      [1, 'wing-overload', 'result.samples[2].vessels[0].resources[0].charge'],
      [1, 'wing-overload', 'result.samples[3].vessels[0].resources[0].charge'],
      [1, 'rover-drive-turn-brake-save', 'result.samples[2].vessels[0].position[2]'],
      [1, 'rover-drive-turn-brake-save', 'result.samples[2].vessels[0].velocity[2]'],
      [1, 'rover-drive-turn-brake-save', 'result.samples[3].vessels[0].position[2]'],
      [1, 'rover-drive-turn-brake-save', 'result.samples[3].vessels[0].quaternion'],
      [1, 'fuel-tank-impact', 'result.samples[2].vessels[0].resources[0].charge'],
      [1, 'fuel-tank-impact', 'result.samples[3].vessels[0].resources[0].charge'],
      [1, 'fuel-tank-impact', 'result.samples[2].vessels[1].state.landed'],
      [1, 'rover-drive-turn-brake-save', 'result.samples[2].vessels[0].velocity[0]'],
      [1, 'rover-drive-turn-brake-save', 'result.samples[2].vessels[0].quaternion'],
      [1, 'rover-drive-turn-brake-save', 'result.samples[3].vessels[0].position[0]'],
      [2, 'capsule-tank-impulse-ranking', 'result.samples[1].vessels[0].resources[0].charge'],
      [2, 'capsule-tank-impulse-ranking', 'result.samples[2].vessels[0].resources[0].charge'],
      [1, 'empty-tank-impact', 'result.samples[1].vessels[0].resources[0].charge'],
      [1, 'empty-tank-impact', 'result.samples[2].vessels[0].resources[0].charge'],
      [1, 'empty-tank-impact', 'result.samples[3].vessels[0].resources[0].charge'],
      [1, 'fuel-tank-impact', 'result.samples[1].vessels[0].resources[0].charge'],
      [1, 'wing-overload', 'result.samples[3].vessels[0].resources[0].temperature'],
      [2, 'probe-battery-impulse-ranking', 'result.samples[1].vessels[1].resources[0].charge'],
      [2, 'probe-battery-impulse-ranking', 'result.samples[2].vessels[1].resources[0].charge'],
      [2, 'probe-battery-impulse-ranking', 'result.samples[3].vessels[1].resources[0].charge']
    ]
  );
  for (const entry of retired) assert.ok(entry.reason.length > 20, 'a retired field states its reason');
  const {definition, expected} = v2.cases.find(c => c.definition.name === 'capsule-tank-impulse-ranking'),
    actual = replay(definition),
    opts = options(v2, definition),
    field = r => r.samples[3].vessels[0].resources[0],
    changed = mutate => {
      const copy = structuredClone(actual);
      mutate(copy);
      return compareGolden(expected, copy, opts);
    };
  assert.equal(opts.retired.length, 3);
  assert.equal(compareGolden(expected, actual, opts).pass, true);
  // Without the entries the recorded values are compared, and only retired ones differ by more than
  // the tolerance. (samples[3] fell back within it by chance under the corrected body drag,
  // 2026-12-05, and left it again with the body lift, 2026-12-08; it stays retired either way.)
  const strict = compareGolden(expected, actual, {...opts, retired: []});
  assert.deepEqual(strict.failures.map(f => f.path).sort(), [
    'result.samples[1].vessels[0].resources[0].charge',
    'result.samples[2].vessels[0].resources[0].charge',
    'result.samples[3].vessels[0].resources[0].charge'
  ]);
  // Any value passes there, but it has to be a finite number.
  assert.equal(changed(r => (field(r).charge += 5)).pass, true);
  assert.equal(changed(r => (field(r).charge = NaN)).pass, false);
  assert.equal(changed(r => (field(r).charge = Infinity)).pass, false);
  assert.equal(changed(r => (field(r).charge = '990')).pass, false);
  assert.equal(changed(r => delete field(r).charge).pass, false);
  // Every other field of the case is still compared: the same vessel, the same sample, the same key.
  assert.equal(changed(r => (field(r).fuel += 1)).pass, false);
  assert.equal(changed(r => (field(r).temperature += 1)).pass, false);
  assert.equal(changed(r => (r.samples[0].vessels[0].resources[0].charge += 0.01)).pass, false);
  assert.equal(changed(r => (r.samples[3].vessels[1].resources[0].charge += 0.01)).pass, false);
  assert.equal(
    changed(r => (r.samples[3].vessels[0].state.crashed = !r.samples[3].vessels[0].state.crashed)).pass,
    false
  );
});
test('a retired attitude must stay a unit quaternion and a retired flag a flag', () => {
  for (const [name, path, ok, bad] of [
    [
      'rover-drive-turn-brake-save',
      'result.samples[3].vessels[0].quaternion',
      r => (r.samples[3].vessels[0].quaternion = [0, 0, 0, 1]),
      r => (r.samples[3].vessels[0].quaternion = [0, 0, 0, 2])
    ],
    [
      'fuel-tank-impact',
      'result.samples[2].vessels[1].state.landed',
      r => (r.samples[2].vessels[1].state.landed = !r.samples[2].vessels[1].state.landed),
      r => (r.samples[2].vessels[1].state.landed = 1)
    ]
  ]) {
    const {definition, expected} = baseline.cases.find(c => c.definition.name === name),
      actual = replay(definition),
      opts = options(baseline, definition),
      changed = mutate => {
        const copy = structuredClone(actual);
        mutate(copy);
        return compareGolden(expected, copy, opts);
      };
    assert.ok(opts.retired.includes(path));
    assert.equal(compareGolden(expected, actual, opts).pass, true, name);
    assert.equal(changed(ok).pass, true, name);
    assert.equal(changed(bad).pass, false, name);
    // Without the listing the field is compared again.
    const strict = compareGolden(expected, actual, {...opts, retired: opts.retired.filter(p => p !== path)});
    assert.deepEqual(
      strict.failures.map(f => f.path),
      [path]
    );
  }
});
test('a retired golden field that matches nothing fails', () => {
  const {definition, expected} = v2.cases[0],
    actual = replay(definition),
    opts = options(v2, definition);
  for (const path of [
    'result.samples[9].vessels[0].resources[0].charge',
    'result.samples[3].vessels[0].resources[0].power',
    'samples[3].vessels[0].resources[0].charge'
  ]) {
    const result = compareGolden(expected, actual, {...opts, retired: [...opts.retired, path]});
    assert.equal(result.pass, false, path);
    assert.deepEqual(
      result.failures.map(f => [f.path, f.reason]),
      [[path, 'retired field matches nothing in the baseline']]
    );
  }
  // A retired path has to name a recorded number, not a branch of the result.
  assert.equal(
    compareGolden(expected, actual, {...opts, retired: ['result.samples[3].vessels[0].resources']}).pass,
    false
  );
  const names = v2.cases.map(c => c.definition.name),
    entry = {version: 2, case: 'no-such-case', path: 'result.samples[0]', reason: ''};
  assert.throws(() => retiredFields(2, names, [entry]), /missing case: v2 no-such-case/);
  assert.equal(retiredFields(1, names, [entry]).size, 0, 'entries of another version are not this one');
  // The list as committed resolves against each baseline it names.
  for (const b of [baseline, v2])
    retiredFields(
      b.version,
      b.cases.map(c => c.definition.name)
    );
  for (const entry of retired)
    assert.ok([1, 2].includes(entry.version), 'only frozen baselines retire fields');
});

// Golden v3: recorded on Rust physics. Vessel-vessel collision, and the v2 capsule case again.
const v3 = JSON.parse(
  readFileSync(new URL('./golden/js-v3.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')
);
for (const {definition, expected} of v3.cases)
  test('Rust golden v3: ' + definition.name, () =>
    assertGolden(expected, replay(definition), options(v3, definition))
  );
test('golden v3 rejects replay without vessel-vessel collision', () => {
  const colliding = v3.cases.filter(c => c.definition.vesselCollision === true);
  assert.deepEqual(
    colliding.map(c => c.definition.name),
    ['orbit-bump-2ms', 'orbit-crash-30ms', 'fuel-tank-impact-fragments-collide']
  );
  for (const {definition, expected} of colliding)
    assert.equal(
      compareGolden(expected, replay({...definition, vesselCollision: false}), {
        mode: definition.mode,
        limits: v3.tolerances
      }).pass,
      false,
      definition.name
    );
});

/** Replays one v3 case with a catalogue value changed and returns the comparison. */
function withPart(type, field, value, name) {
  const {definition, expected} = v3.cases.find(c => c.definition.name === name),
    original = PARTS[type][field];
  PARTS[type][field] = value;
  try {
    return compareGolden(expected, replay(definition), options(v3, definition));
  } finally {
    PARTS[type][field] = original;
  }
}
test('golden v3 heat scenes sample the heat loop, and reject a radiator of half the area', () => {
  const heated = v3.cases.filter(c => c.definition.heat === true);
  assert.deepEqual(
    heated.map(c => c.definition.name),
    [
      'heat-loop-capsule',
      'heat-loop-capsule-radiator',
      'heat-loop-capsule-radiator-large',
      'radiator-lost-in-entry',
      'srb-pair-ascent'
    ]
  );
  for (const {definition, expected} of heated) {
    assert.equal(expected.samples[0].vessels[0].heat, null, 'no reading before the first step');
    for (const sample of expected.samples.slice(1))
      assert.ok(sample.vessels[0].heat.temperature > 3, definition.name);
  }
  // Cases recorded without the heat loop keep their schema.
  assert.equal('heat' in v3.cases[0].expected.samples[0].vessels[0], false);
  const failed = withPart('radiator', 'radiatorArea', 2, 'heat-loop-capsule-radiator');
  assert.equal(failed.pass, false);
  assert.ok(failed.failures.every(f => f.path.includes('.heat.') || f.path.includes('.temperature')));
  // The panel that breaks off in the entry leaves the loop without its radiator term.
  const entry = heated.find(c => c.definition.name === 'radiator-lost-in-entry').expected.samples,
    lost = entry.findIndex(s => s.events.some(e => e.cause === 'thermal'));
  assert.ok(lost > 1);
  assert.ok(entry[lost - 1].vessels[0].heat.radiators > 100);
  for (const sample of entry.slice(lost))
    for (const vessel of sample.vessels) assert.equal(vessel.heat.radiators, 0);
});
test('heat loop values compare within 0.1 K and 0.5 W + 0.2%', () => {
  const {expected} = v3.cases.find(c => c.definition.name === 'heat-loop-capsule-radiator'),
    limits = v3.tolerances,
    changed = mutate => {
      const copy = structuredClone(expected);
      mutate(copy.samples[5].vessels[0].heat);
      return compareGolden(expected, copy, {limits}).pass;
    };
  assert.deepEqual([limits.heatFlowAbsolute, limits.heatFlowRelative], [0.5, 0.002]);
  assert.equal(
    changed(h => (h.temperature += 0.05)),
    true
  );
  assert.equal(
    changed(h => (h.temperature += 0.2)),
    false
  );
  assert.equal(
    changed(h => (h.radiators *= 1.001)),
    true
  );
  assert.equal(
    changed(h => (h.radiators *= 1.01)),
    false
  );
  assert.equal(
    changed(h => (h.electrical += 0.4)),
    true
  );
  assert.equal(
    changed(h => (h.electrical += 1)),
    false
  );
  assert.equal(
    changed(h => (h.state = 'warning')),
    false
  );
  assert.equal(
    changed(h => (h.hull = NaN)),
    false
  );
});
test('golden v3 solid motor scenes: burn-out, separation, and a turn that needs the gimbal', () => {
  const {definition, expected} = v3.cases.find(c => c.definition.name === 'srb-pair-ascent'),
    separation = definition.actions.find(a => a.kind === 'stage' && a.tick > 0).tick,
    at = tick => expected.samples.find(s => s.tick === tick),
    boosters = sample =>
      sample.vessels.flatMap(v =>
        v.resources.filter(r => v.parts.find(p => p.id === r.id).type === 'srbMedium')
      );
  // The boosters hold propellant one tick before the separation and none at it; then three vessels.
  assert.ok(boosters(at(separation - 1)).every(r => r.fuel > 0));
  assert.deepEqual(
    boosters(at(separation)).map(r => r.fuel),
    [0, 0]
  );
  assert.equal(at(separation).vessels.length, 1);
  assert.equal(at(separation + 1).vessels.length, 3);
  assert.ok(
    Math.abs(separation / 120 - (8000 * 250 * 9.80665) / 450000) < 0.05,
    'burn time ' + separation / 120
  );
  assert.ok(at(1200).vessels[0].heat.engines > 1000, 'engine waste heat reaches the loop');
  assert.equal(withPart('srbLarge', 'gimbal', 0, 'srb-large-gimbal-turn').pass, false);
});
// The documented overheating case at the level of the heat loop's step function.
test('vessel heat loop record: saturated wheels settle at 401 K bare, 364 K and 287 K with radiators', () => {
  const record = JSON.parse(readFileSync(new URL('./golden/vessel-heat-loop.json', import.meta.url), 'utf8')),
    result = compareGolden({cases: record.cases}, {cases: heatLoopCases()}, {limits: record.tolerances});
  assert.ok(result.pass, JSON.stringify(result.failures.slice(0, 12), null, 2));
  assert.deepEqual(
    record.cases.map(c => [
      c.name,
      Math.round(c.samples.at(-1).heat.temperature),
      c.samples.at(-1).heat.state
    ]),
    [
      ['capsule', 401, 'over'],
      ['capsule-radiator', 364, 'warning'],
      ['capsule-radiator-large', 287, 'ok']
    ]
  );
  const changed = structuredClone(record.cases);
  changed[0].samples[5].heat.electrical *= 1.01;
  assert.equal(
    compareGolden({cases: record.cases}, {cases: changed}, {limits: record.tolerances}).pass,
    false
  );
});
