import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PARTS} from '../dist/catalog.js';
import {codeFamilyErrors} from '../tools/catalog-codes.mjs';

test('catalog has no cross-category prefix exceptions', () => {
  assert.deepEqual(codeFamilyErrors(PARTS), []);
});
test('same-category size variants may share a prefix', () => {
  assert.deepEqual(codeFamilyErrors({a: PARTS.tank, b: PARTS.tankLarge}), []);
});
test('new cross-category reuse is detected', () => {
  assert.match(codeFamilyErrors({a: PARTS.tank, b: {...PARTS.engine, code: 'FT-99'}})[0], /FT: mixed/);
});
test('model numbers use the same catalog quantity throughout each variant family', () => {
  const families = [
    [['FT', 'AF'], part => part.fuel], // kg
    [['RE', 'SL', 'VX', 'TJ', 'TF', 'MP', 'AP', 'AN', 'SR'], part => part.thrust / 1000], // kN
    [['AD', 'DC', 'CN', 'CR', 'WR'], part => Math.max(...part.stackDiameters) * 100], // larger mating diameter, cm
    [['EP'], part => part.disc], // propeller disc, m
    [['FK'], part => part.attachmentNodes.length - 1], // stacks a frame carries
    [['NA'], part => Math.min(...part.stackDiameters) * 100], // nacelle adapter: engine diameter, cm
    [['SW', 'RF', 'ST', 'TP', 'EL', 'FP', 'FR', 'AL', 'RD', 'WI', 'TW', 'TS', 'TE'], part => part.size[0]], // span, m
    [['NG', 'MG', 'RW', 'NL', 'ML', 'MB'], part => (part.leg?.tyre ? 2 * part.leg.tyre : part.size[1])], // wheel diameter, m
    [['FC', 'MC'], part => part.size[1]], // cabin length, m
    [['ET'], part => part.size[1]], // tower height, m
    [['BT'], part => part.ballast / 1000], // ballast capacity, tonnes
    [['HS'], part => part.size[0] * 10], // shield diameter, dm
    [['DA'], part => part.size[0]], // dish diameter, m
    [['PF'], part => part.size[2] / 1.5], // fairing base diameter, m
    [['FL'], part => part.size[1]], // float length, m
    [['SP', 'RP'], part => Math.max(part.size[0], part.size[1])], // longer side, m
    [['DP'], part => Math.floor(part.size[0] * 10)], // port diameter, dm
    [['NC', 'BM', 'TR', 'TL', 'SI'], part => part.size[1]], // length, m
    [['PY'], part => part.size[1] * 10], // pylon length, dm
    [['RS'], part => part.size[0]], // span of a ship's rudder, m
    [['BW', 'CT', 'WA'], part => part.size[1]], // bow, sail length or aerial height, m
    [
      ['LM'],
      part =>
        ['navLightRed', 'navLightGreen', 'navLightWhite', 'strobe', 'searchlight'].findIndex(
          id => PARTS[id] === part
        ) + 1
    ], // lamps in order
    [['MW'], part => part.reactionTorque / 1000], // torque of a reaction wheel, kN·m
    [['LL'], part => part.size[1] * 10] // landing leg height, dm
  ];
  const quantities = new Map(
    families.flatMap(([prefixes, quantity]) => prefixes.map(prefix => [prefix, quantity]))
  );
  const seen = new Set();
  for (const part of Object.values(PARTS)) {
    const [prefix, number] = part.code.split('-');
    const quantity = quantities.get(prefix);
    if (seen.has(prefix)) assert.ok(quantity, 'Define the number for the new variant family ' + prefix);
    seen.add(prefix);
    if (quantity) assert.ok(Math.abs(Number(number) - quantity(part)) < 1e-9, part.code);
  }
  assert.equal(PARTS.rcs.code, 'RCS-6');
  assert.equal(PARTS.parachute.code, 'PC-14');
});

test('malformed model numbers are rejected', () => {
  for (const code of ['', 'FT', 'FT-', 'ft-1', 'FT-NaN', ' FT-1']) {
    assert.ok(codeFamilyErrors({bad: {...PARTS.tank, code}}).includes('bad: invalid model code'));
  }
});
